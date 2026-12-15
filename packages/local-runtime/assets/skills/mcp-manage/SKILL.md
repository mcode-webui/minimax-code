---
name: mcp-manage
description: >-
  Manage the MCP servers configured for the current MiniMax Code profile: list
  and search them, read one server's settings, add, update, enable, disable or
  remove one. Use when the user asks which MCP servers are configured or asks
  to change one.
descriptions:
  zh-Hans: 管理当前 profile 的 MCP 服务器：查看、搜索、读取配置，新增、修改、启用、停用、删除。
---

# MCP server management

- Scope: the servers configured in the current profile. This Skill does not
  scan the filesystem, PATH, local ports, package registries or project files
  to infer servers that were never registered.
- Read the current configuration before changing it.
- Create, update or delete a server only after the user explicitly asks for or
  approves that exact change.
- Treat environment variables and request headers as secrets. They can be
  written but are never returned; never print, log or restate their values.
- Prefer the narrowest configuration that meets the need. Do not add
  credentials, write permissions or extra servers without an explicit request.
- A local-process server is configured with its command, arguments and
  environment; a remote server with its URL and headers. Never combine the two
  shapes. Disable a server instead of deleting it when the user only wants it
  off.
- Before a change, state the server name, transport, endpoint or command,
  enabled state, and whether credentials will be stored. Then make the change
  and read the server back.
- A successful write confirms stored configuration only, not endpoint
  reachability, authentication, server start-up or tool availability. Report
  configuration status separately from connectivity.
- Write everything shown to the user in the language the user is using.
