// The page half of the Mini App bridge, served by the proxy.
//
// A Mini App page reaches its host through `window.mcode.miniapp.*`. The proxy
// injects this module as a script. The
// namespace's composer method is `message.append(text)`: it resolves on a
// confirmed append and rejects with the failure code.
//
// The page half knows no identity. It cannot name a session or a plugin: the
// host supplies both from the view it framed, so the most a page can ask for is
// "append this to whoever is hosting me".
//
// `postMessage` needs a target origin, and the page does not know the client's
// origin — so it posts to `*` and the *host* is what refuses a foreign sender.
// That direction is deliberate: the check belongs where the trusted side is, and
// the payload the page can reach is a bounded string that a person confirms.

import {
  WEBUI_MINIAPP_BRIDGE_APPEND_REPLY,
  WEBUI_MINIAPP_BRIDGE_APPEND_REQUEST,
  WEBUI_MINIAPP_COMPOSER_MAX_TEXT_LENGTH,
  webuiMiniAppBridgePath,
} from "../../shared/contracts/miniapp.js";
import {
  WEBUI_MINIAPP_AGENT_BOUNDS,
  WEBUI_MINIAPP_BRIDGE_AGENT_EVENT,
  WEBUI_MINIAPP_BRIDGE_AGENT_OBSERVE,
  WEBUI_MINIAPP_BRIDGE_AGENT_OBSERVE_END,
  WEBUI_MINIAPP_BRIDGE_AGENT_OBSERVE_EVENT,
  WEBUI_MINIAPP_BRIDGE_AGENT_REQUEST,
  WEBUI_MINIAPP_BRIDGE_AGENT_RESULT,
} from "../../shared/contracts/miniapp-agent.js";
import {
  WEBUI_MINIAPP_BRIDGE_TOOL_REQUEST,
  WEBUI_MINIAPP_BRIDGE_TOOL_RESULT,
  WEBUI_MINIAPP_TOOL_MAX_NAMES,
} from "../../shared/contracts/miniapp-tools.js";
import {
  WEBUI_MINIAPP_BRIDGE_WINDOW_REQUEST,
  WEBUI_MINIAPP_BRIDGE_WINDOW_STATE,
} from "../../shared/contracts/miniapp-window.js";
import {
  MINIAPP_DEPRECATIONS,
  MINIAPP_PAGE_CAPABILITIES,
  MINIAPP_PAGE_ERROR_CODES,
  MINIAPP_NODE_CAPABILITIES,
} from "@mavis/shared/miniapp-surface";
import {
  WEBUI_MINIAPP_BRIDGE_HOST_EVENT,
  WEBUI_MINIAPP_BRIDGE_HOST_REQUEST,
  WEBUI_MINIAPP_BRIDGE_HOST_RESULT,
} from "../../shared/contracts/miniapp-host.js";
import {
  WEBUI_MINIAPP_BRIDGE_FILES_EVENT,
  WEBUI_MINIAPP_BRIDGE_FILES_REQUEST,
  WEBUI_MINIAPP_BRIDGE_FILES_RESULT,
} from "../../shared/contracts/miniapp-files.js";
import {
  WEBUI_MINIAPP_BRIDGE_NOTIFICATION_EVENT,
  WEBUI_MINIAPP_BRIDGE_NOTIFICATION_REQUEST,
  WEBUI_MINIAPP_BRIDGE_NOTIFICATION_RESULT,
  WEBUI_MINIAPP_NOTIFICATION_BODY_MAX,
  WEBUI_MINIAPP_NOTIFICATION_ICON_MAX,
  WEBUI_MINIAPP_NOTIFICATION_TAG_MAX,
  WEBUI_MINIAPP_NOTIFICATION_TITLE_MAX,
} from "../../shared/contracts/miniapp-notifications.js";
import type { MiniAppPageBridge } from "./proxy.js";
import { miniAppRouteShim } from "./route-shim.js";

/**
 * The script the proxy serves at `WEBUI_MINIAPP_BRIDGE_PATH`.
 *
 * Generated rather than stored in a file: the proxy injects it into a document,
 * and a bundler that resolved it as a module would give it a module's scope
 * instead of the page's. Built per registration so the window handle carries the
 * surface's stable id, while the path the tag names and the body it serves
 * cannot disagree.
 */
