# Local runtime, configuration and troubleshooting

Read this reference for questions about the local MiniMax Code runtime itself: where its
configuration and data live, how a change takes effect, which Skill answers a management question,
and what to check when something does not respond. Product facts, plans and official documentation
questions follow the main Skill body instead.

## What the local runtime is

MiniMax Code runs a local runtime that owns Agents, conversations, memory, MCP server settings,
IM routing and skills. Its default data directory is `{{DATA_DIR}}/`, and a profile has its own
under `{{DATA_DIR}}-<profile>/`. Agents operate it through built-in tools and file edits; there is
no command line to shell out to for these surfaces, and this distribution provides no IM
route-rule editing.

## Which Skill answers which question

| User question                                          | Where to go                                                                       |
| ------------------------------------------------------ | --------------------------------------------------------------------------------- |
| Which Agents exist, or add / change / remove one       | `agent-manage`                                                                    |
| Which conversations exist, their history, rename, fork | `session-manage`                                                                  |
| Hand work to another conversation, stop or wait on one | `session-dispatch`                                                                |
| Which MCP servers are configured, or change one        | `mcp-manage`                                                                      |
| Something should happen later or on a schedule         | `cron-manage`                                                                     |
| What to keep in memory and where                       | `memory-manage`                                                                   |
| Feishu or Telegram messages reach the wrong Agent      | `mavis` (IM routing boundary in `references/im.md`)                                |
| Install, edit, move or remove a skill                  | `skill-management`                                                                |
| A skill script fails on Windows                        | `windows-tool-bootstrap`                                                          |
| Create a new Agent with a full definition              | `create-agent`                                                                    |
| Feishu / Lark business operations                      | `lark-tools`                                                                      |
| Create or improve a skill                              | `skill-creator`                                                                   |
| Run location, worktrees, branch workflow               | Start a new chat and pick the run location in the app. The current chat's run location cannot be changed. If the user explicitly asks for a worktree from the command line, follow the repository's own docs or the user's command. |

## Configuration

Configuration is file-based:

- `{{DATA_DIR}}/config.yaml` holds providers, API keys and the model whitelist.
- `{{DATA_DIR}}/mcp.json` holds MCP servers.
- A profile's data lives under `{{DATA_DIR}}-<profile>/`.

A configuration change affects new conversations; an existing conversation keeps the runtime
context it started with until it rotates.

The runtime lifecycle belongs to the MiniMax Code app (or the embedded CLI runtime), not to a
daemon command. When the runtime seems down, or a configuration change needs a full reload,
restart the app.

## Executing a change the user asked for

1. Match the request to the Skill that owns it.
2. Explain what will change.
3. Ask for confirmation before a destructive or irreversible write, unless the Skill that owns it has its own
   rule; then follow that Skill.
4. Make the change with that Skill's tools, or by editing the file directly.
5. Read the result back and tell the user when it takes effect.

Questions about developing the MiniMax Code codebase itself belong to the repository's own docs and
engineering skills, not here.

## Troubleshooting

| Symptom                                    | Cause and fix                                                                                        |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| Local runtime not responding               | Restart the MiniMax Code app; check the profile, since profile data lives under `{{DATA_DIR}}-<profile>/` |
| A configuration or model change is ignored | An existing conversation keeps its old configuration; open a new one, or rotate it from the app        |
| A new model is missing from the picker     | It is missing from the provider whitelist in `config.yaml`                                            |
| A Feishu message reaches the wrong Agent   | IM route-rule editing is unavailable in this distribution; load `mavis` and read its IM routing boundary. Account binding is not route rules. |
| A long conversation is slow                | Compress or rotate it from the app                                                                     |
| Deeper issues, such as a lock or a runtime error | Read the local-runtime logs under `{{DATA_DIR}}/logs/` or `{{DATA_DIR}}-<profile>/logs/`         |
