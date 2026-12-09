# Writing a MiniMax Code plugin

This page is the path an outside author takes: from nothing to a plugin package that passes the
same validation the official CI runs. The point is to find a format problem locally, before you
submit.

## 1. Get the environment working

```bash
git clone https://github.com/MiniMax-AI/minimax-code.git
cd minimax-code
pnpm install
pnpm verify --profile docs
```

The last command has to pass before anything else. It verifies this repository's own publication
boundary, so a clean run tells you your environment is correct — that is the trust anchor for the
rest of the path.

## 2. Create a plugin package

A plugin is a directory whose root contains `.minimax-plugin/plugin.json`:

```text
my-plugin/
  .minimax-plugin/plugin.json
  skills/research/SKILL.md
  my-tool.mcp.json
```

A minimal manifest:

```json
{
  "schemaVersion": 1,
  "name": "my-plugin",
  "version": "0.1.0",
  "description": "One sentence on what this plugin does.",
  "author": "Your name or organization",
  "icon": "icon.png",
  "category": "Code",
  "exampleQueries": ["use it to do one concrete thing"],
  "apps": [],
  "mcpServers": ["my-tool.mcp.json"],
  "skills": ["skills/research/SKILL.md"]
}
```

`name` must match the directory name. `category` is one of `Office`, `Studio`,
`Design & Sites`, `Code`, `Business`, `Sales`, `Productivity`, `Science & Healthcare`,
`Education`, `Other`. At least one of `apps`, `mcpServers`, `skills` and `hooks` must be
non-empty.

Every field and constraint is in [Plugin package format V1](package-format-v1.md).

## 3. Validate locally

```bash
node tools/plugins/validate-plugin.mjs path/to/my-plugin
```

Or through the repository script:

```bash
pnpm check:plugin path/to/my-plugin
```

This runs the validator that defines the plugin format (`tools/plugins/validate-plugin.mjs`). It is
not currently part of `pnpm verify --profile docs` or of the CI workflows, so a local pass is
necessary but does not itself guarantee that CI ran the same check. It checks that:

- the manifest satisfies `schemas/plugins/plugin-v1.schema.json`;
- every referenced App, MCP and Hook file exists and satisfies its own schema;
- every Skill's frontmatter carries a `name` matching its directory and a non-empty `description`;
- every path is a portable ASCII path as V1 defines it (no absolute paths, no `..`, no
  backslashes, no Windows reserved names).

Exit code `0` means it passed, `1` means problems were found, `2` means it was called wrongly.

## 4. Submit

Once validation passes, submit the plugin through the repository's contribution flow: open an
issue describing the plugin and the scope of the change, then send a pull request from your fork.
Include the real `validate-plugin.mjs` output in the pull request description.

## 5. What this validation does not cover

A local pass is **not** a publishing approval. The official marketplace validator runs these at
submission time:

- catalog membership — whether the plugin enters the official catalog at all;
- cross-file capability closure — that the manifest's references and the real file tree agree
  exactly;
- archive size, the entry limit, and the `content_digest` computation;
- real-byte validation of the icon and of the showcase media.

So do not read a local pass as "ready to list". It proves the package is **correctly formed**, not
that its **contents are acceptable**.

## 6. Reference

| Topic | Document |
| --- | --- |
| Package format, path contract, safety limits, digest | [package-format-v1.md](package-format-v1.md) |
| Host Binding extension | [host-bindings.md](host-bindings.md) |
| Showcase configuration | [showcases.md](showcases.md) |
| JSON Schemas | `schemas/plugins/` |
| Path and digest reference vectors | `test-vectors/plugins/` |
