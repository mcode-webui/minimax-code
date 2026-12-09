// Every module map in this repository, and the source tree it claims to enumerate.
//
// This file is the single declaration of module-map scope. A map's tables name
// directories relative to the `root` below; `scripts/check-module-map.mjs` reads
// them, proves each path exists, and proves that every source directory under
// `root` is either named by the map or covered by one of the `aggregates`.
//
// An aggregate is a directory whose contents the owning map deliberately folds
// into one row and describes in prose — a fan-out of one-directory-per-something
// (one directory per feature, one directory per component of a vendored engine).
// It is declared here rather than inferred from the document so that the
// exemption is reviewable in one place, next to its reason. Adding an aggregate
// widens what the reverse check tolerates; it does not widen what the map says.
//
// What an aggregate covers is its whole subtree, not only its direct children.
// Measured on this tree, 147 source directories sit two or more levels below the
// aggregates declared here; a row per descendant would trade the readable grouping
// for a precision these maps were never meant to carry. The cost is stated rather
// than hidden: a directory added inside an aggregate is covered without a map row
// and no check reports it. What the gate does catch is the exemption outliving what
// it exempted — an aggregate that no longer holds source files fails.

/**
 * @typedef {object} ModuleMapScope
 * @property {string} doc Repository-relative path of the module map.
 * @property {string} root Repository-relative source root the paths resolve against.
 * @property {Array<{ path: string, reason: string }>} aggregates Directories whose children are covered as a group.
 */

