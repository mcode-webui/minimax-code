// @ts-nocheck

/**
 * Source of the isolated extension worker process.
 *
 * The function is serialized with Function.prototype.toString() and run with
 * `node --permission --max-old-space-size=128 -e <source>`. It is a plain,
 * self-contained JavaScript function with no imports or module references so
 * the serialized text remains valid after bundling/transpilation.
 *
 * Security boundary (honest version): the extension runs in a separate OS
 * process with the Node permission model enabled (no filesystem read/write,
 * no child_process, no worker_threads), inside a vm context with string and
 * wasm code generation disabled, and with no host objects or host functions
 * injected into that context. Host services are reached only through JSON
 * host-call messages the supervisor answers; those capabilities are narrow,
 * validated by the host, and recorded as effects. The supervisor kills the
 * worker on timeout/crash. This is NOT a complete security sandbox: Node
 * permission model/VM escapes, kernel bugs, memory/cpu exhaustion inside
 * limits and any capability the host deliberately exposes remain residual
 * risks.
 */
export function extensionWorkerMain() {
  const vm = process.getBuiltinModule("node:vm");
  let messageBuffer = "";
  let realm = null;
  let queue = Promise.resolve();
  const pendingHostCallIds = new Set();

  function write(message) {
    process.stdout.write(JSON.stringify(message) + "\n");
  }

  function publicError(error) {
    if (error && typeof error === "object") {
      return {
        code: typeof error.code === "string" ? error.code : "EXTENSION_RUNTIME_ERROR",
        message: String(error.message === undefined ? error : error.message).slice(0, 2000),
      };
    }
    return { code: "EXTENSION_RUNTIME_ERROR", message: String(error).slice(0, 2000) };
  }

  function realmPrelude() {
    "use strict";
    const ELEMENTS = [
      "Box", "Text", "Markdown", "Code", "Tag", "Button", "Input",
      "Select", "Switch", "Spinner", "Progress", "Link", "Svg",
    ];
    const CALLBACKS = {
      Box: [], Text: [], Markdown: [], Code: [], Tag: [], Button: ["onPress"],
      Input: ["onInput", "onSubmit"], Select: ["onSelect"], Switch: ["onChange"],
      Spinner: [], Progress: [], Link: [], Svg: [],
    };
    const TREE_LIMITS = Object.freeze({
      maxNodes: 1000, maxDepth: 24, maxBytes: 204800, maxTextLength: 10000,
    });
    const MAX_LOGS = 200;
    const MAX_TEXT = 2000;
    const OBSERVE_EVENTS = [
      { event: "session.start", fields: [] },
      { event: "turn.start", fields: [] },
      { event: "turn.complete", fields: [] },
      { event: "tool.call", fields: ["tool", "server"] },
      { event: "tool.result", fields: ["tool", "server"] },
      { event: "session.measure", fields: [] },
      { event: "ui.close", fields: ["id"] },
      { event: "command.run", fields: ["command"] },
    ];
    const COMMAND_NAME = /^[A-Za-z0-9_-]{1,64}$/;
    const RESERVED_COMMANDS = new Set([
      "advisor", "btw", "clear", "cloud", "compact", "fork", "goal", "mcp",
      "memory", "new", "new-bunny", "plan", "review", "sidechat", "turn-to-session",
    ]);
    const COMMAND_LIMIT_PER_SESSION = 32;
    const COMMAND_REGISTER_CALLS = 64;
    const COMMAND_TEXT_MAX = 500;
    const COMMAND_ARGS_MAX = 4096;
    const ICON_NAMES = [
      "plus", "minus", "check", "close", "search", "refresh", "settings", "edit",
      "trash", "copy", "link", "external-link", "file", "folder", "code", "terminal",
      "play", "stop", "kanban", "list", "info", "warning", "error", "star", "user",
      "clock", "calendar", "bug", "branch", "plugin", "chevron-right", "chevron-down", "more",
    ];
    const Icon = Object.freeze(Object.fromEntries(ICON_NAMES.map((name) => [name, name])));

    const hostCallState = { nextId: 1, pending: new Map(), outbox: [] };

    function hostCall(method, args, testRuntime) {
      if (testRuntime && testRuntime.testing) {
        try {
          return Promise.resolve(testRuntime.testing(method, args === undefined ? null : args));
        } catch (error) {
          return Promise.reject(error);
        }
      }
      return new Promise((resolve, reject) => {
        const callId = hostCallState.nextId;
        hostCallState.nextId += 1;
        hostCallState.pending.set(callId, { resolve, reject });
        hostCallState.outbox.push({
          callId,
          method,
          args: args === undefined ? null : args,
        });
      });
    }

    function hostReply(json) {
      const reply = JSON.parse(json);
      const entry = hostCallState.pending.get(reply.callId);
      if (!entry) return;
      hostCallState.pending.delete(reply.callId);
      if (reply.ok) {
        entry.resolve(reply.value === undefined ? null : reply.value);
      } else {
        const error = new Error(
          reply.error && typeof reply.error.message === "string"
            ? reply.error.message
            : "Extension host call failed.",
        );
        error.code =
          reply.error && typeof reply.error.code === "string"
            ? reply.error.code
            : "EXTENSION_RUNTIME_ERROR";
        entry.reject(error);
      }
    }

    function failPendingHostCalls() {
      for (const [id, entry] of hostCallState.pending) {
        const error = new Error("The extension activation is no longer active.");
        error.code = "ACTIVATION_RETIRED";
        entry.reject(error);
        hostCallState.pending.delete(id);
      }
      hostCallState.outbox.length = 0;
      hostCallState.nextId = 1;
    }

    function createRuntimeState(initial) {
      return Object.assign({
        pluginId: "", sessionId: "", sourceDir: "", mode: "module",
        version: "0.0.0",
        state: new Map(), callbacks: new Map(), nextHandle: 1,
        hooks: [], observeHooks: [], effects: [], logs: [], collecting: false,
        commands: new Map(), registerCalls: 0,
        storeData: new Map(), storeListeners: [],
        testing: null,
      }, initial || {});
    }

    let runtime = createRuntimeState();
    let tests = [];
    let sites = new Set();
    let runToken = 0;

    function copyJson(value, depth) {
      depth = depth || 0;
      if (depth > 24) throw new TypeError("Value is nested too deeply");
      if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
      if (typeof value === "undefined") return undefined;
      if (typeof value === "function") throw new TypeError("Functions cannot be stored in state");
      if (Array.isArray(value)) return value.map((item) => copyJson(item, depth + 1));
      if (typeof value === "object") {
        const proto = Object.getPrototypeOf(value);
        if (proto !== Object.prototype && proto !== null) throw new TypeError("Only plain objects can be stored in state");
        const out = {};
        for (const key of Object.keys(value)) {
          if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
          out[key] = copyJson(value[key], depth + 1);
        }
        return out;
      }
      throw new TypeError("Unsupported state value");
    }

    function argError(message) {
      const error = new Error(message);
      error.code = "ARGUMENT_INVALID";
      return error;
    }

    function codedError(code, message) {
      const error = new Error(message);
      error.code = code;
      return error;
    }

    function log(level, args) {
      if (runtime.logs.length >= MAX_LOGS) return;
      let text = "";
      try {
        text = Array.prototype.map.call(args, (value) => {
          if (typeof value === "string") return value;
          try { return JSON.stringify(value); } catch (_) { return String(value); }
        }).join(" ").slice(0, MAX_TEXT);
      } catch (_) {
        text = "[unprintable]";
      }
      runtime.logs.push({ level, text });
    }

    const realmConsole = Object.freeze({
      log: (...args) => log("log", args),
      info: (...args) => log("info", args),
      warn: (...args) => log("warn", args),
      error: (...args) => log("error", args),
      debug: (...args) => log("debug", args),
    });

    function registerHandle(fn) {
      const handle = Object.freeze({ plugin: runtime.pluginId, handle: runtime.nextHandle });
      runtime.nextHandle += 1;
      runtime.callbacks.set(handle.handle, fn);
      return handle;
    }

    function normalizeChildren(value, out) {
      if (value === null || value === undefined || typeof value === "boolean" || value === "") return;
      if (Array.isArray(value)) {
        for (let index = 0; index < value.length; index += 1) normalizeChildren(value[index], out);
        return;
      }
      if (typeof value === "string") { out.push(value); return; }
      if (typeof value === "number") { out.push(String(value)); return; }
      if (typeof value === "object" && typeof value.type === "string") { out.push(value); return; }
      throw new TypeError("Unsupported child of type " + typeof value + "; render elements or text");
    }

    function createElement(type, props, explicitKey) {
      if (typeof type !== "string" || ELEMENTS.indexOf(type) === -1) {
        throw new TypeError("Unknown element <" + String(type) + ">");
      }
      const input = props && typeof props === "object" ? props : {};
      let key = explicitKey;
      let childrenInput;
      const wireProps = {};
      for (const prop of Object.keys(input)) {
        const value = input[prop];
        if (prop === "children") { childrenInput = value; continue; }
        if (prop === "key") {
          if (key === undefined || key === null) key = value;
          continue;
        }
        if (value === undefined) continue;
        if (typeof value === "function") {
          if (CALLBACKS[type].indexOf(prop) === -1) {
            throw new TypeError("<" + type + "> does not accept a function for \"" + prop + "\"");
          }
          wireProps[prop] = registerHandle(value);
        } else if (prop === "options" && Array.isArray(value)) {
          wireProps[prop] = value.map((option) => {
            if (!option || typeof option !== "object" || typeof option.value !== "string" || typeof option.label !== "string") {
              throw new TypeError("<Select> options must be { value, label } entries");
            }
            return { value: option.value, label: option.label };
          });
        } else if (prop === "hover" && type === "Box") {
          if (value && typeof value === "object" && !Array.isArray(value)) {
            const hover = {};
            if (value.background !== undefined) hover.background = String(value.background);
            if (value.display !== undefined) hover.display = String(value.display);
            wireProps.hover = hover;
          } else {
            throw new TypeError("<Box> hover must be an object");
          }
        } else {
          wireProps[prop] = value;
        }
      }
      const children = [];
      normalizeChildren(childrenInput, children);
      if ((type === "Markdown" || type === "Code") && typeof childrenInput === "string" && wireProps[type === "Markdown" ? "text" : "source"] === undefined) {
        wireProps[type === "Markdown" ? "text" : "source"] = childrenInput;
        children.length = 0;
      }
      if (type === "Button" && typeof wireProps.label !== "string" && children.length > 0 && children.every((child) => typeof child === "string")) {
        wireProps.label = children.join("");
        children.length = 0;
      }
      if (type === "Text" && typeof wireProps.text !== "string" && children.length > 0 && children.every((child) => typeof child === "string")) {
        wireProps.text = children.join("");
      }
      const node = { type };
      if (key !== undefined && key !== null) node.key = String(key);
      node.props = wireProps;
      if (children.length > 0) node.children = children;
      return node;
    }

    const ui = {};
    for (const name of ELEMENTS) {
      ui[name] = (props) => createElement(name, props || {}, props && props.key);
    }

    function h(type, props, children) {
      const input = props && typeof props === "object" ? Object.assign({}, props) : {};
      if (arguments.length >= 3) input.children = children;
      return createElement(type, input, props && typeof props === "object" ? props.key : undefined);
    }

    function Fragment(props) {
      return props && props.children;
    }

    function jsx(type, props, key) {
      if (typeof type === "string") {
        if (ELEMENTS.indexOf(type) === -1) throw new TypeError("Unknown element <" + type + ">");
        return createElement(type, props || {}, key);
      }
      if (typeof type === "function") {
        if (type === Fragment) return normalizeArray(props && props.children);
        const merged = key === undefined ? (props || {}) : Object.assign({}, props, { key });
        return type(merged);
      }
      throw new TypeError("JSX element type must be a function");
    }

    function normalizeArray(value) {
      const out = [];
      normalizeChildren(value, out);
      return out;
    }

    function defineState(spec) {
      return Object.freeze({ spec: Object.freeze(Object.assign({}, spec || {})) });
    }

    function normalizeTree(value) {
      if (value === null || value === undefined) return null;
      if (Array.isArray(value)) {
        const out = [];
        normalizeChildren(value, out);
        if (out.length === 0) return null;
        if (out.length === 1) return normalizeTree(out[0]);
        return { type: "Box", props: { direction: "column", gap: "s" }, children: out };
      }
      if (typeof value === "string") return value;
      if (typeof value === "number") return String(value);
      if (typeof value === "object" && typeof value.type === "string") {
        return convertRawTree(value);
      }
      throw new TypeError("A render hook must return an element, text, an array or undefined");
    }

    function convertRawTree(value) {
      if (typeof value === "string") return value;
      if (typeof value === "number") return String(value);
      if (!value || typeof value !== "object" || typeof value.type !== "string") {
        throw new TypeError("Invalid render node");
      }
      const type = value.type;
      if (ELEMENTS.indexOf(type) === -1) throw new TypeError("Unknown element <" + type + ">");
      const node = { type };
      if (value.key !== undefined && value.key !== null) node.key = String(value.key);
      const props = {};
      const rawProps = value.props && typeof value.props === "object" ? value.props : {};
      for (const prop of Object.keys(rawProps)) {
        const propValue = rawProps[prop];
        if (propValue === undefined) continue;
        if (typeof propValue === "function") {
          if (CALLBACKS[type].indexOf(prop) === -1) {
            throw new TypeError("<" + type + "> does not accept a function for \"" + prop + "\"");
          }
          props[prop] = registerHandle(propValue);
        } else if (prop === "options" && Array.isArray(propValue)) {
          props[prop] = propValue.map((option) => {
            if (!option || typeof option !== "object" || typeof option.value !== "string" || typeof option.label !== "string") {
              throw new TypeError("<Select> options must be { value, label } entries");
            }
            return { value: option.value, label: option.label };
          });
        } else if (prop === "hover" && type === "Box" && propValue && typeof propValue === "object" && !Array.isArray(propValue)) {
          const hover = {};
          if (propValue.background !== undefined) hover.background = String(propValue.background);
          if (propValue.display !== undefined) hover.display = String(propValue.display);
          props[prop] = hover;
        } else if (typeof propValue === "string" || typeof propValue === "number" || typeof propValue === "boolean") {
          props[prop] = propValue;
        } else if (propValue && typeof propValue === "object" && typeof propValue.plugin === "string" && typeof propValue.handle === "number") {
          props[prop] = { plugin: propValue.plugin, handle: propValue.handle };
        } else {
          throw new TypeError("Unsupported prop value for <" + type + ">." + prop);
        }
      }
      node.props = props;
      if (Array.isArray(value.children) && value.children.length > 0) {
        const children = [];
        const push = (child) => {
          if (child === null || child === undefined || typeof child === "boolean" || child === "") return;
          if (Array.isArray(child)) { child.forEach(push); return; }
          if (typeof child === "string") { children.push(child); return; }
          if (typeof child === "number") { children.push(String(child)); return; }
          children.push(convertRawTree(child));
        };
        value.children.forEach(push);
        if (children.length > 0) node.children = children;
      }
      return node;
    }

    function observeSpec(event) {
      return OBSERVE_EVENTS.find((entry) => entry.event === event);
    }

    function normalizeMatcher(event, matcher, hook) {
      if (typeof matcher === "function" && hook === undefined) {
        hook = matcher;
        matcher = undefined;
      }
      if (event === "ui.render") {
        if (typeof hook !== "function") {
          throw codedError("EXTENSION_CALL_SHAPE_INVALID", "ui.render hook must be a function.");
        }
        if (!matcher || typeof matcher !== "object") {
          throw codedError("EXTENSION_MATCHER_INVALID", "ui.render matcher must be an object.");
        }
        const site = matcher.site;
        if (site !== "above-prompt" && site !== "above-prompt-list" && site !== "pane") {
          throw codedError("EXTENSION_MATCHER_INVALID", "Unsupported ui.render site: " + String(site));
        }
        const id = matcher.id;
        if (site === "pane" && id !== undefined && typeof id !== "string") {
          throw codedError("EXTENSION_MATCHER_INVALID", "pane id must be a string.");
        }
        const paneId = site === "pane" && typeof id === "string" ? id : undefined;
        const existing = runtime.hooks.find((entry) => entry.kind === "render" && entry.site === site && entry.id === paneId);
        if (existing) {
          throw codedError("EXTENSION_DUPLICATE_ENTRY", "Only one ui.render hook may target " + site + (paneId ? ":" + paneId : "") + ".");
        }
        runtime.hooks.push({
          kind: "render",
          site,
          id: paneId,
          run: hook,
          label: site === "pane" ? site + (paneId ? ":" + paneId : "") : site,
        });
        return;
      }
      const spec = observeSpec(event);
      if (!spec) {
        throw codedError("EXTENSION_EVENT_UNSUPPORTED", "Unsupported extension event: " + String(event));
      }
      if (typeof hook !== "function") {
        throw codedError("EXTENSION_CALL_SHAPE_INVALID", String(event) + " hook must be a function.");
      }
      const normalized = {};
      const input = matcher === undefined || matcher === null ? {} : matcher;
      if (typeof input !== "object" || Array.isArray(input)) {
        throw codedError("EXTENSION_MATCHER_INVALID", String(event) + " matcher must be an object.");
      }
      const keys = Object.keys(input);
      for (const key of keys) {
        if (spec.fields.indexOf(key) === -1) {
          throw codedError("EXTENSION_MATCHER_INVALID", "Unsupported " + event + " matcher field: " + key);
        }
        if (typeof input[key] !== "string") {
          throw codedError("EXTENSION_MATCHER_INVALID", event + " matcher " + key + " must be a string.");
        }
        normalized[key] = input[key];
      }
      if (event === "command.run") {
        if (typeof normalized.command !== "string" || !COMMAND_NAME.test(normalized.command)) {
          throw codedError("EXTENSION_MATCHER_INVALID", "command.run requires a matcher { command } with a valid command name.");
        }
      }
      if (spec.fields.length === 0 && keys.length > 0) {
        throw codedError("EXTENSION_MATCHER_INVALID", event + " takes no matcher.");
      }
      runtime.observeHooks.push({
        event,
        matcher: normalized,
        run: hook,
        label: event + (normalized.command ? ":" + normalized.command : ""),
      });
    }

    function makeOn() {
      return function on(event, matcher, hook) {
        if (!runtime.collecting) {
          throw codedError("EXTENSION_REGISTER_SHAPE_INVALID", "on() must run during register(on)");
        }
        normalizeMatcher(event, matcher, hook);
      };
    }

    function makeEvent(rt, extra) {
      const event = { session: { id: rt.sessionId }, cwd: rt.sourceDir };
      return Object.assign(event, extra || {});
    }

    function registerCommandsFromState(rt) {
      // ctx.command.register is validated by the host (or the local test host);
      // the worker only enforces the shape and the author-literal rule.
    }

    function makeCtx(rt) {
      return {
        state: {
          get: (key) => {
            if (typeof key !== "string") throw argError("state.get needs a string key");
            return rt.state.get(key);
          },
          set: (key, value) => {
            if (typeof key !== "string") throw argError("state.set needs a string key");
            rt.state.set(key, copyJson(value));
            return Promise.resolve();
          },
          update: (key, fn) => {
            if (typeof key !== "string" || typeof fn !== "function") throw argError("state.update needs a key and a function");
            const next = fn(rt.state.get(key));
            rt.state.set(key, copyJson(next));
            return Promise.resolve(next);
          },
        },
        session: {
          get id() { return rt.sessionId; },
          get cwd() { return rt.sourceDir; },
          get root() { return rt.sourceDir; },
          get model() { return rt.model || ""; },
          usage: () => hostCall("session.usage", {}, rt),
        },
        plugin: {
          get id() { return rt.pluginId; },
          get version() { return rt.version || "0.0.0"; },
        },
        config: {
          get pluginId() { return rt.pluginId; },
        },
        store: {
          get: (key) => {
            if (typeof key !== "string") throw argError("store.get needs a string key");
            return hostCall("store.get", { key }, rt);
          },
          set: (key, value) => {
            if (typeof key !== "string") throw argError("store.set needs a string key");
            let safe;
            try { safe = copyJson(value); } catch (error) { throw argError("store.set value must be JSON data"); }
            return hostCall("store.set", { key, value: safe }, rt);
          },
          delete: (key) => {
            if (typeof key !== "string") throw argError("store.delete needs a string key");
            return hostCall("store.delete", { key }, rt);
          },
          keys: () => hostCall("store.keys", {}, rt),
          onDidChange: (listener) => {
            if (typeof listener !== "function") throw argError("store.onDidChange needs a function");
            rt.storeListeners.push(listener);
            return Object.freeze({
              dispose: () => {
                const index = rt.storeListeners.indexOf(listener);
                if (index !== -1) rt.storeListeners.splice(index, 1);
              },
            });
          },
        },
        command: {
          register: (spec) => hostCall("command.register", spec, rt),
          list: () => hostCall("command.list", {}, rt),
        },
        prompt: {
          fill: (args) => hostCall("prompt.fill", args, rt),
          suggest: (args) => hostCall("prompt.suggest", args, rt),
          read: () => hostCall("prompt.read", {}, rt),
        },
        model: {
          complete: (request) => hostCall("model.complete", request, rt),
        },
        agent: {
          list: () => hostCall("agent.list", {}, rt),
          spawn: (spec) => hostCall("agent.spawn", spec, rt),
        },
        mcp: {
          call: (server, tool, args) => hostCall("mcp.call", { server, tool, args }, rt),
        },
        clock: {
          now: () => Date.now(),
          after: () => {
            throw codedError("EXTENSION_EVENT_UNSUPPORTED", "ctx.clock.after is not available in this host yet.");
          },
          every: () => {
            throw codedError("EXTENSION_EVENT_UNSUPPORTED", "ctx.clock.every is not available in this host yet.");
          },
        },
        ui: {
          open: (options) => {
            if (!options || typeof options.id !== "string" || !options.id.trim()) {
              throw argError("ui.open needs a pane id");
            }
            rt.effects.push({
              type: "ui.open",
              id: options.id,
              title: typeof options.title === "string" && options.title.trim() ? options.title : options.id,
              ...(options.focus === true ? { focus: true } : {}),
            });
            return Promise.resolve();
          },
          close: (id) => {
            if (typeof id !== "string" || !id.trim()) throw argError("ui.close needs a pane id");
            rt.effects.push({ type: "ui.close", id });
            return Promise.resolve();
          },
          invalidate: () => {
            rt.effects.push({ type: "ui.invalidate" });
            return Promise.resolve();
          },
          toast: (text, opts) => {
            rt.effects.push({
              type: "ui.toast",
              text: String(text === undefined ? "" : text).slice(0, MAX_TEXT),
              ...(opts && typeof opts === "object" && typeof opts.tone === "string"
                ? { tone: opts.tone }
                : {}),
            });
            return Promise.resolve();
          },
        },
      };
    }

    function hookFor(target) {
      if (target.site === "above-prompt") {
        return runtime.hooks.find((entry) => entry.kind === "render" && entry.site === "above-prompt");
      }
      if (target.site === "above-prompt-list") {
        return runtime.hooks.find((entry) => entry.kind === "render" && entry.site === "above-prompt-list");
      }
      if (target.site === "pane") {
        return runtime.hooks.find((entry) => entry.kind === "render" && entry.site === "pane" && (entry.id === target.id || entry.id === undefined));
      }
      return undefined;
    }

    function installModule(exportsObject) {
      if (exportsObject && exportsObject.state && exportsObject.state.spec) {
        const spec = exportsObject.state.spec;
        for (const key of Object.keys(spec)) {
          const definition = spec[key];
          if (definition && typeof definition === "object" && Object.prototype.hasOwnProperty.call(definition, "default") && !runtime.state.has(key)) {
            runtime.state.set(key, copyJson(definition.default));
          }
        }
      }
      if (!exportsObject || typeof exportsObject.register !== "function") {
        throw codedError("HOOK_MODULE_EXPORT_INVALID", "register.tsx must export a register(on) function.");
      }
      runtime.hooks = [];
      runtime.observeHooks = [];
      runtime.collecting = true;
      try {
        exportsObject.register(makeOn());
      } finally {
        runtime.collecting = false;
      }
      return {
        hooks: [
          ...runtime.hooks.map((entry) => ({
            kind: "render",
            site: entry.site,
            ...(entry.id === undefined ? {} : { id: entry.id }),
            label: entry.label,
          })),
          ...runtime.observeHooks.map((entry) => ({
            kind: "observe",
            event: entry.event,
            ...(Object.keys(entry.matcher).length > 0 ? { matcher: entry.matcher } : {}),
            label: entry.label,
          })),
        ],
        logs: runtime.logs.splice(0),
      };
    }

    function eventMatches(hook, event, match) {
      if (hook.event !== event) return false;
      const actual = match || {};
      for (const key of Object.keys(hook.matcher || {})) {
        let wanted = hook.matcher[key];
        let value = actual[key];
        if (event === "command.run" && key === "command") {
          wanted = String(wanted).slice(String(wanted).lastIndexOf(":") + 1).toLowerCase();
          value = value === undefined ? undefined : String(value).slice(String(value).lastIndexOf(":") + 1).toLowerCase();
        }
        if (value !== wanted) return false;
      }
      return true;
    }

    function matchOf(event, payload) {
      if (event === "tool.call" || event === "tool.result") {
        const match = {};
        if (typeof payload.toolName === "string") match.tool = payload.toolName;
        if (typeof payload.server === "string") match.server = payload.server;
        return match;
      }
      if (event === "ui.close") {
        return typeof payload.id === "string" ? { id: payload.id } : {};
      }
      if (event === "command.run") {
        return typeof payload.command === "string" ? { command: payload.command } : {};
      }
      return {};
    }

    async function observeEvent(event, payload) {
      runtime.effects = [];
      runtime.logs = [];
      const match = matchOf(event, payload || {});
      const hooks = runtime.observeHooks.filter((hook) => eventMatches(hook, event, match));
      const results = [];
      const failures = [];
      for (const hook of hooks) {
        try {
          const result = await Promise.resolve(hook.run(makeCtx(runtime), payload || {}));
          results.push(result === undefined ? null : copyJson(result));
        } catch (error) {
          failures.push(describeError(error));
        }
      }
      return {
        results,
        failures,
        effects: runtime.effects.splice(0),
        logs: runtime.logs.splice(0),
      };
    }

    async function renderBatch(targets) {
      runtime.callbacks = new Map();
      runtime.nextHandle = 1;
      runtime.effects = [];
      runtime.logs = [];
      const results = [];
      for (const target of targets) {
        const hook = hookFor(target);
        if (!hook) { results.push({ matched: false }); continue; }
        try {
          const ctx = makeCtx(runtime);
          let nextRows;
          let calledNext = false;
          const next = (nextEvent) => {
            calledNext = true;
            if (nextEvent && nextEvent.props && Array.isArray(nextEvent.props.rows)) {
              nextRows = nextEvent.props.rows;
            } else if (target.rows) {
              nextRows = target.rows;
            }
            return { type: "__extensionNextRows", rows: nextRows };
          };
          const event =
            target.site === "above-prompt"
              ? { site: "above-prompt", props: {} }
              : target.site === "above-prompt-list"
                ? { site: "above-prompt-list", props: { rows: target.rows || [] } }
                : { site: "pane", id: target.id };
          const tree = await Promise.resolve(hook.run(ctx, event, next));
          if (
            target.site === "above-prompt-list" &&
            tree &&
            typeof tree === "object" &&
            tree.type === "__extensionNextRows"
          ) {
            results.push({
              matched: true,
              rows: Array.isArray(tree.rows) ? tree.rows : [],
              passedNext: calledNext,
            });
          } else if (target.site === "above-prompt-list" && calledNext && tree === undefined) {
            results.push({ matched: true, rows: nextRows || [], passedNext: true });
          } else {
            results.push({
              matched: true,
              tree: normalizeTree(tree),
              ...(target.site === "above-prompt-list" && !calledNext ? { shadowed: true } : {}),
            });
          }
        } catch (error) {
          results.push({ matched: true, error: describeError(error) });
        }
      }
      return {
        results,
        effects: runtime.effects.splice(0),
        logs: runtime.logs.splice(0),
      };
    }

    async function press(payload) {
      runtime.effects = [];
      runtime.logs = [];
      const callback = runtime.callbacks.get(payload.handle);
      if (typeof callback !== "function") {
        throw codedError("EXTENSION_HANDLE_UNKNOWN", "The extension action is no longer available.");
      }
      const result = payload.value === undefined ? callback() : callback(payload.value);
      await Promise.resolve(result);
      return {
        effects: runtime.effects.splice(0),
        logs: runtime.logs.splice(0),
      };
    }

    async function storeChange(change) {
      runtime.effects = [];
      runtime.logs = [];
      const failures = [];
      for (const listener of runtime.storeListeners.slice()) {
        try {
          await Promise.resolve(listener(change));
        } catch (error) {
          failures.push(describeError(error));
        }
      }
      return {
        failures,
        effects: runtime.effects.splice(0),
        logs: runtime.logs.splice(0),
      };
    }

    function describeError(error) {
      if (error && typeof error === "object") {
        return {
          code: typeof error.code === "string" ? error.code : "EXTENSION_RUNTIME_ERROR",
          message: String(error.message === undefined ? error : error.message).slice(0, MAX_TEXT),
          name: typeof error.name === "string" ? error.name : "Error",
        };
      }
      return { code: "EXTENSION_RUNTIME_ERROR", message: String(error).slice(0, MAX_TEXT), name: "Error" };
    }

    function sdkRoot() {
      return Object.freeze({
        defineState,
        ELEMENT_NAMES: Object.freeze(ELEMENTS.slice()),
        TREE_LIMITS,
        ICON_NAMES: Object.freeze(ICON_NAMES.slice()),
        Icon,
      });
    }

    function sdkRequire(specifier) {
      if (specifier === "@minimax/mcode-plugin-extension") return sdkRoot();
      if (specifier === "@minimax/mcode-plugin-extension/ui") return Object.freeze(Object.assign({}, ui));
      if (specifier === "@minimax/mcode-plugin-extension/jsx-runtime" || specifier === "@minimax/mcode-plugin-extension/jsx-dev-runtime") {
        return Object.freeze({ jsx, jsxs: jsx, Fragment });
      }
      if (specifier === "@minimax/mcode-plugin-extension/testing" && runtime.mode === "test") {
        return testingApi;
      }
      throw codedError("EXTENSION_IMPORT_FORBIDDEN", "Unsupported extension import: " + String(specifier));
    }

    function deepEqual(left, right) {
      if (Object.is(left, right)) return true;
      if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) return false;
      if (Array.isArray(left) !== Array.isArray(right)) return false;
      const leftKeys = Object.keys(left).filter((key) => left[key] !== undefined);
      const rightKeys = Object.keys(right).filter((key) => right[key] !== undefined);
      if (leftKeys.length !== rightKeys.length) return false;
      return leftKeys.every((key) => Object.prototype.hasOwnProperty.call(right, key) && deepEqual(left[key], right[key]));
    }

    function show(value) {
      if (typeof value === "string") return JSON.stringify(value);
      try { return JSON.stringify(value); } catch (_) { return String(value); }
    }

    function expect(actual) {
      const build = (negate) => {
        const check = (pass, description) => {
          if (pass === negate) {
            throw new Error("expected " + show(actual) + " " + (negate ? "not " : "") + description);
          }
        };
        return {
          toBe: (expected) => check(Object.is(actual, expected), "to be " + show(expected)),
          toEqual: (expected) => check(deepEqual(actual, expected), "to equal " + show(expected)),
          toBeTruthy: () => check(Boolean(actual), "to be truthy"),
          toBeDefined: () => check(actual !== undefined, "to be defined"),
          toContain: (expected) => check(
            typeof actual === "string"
              ? actual.indexOf(expected) !== -1
              : Array.isArray(actual) && actual.some((item) => deepEqual(item, expected)),
            "to contain " + show(expected),
          ),
          toMatch: (expected) => check(
            typeof actual === "string" && (typeof expected === "string" ? actual.indexOf(expected) !== -1 : new RegExp(expected).test(actual)),
            "to match " + show(expected),
          ),
        };
      };
      return Object.assign({}, build(false), { not: build(true) });
    }

    function ownTexts(node) {
      const texts = [];
      for (const prop of ["label", "text", "source"]) {
        if (typeof node.props[prop] === "string") texts.push(node.props[prop]);
      }
      if (Array.isArray(node.children) && node.children.length > 0 && node.children.every((child) => typeof child === "string")) {
        texts.push(node.children.join(""));
      }
      return texts;
    }

    function matchesNode(node, query) {
      if (!query) return true;
      if (query.type !== undefined && node.type !== query.type) return false;
      if (query.key !== undefined && node.key !== query.key) return false;
      if (query.label !== undefined && node.props.label !== query.label) return false;
      if (query.text !== undefined) {
        const match = ownTexts(node).some((text) => typeof query.text === "string" ? text === query.text : new RegExp(query.text).test(text));
        if (!match) return false;
      }
      return true;
    }

    function findNodes(tree, query, found, path) {
      found = found || [];
      path = path || [];
      if (!tree) return found;
      if (Array.isArray(tree)) {
        tree.forEach((child, index) => findNodes(child, query, found, path.concat(index)));
        return found;
      }
      if (typeof tree !== "object") return found;
      if (matchesNode(tree, query)) found.push({ node: tree, path });
      if (Array.isArray(tree.children)) {
        tree.children.forEach((child, index) => findNodes(child, query, found, path.concat(index)));
      }
      return found;
    }

    function testHostCall(rt, method, args) {
      const input = args && typeof args === "object" ? args : {};
      switch (method) {
        case "session.usage": {
          return rt.testUsage || {
            startedAt: 0,
            context: { window: 0 },
            rateLimits: [],
          };
        }
        case "command.register": {
          if (!input || typeof input !== "object") throw argError("command.register takes an object");
          if (typeof input.name !== "string" || !COMMAND_NAME.test(input.name)) {
            throw codedError("EXTENSION_COMMAND_NAME_INVALID", "command name must match " + COMMAND_NAME.source);
          }
          if (typeof input.description !== "string" || input.description.length < 1 || input.description.length > 200) {
            throw argError("command.register description must be 1-200 characters");
          }
          if (input.argumentHint !== undefined && (typeof input.argumentHint !== "string" || input.argumentHint.length < 1 || input.argumentHint.length > 64)) {
            throw argError("command.register argumentHint must be 1-64 characters");
          }
          const key = input.name.slice(input.name.lastIndexOf(":") + 1).toLowerCase();
          if (RESERVED_COMMANDS.has(key)) {
            throw codedError("EXTENSION_COMMAND_NAME_INVALID", "command name \"" + input.name + "\" is reserved");
          }
          const held = rt.commands.get(key);
          if (held) {
            if (held.name === input.name && held.description === input.description && held.argumentHint === input.argumentHint) {
              return { command: input.name };
            }
            throw codedError("COMMAND_NAME_TAKEN", "command name \"" + input.name + "\" is already taken");
          }
          if (rt.commands.size >= COMMAND_LIMIT_PER_SESSION) {
            throw codedError("COMMAND_LIMIT_REACHED", "the session already holds " + COMMAND_LIMIT_PER_SESSION + " plugin commands");
          }
          if (rt.registerCalls >= COMMAND_REGISTER_CALLS) {
            throw codedError("COMMAND_LIMIT_REACHED", "at most " + COMMAND_REGISTER_CALLS + " command.register calls per activation");
          }
          rt.registerCalls += 1;
          rt.commands.set(key, {
            pluginId: rt.pluginId,
            name: input.name,
            description: input.description,
            ...(input.argumentHint === undefined ? {} : { argumentHint: input.argumentHint }),
          });
          return { command: input.name };
        }
        case "command.list":
          return Array.from(rt.commands.values()).map((entry) => Object.assign({}, entry));
        case "store.get":
          return rt.storeData.get(input.key);
        case "store.set": {
          const previous = rt.storeData.get(input.key);
          rt.storeData.set(input.key, copyJson(input.value));
          const change = { key: input.key, value: copyJson(input.value) };
          rt.pendingStoreChanges = (rt.pendingStoreChanges || []);
          rt.pendingStoreChanges.push(change);
          void previous;
          return null;
        }
        case "store.delete": {
          const existed = rt.storeData.delete(input.key);
          if (existed) {
            rt.pendingStoreChanges = (rt.pendingStoreChanges || []);
            rt.pendingStoreChanges.push({ key: input.key, value: undefined });
          }
          return null;
        }
        case "store.keys":
          return Array.from(rt.storeData.keys());
        case "prompt.fill": {
          const text = input && typeof input.text === "string" ? input.text : "";
          const mode = input && input.mode === "append" ? "append" : "replace";
          const composer = rt.testComposer;
          rt.effects.push({ type: "prompt.fill", text, mode });
          if (!composer) return { written: false, reason: "no-composer" };
          const draft = typeof composer.draft === "string" ? composer.draft : "";
          if (mode === "replace" && draft.length > 0) return { written: false, reason: "draft" };
          const next = mode === "append" ? draft + text : text;
          if (typeof composer.write === "function") composer.write(next);
          else composer.draft = next;
          return { written: true };
        }
        case "prompt.suggest": {
          const text = input && typeof input.text === "string" ? input.text : "";
          const composer = rt.testComposer;
          if (!composer) return { isShown: false, reason: "no-composer" };
          if (typeof composer.suggest !== "function") return { isShown: false, reason: "no-composer" };
          return composer.suggest(text);
        }
        case "prompt.read": {
          const composer = rt.testComposer;
          if (!composer) throw codedError("PROMPT_READ_UNAVAILABLE", "no composer is attached");
          return { text: typeof composer.draft === "string" ? composer.draft : "" };
        }
        case "model.complete": {
          if (typeof rt.testModel !== "function") {
            return { isAnswered: false, reason: "model-unavailable" };
          }
          return rt.testModel(input);
        }
        case "mcp.call": {
          if (typeof rt.testMcp !== "function") {
            throw codedError("ARGUMENT_INVALID", "No MCP servers are bound to this extension activation.");
          }
          return rt.testMcp(input.server, input.tool, input.args);
        }
        case "agent.list": {
          if (rt.testAgent && typeof rt.testAgent.list === "function") return rt.testAgent.list();
          return [];
        }
        case "agent.spawn": {
          if (rt.testAgent && typeof rt.testAgent.spawn === "function") return rt.testAgent.spawn(input);
          throw codedError("AGENT_START_FAILED", "Spawning an extension agent is not available in this host.");
        }
        default:
          throw codedError("EXTENSION_EVENT_UNSUPPORTED", "Unsupported test host call: " + String(method));
      }
    }

    async function flushTestStoreChanges(rt) {
      const changes = rt.pendingStoreChanges || [];
      rt.pendingStoreChanges = [];
      for (const change of changes) {
        for (const listener of rt.storeListeners.slice()) {
          await Promise.resolve(listener(change));
        }
      }
    }

    async function createSite(spec) {
      if (!spec || typeof spec !== "object") throw new TypeError("mount needs a spec object");
      if (typeof spec.register !== "function") throw new TypeError("mount needs { register }");
      const siteName = spec.site || spec.slot || "above-prompt";
      const siteId = spec.id;
      const siteRuntime = createRuntimeState({
        pluginId: runtime.pluginId,
        sessionId: "test-session",
        sourceDir: "/test/workspace",
        version: "0.0.0",
        collecting: true,
        model: spec.modelName || "test-model",
      });
      siteRuntime.testing = (method, args) => testHostCall(siteRuntime, method, args);
      siteRuntime.testMcp = typeof spec.mcp === "function" ? spec.mcp : undefined;
      siteRuntime.testModel = typeof spec.model === "function" ? spec.model : undefined;
      siteRuntime.testComposer = spec.composer;
      siteRuntime.testUsage = spec.usage;
      siteRuntime.testAgent = spec.agent;
      if (spec.state && typeof spec.state === "object") {
        for (const key of Object.keys(spec.state)) {
          siteRuntime.state.set(key, copyJson(spec.state[key]));
        }
      }
      const previous = runtime;
      runtime = siteRuntime;
      try {
        spec.register(makeOn());
        for (const extra of Array.isArray(spec.mods) ? spec.mods : []) {
          if (typeof extra === "function") extra(makeOn());
        }
        runtime.collecting = false;
      } catch (error) {
        runtime.collecting = false;
        runtime = previous;
        throw error;
      }
      const site = {
        rt: siteRuntime,
        site: siteName,
        id: siteId,
        props: spec.props,
        tree: null,
        unmounted: false,
      };
      sites.add(site);
      runtime = previous;
      await renderSite(site);
      return wrapSite(site);
    }

    function findSiteHook(site) {
      if (site.site === "above-prompt") return site.rt.hooks.find((entry) => entry.kind === "render" && entry.site === "above-prompt");
      if (site.site === "above-prompt-list") return site.rt.hooks.find((entry) => entry.kind === "render" && entry.site === "above-prompt-list");
      if (site.site === "pane") return site.rt.hooks.find((entry) => entry.kind === "render" && entry.site === "pane" && (entry.id === site.id || entry.id === undefined));
      return undefined;
    }

    async function renderSite(site) {
      const previous = runtime;
      runtime = site.rt;
      try {
        runtime.callbacks = new Map();
        runtime.nextHandle = 1;
        const hook = findSiteHook(site);
        if (!hook) { site.tree = null; return; }
        let nextCalled = false;
        const next = (event) => {
          nextCalled = true;
          if (site.site === "above-prompt-list") {
            const rows = event && event.props && Array.isArray(event.props.rows)
              ? event.props.rows
              : (site.props && Array.isArray(site.props.rows) ? site.props.rows : []);
            return { type: "__extensionNextRows", rows };
          }
          return undefined;
        };
        const baseEvent =
          site.site === "above-prompt"
            ? { site: "above-prompt", props: {} }
            : site.site === "above-prompt-list"
              ? { site: "above-prompt-list", props: site.props || { rows: [] } }
              : { site: "pane", id: site.id };
        const result = await Promise.resolve(hook.run(makeCtx(site.rt), baseEvent, next));
        if (site.site === "above-prompt-list" && result && typeof result === "object" && result.type === "__extensionNextRows") {
          site.tree = { type: "Box", props: { direction: "column", gap: "s" }, children: [] };
          site.lastRows = result.rows || [];
          site.passedNext = nextCalled;
        } else {
          site.tree = normalizeTree(result);
          if (site.site === "above-prompt-list" && !nextCalled) site.shadowed = true;
        }
      } finally {
        runtime = previous;
      }
    }

    function wrapSite(site) {
      return {
        tree: () => site.tree,
        state: () => {
          const out = {};
          for (const [key, value] of site.rt.state) out[key] = copyJson(value);
          return out;
        },
        get diagnostics() { return []; },
        get effects() { return site.rt.effects.slice(); },
        advance: async () => {
          await flushTestStoreChanges(site.rt);
          await renderSite(site);
        },
        __site: site,
      };
    }

    function unwrapSite(value) {
      const site = value && value.__site ? value.__site : value;
      if (!site || !sites.has(site)) throw new Error("Unknown mounted site");
      return site;
    }

    function findInSite(siteValue, query) {
      const site = unwrapSite(siteValue);
      return findNodes(site.tree, query || {}, [], []);
    }

    async function pressInSite(siteValue, target, value) {
      const site = unwrapSite(siteValue);
      const query = target && target.node ? null : { ...(target || {}) };
      const found = target && target.node ? { node: target.node } : findInSite(siteValue, query)[0];
      if (!found) throw new Error("No element matches " + JSON.stringify(target || {}));
      const node = found.node;
      const props = node.props || {};
      const handleFor = (prop) => {
        const handle = props[prop];
        if (!handle || typeof handle !== "object" || typeof handle.handle !== "number") {
          throw new Error("<" + node.type + "> has no " + prop + " callback");
        }
        return handle.handle;
      };
      const gestures = [];
      if (node.type === "Button") {
        gestures.push({ handle: handleFor("onPress"), value: undefined });
      } else if (node.type === "Switch") {
        gestures.push({ handle: handleFor("onChange"), value: value === undefined ? !(props.checked === true) : value });
      } else if (node.type === "Select") {
        if (value === undefined) throw new Error("press(<Select>) needs an option value");
        gestures.push({ handle: handleFor("onSelect"), value });
      } else if (node.type === "Input") {
        const sent = value === undefined ? (typeof props.value === "string" ? props.value : "") : value;
        if (props.onSubmit && typeof props.onSubmit.handle === "number") {
          if (props.onInput && typeof props.onInput.handle === "number" && value !== undefined && value !== props.value) {
            gestures.push({ handle: props.onInput.handle, value: sent });
          }
          gestures.push({ handle: props.onSubmit.handle, value: sent });
        } else if (props.onInput && typeof props.onInput.handle === "number") {
          gestures.push({ handle: props.onInput.handle, value: sent });
        } else {
          throw new Error("<Input> has no onInput or onSubmit callback");
        }
      } else {
        throw new Error("<" + node.type + "> cannot be pressed");
      }
      const previous = runtime;
      runtime = site.rt;
      try {
        for (const gesture of gestures) {
          const callback = runtime.callbacks.get(gesture.handle);
          if (typeof callback !== "function") throw new Error("Callback handle is no longer bound");
          const result = gesture.value === undefined ? callback() : callback(gesture.value);
          await Promise.resolve(result);
        }
        await flushTestStoreChanges(site.rt);
      } finally {
        runtime = previous;
      }
      await renderSite(site);
    }

    async function runCommandInSite(siteValue, name, args) {
      const site = unwrapSite(siteValue);
      const previous = runtime;
      runtime = site.rt;
      try {
        const key = String(name).slice(String(name).lastIndexOf(":") + 1).toLowerCase();
        const held = site.rt.commands.get(key);
        if (!held) throw codedError("COMMAND_UNKNOWN", "no plugin registered /" + String(name));
        if (typeof args === "string" && args.trim().length > COMMAND_ARGS_MAX) {
          throw codedError("COMMAND_ARGS_TOO_LARGE", "/" + held.name + " takes at most " + COMMAND_ARGS_MAX + " characters of arguments");
        }
        const payload = { sessionId: site.rt.sessionId, command: held.name, args: typeof args === "string" ? args.trim() : "" };
        const hooks = site.rt.observeHooks.filter((hook) => eventMatches(hook, "command.run", { command: held.name }));
        if (hooks.length === 0) {
          throw codedError("COMMAND_UNHANDLED", "/" + held.name + " was not answered");
        }
        let answer;
        for (const hook of hooks) {
          const result = await Promise.resolve(hook.run(makeCtx(site.rt), payload));
          if (result && typeof result === "object" && typeof result.text === "string") {
            answer = { text: result.text.slice(0, COMMAND_TEXT_MAX) };
            break;
          }
        }
        return answer || {};
      } finally {
        runtime = previous;
      }
    }

    const testingApi = Object.freeze({
      test: (name, fn) => {
        if (typeof name !== "string" || typeof fn !== "function") {
          throw new TypeError("test(name, fn) needs a name and a function");
        }
        tests.push({ name, fn });
      },
      expect,
      mount: async (spec) => createSite(spec),
      find: (site, query) => findInSite(site, query)[0],
      findAll: (site, query) => findInSite(site, query),
      press: pressInSite,
      waitFor: async (assertion) => {
        let lastError;
        for (let attempt = 0; attempt < 5; attempt += 1) {
          try { return await assertion(); } catch (error) { lastError = error; }
          await Promise.resolve();
        }
        throw lastError;
      },
      unmount: async (site) => {
        const inner = unwrapSite(site);
        inner.unmounted = true;
        sites.delete(inner);
      },
      unmountAll: async () => {
        for (const site of sites) site.unmounted = true;
        sites = new Set();
      },
      listCommands: async (site) => {
        const inner = unwrapSite(site);
        return Array.from(inner.rt.commands.values()).map((entry) => Object.assign({}, entry));
      },
      runCommand: (site, name, args) => runCommandInSite(site, name, args),
      completeAgent: async (siteValue, completion) => {
        const site = unwrapSite(siteValue);
        const payload = {
          sessionId: site.rt.sessionId,
          turnId: completion.agentId,
          agentId: completion.agentId,
          status: completion.reason === "error" ? "error" : completion.reason === "aborted" ? "aborted" : "completed",
          durationMs: 0,
          answer: completion.answer,
          reason: completion.reason || "answer",
        };
        const previous = runtime;
        runtime = site.rt;
        try {
          await observeEvent("turn.complete", payload);
        } finally {
          runtime = previous;
        }
        await renderSite(site);
      },
    });

    async function runTest(index) {
      const entry = tests[index];
      if (!entry) return { status: "failed", error: { code: "EXTENSION_TEST_UNKNOWN", message: "Unknown test index" } };
      const started = Date.now();
      try {
        await Promise.resolve(entry.fn());
        return { status: "passed", durationMs: Date.now() - started };
      } catch (error) {
        return { status: "failed", durationMs: Date.now() - started, error: describeError(error) };
      } finally {
        try { await testingApi.unmountAll(); } catch (_) {}
      }
    }

    function dispatch(request) {
      switch (request.action) {
        case "render-batch": return renderBatch(request.targets || []);
        case "press": return press(request);
        case "observe": return observeEvent(request.event, request.payload || {});
        case "store-change": return storeChange(request.change || {});
        case "test-list": return { names: tests.map((entry) => entry.name) };
        case "test-run": return runTest(request.index);
        default: throw codedError("ARGUMENT_INVALID", "Unknown extension worker action: " + String(request.action));
      }
    }

    function run(json) {
      runToken += 1;
      const token = runToken;
      globalThis.__mcodeOutput = undefined;
      let result;
      try {
        result = dispatch(JSON.parse(json));
      } catch (error) {
        globalThis.__mcodeOutput = JSON.stringify({ token, ok: false, error: describeError(error) });
        return;
      }
      if (result && typeof result.then === "function") {
        Promise.resolve(result).then(
          (value) => { if (token === runToken) globalThis.__mcodeOutput = JSON.stringify({ token, ok: true, value }); },
          (error) => { if (token === runToken) globalThis.__mcodeOutput = JSON.stringify({ token, ok: false, error: describeError(error) }); },
        );
        return;
      }
      globalThis.__mcodeOutput = JSON.stringify({ token, ok: true, value: result });
    }

    function configure(json) {
      const config = JSON.parse(json);
      runtime = createRuntimeState({
        pluginId: String(config.pluginId || ""),
        sessionId: String(config.sessionId || ""),
        sourceDir: String(config.sourceDir || ""),
        mode: config.mode === "test" ? "test" : "module",
        version: String(config.version || "0.0.0"),
      });
      failPendingHostCalls();
      tests = [];
      sites = new Set();
      return "ok";
    }

    globalThis.console = realmConsole;
    globalThis.h = h;
    globalThis.__mcode = {
      configure,
      install: installModule,
      require: sdkRequire,
      h,
      run,
      reply: (json) => hostReply(String(json)),
      drain: () => JSON.stringify(hostCallState.outbox.splice(0)),
    };
  }

  function createRealm(loadRequest) {
    const context = vm.createContext(Object.create(null), {
      name: "mcode-extension:" + loadRequest.pluginId,
      codeGeneration: { strings: false, wasm: false },
    });
    const preludeScript = new vm.Script("(" + realmPrelude.toString() + ")();", {
      filename: "mcode-extension:prelude",
    });
    preludeScript.runInContext(context, { timeout: 2_000 });
    const configureScript = new vm.Script(
      "__mcode.configure(" +
        JSON.stringify(
          JSON.stringify({
            pluginId: loadRequest.pluginId,
            sessionId: loadRequest.sessionId,
            sourceDir: loadRequest.sourceDir,
            mode: loadRequest.mode === "test" ? "test" : "module",
            version: loadRequest.version || "0.0.0",
          }),
        ) +
        ");",
      { filename: "mcode-extension:configure" },
    );
    configureScript.runInContext(context, { timeout: 1_000 });
    const code = String(loadRequest.code ?? "");
    const loadSource =
      '(function () { "use strict";\n' +
      "const module = { exports: {} };\n" +
      "const exports = module.exports;\n" +
      "const require = __mcode.require;\n" +
      "const h = __mcode.h;\n" +
      code +
      (loadRequest.mode === "test"
        ? '\n; return JSON.stringify({ hooks: [], logs: [] });\n'
        : "\n; return JSON.stringify(__mcode.install(module.exports));\n") +
      "})();";
    const loadScript = new vm.Script(loadSource, {
      filename: `${loadRequest.pluginId}@${loadRequest.digest || "preview"}`,
    });
    const raw = loadScript.runInContext(context, {
      timeout: Number(loadRequest.loadTimeoutMs) > 0 ? Number(loadRequest.loadTimeoutMs) : 2_000,
    });
    const installed = JSON.parse(String(raw));
    return {
      context,
      hooks: installed.hooks || [],
      logs: installed.logs || [],
      reply(json) {
        try {
          context.__mcode.reply(json);
        } catch {
          // The realm is gone.
        }
      },
      drain() {
        try {
          return String(context.__mcode.drain() || "");
        } catch {
          return "";
        }
      },
    };
  }

  function pickHostError(error) {
    if (error && typeof error === "object") {
      const rawCode = typeof error.code === "string" ? error.code : "EXTENSION_REGISTER_FAILED";
      const code = rawCode === "ERR_SCRIPT_EXECUTION_TIMEOUT" ? "EXTENSION_TIMEOUT" : rawCode;
      const message =
        error.message === undefined ? String(error) : String(error.message);
      return { code, message: message.slice(0, 2000) };
    }
    return { code: "EXTENSION_REGISTER_FAILED", message: String(error).slice(0, 2000) };
  }

  async function invoke(request) {
    if (!realm) {
      return { ok: false, error: { code: "EXTENSION_NOT_LOADED", message: "No extension module is loaded." } };
    }
    const context = realm.context;
    const input = JSON.stringify(request);
    const syncTimeout = Number(request.syncTimeoutMs) > 0 ? Number(request.syncTimeoutMs) : 1_000;
    const asyncTimeout = Number(request.asyncTimeoutMs) > 0 ? Number(request.asyncTimeoutMs) : 1_000;
    try {
      const script = new vm.Script("__mcode.run(" + JSON.stringify(input) + ");", {
        filename: "mcode-extension:invoke",
      });
      script.runInContext(context, { timeout: syncTimeout });
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        (String(error.code) === "ERR_SCRIPT_EXECUTION_TIMEOUT" ||
          /timed out/iu.test(String(error.message)))
      ) {
        return {
          ok: false,
          error: { code: "EXTENSION_TIMEOUT", message: `Extension code ran longer than ${syncTimeout} ms.` },
        };
      }
      return { ok: false, error: pickHostError(error) };
    }
    let deadline = Date.now() + asyncTimeout;
    for (;;) {
      if (pendingHostCallIds.size > 0) {
        // A host call can wait on the user (an MCP permission card or the
        // composer query broker). The supervisor owns that deadline; keep the
        // worker invocation alive while its request is still in flight.
        deadline = Math.max(deadline, Date.now() + asyncTimeout);
      }
      const drained = realm.drain();
      if (drained && drained !== "[]") {
        try {
          const calls = JSON.parse(drained);
          for (const call of calls) {
            if (typeof call.callId === "number") {
              pendingHostCallIds.add(call.callId);
            }
            write({
              op: "host-call",
              callId: call.callId,
              method: call.method,
              args: call.args,
            });
          }
        } catch {
          // A malformed host call is dropped; the caller times out.
        }
      }
      const output = context.__mcodeOutput;
      if (typeof output === "string") {
        context.__mcodeOutput = undefined;
        try {
          return JSON.parse(output);
        } catch (error) {
          return {
            ok: false,
            error: { code: "EXTENSION_RUNTIME_ERROR", message: "Extension returned an unserializable value." },
          };
        }
      }
      if (Date.now() >= deadline) {
        return {
          ok: false,
          error: { code: "EXTENSION_TIMEOUT", message: `Extension call did not settle within ${asyncTimeout} ms.` },
        };
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  async function handle(message) {
    if (message.op === "load") {
      pendingHostCallIds.clear();
      try {
        realm = createRealm(message);
        write({ id: message.id, ok: true, hooks: realm.hooks, logs: realm.logs });
      } catch (error) {
        realm = null;
        write({ id: message.id, ok: false, error: pickHostError(error) });
      }
      return;
    }
    if (message.op === "invoke") {
      const result = await invoke(message.request || {});
      write({ id: message.id, ...result });
      return;
    }
    write({ id: message.id, ok: false, error: { code: "ARGUMENT_INVALID", message: "Unknown worker op" } });
  }

  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    messageBuffer += chunk;
    for (;;) {
      const newline = messageBuffer.indexOf("\n");
      if (newline < 0) break;
      const line = messageBuffer.slice(0, newline);
      messageBuffer = messageBuffer.slice(newline + 1);
      if (!line.trim()) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch (_) {
        continue;
      }
      if (message && message.op === "host-reply") {
        if (typeof message.callId === "number") {
          pendingHostCallIds.delete(message.callId);
        }
        if (realm && typeof realm.reply === "function") {
          realm.reply(JSON.stringify(message));
        }
        continue;
      }
      queue = queue.then(
        () => handle(message).catch((error) => write({ id: message.id, ok: false, error: publicError(error) })),
        () => handle(message).catch((error) => write({ id: message.id, ok: false, error: publicError(error) })),
      );
    }
  });
  process.stdin.on("end", () => {
    queue.finally(() => process.exit(0));
  });
  process.stdin.resume();
}

export function extensionWorkerSource(): string {
  return `(${extensionWorkerMain.toString()})();`;
}