function pageScript(windowId: string): string {
  return `(function () {
  "use strict";
  // The logical window id: stable for this Mini App surface across a page
  // reload or a remount, so the page can recognise its own lease. Desktop
  // exposes the same concept as its per-surface surfaceId.
  var WINDOW_ID = ${JSON.stringify(windowId)};
  var REQUEST = ${JSON.stringify(WEBUI_MINIAPP_BRIDGE_APPEND_REQUEST)};
  var REPLY = ${JSON.stringify(WEBUI_MINIAPP_BRIDGE_APPEND_REPLY)};
  var MAX_TEXT = ${WEBUI_MINIAPP_COMPOSER_MAX_TEXT_LENGTH};
  var sequence = 0;
  var pending = new Map();
  window.addEventListener("message", function (event) {
    if (event.source !== window.parent) return;
    var data = event.data;
    if (!data || typeof data !== "object" || data.type !== REPLY) return;
    if (typeof data.requestId !== "string") return;
    var settle = pending.get(data.requestId);
    if (!settle) return;
    pending.delete(data.requestId);
    settle(data.result);
  });
  function appendDraft(text) {
    return new Promise(function (resolve, reject) {
      if (typeof text !== "string") {
        reject(new Error("invalid_request"));
        return;
      }
      if (text.length > MAX_TEXT) {
        reject(new Error("text_too_large"));
        return;
      }
      sequence += 1;
      var requestId = "miniapp-" + Date.now().toString(36) + "-" + sequence;
      pending.set(requestId, function (result) {
        if (result && result.success === true) {
          resolve();
          return;
        }
        reject(new Error(result && result.code ? result.code : "result_unknown"));
      });
      window.parent.postMessage({ type: REQUEST, requestId: requestId, text: text }, "*");
    });
  }
  var PAGE_ERROR_CODES = ${JSON.stringify(MINIAPP_PAGE_ERROR_CODES)};
  var PAGE_CAPABILITIES = ${JSON.stringify(MINIAPP_PAGE_CAPABILITIES)};
  var ANY_CAPABILITIES = ${JSON.stringify(Array.from(new Set<string>([...MINIAPP_PAGE_CAPABILITIES, ...MINIAPP_NODE_CAPABILITIES])))};
  var DEPRECATIONS = ${JSON.stringify(MINIAPP_DEPRECATIONS)};
  var PAGE_CODE_BY_MESSAGE = {};
  for (var pageCodeKey in PAGE_ERROR_CODES) {
    if (Object.prototype.hasOwnProperty.call(PAGE_ERROR_CODES, pageCodeKey)) {
      PAGE_CODE_BY_MESSAGE[PAGE_ERROR_CODES[pageCodeKey]] = pageCodeKey;
    }
  }
  var warnedDeprecations = {};
  function deprecationWarning(id, prefix) {
    var entry = DEPRECATIONS[id];
    if (!entry) return "";
    var absolute = entry.absolute === true;
    var name = function (value) { return absolute ? value : prefix + value; };
    return "[" + id + "] " + name(entry.old) + " is deprecated and will be removed in a later MCode version; use " + name(entry.replacement) + " instead.";
  }
  function warnDeprecated(id, prefix) {
    if (warnedDeprecations[id]) return;
    warnedDeprecations[id] = true;
    var text = deprecationWarning(id, prefix);
    if (typeof console !== "undefined" && console && typeof console.warn === "function") {
      console.warn(text);
    }
  }
  function pageFailureFrom(error) {
    var message = error && typeof error.message === "string"
      ? error.message
      : typeof error === "string" && error
        ? error
        : "result_unknown";
    var failure = {
      code: Object.prototype.hasOwnProperty.call(PAGE_CODE_BY_MESSAGE, message)
        ? PAGE_CODE_BY_MESSAGE[message]
        : message.toUpperCase(),
      message: message
    };
    if (error && typeof error === "object") {
      if (typeof error.reason === "string") failure.reason = error.reason;
      if (typeof error.retryable === "boolean") failure.retryable = error.retryable;
    }
    return failure;
  }
  function legacyFailureFrom(path, error) {
    var message = error && typeof error.message === "string"
      ? error.message
      : typeof error === "string" && error
        ? error
        : "result_unknown";
    if (message === "permission_denied") message = "not_permitted";
    if (path[0] === "host" || path[0] === "files") {
      return { code: message, message: message };
    }
    return new Error(message);
  }
  function convertCallbackOptions(args, convertError) {
    for (var index = 0; index < args.length; index += 1) {
      var options = args[index];
      if (options && typeof options === "object" && typeof options.onError === "function") {
        var copy = [];
        for (var argIndex = 0; argIndex < args.length; argIndex += 1) copy.push(args[argIndex]);
        var copied = {};
        for (var key in options) {
          if (Object.prototype.hasOwnProperty.call(options, key)) copied[key] = options[key];
        }
        copied.onError = (function (listener, convert) {
          return function (failure) { return listener(convert(failure)); };
        })(options.onError, convertError);
        copy[index] = copied;
        return copy;
      }
    }
    return args;
  }
  function wrapPageApi(api, convert, warnId) {
    var wrap = function (value, path) {
      if (typeof value === "function") {
        var call = value;
        return function () {
          var args = Array.prototype.slice.call(arguments);
          if (warnId) warnDeprecated(warnId, "window.miniapp.");
          var convertedArgs = convertCallbackOptions(args, function (error) {
            return convert(path, error);
          });
          try {
            var result = call.apply(this, convertedArgs);
            if (result && typeof result.then === "function") {
              return result.then(undefined, function (error) {
                return Promise.reject(convert(path, error));
              });
            }
            return result;
          } catch (error) {
            throw convert(path, error);
          }
        };
      }
      if (!value || typeof value !== "object") return value;
      var copy = {};
      for (var key in value) {
        if (Object.prototype.hasOwnProperty.call(value, key)) copy[key] = wrap(value[key], path.concat([key]));
      }
      return copy;
    };
    return wrap(api, []);
  }
  function exposePageApi(api) {
    var current = wrapPageApi(api, function (_path, error) { return pageFailureFrom(error); });
    var legacyApi = {};
    for (var key in api) {
      if (Object.prototype.hasOwnProperty.call(api, key)) legacyApi[key] = api[key];
    }
    legacyApi.capabilities = {
      has: function (name) {
        if (typeof name !== "string") return false;
        // The legacy WebUI shell also keeps the old tools.* probe names alive.
        if (name === "tools.list" || name === "tools.request" || name === "tools.call") return true;
        return ANY_CAPABILITIES.indexOf(name) !== -1;
      }
    };
    var wrapLegacy = function (value, path) {
      if (typeof value === "function") {
        var call = value;
        return function () {
          warnDeprecated("MINIAPP-DEP-006", "window.miniapp.");
          var args = Array.prototype.slice.call(arguments);
          var convertedArgs = convertCallbackOptions(args, function (error) {
            return legacyFailureFrom(path, error);
          });
          try {
            var result = call.apply(this, convertedArgs);
            if (result && typeof result.then === "function") {
              return result.then(undefined, function (error) {
                return Promise.reject(legacyFailureFrom(path, error));
              });
            }
            return result;
          } catch (error) {
            throw legacyFailureFrom(path, error);
          }
        };
      }
      if (!value || typeof value !== "object") return value;
      var copy = {};
      for (var key in value) {
        if (Object.prototype.hasOwnProperty.call(value, key)) copy[key] = wrapLegacy(value[key], path.concat([key]));
      }
      return copy;
    };
    var legacy = wrapLegacy(legacyApi, []);
    window.miniapp = current;
    var existing = window.mcode && typeof window.mcode === "object" ? window.mcode : {};
    existing.miniapp = legacy;
    window.mcode = existing;
  }
  var mcode = { miniapp: {} };
  mcode.miniapp.capabilities = {
    has: function (name) {
      return typeof name === "string" && PAGE_CAPABILITIES.indexOf(name) !== -1;
    }
  };
  mcode.miniapp.message = {};
  mcode.miniapp.message.append = function (text) {
    warnDeprecated("MINIAPP-DEP-005", "window.miniapp.");
    return appendDraft(text);
  };
  // ---------------------------------------------------------------------
  // The agent block: window.mcode.miniapp.agent.
  //
  // Each call is one postMessage and the client that
  // framed the page answers it. Identity never travels from here — the page
  // names content and a correlation id, nothing else.
  //
  // cancel names a live request instead of dropping a promise: an abort signal
  // cannot cross postMessage, so the page asks the host to stop that request and
  // the answer is the request's own settlement.
  // ---------------------------------------------------------------------
  var AGENT_REQUEST = ${JSON.stringify(WEBUI_MINIAPP_BRIDGE_AGENT_REQUEST)};
  var AGENT_RESULT = ${JSON.stringify(WEBUI_MINIAPP_BRIDGE_AGENT_RESULT)};
  var AGENT_EVENT = ${JSON.stringify(WEBUI_MINIAPP_BRIDGE_AGENT_EVENT)};
  var agentPrefix = Math.random().toString(36).slice(2, 10);
  var agentSequence = 0;
  var agentPending = new Map();
  function agentSettle(requestId, result) {
    var entry = agentPending.get(requestId);
    if (!entry) return;
    agentPending.delete(requestId);
    if (result && result.ok === true) {
      entry.resolve(result.value);
      return;
    }
    var code = result && typeof result.code === "string" ? result.code : "result_unknown";
    var error = new Error(code);
    if (result && typeof result.reason === "string") error.reason = result.reason;
    entry.reject(error);
  }
  window.addEventListener("message", function (event) {
    if (event.source !== window.parent) return;
    var data = event.data;
    if (!data || typeof data !== "object") return;
    if (data.type === AGENT_RESULT) {
      if (typeof data.requestId === "string") agentSettle(data.requestId, data.result);
      return;
    }
    if (data.type === AGENT_EVENT) {
      if (typeof data.requestId !== "string") return;
      var entry = agentPending.get(data.requestId);
      if (!entry || typeof entry.onEvent !== "function") return;
      try {
        entry.onEvent(data.event);
      } catch (ignored) {
        // A page callback that throws must not end the turn or the stream.
      }
    }
  });
  function agentRequest(method, payload, options) {
    return new Promise(function (resolve, reject) {
      var onEvent = options && typeof options.onEvent === "function" ? options.onEvent : undefined;
      var requestId =
        payload && typeof payload.requestId === "string" && payload.requestId
          ? payload.requestId
          : agentPrefix + "-" + (++agentSequence);
      if (agentPending.has(requestId) || agentWatches.has(requestId)) {
        reject(new Error("busy"));
        return;
      }
      agentPending.set(requestId, { resolve: resolve, reject: reject, onEvent: onEvent });
      // Every field travels: a reply's own requestId is the permission ask it
      // answers, and stripping it would leave the host with nothing to decide.
      var body = {};
      if (payload && typeof payload === "object") {
        for (var key in payload) {
          if (Object.prototype.hasOwnProperty.call(payload, key)) body[key] = payload[key];
        }
      }
      try {
        window.parent.postMessage(
          {
            type: AGENT_REQUEST,
            requestId: requestId,
            method: method,
            payload: body,
            observe: onEvent !== undefined
          },
          "*"
        );
      } catch (error) {
        agentPending.delete(requestId);
        reject(new Error("result_unknown"));
      }
    });
  }
  // ---------------------------------------------------------------------
  // Watches: a page asks to be told about turns as they settle.
  //
  // A watch has no result, so it is not an agentRequest: OBSERVE opens it,
  // OBSERVE_EVENT carries each settled turn, OBSERVE_END closes it. The page's
  // promise settles at the end — with nothing on success, because there is nothing to
  // return, and with the runtime's code when the watch could not open.
  // ---------------------------------------------------------------------
  var AGENT_OBSERVE = ${JSON.stringify(WEBUI_MINIAPP_BRIDGE_AGENT_OBSERVE)};
  var AGENT_OBSERVE_EVENT = ${JSON.stringify(WEBUI_MINIAPP_BRIDGE_AGENT_OBSERVE_EVENT)};
  var AGENT_OBSERVE_END = ${JSON.stringify(WEBUI_MINIAPP_BRIDGE_AGENT_OBSERVE_END)};
  var agentWatches = new Map();
  var agentWatchSequence = 0;
  window.addEventListener("message", function (event) {
    if (event.source !== window.parent) return;
    var data = event.data;
    if (!data || typeof data !== "object") return;
    if (data.type === AGENT_OBSERVE_EVENT) {
      var watch = agentWatches.get(data.requestId);
      if (!watch) return;
      try {
        watch.onEvent(data.event);
      } catch (error) {
        // A page's own handler failing is the page's problem.
      }
      return;
    }
    if (data.type === AGENT_OBSERVE_END) {
      var ended = agentWatches.get(data.requestId);
      if (!ended) return;
      agentWatches.delete(data.requestId);
      if (data.ok === true) ended.resolve();
      else ended.reject(new Error(typeof data.code === "string" ? data.code : "result_unknown"));
    }
  });
  function listAgents() {
    return agentRequest("agents", {});
  }
  function listAgentSessions() {
    return agentRequest("sessions", {});
  }
  function getAgentSession(sessionId) {
    return agentRequest("session", sessionId === undefined ? {} : { sessionId: sessionId });
  }
  function observeAgent(input, options) {
    var request = input && typeof input === "object" ? input : {};
    var listener = options && typeof options.onEvent === "function" ? options.onEvent : null;
    if (!listener) return Promise.reject(new Error("invalid_request"));
    var all = request.all === true;
    if (!all && (typeof request.sessionId !== "string" || request.sessionId.length === 0)) {
      return Promise.reject(new Error("invalid_request"));
    }
    var requestId;
    if (request.requestId === undefined) {
      agentWatchSequence += 1;
      requestId = "watch-" + Date.now().toString(36) + "-" + agentWatchSequence;
    } else {
      if (
        typeof request.requestId !== "string" ||
        request.requestId.length === 0 ||
        request.requestId.length > ${WEBUI_MINIAPP_AGENT_BOUNDS.requestId} ||
        /[\u0000-\u001f\u007f]/.test(request.requestId)
      ) {
        return Promise.reject(new Error("invalid_request"));
      }
      requestId = request.requestId;
    }
    if (agentWatches.has(requestId) || agentPending.has(requestId))
      return Promise.reject(new Error("busy"));
    return new Promise(function (resolve, reject) {
      agentWatches.set(requestId, { onEvent: listener, resolve: resolve, reject: reject });
      var message = { type: AGENT_OBSERVE, requestId: requestId };
      if (all) message.all = true;
      else message.sessionId = request.sessionId;
      try {
        window.parent.postMessage(message, "*");
      } catch (error) {
        agentWatches.delete(requestId);
        reject(error);
      }
    });
  }
  mcode.miniapp.agent = {
    run: function (input, options) {
      return agentRequest("run", input, options);
    },
    answer: function (input, options) {
      return agentRequest("answer", input, options);
    },
    reply: function (input) {
      return agentRequest("reply", input);
    },
    open: function (sessionId) {
      return agentRequest("open", { sessionId: sessionId });
    },
    models: function () {
      return agentRequest("models", {});
    },
    list: function () {
      return listAgents();
    },
    agents: function () {
      warnDeprecated("MINIAPP-DEP-001", "window.miniapp.");
      return listAgents();
    },
    sessions: function () {
      warnDeprecated("MINIAPP-DEP-002", "window.miniapp.");
      return listAgentSessions();
    },
    session: function (sessionId) {
      warnDeprecated("MINIAPP-DEP-003", "window.miniapp.");
      return getAgentSession(sessionId);
    },
    create: function (input) {
      return agentRequest("create", input);
    },
    observe: function (input, options) {
      warnDeprecated("MINIAPP-DEP-004", "window.miniapp.");
      return observeAgent(input, options);
    },
    cancel: function (requestId) {
      if (typeof requestId !== "string") return;
      var watch = agentWatches.get(requestId);
      if (watch) {
        // Closing a watch is the page's own decision: its promise settles here, and the
        // host is told so it closes the stream behind it.
        agentWatches.delete(requestId);
        watch.resolve();
        try {
          window.parent.postMessage(
            { type: AGENT_OBSERVE_END, requestId: requestId, cancel: true },
            "*"
          );
        } catch (ignored) {
          // The document is going away; the stream dies with it.
        }
        return;
      }
      if (!agentPending.has(requestId)) return;
      try {
        window.parent.postMessage(
          { type: AGENT_REQUEST, requestId: requestId, method: "cancel", payload: {}, observe: false },
          "*"
        );
      } catch (ignored) {
        // The document is going away; there is nothing left to cancel.
      }
    }
  };
  // The current spelling of the conversation namespace. The legacy "agent"
  // namespace above stays because packages wrote against it; both reach the same
  // host channel and the same permission.
  mcode.miniapp.session = {
    list: function () {
      return listAgentSessions();
    },
    get: function (sessionId) {
      return getAgentSession(sessionId);
    },
    observe: function (input, options) {
      return observeAgent(input, options);
    }
  };
  // ---------------------------------------------------------------------
  // The tool block: window.mcode.miniapp.tools.
  //
  // A page asks which tools the Host may let it use, asks for approval of the rest,
  // and calls one. Identity never travels from here: the host knows which Mini App it
  // framed, and a page that could name another would be calling with someone else's
  // permissions. A request that cannot be one this host answers is refused before it
  // is sent, so a malformed call never reaches the client.
  // ---------------------------------------------------------------------
  var TOOL_REQUEST = ${JSON.stringify(WEBUI_MINIAPP_BRIDGE_TOOL_REQUEST)};
  var TOOL_RESULT = ${JSON.stringify(WEBUI_MINIAPP_BRIDGE_TOOL_RESULT)};
  var TOOL_MAX_NAMES = ${WEBUI_MINIAPP_TOOL_MAX_NAMES};
  var toolSequence = 0;
  var toolPending = new Map();
  window.addEventListener("message", function (event) {
    if (event.source !== window.parent) return;
    var data = event.data;
    if (!data || typeof data !== "object" || data.type !== TOOL_RESULT) return;
    if (typeof data.requestId !== "string") return;
    var settle = toolPending.get(data.requestId);
    if (!settle) return;
    toolPending.delete(data.requestId);
    settle(data.result);
  });
  function toolRequest(method, body) {
    return new Promise(function (resolve, reject) {
      toolSequence += 1;
      var requestId = "tool-" + Date.now().toString(36) + "-" + toolSequence;
      toolPending.set(requestId, function (result) {
        if (result && result.ok === true) {
          resolve(result.value);
          return;
        }
        reject(new Error(result && typeof result.code === "string" ? result.code : "result_unknown"));
      });
      var message = { type: TOOL_REQUEST, requestId: requestId, method: method };
      if (body && typeof body === "object") {
        for (var key in body) {
          if (Object.prototype.hasOwnProperty.call(body, key)) message[key] = body[key];
        }
      }
      window.parent.postMessage(message, "*");
    });
  }
  function rejectInvalid() {
    return Promise.reject(new Error("invalid_request"));
  }
  mcode.miniapp.tools = {
    list: function () {
      return toolRequest("list");
    },
    request: function (names) {
      if (!Array.isArray(names) || names.length === 0 || names.length > TOOL_MAX_NAMES) {
        return rejectInvalid();
      }
      for (var index = 0; index < names.length; index += 1) {
        if (typeof names[index] !== "string" || names[index].length === 0) return rejectInvalid();
      }
      return toolRequest("request", { names: names });
    },
    call: function (name, input) {
      if (typeof name !== "string" || name.length === 0) return rejectInvalid();
      return toolRequest("call", { name: name, arguments: input });
    }
  };
  // The current page-side tool surface: one approval-gated request, no listing
  // or call. The legacy "tools" namespace above keeps its broader old shape.
  mcode.miniapp.tool = {
    request: function (names) {
      return mcode.miniapp.tools.request(names);
    }
  };
  // ---------------------------------------------------------------------
  // The Host channel: window.miniapp.host.*
  //
  // UI preferences and navigation state come from the shell that framed the
  // page. Navigation observation requires host:navigation.read; opening a
  // destination requires a user gesture. Requests are correlated by id and
  // subscriptions carry a revision so a replayed or stale state is ignored.
  // ---------------------------------------------------------------------
  var HOST_REQUEST = ${JSON.stringify(WEBUI_MINIAPP_BRIDGE_HOST_REQUEST)};
  var HOST_RESULT = ${JSON.stringify(WEBUI_MINIAPP_BRIDGE_HOST_RESULT)};
  var HOST_EVENT = ${JSON.stringify(WEBUI_MINIAPP_BRIDGE_HOST_EVENT)};
  var hostEnded = false;
  var hostSequence = 0;
  var hostWriteSequence = 0;
  var hostPending = new Map();
  var hostSubscriptions = new Map();
  function hostSetTimer(handler, ms) {
    return typeof setTimeout === "function" ? setTimeout(handler, ms) : null;
  }
  function hostClearTimer(timer) {
    if (timer !== null && typeof clearTimeout === "function") clearTimeout(timer);
  }
  function hostRequestId(prefix) {
    hostSequence += 1;
    return prefix + "-" + Date.now().toString(36) + "-" + hostSequence;
  }
  function hostPost(message) {
    try {
      window.parent.postMessage(message, "*");
      return true;
    } catch (error) {
      return false;
    }
  }
  function hostSend(method, payload, timeoutMs) {
    return new Promise(function (resolve, reject) {
      if (hostEnded) {
        reject(new Error("host_unavailable"));
        return;
      }
      var requestId = hostRequestId("host");
      var timer = null;
      function settle(result) {
        if (!hostPending.has(requestId)) return;
        hostPending.delete(requestId);
        if (timer !== null) hostClearTimer(timer);
        if (result && result.success === true) resolve(result);
        else reject(new Error(result && typeof result.code === "string" ? result.code : "result_unknown"));
      }
      hostPending.set(requestId, settle);
      if (typeof timeoutMs === "number" && timeoutMs > 0) {
        timer = hostSetTimer(function () {
          if (!hostPending.has(requestId)) return;
          settle({ success: false, code: "result_unknown" });
        }, timeoutMs);
      }
      var message = { type: HOST_REQUEST, requestId: requestId, method: method };
      if (payload && typeof payload === "object") {
        for (var key in payload) {
          if (Object.prototype.hasOwnProperty.call(payload, key)) message[key] = payload[key];
        }
      }
      if (!hostPost(message)) settle({ success: false, code: "result_unknown" });
    });
  }
  function hostPostUnsubscribe(method, subscriptionId) {
    hostWriteSequence += 1;
    hostPost({
      type: HOST_REQUEST,
      requestId: "host-unsub-" + Date.now().toString(36) + "-" + hostWriteSequence,
      method: method,
      subscriptionId: subscriptionId
    });
  }
  function isHostUiState(value) {
    return !!value && typeof value === "object" &&
      (value.theme === "light" || value.theme === "dark") &&
      typeof value.language === "string" && value.language.length > 0;
  }
  function isHostNavigationState(value) {
    if (!value || typeof value !== "object") return false;
    if (typeof value.key !== "string" || value.key.length === 0 || value.key.length > 256) return false;
    if (["home", "conversation", "plugins", "schedule", "other"].indexOf(value.view) === -1) return false;
    return value.overlay === null || (!!value.overlay && typeof value.overlay === "object" && value.overlay.type === "settings");
  }
  function hostLogError(message, value) {
    if (typeof console !== "undefined" && console && typeof console.error === "function") {
      console.error(message, value);
    }
  }
  window.addEventListener("message", function (event) {
    if (event.source !== window.parent) return;
    var data = event.data;
    if (!data || typeof data !== "object") return;
    if (data.type === HOST_RESULT) {
      if (typeof data.requestId !== "string") return;
      var settle = hostPending.get(data.requestId);
      if (settle) settle(data.result);
      return;
    }
    if (data.type !== HOST_EVENT) return;
    if (typeof data.subscriptionId !== "string") return;
    var entry = hostSubscriptions.get(data.subscriptionId);
    if (!entry) return;
    if (data.error && typeof data.error === "object") {
      entry.terminate(typeof data.error.code === "string" ? data.error.code : "result_unknown");
      return;
    }
    if (!(typeof data.revision === "number" && data.revision >= 0 && Math.floor(data.revision) === data.revision)) {
      entry.terminate("result_unknown");
      return;
    }
    if (data.revision <= entry.revision) return;
    var state = data.state;
    var valid = entry.module === "ui" ? isHostUiState(state) : isHostNavigationState(state);
    if (!valid) {
      entry.terminate("result_unknown");
      return;
    }
    entry.revision = data.revision;
    entry.clearBaseline();
    try {
      entry.listener(state);
    } catch (error) {
      hostLogError("[miniapp] Host state listener threw", error);
    }
  });
  function hostSubscribe(module, validate, listener, options) {
    var invalid = typeof listener !== "function" ||
      (options !== undefined &&
        (!options || typeof options !== "object" ||
          (options.onError !== undefined && typeof options.onError !== "function")));
    var onError = options && typeof options.onError === "function" ? options.onError : undefined;
    if (invalid || hostEnded) {
      var immediate = invalid ? "invalid_request" : "host_unavailable";
      Promise.resolve().then(function () {
        try {
          if (onError) onError(new Error(immediate));
          else hostLogError("[miniapp] Host subscription ended:", immediate);
        } catch (error) {
          hostLogError("[miniapp] Host onError handler threw", error);
        }
      });
      return { dispose: function () {} };
    }
    var subscriptionId = hostRequestId("host-sub");
    var disposed = false;
    var registered = false;
    var revision = -1;
    var baselineTimer = null;
    var entry = {
      module: module,
      listener: listener,
      revision: -1,
      clearBaseline: function () {
        if (baselineTimer !== null) {
          hostClearTimer(baselineTimer);
          baselineTimer = null;
        }
      },
      terminate: function (code) {
        if (disposed) return;
        dispose();
        try {
          if (onError) onError(new Error(code));
          else hostLogError("[miniapp] Host subscription ended:", code);
        } catch (error) {
          hostLogError("[miniapp] Host onError handler threw", error);
        }
      }
    };
    function dispose() {
      if (disposed) return;
      disposed = true;
      entry.clearBaseline();
      hostSubscriptions.delete(subscriptionId);
      if (typeof window.removeEventListener === "function") {
        window.removeEventListener("message", receive);
      }
      if (registered && !hostEnded) hostPostUnsubscribe(module + ".unsubscribe", subscriptionId);
    }
    function receive() {}
    hostSubscriptions.set(subscriptionId, entry);
    registered = true;
    baselineTimer = hostSetTimer(function () {
      entry.terminate("result_unknown");
    }, 10000);
    hostSend(module + ".subscribe", { subscriptionId: subscriptionId }, 10000).then(function (result) {
      if (disposed) return;
      if (result && result.paused === true) entry.clearBaseline();
    }, function (error) {
      entry.terminate(error && typeof error.message === "string" ? error.message : "result_unknown");
    });
    return { dispose: dispose };
  }
  mcode.miniapp.host = {
    composer: {
      append: function (text) {
        if (typeof text !== "string") return Promise.reject(new Error("invalid_request"));
        if (text.length > MAX_TEXT) return Promise.reject(new Error("text_too_large"));
        return hostSend("composer.append", { text: text }).then(function () { return undefined; });
      }
    },
    ui: {
      getState: function () {
        if (hostEnded) return Promise.reject(new Error("host_unavailable"));
        return hostSend("ui.getState", {}, 10000).then(function (result) {
          if (!isHostUiState(result.state)) throw new Error("result_unknown");
          return result.state;
        });
      },
      subscribe: function (listener, options) {
        return hostSubscribe("ui", isHostUiState, listener, options);
      }
    },
    navigation: {
      getState: function () {
        if (hostEnded) return Promise.reject(new Error("host_unavailable"));
        return hostSend("navigation.getState", {}, 10000).then(function (result) {
          if (!isHostNavigationState(result.state)) throw new Error("result_unknown");
          return result.state;
        });
      },
      subscribe: function (listener, options) {
        return hostSubscribe("navigation", isHostNavigationState, listener, options);
      },
      open: function (target) {
        if (hostEnded) return Promise.reject(new Error("host_unavailable"));
        return hostSend("navigation.open", { target: target }, 65000).then(function (result) {
          return result.result;
        });
      }
    }
  };
  // ---------------------------------------------------------------------
  // The Files channel: window.miniapp.files.subscribe(listener, { onError }).
  //
  // One host subscription per document is shared by every page listener; the
  // first listener registers, the last dispose unregisters. The host replays
  // opens queued before the document subscribed.
  // ---------------------------------------------------------------------
  var FILES_REQUEST = ${JSON.stringify(WEBUI_MINIAPP_BRIDGE_FILES_REQUEST)};
  var FILES_RESULT = ${JSON.stringify(WEBUI_MINIAPP_BRIDGE_FILES_RESULT)};
  var FILES_EVENT = ${JSON.stringify(WEBUI_MINIAPP_BRIDGE_FILES_EVENT)};
  var filesEnded = false;
  var filesSequence = 0;
  var filesRegistration = 0;
  var filesRegistered = false;
  var filesSubscriptionId = undefined;
  var filesEntries = [];
  var filesPending = new Map();
  function filesPost(message) {
    try {
      window.parent.postMessage(message, "*");
      return true;
    } catch (error) {
      return false;
    }
  }
  // Sent before page scripts can subscribe: a new document cannot replay the old queue.
  filesPost({ type: FILES_REQUEST, method: "document-start", documentId: "doc-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2) });
  window.addEventListener("message", function (event) {
    if (event.source !== window.parent) return;
    var data = event.data;
    if (!data || typeof data !== "object") return;
    if (data.type === FILES_RESULT) {
      if (typeof data.requestId !== "string") return;
      var settle = filesPending.get(data.requestId);
      if (settle) {
        filesPending.delete(data.requestId);
        settle(data.result);
      }
      return;
    }
    if (data.type === FILES_EVENT) {
      var open = data.open;
      if (!open || typeof open !== "object" || typeof open.handlerId !== "string" ||
          !Array.isArray(open.files) || open.files.length === 0) return;
      var current = filesEntries.slice();
      for (var index = 0; index < current.length; index += 1) {
        try {
          current[index].listener(open);
        } catch (error) {
          hostLogError("[miniapp] files listener threw", error);
        }
      }
    }
  });
  function filesUnregister() {
    if (!filesRegistered) return;
    filesRegistered = false;
    var subscriptionId = filesSubscriptionId;
    filesSubscriptionId = undefined;
    if (subscriptionId && !filesEnded) {
      filesSequence += 1;
      filesPost({
        type: FILES_REQUEST,
        requestId: "files-unsub-" + Date.now().toString(36) + "-" + filesSequence,
        method: "unsubscribe",
        subscriptionId: subscriptionId
      });
    }
  }
  function filesTerminateAll(code) {
    var current = filesEntries.slice();
    filesEntries = [];
    filesUnregister();
    for (var index = 0; index < current.length; index += 1) {
      try {
        if (current[index].onError) current[index].onError(new Error(code));
        else hostLogError("[miniapp] files subscription ended:", code);
      } catch (error) {
        hostLogError("[miniapp] files onError handler threw", error);
      }
    }
  }
  function filesRegister() {
    var generation = ++filesRegistration;
    filesRegistered = true;
    filesSequence += 1;
    filesSubscriptionId = "files-" + Date.now().toString(36) + "-" + filesSequence;
    var requestId = "files-sub-" + Date.now().toString(36) + "-" + filesSequence;
    var subscriptionId = filesSubscriptionId;
    if (!filesPost({
      type: FILES_REQUEST,
      requestId: requestId,
      method: "subscribe",
      subscriptionId: subscriptionId
    })) {
      filesTerminateAll("result_unknown");
      return;
    }
    filesPending.set(requestId, function (result) {
      if (!filesRegistered || generation !== filesRegistration) return;
      if (result && result.success === true) return;
      filesTerminateAll(result && typeof result.code === "string" ? result.code : "result_unknown");
    });
  }
  mcode.miniapp.files = {
    subscribe: function (listener, options) {
      var invalid = typeof listener !== "function" ||
        (options !== undefined &&
          (!options || typeof options !== "object" ||
            (options.onError !== undefined && typeof options.onError !== "function")));
      var onError = options && typeof options.onError === "function" ? options.onError : undefined;
      if (invalid || filesEnded) {
        var immediate = invalid ? "invalid_request" : "host_unavailable";
        Promise.resolve().then(function () {
          try {
            if (onError) onError(new Error(immediate));
            else hostLogError("[miniapp] files subscription ended:", immediate);
          } catch (error) {
            hostLogError("[miniapp] files onError handler threw", error);
          }
        });
        return { dispose: function () {} };
      }
      var entry = { listener: listener, onError: onError };
      filesEntries.push(entry);
      if (!filesRegistered) filesRegister();
      return {
        dispose: function () {
          var at = filesEntries.indexOf(entry);
          if (at === -1) return;
          filesEntries.splice(at, 1);
          if (filesEntries.length === 0) filesUnregister();
        }
      };
    }
  };
  window.addEventListener("pagehide", function () {
    hostEnded = true;
    for (var entry of Array.from(hostSubscriptions.values())) entry.terminate("host_unavailable");
    filesEnded = true;
    filesTerminateAll("host_unavailable");
  });

  // ---------------------------------------------------------------------
  // The box this page is shown in.
  //
  // A page that asks for a window wants to move and resize itself. This client
  // has no window to give it, so the host draws a floating box inside the page
  // the person is already looking at — the same view, the same document, a
  // different layout. The patch is forwarded unexamined: the host owns the
  // bounds and is the only side that can say what it honours.
  // ---------------------------------------------------------------------
  var WINDOW_REQUEST = ${JSON.stringify(WEBUI_MINIAPP_BRIDGE_WINDOW_REQUEST)};
  var WINDOW_STATE = ${JSON.stringify(WEBUI_MINIAPP_BRIDGE_WINDOW_STATE)};
  var windowSequence = 0;
  var windowPending = new Map();
  var windowListeners = [];
  var originalWindowBackgrounds = new WeakMap();
  function setWindowSurfaceTransparent(transparent) {
    var elements = [document.documentElement, document.body];
    for (var surfaceIndex = 0; surfaceIndex < elements.length; surfaceIndex += 1) {
      var element = elements[surfaceIndex];
      if (!element) continue;
      if (!originalWindowBackgrounds.has(element)) {
        originalWindowBackgrounds.set(element, {
          value: element.style.getPropertyValue("background-color"),
          priority: element.style.getPropertyPriority("background-color")
        });
      }
      if (transparent) {
        element.style.setProperty("background-color", "transparent", "important");
      } else {
        var original = originalWindowBackgrounds.get(element);
        if (original.value) element.style.setProperty("background-color", original.value, original.priority);
        else element.style.removeProperty("background-color");
      }
    }
  }
  var windowSurfaceObserver = new MutationObserver(function () {
    if (document.body && windowSurfaceObserver) {
      var lastWindowState = window.__mcodeMiniAppWindowState;
      if (lastWindowState) setWindowSurfaceTransparent(lastWindowState.mode === "window" && lastWindowState.window && lastWindowState.window.transparent === true);
      if (document.body) windowSurfaceObserver.disconnect();
    }
  });
  windowSurfaceObserver.observe(document.documentElement, { childList: true });
  window.addEventListener("message", function (event) {
    if (event.source !== window.parent) return;
    var data = event.data;
    if (!data || typeof data !== "object" || data.type !== WINDOW_STATE) return;
    window.__mcodeMiniAppWindowState = data.state;
    setWindowSurfaceTransparent(data.state && data.state.mode === "window" && data.state.window && data.state.window.transparent === true);
    if (typeof data.requestId === "string") {
      var settle = windowPending.get(data.requestId);
      if (settle) {
        windowPending.delete(data.requestId);
        settle(data.state, Array.isArray(data.ignored) ? data.ignored.slice() : []);
      }
    }
    for (var index = 0; index < windowListeners.length; index += 1) {
      try {
        windowListeners[index](data.state);
      } catch (error) {
        // One listener throwing is that listener's problem, not the page's.
      }
    }
  });
  /**
   * How long a page waits for the box it asked about.
   *
   * A page that asks and never hears back does not degrade: it keeps the promise in its
   * initialisation path, so nothing after it runs and the page renders half of itself.
   * The page this channel serves treats a rejected getState as "no window here" and
   * falls back to the panel, so answering nothing is the one outcome it cannot handle.
   */
  var WINDOW_TIMEOUT_MS = 800;
  function windowRequest(method, patch) {
    return new Promise(function (resolve, reject) {
      windowSequence += 1;
      var requestId = "window-" + Date.now().toString(36) + "-" + windowSequence;
      var timer = setTimeout(function () {
        if (!windowPending.has(requestId)) return;
        windowPending.delete(requestId);
        reject(new Error("result_unknown"));
      }, WINDOW_TIMEOUT_MS);
      windowPending.set(requestId, function (state, ignored) {
        clearTimeout(timer);
        if (method !== "update") {
          resolve(state);
          return;
        }
        // An update answers with the state the page reads plus the fields the
        // host could not honour, so the page can tell an applied patch from one
        // whose Desktop-native parts a browser tab cannot provide.
        if (!state || typeof state !== "object") {
          resolve(state);
          return;
        }
        var result = {};
        for (var key in state) {
          if (Object.prototype.hasOwnProperty.call(state, key)) result[key] = state[key];
        }
        result.ignored = ignored;
        resolve(result);
      });
      var message = { type: WINDOW_REQUEST, requestId: requestId, method: method };
      if (patch && typeof patch === "object") message.patch = patch;
      window.parent.postMessage(message, "*");
    });
  }
  mcode.miniapp.window = {
    id: WINDOW_ID,
    getState: function () {
      return windowRequest("get");
    },
    update: function (patch) {
      if (!patch || typeof patch !== "object") return Promise.reject(new Error("invalid_request"));
      return windowRequest("update", patch);
    },
    focus: function () {
      return windowRequest("focus");
    },
    onDidChangeState: function (listener) {
      if (typeof listener !== "function") return { dispose: function () {} };
      windowListeners.push(listener);
      return {
        dispose: function () {
          var at = windowListeners.indexOf(listener);
          if (at !== -1) windowListeners.splice(at, 1);
        }
      };
    }
  };
  // ---------------------------------------------------------------------
  // Speech: window.mcode.miniapp.speech.transcribe(pcm, options).
  //
  // The upload is the page's own recording: 16-bit PCM at 16 kHz, one utterance.
  // The proxy owns the Host route; this half only frames the request and reads
  // the partial/final SSE frames back. Partial text reaches onPartial, the
  // promise resolves with the final transcript.
  // ---------------------------------------------------------------------
  var SPEECH_PATH = "__WEBUI_SPEECH_PATH__";
  var speechController = null;
  function speechFailure(code) {
    var error = new Error(code);
    error.code = code;
    return error;
  }
  mcode.miniapp.speech = {
    transcribe: function (audio, options) {
      var setting = options || {};
      if (!audio || typeof audio.byteLength !== "number" || audio.byteLength === 0)
        return Promise.reject(speechFailure("invalid_request"));
      if (speechController) return Promise.reject(speechFailure("busy"));
      var controller = typeof AbortController === "function" ? new AbortController() : null;
      speechController = controller;
      if (setting.signal) {
        if (setting.signal.aborted) {
          speechController = null;
          return Promise.reject(speechFailure("transcription_failed"));
        }
        setting.signal.addEventListener(
          "abort",
          function () {
            if (controller) controller.abort();
          },
          { once: true }
        );
      }
      return fetch(SPEECH_PATH, {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: audio,
        ...(controller ? { signal: controller.signal } : {})
      })
        .then(function (response) {
          if (!response.ok || !response.body)
            throw speechFailure(response.status === 413 ? "audio_too_large" : "transcription_failed");
          var reader = response.body.getReader();
          var decoder = new TextDecoder();
          var buffer = "";
          var finalText = "";
          function feed(line) {
            var trimmed = line.trim();
            if (!trimmed || trimmed.indexOf("data:") !== 0) return;
            var payload;
            try {
              payload = JSON.parse(trimmed.slice(5).trim());
            } catch (ignored) {
              return;
            }
            if (payload && payload.error) throw speechFailure(payload.error.code || "transcription_failed");
            if (payload && typeof payload.text === "string") {
              finalText = payload.text;
              if (payload.final === true) return;
              if (typeof setting.onPartial === "function") setting.onPartial(payload.text);
            }
          }
          function pump() {
            return reader.read().then(function (result) {
              if (result.done) {
                buffer += decoder.decode();
                if (buffer.trim()) feed(buffer);
                return finalText;
              }
              buffer += decoder.decode(result.value, { stream: true });
              var lines = buffer.split(/\\r?\\n/);
              buffer = lines.pop() || "";
              for (var index = 0; index < lines.length; index += 1) feed(lines[index]);
              return pump();
            });
          }
          return pump();
        })
        .finally(function () {
          if (speechController === controller) speechController = null;
      });
    }
  };
  // ---------------------------------------------------------------------
  // Notifications: host-delivered browser notifications.
  //
  // A cross-origin page cannot hold the WebUI host origin's Notification
  // permission, so the host requests it and creates the browser Notification.
  // Every request goes through the host gate, which reads the runtime
  // device:notifications switch per call. The page also gets a Notification
  // adapter over the same channel, so code written for the Desktop client
  // keeps the standard API shape.
  // ---------------------------------------------------------------------
  var NOTIFICATION_REQUEST = ${JSON.stringify(WEBUI_MINIAPP_BRIDGE_NOTIFICATION_REQUEST)};
  var NOTIFICATION_RESULT = ${JSON.stringify(WEBUI_MINIAPP_BRIDGE_NOTIFICATION_RESULT)};
  var NOTIFICATION_EVENT = ${JSON.stringify(WEBUI_MINIAPP_BRIDGE_NOTIFICATION_EVENT)};
  var NOTIFICATION_TITLE_MAX = ${WEBUI_MINIAPP_NOTIFICATION_TITLE_MAX};
  var NOTIFICATION_BODY_MAX = ${WEBUI_MINIAPP_NOTIFICATION_BODY_MAX};
  var NOTIFICATION_ICON_MAX = ${WEBUI_MINIAPP_NOTIFICATION_ICON_MAX};
  var NOTIFICATION_TAG_MAX = ${WEBUI_MINIAPP_NOTIFICATION_TAG_MAX};
  var notificationPermission = "default";
  var notificationSequence = 0;
  var notificationPending = new Map();
  var notificationInstances = new Map();
  var notificationEarlyEvents = new Map();
  function notificationPermissionValue(value) {
    return value === "granted" || value === "denied" || value === "default" ? value : null;
  }
  function notificationFailure(code) {
    var error = new Error(typeof code === "string" && code ? code : "result_unknown");
    try { error.code = error.message; } catch (ignored) {}
    return error;
  }
  function notificationRequest(method, payload, timeoutMs) {
    return new Promise(function (resolve, reject) {
      if (hostEnded) {
        reject(notificationFailure("host_unavailable"));
        return;
      }
      notificationSequence += 1;
      var requestId = "notif-" + Date.now().toString(36) + "-" + notificationSequence;
      var timer = null;
      function settle(result) {
        if (!notificationPending.has(requestId)) return;
        notificationPending.delete(requestId);
        if (timer !== null && typeof clearTimeout === "function") clearTimeout(timer);
        if (result && result.success === true) resolve(result);
        else reject(notificationFailure(result && result.code));
      }
      notificationPending.set(requestId, settle);
      if (typeof timeoutMs === "number" && timeoutMs > 0 && typeof setTimeout === "function") {
        timer = setTimeout(function () {
          if (!notificationPending.has(requestId)) return;
          settle({ success: false, code: "result_unknown" });
        }, timeoutMs);
      }
      var message = { type: NOTIFICATION_REQUEST, requestId: requestId, method: method };
      if (payload && typeof payload === "object") {
        for (var key in payload) {
          if (Object.prototype.hasOwnProperty.call(payload, key)) message[key] = payload[key];
        }
      }
      try {
        window.parent.postMessage(message, "*");
      } catch (error) {
        settle({ success: false, code: "host_unavailable" });
      }
    });
  }
  function notificationDispatch(target, type, detail) {
    var event = { type: type, target: target };
    if (detail && typeof detail === "object") {
      for (var key in detail) {
        if (Object.prototype.hasOwnProperty.call(detail, key)) event[key] = detail[key];
      }
    }
    var handler = target["on" + type];
    if (typeof handler === "function") {
      try { handler.call(target, event); } catch (error) {}
    }
    var listeners = target.__listeners && target.__listeners[type];
    if (listeners && listeners.length) {
      var copy = listeners.slice();
      for (var index = 0; index < copy.length; index += 1) {
        try { copy[index].call(target, event); } catch (error) {}
      }
    }
  }
  window.addEventListener("message", function (event) {
    if (event.source !== window.parent) return;
    var data = event.data;
    if (!data || typeof data !== "object") return;
    if (data.type === NOTIFICATION_RESULT) {
      if (typeof data.requestId !== "string") return;
      var settle = notificationPending.get(data.requestId);
      if (settle) settle(data.result);
      return;
    }
    if (data.type !== NOTIFICATION_EVENT) return;
    if (data.event === "permission") {
      var permission = notificationPermissionValue(data.permission);
      if (permission) notificationPermission = permission;
      return;
    }
    if (typeof data.notificationId !== "string") return;
    var instance = notificationInstances.get(data.notificationId);
    if (!instance) {
      if (typeof data.event !== "string") return;
      var early = notificationEarlyEvents.get(data.notificationId);
      if (!early) {
        if (notificationEarlyEvents.size >= 64) {
          var oldestKey = notificationEarlyEvents.keys().next().value;
          if (typeof oldestKey === "string") notificationEarlyEvents.delete(oldestKey);
        }
        early = [];
        notificationEarlyEvents.set(data.notificationId, early);
      }
      if (early.length < 8) early.push({ event: data.event });
      return;
    }
    if (data.event === "close" || data.event === "error") {
      notificationInstances.delete(data.notificationId);
      instance.__closed = true;
      notificationDispatch(instance, data.event);
      return;
    }
    if (data.event === "show" || data.event === "click") {
      notificationDispatch(instance, data.event);
    }
  });
  function readNotificationPermission(result) {
    var value = result && typeof result.permission === "string" ? notificationPermissionValue(result.permission) : null;
    if (value) notificationPermission = value;
    return value;
  }
  function NotificationCtor(title, options) {
    if (!(this instanceof NotificationCtor)) {
      throw new TypeError("Failed to construct 'Notification': Please use the 'new' operator.");
    }
    if (notificationPermission === "denied") {
      throw new TypeError("Failed to construct 'Notification': permission denied.");
    }
    var text = typeof title === "string" ? title : String(title);
    var opts = options && typeof options === "object" ? options : {};
    this.title = text.length > NOTIFICATION_TITLE_MAX ? text.slice(0, NOTIFICATION_TITLE_MAX) : text;
    this.body = typeof opts.body === "string" ? opts.body : "";
    this.icon = typeof opts.icon === "string" ? opts.icon : "";
    this.tag = typeof opts.tag === "string" ? opts.tag : "";
    this.silent = opts.silent === true;
    this.onclick = null;
    this.onshow = null;
    this.onclose = null;
    this.onerror = null;
    this.__listeners = {};
    this.__id = null;
    this.__closed = false;
    this.__closing = false;
    var self = this;
    var payload = { title: this.title };
    if (this.body) payload.body = this.body.length > NOTIFICATION_BODY_MAX ? this.body.slice(0, NOTIFICATION_BODY_MAX) : this.body;
    if (this.icon) payload.icon = this.icon.length > NOTIFICATION_ICON_MAX ? this.icon.slice(0, NOTIFICATION_ICON_MAX) : this.icon;
    if (this.tag) payload.tag = this.tag.length > NOTIFICATION_TAG_MAX ? this.tag.slice(0, NOTIFICATION_TAG_MAX) : this.tag;
    if (this.silent) payload.silent = true;
    notificationRequest("show", payload, 10000).then(
      function (result) {
        if (typeof result.notificationId !== "string") {
          self.__closed = true;
          notificationDispatch(self, "error");
          return;
        }
        self.__id = result.notificationId;
        if (self.__closed || self.__closing) {
          notificationRequest("close", { notificationId: self.__id }, 5000).catch(function () {});
          return;
        }
        notificationInstances.set(self.__id, self);
        var early = notificationEarlyEvents.get(self.__id);
        if (early) {
          notificationEarlyEvents.delete(self.__id);
          for (var earlyIndex = 0; earlyIndex < early.length; earlyIndex += 1) {
            var earlyType = early[earlyIndex] && early[earlyIndex].event;
            if (earlyType === "show" || earlyType === "click") {
              notificationDispatch(self, earlyType);
            } else if (earlyType === "close" || earlyType === "error") {
              notificationInstances.delete(self.__id);
              self.__closed = true;
              notificationDispatch(self, earlyType);
              break;
            }
          }
        }
      },
      function (error) {
        self.__closed = true;
        notificationDispatch(self, "error", { error: error });
      }
    );
  }
  Object.defineProperty(NotificationCtor, "permission", {
    configurable: true,
    enumerable: true,
    get: function () { return notificationPermission; }
  });
  NotificationCtor.requestPermission = function (callback) {
    var pending = notificationRequest("requestPermission", {}, 60000).then(
      function (result) {
        var permission = readNotificationPermission(result);
        if (permission) return permission;
        notificationPermission = "denied";
        return "denied";
      },
      function () {
        notificationPermission = "denied";
        return "denied";
      }
    );
    if (typeof callback === "function") {
      pending.then(function (permission) {
        try { callback(permission); } catch (error) {}
      });
    }
    return pending;
  };
  NotificationCtor.prototype.addEventListener = function (type, listener) {
    if (typeof listener !== "function" || typeof type !== "string") return;
    var list = this.__listeners[type] || (this.__listeners[type] = []);
    if (list.indexOf(listener) === -1) list.push(listener);
  };
  NotificationCtor.prototype.removeEventListener = function (type, listener) {
    var list = this.__listeners && this.__listeners[type];
    if (!list) return;
    var at = list.indexOf(listener);
    if (at !== -1) list.splice(at, 1);
  };
  NotificationCtor.prototype.close = function () {
    if (this.__closed || this.__closing) return;
    this.__closing = true;
    var self = this;
    if (this.__id) {
      var id = this.__id;
      notificationInstances.delete(id);
      notificationRequest("close", { notificationId: id }, 5000).catch(function () {});
    }
    this.__closed = true;
    notificationDispatch(self, "close");
  };
  try {
    Object.defineProperty(window, "Notification", {
      configurable: true,
      writable: true,
      value: NotificationCtor
    });
  } catch (error) {
    // A page whose global cannot be replaced still has host.notifications below.
  }
  mcode.miniapp.host.notifications = {
    permission: function () {
      return notificationRequest("permission", {}, 10000).then(function (result) {
        return readNotificationPermission(result) || "denied";
      });
    },
    requestPermission: function () {
      return notificationRequest("requestPermission", {}, 60000).then(function (result) {
        var permission = readNotificationPermission(result);
        if (!permission) throw notificationFailure("result_unknown");
        return permission;
      });
    },
    show: function (options) {
      if (!options || typeof options !== "object" || typeof options.title !== "string") {
        return Promise.reject(notificationFailure("invalid_request"));
      }
      var payload = { title: options.title };
      if (typeof options.body === "string") payload.body = options.body;
      if (typeof options.icon === "string") payload.icon = options.icon;
      if (typeof options.tag === "string") payload.tag = options.tag;
      if (typeof options.silent === "boolean") payload.silent = options.silent;
      return notificationRequest("show", payload, 10000).then(function (result) {
        return { id: typeof result.notificationId === "string" ? result.notificationId : "" };
      });
    },
    close: function (notificationId) {
      if (typeof notificationId !== "string" || !notificationId) {
        return Promise.reject(notificationFailure("invalid_request"));
      }
      return notificationRequest("close", { notificationId: notificationId }, 5000).then(function () {
        return undefined;
      });
    }
  };
  notificationRequest("permission", {}, 10000).then(function (result) {
    readNotificationPermission(result);
  }, function () {});
  // ---------------------------------------------------------------------
  // Media requests: the runtime switch is checked before the browser call.
  //
  // The iframe allow list is the browser's Permissions-Policy gate; this
  // wrapper makes the runtime switch the request-time gate too, so a page
  // observes NotAllowedError for an undeclared or disabled device item instead
  // of relying on the browser's own prompt alone.
  // ---------------------------------------------------------------------
  (function () {
    try {
      if (typeof navigator === "undefined" || !navigator.mediaDevices ||
          typeof navigator.mediaDevices.getUserMedia !== "function") return;
      var mediaDevices = navigator.mediaDevices;
      var nativeGetUserMedia = mediaDevices.getUserMedia.bind(mediaDevices);
      function denyMedia(code) {
        var message = typeof code === "string" && code ? code : "permission_denied";
        if (typeof DOMException === "function") {
          return new DOMException(message, "NotAllowedError");
        }
        var error = new Error(message);
        error.name = "NotAllowedError";
        return error;
      }
      function mediaItems(constraints) {
        var items = [];
        if (!constraints || typeof constraints !== "object") return items;
        if (constraints.audio) items.push("microphone");
        if (constraints.video) items.push("camera");
        return items;
      }
      var wrappedMedia = function (constraints) {
        var items = mediaItems(constraints);
        if (items.length === 0) return nativeGetUserMedia(constraints);
        return hostSend("media.authorize", { items: items }, 10000).then(
          function () { return nativeGetUserMedia(constraints); },
          function (error) {
            throw denyMedia(error && error.message ? error.message : "host_unavailable");
          }
        );
      };
      try {
        Object.defineProperty(mediaDevices, "getUserMedia", {
          configurable: true,
          writable: true,
          value: wrappedMedia
        });
      } catch (error) {
        mediaDevices.getUserMedia = wrappedMedia;
      }
    } catch (error) {
      // Without mediaDevices this surface keeps the browser's own answer.
    }
  })();
  // Media permission status queries go through the same runtime switch gate.
  //
  // The iframe's Permissions-Policy and the getUserMedia wrapper above already
  // deny an actual capture request when the switch is off; a page that checks
  // navigator.permissions.query({ name: "microphone" | "camera" }) must see the
  // same answer instead of reading the browser's own grant for the iframe origin.
  // An unknown or failed host read fails closed as denied, matching getUserMedia.
  (function () {
    try {
      if (typeof navigator === "undefined" || !navigator.permissions ||
          typeof navigator.permissions.query !== "function") return;
      var permissions = navigator.permissions;
      var nativeQuery = permissions.query.bind(permissions);
      function deniedPermissionStatus(name) {
        var listeners = [];
        var status = {
          name: name,
          state: "denied",
          onchange: null,
          addEventListener: function (type, listener) {
            if (type === "change" && typeof listener === "function") listeners.push(listener);
          },
          removeEventListener: function (type, listener) {
            if (type !== "change") return;
            var at = listeners.indexOf(listener);
            if (at !== -1) listeners.splice(at, 1);
          },
          dispatchEvent: function () { return true; }
        };
        return status;
      }
      var wrappedQuery = function (descriptor) {
        var name = descriptor && typeof descriptor === "object" ? descriptor.name : undefined;
        if (name !== "microphone" && name !== "camera") return nativeQuery(descriptor);
        return hostSend("media.authorize", { items: [name] }, 10000).then(
          function () { return nativeQuery(descriptor); },
          function () { return deniedPermissionStatus(name); }
        );
      };
      try {
        Object.defineProperty(permissions, "query", {
          configurable: true,
          writable: true,
          value: wrappedQuery
        });
      } catch (error) {
        permissions.query = wrappedQuery;
      }
    } catch (error) {
      // Without navigator.permissions this surface keeps the browser's own answer.
    }
  })();
  // window.miniapp is the current spelling; window.mcode.miniapp is the
  // compatibility shell with its own capability table, failure shape and
  // deprecation warning.
  exposePageApi(mcode.miniapp);
})();
`;
}

/**
 * The bridge the proxy injects into one Mini App's documents.
 *
 * The script carries two halves: the route and storage shim, which tells the
 * proxy whose requests these are and keeps this Mini App's storage its own,
 * and the page bridge itself, which is what `window.mcode.miniapp` exposes.
 * The shim comes first, so it is in place before the page's own scripts run.
 */
export function miniAppPageBridge(pluginId: string, windowId: string): MiniAppPageBridge {
  const speechPath = `/__miniapp/${encodeURIComponent(pluginId)}/speech/transcribe`;
  const bridgeScript = pageScript(windowId).replace("__WEBUI_SPEECH_PATH__", speechPath);
  return {
    path: webuiMiniAppBridgePath(pluginId),
    script: `${miniAppRouteShim(pluginId)}\n${bridgeScript}`,
    // A per-app hostname origin already has the browser's origin boundary; the
    // page still needs the bridge and the title reporter, not the shared-origin
    // route/storage shim.
    perAppOriginScript: `${miniAppRouteShim(pluginId, { perAppOrigin: true })}\n${bridgeScript}`,
  };
}
