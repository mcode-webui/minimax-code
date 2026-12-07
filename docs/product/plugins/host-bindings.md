# MiniMax Plugin V1 — the optional Host Binding extension

Host Binding is an optional property of manifest V1 and does not need a package-format version of
its own. V1's path, archive, digest, App, MCP, Skill and Hook contracts are unchanged, and an
ordinary plugin that does not declare the property behaves as before. "V1" here means the plugin
package format, which is not the same version concept as the Local Runtime V2 that Desktop uses.
The CN and US marketplaces use the same extension contract; a region supporting the format does not
mean its catalog already lists Browser Use.

## 1. Scope

Host Binding lets an official plugin declare that it wants to reuse one native capability the
Desktop host already provides. It describes a dependency and a mapping request only: it contains no
capability implementation, starts no extra process, and never bypasses the host's version, surface,
provenance or security policy.

New packages use `schemaVersion: 1` and `plugin-v1.schema.json` uniformly, Browser Use included.
The root `.minimax-plugin/marketplace.json` likewise keeps catalog schema v1. The marketplace
validator and the Publisher accept manifest V1 only, and neither converts nor accepts V2. Published
V2 packages stay read-compatible in the Desktop reader, which does not rewrite old packages or their
digests, and no separate V2 schema is maintained.

## 2. Package structure

```text
plugins/<plugin-name>/
  .minimax-plugin/plugin.json
  bindings/<binding-name>.binding.json
  skills/<skill-name>/SKILL.md
  <icon>
```

A V1 manifest keeps listing `apps`, `mcpServers` and `skills` explicitly, and additionally allows
the optional `hostBindings` array. Omitting it, or passing an empty array, declares no Host
Binding; fill in the Binding file references to use the capability. A Binding path must match
`bindings/<name>.binding.json`, and the same reference may not repeat. A Binding file the manifest
does not reference is rejected by the capability-closure rule.

## 3. Binding V1

A Binding file follows
[`host-binding-v1.schema.json`](../../../schemas/plugins/host-binding-v1.schema.json):

```json
{
  "schemaVersion": 1,
  "bindingId": "browser-control",
  "logicalToolName": "browser.control",
  "hostCapability": { "id": "browser.use", "version": 1 },
  "requiredSkills": ["control-in-app-browser"],
  "allowedSurfaces": ["interactive"]
}
```

- `bindingId`: a stable, unique Binding identifier within the package. The runtime derives the
  opaque, stable reference `plugin:<plugin-name>:<bindingId>` from it.
- `logicalToolName`: a logical capability name within the package, compared only inside the package.
  Whether it is exposed as a model tool, and under which name, is decided by the host's capability
  admission and mapping; this field is not used directly as the tool name in the model's
  `tools[]`.
- `hostCapability`: the id and integer version of the host contract. Whether a matching adapter
  exists is the host's decision.
- `requiredSkills`: must reference, exactly and case-sensitively, Skill names the same manifest
  already declares. For Desktop reader compatibility, Binding V1 restricts them to the lowercase
  identifier `[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*`, at most 128 characters. Portable Skill path names
  otherwise have a wider range, so a legitimate name such as `Writer` cannot be referenced from
  Binding V1. Do not rename existing Skills to work around this; widening the range needs a
  coordinated migration with the Desktop reader. A Binding resolves only when those Skills are
  available to the current turn.
- `allowedSurfaces`: V1 allows `interactive` only; task children, the CLI and any other surface
  fail closed by default.

`bindingId` and `logicalToolName` are each unique within one package. The Desktop reader rejects
unknown fields, unknown surfaces, a missing Skill, duplicate values and non-official provenance; the
marketplace validator checks the Binding structure and the in-package closure, and the Desktop host
then rejects an unsupported capability, version or surface.

## 4. How the Browser capability is invoked

Browser Use reuses the host's existing compact `browser` tool set through a Host Binding rather than
carrying a second browser implementation. Once the plugin is enabled and the Binding is admitted,
the host puts it and its current schema into the model's `tools[]` under the plugin entry point
`mcp_browser`, and the model calls `mcp_browser({action, input})`.

`mcp_browser` here is a plugin-declared, host-managed tool name; it does not mean a new standard MCP
server. The Browser Use manifest keeps `mcpServers` as an empty array, and the call keeps reusing
the host's session context, security checks and internal RPC-to-Electron path, adding no process,
port or browser instance.

```text
The Browser Use plugin is enabled and the host admits the Binding and exposes mcp_browser
  -> the model reads the Browser Use Skill completely (reusing effective load per the Skill's session rules)
  -> the model calls mcp_browser({action, input}) directly
  -> the host runs the Browser security checks for the tool
  -> the Browser tool performs the action and returns the result to the model
```

### 4.1 What the host returns and how the model uses it