/** @type {readonly ModuleMapScope[]} */
export const moduleMaps = [
  {
    doc: "packages/webui/docs/architecture/module-map.md",
    root: "packages/webui/src",
    aggregates: [
      {
        path: "client/features",
        reason:
          "one directory per business; each business directory is named in the map's prose, and its five roles are described once rather than twenty-one times",
      },
    ],
  },
  {
    doc: "packages/harness/docs/architecture/module-map.md",
    root: "packages/harness/src",
    aggregates: [
      {
        path: "agent-host/assembly",
        reason:
          "one directory per assembly concern (capability prep and tool catalog, payload transforms, plugin hooks, PTC catalog, host capabilities); the stage row names each",
      },
      {
        path: "agent-host/preparation",
        reason: "config, system-prompt assembly and inline media are the parts of reading one Turn's input",
      },
      {
        path: "agent-host/execution",
        reason:
          "the executor, model hooks, PTC execution and its session store, the turn-state layer; the stage row names each",
      },
      {
        path: "agent-host/runner",
        reason:
          "one directory per policy concern (policy gates, gateway, reminder, prompt suggestion, observability, output, PTC); the stage row names each",
      },
      {
        path: "agent-host/compaction",
        reason: "diagnostics and model calls are the two parts of turn-time compaction",
      },
      {
        path: "agent-host/history",
        reason: "the background projection is the one part of the history stage that runs off the Turn",
      },
      {
        path: "compaction/algorithm",
        reason: "the algorithm's planning steps are one implementation, described once in the map",
      },
      {
        path: "compaction/execution",
        reason: "the execution adapter and its request projection are the application half of one compaction",
      },
      {
        path: "context-usage",
        reason: "the token counters and their provider adapters are one context-usage subsystem",
      },
      {
        path: "engine/history",
        reason: "canonical history planning belongs to the one engine kernel",
      },
      {
        path: "engine/kernel",
        reason: "instance state, in-flight calls and run yield are the engine's own kernel",
      },
      {
        path: "engine/reference",
        reason: "reference hosts demonstrate the host contract; they are examples, not a second implementation",
      },
    ],
  },
  {
    doc: "packages/local-runtime-v2/docs/architecture/module-map.md",
    root: "packages/local-runtime-v2/src",
    aggregates: [
      {
        path: "service/assignment",
        reason:
          "orchestration, permission, review checks, state, text review and verdict are the parts of one assignment system; its row names each",
      },
      {
        path: "service/bunny",
        reason:
          "conversation search, memory, orchestration, reactions, read state, reset and telemetry are the parts of the coordinator's one space",
      },
      {
        path: "service/memory-system",
        reason:
          "adapters, contracts, execution, model calls, orchestration, consolidation and policies are the parts of one memory system",
      },
      {
        path: "service/permission",
        reason: "approval, decision, protected roots and rules are the parts of one permission system",
      },
      {
        path: "service/content-safety",
        reason: "the api and transport halves belong to the one content-safety service",
      },
      {
        path: "service/browser-use",
        reason: "assets and program are the browser service's own subdirectories",
      },
      {
        path: "service/background-bash",
        reason: "the shared task helpers belong to the background bash executor",
      },
      {
        path: "service/plugin-system",
        reason:
          "one directory per plugin concern (package, runtime, mcp, skill, app); the subsystem row names each",
      },
      {
        path: "service/turn-system",
        reason:
          "one directory per local turn concern (agent-host binding, execution, compaction, lifecycle, persistence); the subsystem row names each",
      },
      {
        path: "service/mcp",
        reason: "tools and runtime are the two halves of one MCP service",
      },
      {
        path: "service/sandbox",
        reason: "backend and observability belong to the sandbox service",
      },
      {
        path: "service/v1-conversation-compat",
        reason: "the attachments converter is part of the one compatibility shim",
      },
      {
        path: "service/cron",
        reason: "orchestration and adapters belong to the cron service",
      },
      {
        path: "service/session-system",
        reason:
          "one directory per session concern (queue, stream, messages, sessions, projects, files, usage, diffs, fork, mutation, legacy-migration); the subsystem row names each",
      },
      {
        path: "service/plan",
        reason: "the questionnaire admission path belongs to the plan service",
      },
      {
        path: "service/agent",
        reason: "storage, builtin, domain and application are the four parts of the agent service",
      },
      {
        path: "service/miniapp",
        reason: "supervisor, process hosts and the agent bridge belong to the mini-app service",
      },
      {
        path: "service/prompt-config",
        reason: "storage and runtime are the two halves of prompt configuration",
      },
      {
        path: "service/model-system",
        reason:
          "catalog, resolution, management and connectivity belong to the model system",
      },
      {
        path: "service/workspace",
        reason: "snapshot and operations belong to the workspace service",
      },
      {
        path: "service/channel-system",
        reason: "delivery belongs to the channel system",
      },
      {
        path: "infra/db/migrations",
        reason:
          "one directory per migration family (session, cron, agent, miniapp, runtime, plugin, canvas); the migrations row names each family",
      },
    ],
  },
  {
    doc: "packages/tui/docs/architecture/module-map.md",
    root: "packages/tui/src",
    aggregates: [
      {
        path: "tui/features",
        reason:
          "one directory per interactive feature; each is named in the map's prose, and the feature contract is described once",
      },
      {
        path: "tui/engine",
        reason:
          "the retained terminal engine and its component set; its internals are the Pi fork, not product structure",
      },
      {
        path: "tui/controller",
        reason:
          "one directory per controller family (interaction, run, product, projection, runtime); the controller row names each",
      },
      {
        path: "tui/shell",
        reason: "the welcome flow is one part of the shell",
      },
      {
        path: "tui/transcript",
        reason: "presentation is the render half of the transcript",
      },
      {
        path: "tui/widgets",
        reason: "the editor widget is one part of the widget set",
      },
    ],
  },
  {
    doc: "packages/local-runtime/docs/architecture/module-map.md",
    root: "packages/local-runtime/src",
    aggregates: [
      {
        path: "api/routes",
        reason: "one module per HTTP surface; the api row names the surfaces",
      },
      {
        path: "channels/adapters",
        reason:
          "one directory per IM platform (feishu, telegram, wechat); the channels row names each",
      },
      {
        path: "sessions/ledger",
        reason: "the ledger is one store under the sessions row",
      },
      {
        path: "sessions/snapshot",
        reason: "the snapshot store is one store under the sessions row",
      },
      {
        path: "sessions/writer",
        reason: "the writer is one store under the sessions row",
      },
      {
        path: "sessions/projection",
        reason: "the SQLite projection is one store under the sessions row",
      },
      {
        path: "persistence/layout",
        reason: "the on-disk layout helpers are one part of persistence",
      },
      {
        path: "persistence/migration",
        reason: "the migration steps are one part of persistence",
      },
      {
        path: "skills/remote",
        reason: "the remote skill hub is one part of the skill service",
      },
      {
        path: "hooks/engine",
        reason: "the hook engine and its builtins are one part of the hook support",
      },
      {
        path: "context/token-counter-adapters",
        reason: "the token-counter adapters are one part of context accounting",
      },
      {
        path: "services/cu",
        reason: "the Computer Use singleton is one part of the service shelf",
      },
    ],
  },
];

/**
 * Directory names that are never required in a module map, wherever they appear
 * under a governed root. Each entry is a rule a reviewer can read; nothing is
 * skipped implicitly. A directory that holds no source file directly is also out
 * of scope, because the reverse check asks about source structure, not media or
 * empty scaffolding.
 *
 * @type {readonly { name: string, reason: string }[]}
 */
export const exemptDirectoryNames = [
  { name: "node_modules", reason: "installed dependencies" },
  { name: "dist", reason: "build output" },
  { name: "dist-webui", reason: "build output" },
  { name: "dist-webui-package", reason: "build output" },
  { name: "fixtures", reason: "test fixtures, not source structure" },
  { name: "__fixtures__", reason: "test fixtures, not source structure" },
  { name: "__snapshots__", reason: "test snapshots, not source structure" },
  { name: "generated", reason: "generated source; the generator owns its layout" },
  { name: "__generated__", reason: "generated source; the generator owns its layout" },
];

/** File extensions counted as source when deciding whether a directory is in scope. */
export const sourceExtensions = [".ts", ".tsx", ".mjs", ".cjs", ".js"];