The Browser actions and parameters follow the current `mcp_browser` tool schema: arguments are the
`{action, input}` object passed through directly, with arrays, booleans and numbers keeping their
native JSON types. The Browser Use Skill's configuration output no longer carries a full
`Host tool contracts` appendix, and the model does not look up or assemble a `tool_ref`, nor wrap a
Browser call in `mcp_invoke` or `arguments_json`.

The Skill file keeps maintaining the complete workflow, the safety rules and representative
examples, and does not duplicate the full schema. The model must follow the Browser Use Skill's
complete-load, session-isolation and reload rules; a visible tool does not replace the requirement
to load the Skill. When the `mcp_browser` tool or schema is missing, stop and prompt the user to
check the client or the plugin; do not probe arguments by trial and error.

This direct exposure applies to `browser.use` only. Other Host Bindings are still invoked through
the `mcp_invoke` gateway and the `tool_ref`, `arguments_schema` and `arguments_transport` the host
returns; when `arguments_json` is used, the JSON string still has to be passed by that contract.
`mcp_invoke` is neither a standalone network service nor an MCP server, and this change removes the
gateway path for no other Binding.

### 4.2 What changes for the tool list and the cache

The Browser Use plugin state together with the host's admission result decides whether
`mcp_browser` enters the current model's top-level `tools[]`, with its schema taken from the actual
Browser execution contract. Other Bindings that still go through the gateway are not therefore all
exposed directly.

Attaching or detaching Browser changes the top-level tool definitions, and the Skill list and tool
results also change the model context, so the whole prompt cache cannot be guaranteed to hit.

## 5. Every call still has to pass the security checks

An available entry point, a visible tool, or an installed plugin does not mean the current Browser
action is authorised.

- The host must run PreToolUse, product policy, permission checks and call provenance against the
  real target tool name and the real arguments before it invokes the host adapter. Calling
  `mcp_browser` directly does not bypass those checks.
- A Browser tool's trusted capability identity comes from the Binding the host admitted, not from
  the tool name or the `mcp_` prefix; a third-party tool that happens to share the name must not be
  trusted on that basis. The mandatory `ask_user` gate after authentication takeover still covers
  real Browser Use calls.
- Other Bindings that resolve a reference through the gateway are checked against the real target
  in the same way; a passing check on the `mcp_invoke` entry point is not an approval for the target
  tool. An unknown reference must fail, and the error must not list other tools from the internal
  registry.
- A plugin's declared capabilities are enabled with the plugin as a whole; the host may still
  refuse a call because of product policy, a version mismatch, a disallowed surface, an unavailable
  capability or a security rule. That is an admission check per call, not a second enable switch
  attached to the plugin.

## 6. Compatibility and release order

The Browser Use direct-call version must be released in coordination with the matching runtime
update: let the Desktop client support the new contract first, then publish the plugin that depends
on it. Users must never receive a package first that they cannot call.

1. Desktop first supports manifest V1's optional `hostBindings`, read compatibility for historical
   manifest V2, and Binding V1, together with `mcp_browser` direct exposure after `browser.use`
   admission, the current schema, the Skill load gate and the real-target security check; the
   gateway contract for other Bindings is unchanged.
2. The marketplace merges the schema, the validator, the Publisher dry run and the Browser Use
   package, and publishes to the `dev` test catalog first.
3. Verify that the top-level tool list contains `mcp_browser` when Browser Use admission is granted,
   that the direct action runs, and that the Skill no longer appends a full contract; a call must be
   refused when the plugin is not installed, is disabled, when the Skill has not been read
   completely, or on a disallowed surface. The gateway for other Bindings still works, and an
   unknown reference is still refused.
4. Run a one-time default-installation migration for users who already enabled the old Browser Use
   mode.
5. After acceptance in the test environment, carry only the relevant commits from the latest `main`
   production branch into the production merge request.

An old Desktop that does not know `hostBindings` still rejects the new field, and a client that does
not support direct `mcp_browser` exposure must not receive the plugin version that depends on it
first. The new Browser Use Skill offers an old client no guess-based fallback. Publishing new
content requires a package version bump; published content is never overwritten.

History: going from 1.0.1 to 1.0.2, Browser Use moved to the extended manifest V1. That is a record
of a format migration, not a statement about the current version; whether a region lists the plugin,
and at which version, is answered by that region's catalog and manifest.

## Computer Use

`computer-use` declares `computer.use@1` and is delivered to Desktop only, installed and managed by
the user. The Binding requires the `computer-use` Skill in the package, whose runtime name is
`computer-use:computer-use`. Desktop keeps the existing `computer_*` tool names and opens them only
when an interactive session explicitly selects computer control, the plugin is enabled and the
permission checks pass. The plugin package supplies metadata, an icon and operating instructions;
the native driver, system authorisation, preview and stop control remain in the app. It needs a
Desktop release that supports the capability; an older version cannot gain the native capability by
installing the package alone.
