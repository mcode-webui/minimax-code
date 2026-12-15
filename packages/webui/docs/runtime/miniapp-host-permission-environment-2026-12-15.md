# Mini App 宿主环境与权限差异开发文档（2026-12-15）

本文是事项 38 / Phase 4 宿主适配与 Phase 6 条目验收的固定开发文档，依据固定 e712 计划
`webui-desktop-plugin-miniapp-auth-gap-inventory-2026-12-14.md`（SHA256 `8e88f06416f75cb84a372ae9d4ef6008593fc1fc91ef4296ff97470407c2bde3`）及 e716 复审结论编写。
旧固定原文不修改；本文固定后，后续修订另建版本文件并在事项 38 记录新路径与 SHA256。

基线工作区：`/home/fectivnfy/orca/workspaces/minimax-code/desktop-miniapp-p4`，分支 `feat/desktop-miniapp-p4`，
文档基线提交 `c41b4bf7ab6df165b560af8abf30b0e74922afb4`。本文中的“已接通”只表示当前分支有实现及可判伪测试；
“需真实环境验收”表示代码/单测存在但真实浏览器、真实账号、真实网络/模型/外部工具尚未执行；
“平台限制/降级”表示浏览器 WebUI 无法保留 Desktop 原生语义，只能明确降级；未执行的结论不写成通过。

本轮排除项保持不变：computer-use 操作电脑原生层、插件外观扩展（主题/壁纸/开机动画/面板配色/桌宠）。
插件外观扩展和 OS seam 相关能力不在本文实现范围；涉及 OS 打开的任务只列依赖与降级路径。

---

## 1. 结论摘要（截至基线提交）

| 领域 | 当前分支状态 | 判定 |
| --- | --- | --- |
| Mini App manifest 读取/校验 | 支持旧字段 `agentAccess`、`toolAccess`、`deviceAccess:["microphone"]`、`hostConnectorAccess`、`engines`、`surface.window`（只接收不生效）；拒绝 `permissions`、`hostAccess`、`fileHandlers`，拒绝 `device:camera`/`notifications` | **部分接通；新权限模型/主机/文件声明需实现** |
| 权限目录与存储 | 旧词汇 `agent:session.run` / `agent:session.read` / `tool:call` / `device:microphone` / `connector:<provider>`；按 `plugin_id+plugin_source` 存 disabled 行；未声明项拒绝写 | **已接通旧模型；与 Desktop 3.1.24 公共 ID、存储键映射及 host/device 新域存在差距** |
| Agent 权限生命周期 | `agent:session.run` 逐请求检查并在关闭开关时 abort 运行中 run；`agent:session.read` 逐请求检查 | **run 已接通；session.read 对已打开 observe 的撤销结束行为需核实/补齐** |
| Tool 权限与审批 | `tool:call` 声明+开关逐次检查；工具审批提示、全局规则/模式、allowAlways、审计有实现与单测 | **已接通（旧 ID）；需随新权限模型迁移并补 in-flight 撤销契约测试** |
| Connector 权限 | `hostConnectorAccess.providers` 声明→`connector:<provider>` 开关；子进程 connector IPC 与页面 tool 通道使用 host connector gateway；开关变化有测试 | **运行时通道已接通；连接器账号授权/凭据需真实账号与 P2/云连接，尚非端到端验过** |
| 页面桥 `window.mcode.miniapp` | `message.append`、`agent.*`、`tools.list/request/call`、`window.*`、`speech.transcribe`；`window` 为浏览器内浮层（非原生窗口） | **旧页面桥已接通；与 Desktop 3.1.24 的 `window.miniapp`/`session.*`/`host.*`/`files.*`/`tool.request` 存在 API 差距** |
| Host 桥 (`host.composer/ui/navigation`) | 无实现；无 `host:navigation.read` 权限 | **需实现** |
| Files 桥与 `fileHandlers` | 无 `files.subscribe`、无 `fileHandlers` manifest、无宿主文件打开投递 | **需实现** |
| iframe 设备权限 | 仅 `device:microphone`；开关开启时 iframe `allow="microphone"`，切换时更换 key 重载文档；无 camera/notifications | **microphone 已接通（真实浏览器未验）；camera/notifications 需实现或平台降级** |
| Speech | 运行时 ASR 服务、代理 `/__miniapp/<id>/speech/transcribe`、桥 `speech.transcribe`、`device:microphone` 检查、代理 SSE 单测/应用单测存在 | **已接通（代码/测试）；真实 ASR 后端与麦克风样本未验** |
| 文件预览/下载/OS 打开 | WebUI 已有工作区文件预览/媒体/HTML 预览与浏览器下载、会话下载、Design 媒体下载；无 Mini App 文件打开桥；本分支无通用 OS 外部打开 seam | **宿主预览/下载部分已接通；Mini App files 与 OS 打开需实现/平台降级，OS seam 依赖 P3/P5d** |
| 运行隔离/租约/生命周期 | 共享本地代理端口+路径分段+路由 shim+凭据；Node 子进程、owner socket/port 记录、supervisor、内存休眠/恢复、更新重启、presentation lease、owner gate 均有实现与单测 | **大部分已接通；共享端口同源隔离弱于 Desktop 每应用独立 loopback origin；真实双客户端/浏览器验收未做** |
| 14 台本机 Mini App | 12 个官方缓存包 + 2 个本地包的服务端声明均为旧字段（`agentAccess`/`hostConnectorAccess`/`surface.window`），现有读取器可解析其旧格式；未逐个在 WebUI 真实入口打开 | **条目级静态记录；P6 真实入口验收未完成** |

---

## 2. Desktop 3.1.24 行为证据

以下均为 Desktop 解包目录 `minimax-webui/app/...` 的只读证据，不复制进仓库：

### 2.1 Manifest 与权限模型

- `app/node_modules/@mavis/local-runtime-v2/dist/service/plugin-system/plugin/package/miniapp/validation.js`
  - `MINIAPP_FIELDS` 允许 `permissions`、`hostAccess`、`fileHandlers`、`surface.widget` 等。
  - `readPermissions`：`permissions` 与旧字段互斥；`permissions` 为分组对象，未知组/未知项/重复项失败；旧字段 `agentAccess`/`toolAccess`/`deviceAccess`/`hostAccess`/`hostConnectorAccess` 仍读取同一权限集。
  - `surface` 接受 `path`、`window`、`widget`；`window` 字段由窗口模块消费；`readFileHandlers` 校验 `{id,path,extensions}` 并由共享 `validateMiniAppFileHandlers` 二次校验。
- `app/node_modules/@mavis/shared/dist/miniapp-permissions.js`
  - 域：`agent`、`session`、`tool`、`device`、`host`、`connector`。
  - 公共权限 ID：`agent:run`（表示 `agent.run`）、`session:read`（表示 `session.read`）、`tool:call`、`device:microphone|camera|notifications`、`host:navigation.read`、`connector:<provider>`。
  - 存储兼容映射 `MINIAPP_STORED_PERMISSION_KEY = { 'agent:run': 'agent:session.run', 'session:read': 'agent:session.read' }`；`storedMiniAppPermissionKey`/`currentMiniAppPermissionId` 双向转换。旧版把 `agentAccess:['session.run']` 映射为 `agent.run` 能力，`session.read` 保持 `session.read`。
  - `parseMiniAppPermissionList` 校验完整列表；`miniAppPermissionVerdict` 区分 `NOT_PERMITTED`（未声明）与 `PERMISSION_DENIED`（已声明但关闭）。
- `app/node_modules/@mavis/shared/dist/miniapp-host.js`
  - `hostAccess` 仅允许 `navigation.read`。
  - `host.ui` 状态仅 `{theme, language}`；`host.navigation` 状态 `{key, view, overlay}`；`open` 目标白名单：`home`、`plugins`、`schedule`、`settings`（可选 `appearance`/`language`）、`session`（仅 `source:'local'`）；`navigation.open` 必须用户手势激活；错误码集合 `invalid_request`/`not_permitted`/`permission_denied`/`host_unavailable`/`unsupported_source`/`unsupported_target`/`target_unavailable`/`result_unknown`。
- `app/node_modules/@mavis/local-runtime-v2/dist/service/plugin-system/plugin/package/miniapp/permissions.js`
  - `declaredMiniAppPermissions` 展开顺序：connector（providers）、agent、tool、device、host；agent 能力经 `MINIAPP_SWITCH_BY_CAPABILITY` 转为存储开关 ID。

### 2.2 页面桥与预加载

- `app/dist/main/modules/browser/miniapp-preload.js`
  - 同时暴露 `window.miniapp`（当前）和 `window.mcode.miniapp`（旧壳，带 `MINIAPP-DEP-*` 弃用告警与旧失败形状）。
  - 页面命名空间：`message.append`（弃用别名）、`agent.*`、`session.{list,get,observe}`、`tool.request`（仅 request，且要求用户激活）、`window.*`、`host.{composer.append,ui.getState,ui.subscribe,navigation.getState,navigation.subscribe,navigation.open}`、`files.subscribe`、`speech.transcribe`、`capabilities.has`。
  - 页面能力表 `MINIAPP_PAGE_CAPABILITIES`（31 项，见 `@mavis/shared/dist/miniapp-surface.js`）包含 `agent.*`、`files.subscribe`、`host.*`、`message.append`、`session.*`、`speech.transcribe`、`tool`/`tool.request`、`window.*`；Node 能力表独立。
  - 失败形态：除 `host`/`files` 外返回 `Error`；`host`/`files` 返回普通 `{code,message}`；旧壳把 `permission_denied` 归一为 `not_permitted`。
- `app/dist/main/modules/browser/miniapp-host-preload.js` / `miniapp-host.js`
  - `host.ui`/`host.navigation` getState/subscribe（10 秒读取超时）；`host.navigation.open` 65 秒超时；`navigation` 订阅依赖 `host:navigation.read`，权限撤销时立即结束订阅并置 `permission_denied`；隐藏页面/无导航状态时订阅暂停。
  - `host` 状态由 Host 文档发布（`publish` 校验 epoch、view/overlay/language 等白名单字段）。
- `app/dist/main/modules/browser/miniapp-files-preload.js` / `miniapp-file-open.js`
  - `files.subscribe(listener,{onError})` 由宿主按 tab/run 排队投递文件 `open` 事件，页面订阅后重放；页面文档结束或 run 变化丢弃队列；重复订阅共享 Main 订阅。
  - `miniapp-surface.js` 通过 `deliverFileOpen` 调用 broker；`miniAppFiles.ipc.js` 仅在主进程注册 IPC。

### 2.3 设备权限、网络与隔离

- `app/dist/main/modules/browser/miniapp-device-permissions.js`
  - Electron 分区级权限门：`microphone`/`camera` 需对应 `deviceAccess` 声明且 `device:<item>` 开关开启；`notifications` 需 `device:notifications` 开关开启；每次 request/check 读取开关快照，权限关闭后下一次请求被拒绝；无声明/未知权限一律拒绝。
- `app/dist/main/modules/browser/miniapp-loopback-auth.js` / `miniapp-loopback-origin.js`
  - 每个 Mini App tab 的 loopback origin 独立；仅已注册 tab 的主框架或同源 frame 获得 Host 签发的 loopback 凭据；外源 iframe 不能借用凭据。
- `app/dist/main/modules/browser/miniapp-file-open.js` / `miniapp-content-preview.js` / `miniapp-preview-cache.js`
  - 文件打开队列与页面快照缓存（快照只截获可见已加载页面，不重新请求数据）。
- `app/dist/main/modules/browser/miniapp-attention.js` / `miniapp-window-handle.js` / `miniapp-detached-window.js`
  - 原生窗口/独立窗口/注意力语义；WebUI 浏览器无法保留原生窗口语义。

### 2.4 14 个本机 Mini App 固定证据

e712 附表 `desktop-cached-miniapps.tsv` 固定了 14 项（12 官方缓存包 + 2 本地包；`minimax-stocks` 只有数据目录，无包 manifest，不计入 14）。
当前机器只读抽查 12 个官方 `miniapp/miniapp.json` 与 2 个本地 `miniapp.json` 的声明摘要如下：

| Mini App | 来源 | surface / window 声明 | agentAccess | connector | MCP endpoints / 外部依赖 | 当前 WebUI 判定 |
| --- | --- | --- | --- | --- | --- | --- |
| `ai-node-canvas` | official 1.22.10 | `/canvas`；1280×820，min 720×480，resizable，frame=true | `session.run` ×4 | `matrix` | `canvas` | 宿主/权限/工具基础通路存在；connector `matrix` 需真实账号连接；frame=true 仅能映射浏览器浮层框，原生边框语义为平台降级；真实打开未验 |
| `cutline` | official 0.2.0 | `/editor`；1280×820，min 720×480 | — | — | `cutline` | 需实现/验证：真实包打开 + MCP 工具通道；当前无专用权限缺口 |
| `disk-insight` | official 1.0.2 | `/dashboard`；1120×780，min 720×520 | `session.run` ×2 | — | — | agent run 与工具审批/规则有实现；高危文件删除确认走 tool 规则/审批（真实运行未验） |
| `email-workbench` | official 1.2.9 | `/email` | — | `email_workbench_credentials` | `email-workbench` | connector 权限开关存在；真实连接器凭据/账号需真实环境及 P2/云连接验收 |
| `minimax-bot` | official 0.7.44 | `/bot`；1180×780，min 720×480 | `session.run` | — | `minimax-bot` | agent run/MCP 基础存在；真实条目未验 |
| `minimax-pet` | official 0.9.1 | `/pet`；280×340，frame=false，transparent，alwaysOnTop，skipTaskbar，clickThrough | `session.read` | — | — | **平台限制/降级**：浏览器无法表达桌宠透明/置顶/跳过任务栏/点击穿透；只能普通标签/浮层降级，不保留产品语义 |
| `minimax-photo` | official 0.2.39 | `/` | `session.run` | — | `retouch-images` | agent/MCP 基础存在；真实模型/工具与条目打开未验 |
| `minimax-video` | official 1.1.8 | `/dashboard`；1440×940，resizable | `session.run` | — | `openchatcut`；本地渲染/外部依赖 | 宿主通路存在；真实渲染依赖/网络/模型工具未验，依赖环境需 P6 真机确认 |
| `repo-xray` | official 1.0.0 | `/dashboard`；1360×900，resizable | — | — | — | 无特殊权限；真实条目打开未验 |
| `self-drive-route-planner` | official 0.8.2 | `/` | — | — | `route-planner`；高德 key/外部服务 | 需真实外部 key/连接器/网络环境；当前不宣称可用 |
| `wechat-miniprogram-preview` | official 0.5.0-rc.6 | `/preview` | — | — | `wechat-preview`；依赖微信开发者工具 | 需真实外部工具/环境；当前不宣称可用 |
| `xinyu-daily` | official 1.1.0 | `/dashboard` | `session.run` | — | — | agent 基础存在；真实条目未验 |
| `example-hello` | local | `/dashboard` | — | — | — | 本地包来源列表有实现与单测；本机包位于 Desktop session workspace，需真实入口安装/列表/打开验收 |
| `calculator` | local | `/calculator` | — | — | — | 同上 |

说明：上述 14 份 manifest 均使用旧字段（`agentAccess`/`hostConnectorAccess`/`surface.window`），没有使用 `permissions` 对象、`hostAccess`、`deviceAccess` 或 `fileHandlers`；当前目标读取器可解析其旧格式，但这只是声明级检查，不等于 WebUI 已导入、启动并通过每个真实入口。两项本地包位于 Desktop 会话工作区的 `miniapps/` 下，WebUI 运行时数据目录是否已安装需在 P6 用真实宿主确认。

---

## 3. WebUI 当前证据（基线 `c41b4bf7`）

### 3.1 Manifest / 权限词表

- `packages/shared/src/miniapp-surface.ts`
  - `MINIAPP_DEVICE_ACCESS_ITEMS = ['microphone']`；
  - `MINIAPP_AGENT_ACCESS_ITEMS = ['session.run','session.read']`；
  - `MINIAPP_PERMISSION_DOMAINS = ['connector','agent','tool','device']`；
  - `miniAppPermissionId` / `parseMiniAppPermissionId` 只接受上述旧域名；无 `host`、无 camera/notifications、无 stored-key 映射、无 `parseMiniAppPermissionList`/`miniAppPermissionVerdict`。
- `packages/local-runtime-v2/src/service/plugin-system/plugin/package/miniapp/validation.ts`
  - `MINIAPP_FIELDS` 不含 `permissions`、`hostAccess`、`fileHandlers`；
  - `SURFACE_FIELDS = ['path','window']`，`surface.window` 只接受不生效（注释明确说明）；
  - `readAgentAccess` 只接受 `session.run`/`session.read`；`readDeviceAccess` 只接受 `microphone`；`readHostConnectorAccess` 只接受 `{providers}`；
  - 无 `readPermissions` 分组解析、无新旧字段互斥校验、无文件处理器校验。
- `packages/local-runtime-v2/src/service/plugin-system/plugin/runtime/miniapp/permissions.ts`
  - `declaredMiniAppPermissions` 生成 `agent:session.run`/`agent:session.read`、`tool:call`、`device:microphone`、`connector:<provider>`；
  - 单测 `packages/local-runtime-v2/test/unit/plugin-system/miniapp-permissions.test.ts` 与 `miniapp-manifest.test.ts` 固定了当前旧词表（含拒绝 `device:camera`、忽略 `surface.window`）；
  - `packages/agent-extension/src/miniapp-diagnostics.ts` 已有 `permissions`、`hostAccess`、`camera`/`notifications`、`fileHandlers` 的诊断文案，但运行时读取器尚未支持，形成“文案先于能力”的不一致。
- 存储：`packages/local-runtime-v2/src/infra/db/migrations/plugin/migration-0050-create-plugin-miniapp-permission.ts` 与 `repository.ts` 的 `listDisabledMiniAppPermissions`/`setMiniAppPermissionEnabled`/`deleteMiniAppPermissions`；默认 absent/enabled=1 为开启，写 disabled 行；`controller.ts` 仅允许切换 manifest 已声明项并在变化时 `publish`。WebUI `server/operation/miniapp.ts` 对 `permission` 只校验非空/长度 ≤200，最终由运行时 `setPermission` 校验声明。

### 3.2 页面桥与客户端桥

- `packages/webui/src/server/miniapp/bridge.ts`
  - 注入 `window.mcode.miniapp`；无 `window.miniapp`。
  - 命名空间：`message.append`、`agent`（run/answer/reply/open/models/agents/create/sessions/session/observe）、`tools`（list/request/call）、`window`（getState/update/focus/onDidChangeState）、`speech.transcribe`。
  - 页面能力清单硬编码 14 项：`message.append`、`tools.*`、`agent.run/open/models/agents/create/sessions/session/observe`、`window`、`speech.transcribe`。
  - 无 `session`、`host`、`files`、`tool.request`、`window.*` 细分能力名；无弃用 API shell 和旧失败形状兼容层。
- `packages/webui/src/client/features/miniapp/ui/MiniAppView.public.tsx`
  - iframe 不做 `sandbox`（设计依据 ADR 0020，靠代理 loopback origin 与 iframe 隔离宿主凭据）；
  - `allow={grantsMicrophone ? "microphone" : undefined}`；key 含 `grantsMicrophone ? 'device' : 'no-device'`，开关切换导致 iframe 重建；
  - window 桥请求由 `miniapp-window-bridge.ts` 处理为浏览器内浮层（`mode: 'window'`），不是 Electron 原生窗口；`surface.window.frame/alwaysOnTop/skipTaskbar/clickThrough` 不生效/无原生语义。
- 测试：`packages/webui/test/unit/miniapp-bridge.test.ts`、`miniapp-agent-bridge.test.ts`、`miniapp-agent-observe.test.ts`、`miniapp-tool-bridge.test.ts`、`miniapp-window-bridge.test.ts`、`miniapp-proxy.test.ts`、`miniapp-surfaces.test.tsx`（iframe 麦克风开关）、`miniapp-operations.test.ts`（speech 代理/权限）、`test/integration/miniapp-*`、`test/browser/miniapp-*`（真实浏览器 spec 存在但本会话未执行）。

### 3.3 权限生命周期（当前）

| 权限域 | Desktop 3.1.24 | 当前 WebUI 证据 | 差距 |
| --- | --- | --- | --- |
| `agent.run` | `permissions.agent:['run']`/旧 `agentAccess:['session.run']`；开关 `agent:run`（存储 `agent:session.run`）；撤销中止活动 runs | `agent/gateway.ts` 使用 `MINIAPP_AGENT_RUN_PERMISSION='agent:session.run'`；逐请求检查；`attachSwitches` 监听撤销并 `abortPluginRuns`；`miniapp-agent-gateway.test.ts` 覆盖 run 能力/拒绝 | 公共 ID/新声明格式与存储键映射需实现；旧存储键兼容需保留 |
| `session.read` | `permissions.session:['read']`/旧 `session.read`；开关 `session:read`（存储 `agent:session.read`）；撤销应结束活动 observe/session 读取订阅 | `agent/gateway.ts` 对 list/get/observe 入口做 `MINIAPP_AGENT_READ_PERMISSION='agent:session.read'` 检查；`miniapp-agent-gateway.test.ts` 覆盖 `agent:session.read` off 时拒绝读取 | `attachSwitches` 只处理 RUN 权限撤销，当前未见 READ 撤销关闭活动 observe 的实现/测试（需核实并补） |
| `tool.call` | `permissions.tool:['call']`/旧 `toolAccess`；`tool:call`；关闭后禁止工具列表调用/请求 | `tool-gateway.ts` 每次 list/call 检查 `declaresToolAccess` 与 `tool:call` switch；`tool-approvals`/`tool-rules` 处理 allow/ask/deny、allowAlways、审计；`miniapp-tool-*` 测试 | 旧 ID 与声明格式迁移；in-flight 调用撤销语义需按 Desktop 契约补测试/文档 |
| `connector:<provider>` | `permissions.connector`/`hostConnectorAccess`；`connector:<provider>`；子进程 IPC 与页面工具通道均受控 | `host-connector.ts` 对子进程 `connector.list/call` 检查 provider allowlist + `connector:<provider>` switch（`host-connector.test.ts` 有 disabled/provider 测试）；页面 `tool-host.ts` 的 connector source 未传 `providerAllowlist`（页面只用账号授权 + `tool:call`，与源码注释一致）；`tool-source-connector.ts` 每次 list/call 读 gateway | 需确认真实页面路径的 provider 开关是否与 Desktop 完全一致；真实 connector 连接/凭据不可由当前无账号测试证明；P2/云连接为外部依赖 |
| `device:microphone` | `deviceAccess:['microphone']`/`permissions.device`；Electron request/check 权限门；开关关闭后下一请求拒绝；无声明拒绝 | manifest `deviceAccess` 接受 `microphone`；权限列表可由 UI 开关；`MiniAppView` `allow="microphone"` 并重建 iframe；`speech/transcriber.ts` 每次转写读开关，关闭返回 `not_permitted`；`miniapp-speech*`、`miniapp-surfaces` 测试 | 无 camera/notifications；真实 Chromium getUserMedia 权限与用户授权未验；页面直接 `navigator.mediaDevices.getUserMedia` 与 Desktop Electron 权限门行为需真机验 |
| `device:camera` | `deviceAccess`/`permissions.device:['camera']`；Electron 权限门 | manifest 明确拒绝 `camera`；无 `allow="camera"` | **需实现**（manifest、权限列表、iframe allow/重载、真实浏览器验证） |
| `device:notifications` | `notifications` 声明 + Electron 权限门（request/check 快照） | manifest 拒绝；无权限项/无桥/无 iframe 策略 | **需实现或平台降级**：跨源 iframe 的原生 Notification 与权限策略受浏览器限制，需先验证再决定 host 桥通知/降级；不能推测为等价 |
| `host:navigation.read` | `hostAccess:['navigation.read']`/`permissions.host`；`host.navigation.*`；撤销结束 navigation 订阅 | 无权限域、无 host 桥 | **需实现**（含权限撤销结束订阅测试） |
| 未声明/拒绝/撤销通用规则 | 未声明 `NOT_PERMITTED`，关闭 `PERMISSION_DENIED`；写 only declared；重装/卸载清理；存储键兼容 | `controller.ts` 拒绝未声明项；`permissionSwitches` 发布变化；`agent/gateway.ts` abort run；gateway 逐次检查 tool/connector/speech；DB 设置/清理有集成测试 | 新权限列表 wire 校验（`parseMiniAppPermissionList` 等）、公开 ID/存储映射、host/新设备撤销传播需实现；页面错误形状兼容需实现 |

### 3.4 各宿主能力当前证据

- **Agent**：`service/miniapp/agent/gateway.ts`（run/answer/reply/open/models/agents/create/sessions/session/observe；权限策略 `allowlist` 检查；并发槽；撤销 abort）；`application/session/process-local-miniapp-agent-application.ts`；WebUI `miniapp-agent-bridge.ts`、`server/miniapp/agent-*.ts`、单测/集成测试。  
  结论：**旧页面桥与运行时已接通；真实模型 turn 未验；与 Desktop 新 `session.*` 命名/能力表及 `session.read` 撤销结束有差距**。
- **Tools**：`tool-gateway.ts`、`tool-permissions.ts`、`tool-source-mcp.ts`、`tool-source-connector.ts`、`tool-host.ts`、`tool-sessions.ts`；页面审批 `MiniAppToolApprovals`；测试覆盖工具列表/请求/调用、审批、规则、connector/MCP 来源。  
  结论：**已接通（旧 API）；页面 `tools.*` vs Desktop `tool.request` 命名和用户手势约束存在差异**；页面工具通道没传 `providerAllowlist` 与 Desktop `tool-source-connector` 的页面规则一致，但真实账号 connector 未验。
- **Window**：`miniapp-window-bridge.ts`、`shared/contracts/miniapp-window.ts`、`bridge.ts` 的 `window` 块、`MiniAppView` 浮层布局；测试覆盖 getState/update/focus/onDidChangeState、clamp、拖拽/透明样式。  
  结论：**浏览器内浮层已接通；原生窗口（透明/置顶/跳过任务栏/点击穿透/独立原生窗口）平台限制**；`minimax-pet` 明确降级。
- **Composer**：`bridge.ts` `message.append` → `MiniAppView` postMessage 校验 → `WebuiComposerStore` 追加；`miniAppBridgeAppend` 有单测；Desktop 新 API 为 `host.composer.append`（`message.append` 为弃用别名）。  
  结论：**旧 `message.append` 已接通；`host.composer.append` 需随 Host 桥补齐**；权限上无需 manifest 声明（由用户确认 + 宿主绑定会话/插件）。
- **Speech**：`service/miniapp/speech/{contracts,transcriber,amadeus-client,sse,wav}.ts`、`process-local-miniapp-application.ts` 语音端口、`services.ts` 注入 `AmadeusAsrClient`（token 每次读取）、WebUI `proxy.ts` `/speech/transcribe` + `bridge.ts` `speech.transcribe` + `server/operation/handlers/miniapp.ts` 装配 + `MiniAppView` 设备开关；测试 `miniapp-speech.test.ts`、`miniapp-speech-application.test.ts`、`miniapp-bridge.test.ts`、`miniapp-proxy.test.ts`（speech route）、`miniapp-operations.test.ts`。  
  结论：**代码与单测已接通；真实 ASR 后端、登录态、真实 PCM/麦克风样本和浏览器录音未验**。
- **Connector**：`host-connector-system/*`、`process/host-connector/*`、`tool-source-connector.ts`、`tool-host.ts`、`services.ts` 的 plugin `hostConnectorGateway`；子进程 connector IPC 通过 `miniapp:connector` 帧；`connector:<provider>` 在 `host-connector.ts` 每次检查；manifest `hostConnectorAccess` 在子进程 allowlist 生效。  
  结论：**运行时代码已接通且有单测；WebUI 没有独立连接器管理/OAuth 应用页（由 P2/连接器工作线承担），真实账号连接与凭据未验**。
- **Files / 预览下载 / OS 打开**：
  - WebUI 已有工作区文件预览/媒体/HTML（`client/features/workspace/ui/WorkspaceFilePreview.tsx`、`WorkspaceMediaPreview.tsx`、`WorkspaceHtmlPreview.tsx`、`transport.workspaceFileUrl`），浏览器下载（`browser-dom.downloadBlob`、`workspace-file` 下载、session transfer、Design media），但**没有** Desktop 的 Mini App `fileHandlers`、`files.subscribe` 桥、宿主文件打开队列/投递；也没有通用 `openExternal`/OS 打开 seam（与 P3/P5d 相关，本分支无）。  
  - 结论：宿主预览/下载为**已接通范围**；Mini App files 桥与 fileHandlers 为**需实现**；OS 原生打开为**平台降级/依赖 P5d/P3**（浏览器不可直接调用 OS；需服务端白名单 + 用户手势 + 真实环境验收）。
- **网络与宿主依赖**：
  - WebUI `server/miniapp/proxy.ts` 一个监听端口按路径分段/凭据转发到 loopback 上游；页面只与自身代理交互；Node 子进程由 `node-runtime` 启动（`runner-entry.ts` 用当前 Node/tsx loader，`runner-entry` 与 `host-runner` 运行 `artifacts.node` 入口），提供自己的 loopback 服务；`node-runtime` 提供 owner socket/port 记录、健康检查、进程终止、运行目录与 generation 校验，但**不是 OS 级沙箱**，子进程可按当前用户权限访问本机网络/文件；Desktop 也非强沙箱但拥有独立 Electron 权限门与每应用 loopback origin。  
  - 依赖外部环境的条目（`email-workbench`、`ai-node-canvas` 的连接器账号；`self-drive-route-planner` 高德 key；`wechat-miniprogram-preview` 微信开发者工具；`minimax-video` 本地渲染/外部服务；`minimax-photo`/`minimax-bot`/`disk-insight` 的工具/模型）必须归入 P6 真实环境验收，不能凭静态 manifest 宣称可用。
- **运行隔离/租约/生命周期**：
  - 已实现：共享 proxy 的单端口路由（`proxy.ts`、`route-shim.ts`）、loopback 凭据注入/路径隔离、Node 子进程直接根终止与 owner lease（`owner-lease.ts`、`direct-root.ts`、`port-registry.ts`、`loopback-ownership.ts`）、supervisor 生命周期/更新/重启（`supervisor/*`、`miniapp-update.test.ts`）、内存/休眠/恢复（`memory/*`、`miniapp-memory.test.ts`）、presentation lease（`miniapp-presentation-lease.test.ts`、`miniapp-presenter.test.ts`）、跨客户端停止（`stop-elsewhere.test.ts`）。  
  - 平台差异/风险：WebUI 所有 Mini App 共享一个 loopback origin（`http://127.0.0.1:<proxyPort>`），`route-shim.ts` 通过 injected script 伪造 `localStorage`/`indexedDB`/请求路由并靠代理 Cookie 前缀隔离，但同源页面可直接访问未包装的 `document.cookie`/Cache/Service Worker 等；Desktop 为每 tab 独立 loopback origin 与 Electron 权限门。此隔离差异需在 P4-H7 评估/记录（是否引入独立 origin/端口或明确平台限制），不得在验收中称与 Desktop 等价。  
  - 真实双客户端/真实浏览器下的 lease、休眠、更新仍属“需真实环境验收”。

---

## 4. 开发任务（纳入事项 38）

每个任务必须带可判伪测试与证据；先完成 H1，随后并行 H2–H9；P6 依赖 H1/H4 及真实环境。任务顺序与依赖如下：

### Phase 4 — 宿主适配（整项开发约完成 80% 后集中审核，不逐提交审核）

1. **P4-H1（最高优先，权限/Manifest 词表对齐）**
   - 新增/移植共享权限模块（`packages/shared/src/miniapp-permissions.ts` 及导出/tsconfig），实现 Desktop 新权限域、公共 ID、`storedMiniAppPermissionKey`/`currentMiniAppPermissionId`、`parseMiniAppPermissionList`、`miniAppPermissionVerdict`；保留旧 API 兼容。
   - 在 `plugin/package/miniapp/validation.ts` 支持 `permissions` 分组对象与旧字段互斥、`hostAccess`、`deviceAccess` camera/notifications、`fileHandlers` 声明校验（可先校验+类型，文件投递在 H3 接）；保持 `surface.window` 当前接受策略并记录平台映射（不伪称原生窗口）。
   - 更新 `runtime/miniapp/permissions.ts`、`controller.ts`、`repository.ts`、`agent/gateway.ts`、`tool-gateway.ts`、`host-connector.ts`、`speech/transcriber.ts`、`process-local-miniapp-application.ts` 的 ID/映射；迁移旧存储键（`agent:session.run`↔`agent:run`、`agent:session.read`↔`session:read`）。
   - WebUI 操作/客户端 `miniapp` 类型与权限面板显示新 ID，保持旧存储/旧 manifest 可读；补 `miniapp-manifest.test.ts`、`miniapp-permissions.test.ts`、`miniapp-permission-repository.integration.test.ts` 及 WebUI operation/client-state 测试。
   - 验收：新旧 manifest 互斥/unknown/duplicate/camera/notifications/hostAccess 负例均失败且错误码明确；旧 14 项声明继续解析；存储键新旧互相识别、撤销后回归测试通过。

2. **P4-H2（Host 页面桥 `host.*`）**
   - 依据 `miniapp-host.js`/`miniapp-host-preload.js` 落地 `host.composer.append`、`host.ui.getState/subscribe`、`host.navigation.getState/subscribe/open`；Host 状态由 WebUI shell 提供（theme/language、当前 view/navigation context/overlay 白名单），open 仅在用户手势且 `host:navigation.read` 开时打开 `home`/`plugins`/`schedule`/`settings`/本地 `session`；权限关闭立即结束导航订阅并返回 `permission_denied`/旧壳兼容码；页面文档结束/隐藏/切视图按 Desktop 暂停/清理。
   - 落点：`server/miniapp/bridge.ts`、`server/miniapp/proxy.ts`、`shared/contracts/miniapp-host.ts`、`client/features/miniapp/application/miniapp-host-bridge.ts`、`MiniAppView.public.tsx`、shell 状态发布；测试覆盖白名单/手势/权限撤销/订阅暂停/失败形状。
   - 验收：单测/SSR/桥 VM 测试覆盖每个方法和负例；真实浏览器点击/状态同步列 P6 未验。

3. **P4-H3（Files 页面桥与 `fileHandlers`）**
   - 落地 `shared/contracts/miniapp-files`、`bridge.ts` `files.subscribe`、宿主文件打开 broker（按 tab/run 排队、页面订阅重放、导航/文档结束/run 切换丢弃）、`fileHandlers` 匹配与路由；工作区/文件预览入口可作为文件打开来源（先做宿主内打开流程）；OS 打开仍按 H8 降级/依赖 P5d。
   - 测试：订阅/重放/断开/重复订阅/权限/路径与扩展名安全/多 tab 隔离；`miniapp-file-open` 等价 broker 测试。

4. **P4-H4（页面桥 API 与能力表兼容）**
   - 暴露 `window.miniapp` 当前壳与 `window.mcode.miniapp` 兼容壳；补 `session.list/get/observe`、`tool.request`（用户激活约束）与 Desktop 能力表名称；按 Desktop 保留旧命名空间/弃用告警/旧失败形状（`host`/`files` plain code，其余 Error；旧壳 `permission_denied`→`not_permitted`）；不破坏现有 `message.append`/`tools.*`/`agent.*` 调用。
   - 测试：VM 页面桥能力探测、命名空间形状、弃用告警、失败形状、postMessage 源校验、HTML inline script 注入顺序。

5. **P4-H5（iframe 设备权限：microphone/camera/notifications）**
   - 基于 H1 的权限列表，为 `device:microphone`、`device:camera` 计算 iframe `allow`；权限切换保持重建/撤销语义；为 `notifications` 先做浏览器能力实测/判断：可委托则 `allow` 生效，否则实现 host 桥通知/明确降级文案，禁止伪称等价。
   - 落点：`MiniAppView.public.tsx`、`miniapp-workflows.ts`、权限面板、共享契约；测试覆盖允许/拒绝/未声明/撤销后重建及键盘/状态；真实 Chromium getUserMedia/Notification 验收列 P6。

6. **P4-H6（权限撤销与活动会话收敛）**
   - 核实并实现 `session.read` 撤销结束活动 observe/watch/stream；按 Desktop 契约确认 `tool:call`/`connector:<provider>` in-flight 行为并补测试；确认 host navigation 撤销（H2）与 agent run 撤销一致；页面错误使用 `NOT_PERMITTED`/`PERMISSION_DENIED` 区分。
   - 测试：活动 observe 在撤销后收到结束/拒绝、后续请求拒绝；connector 子进程与页面工具通道开关关闭后 next call/list 拒绝；speech 设备关闭 next call 拒绝。

7. **P4-H7（隔离、网络与宿主依赖基线）**
   - 记录并测试当前共享端口同源隔离边界：`route-shim` 覆盖 storage/IDB/fetch/XHR/WS/EventSource/beacon；评估未覆盖的 `document.cookie`/Cache/Service Worker/判断是否可为每个 Mini App 提供独立 origin/端口或代理隔离，至少明确安全边界与限制；测试绕过 shim 的共享状态不被宣称隔离。
   - 记录 Node 子进程非 OS 沙箱、网络出站按当前用户权限、环境变量/工作目录/loopback 凭据隔离现状；宿主依赖（Node runtime、插件缓存、MCP/connector、外部工具）清单化。
   - 注：不新增未审的 OS 沙箱/网络防火墙承诺；真实环境隔离验收列 P6。

8. **P4-H8（文件预览/下载/OS 打开协调）**
   - 保留并引用现有工作区预览/下载能力；Mini App files 由 H3 接；OS 打开依赖 P5d/P3 的外开 seam（allowlist、用户手势、审计、浏览器降级提示），本分支不实现原生 OS 打开；补降级行为与错误文案测试，真实 OS 外开列平台/真实环境未验。

9. **P4-H9（生命周期/租约/跨客户端验收补齐）**
   - 复核 supervisor/update/restart、memory/sleep/resume、owner lease/port、presentation lease、stop-elsewhere 的现有测试与缺口；补 Desktop attention/title 通知降级（无 Notification/标题提示）实现或记录平台降级；补双 runtime/共享账号创建/取消联动（已在 `c41b4bf7` 有真实双 runtime 测试基础上扩展权限撤销）。
   - 真实浏览器/双客户端验收列 P6。

### Phase 6 — 条目/真实入口验收（依赖 Phase 4 与 P2/真实环境）

10. **P6-1（14 条条目 fixture 与能力矩阵）**
    - 新增 `packages/webui/test/fixtures/desktop-miniapps.json`（或等价 fixture）固定 14 项（12 官方 + 2 本地，`minimax-stocks` 不在 14）：surface/window/agentAccess/connector/MCP/判定（13 可适配、1 pet 平台限制），并断言 manifest 字段、权限声明解析与排除项原因；不把 fixture 通过当真实入口通过。
11. **P6-2（真实入口逐项验收）**
    - 在真实 Chromium/WebUI host 中逐项打开 13 个可适配条目（官方包 + 本地包），记录：页面加载、MCP/connector 工具、agent run/observe、device/speech 权限、窗口/浮层行为、错误与停止；需要真实账号/连接器（email/canvas）、外部 key/工具（route-planner、wechat、video 本地渲染）与真实模型的项必须记录环境/结果，未完成不得标通过。
12. **P6-3（pet 平台限制验收）**
    - 记录 `minimax-pet` 在 WebUI 中的降级呈现（普通标签/浮层、无透明/置顶/跳过任务栏/点击穿透），确认不崩溃、可停止/卸载；明确不保留桌宠产品语义。

**依赖与顺序**

- Phase 4 入口：H1 先合入（共享契约/读取器/存储键）→ H2/H3/H4/H5 可并行（H4 能力表与 H2/H3 接口一致）→ H6/H7 跟随 H1/H2/H5 → H8 仅接 H3 与 P5d/P3 外开依赖 → H9 持续并行。
- Phase 6：P6-1 依赖 H1/H4 的字段与能力矩阵；P6-2 依赖 H1–H5、H7、H9 完成及 P2 连接器/OAuth/真实环境；P6-3 依赖 H5/window 策略。真实浏览器/账号验收与 Phase 4 实现分开记录，不用单元测试替代。
- 整项开发约完成 80% 后集中审核：届时 Phase 4 H1–H6 完成并具备单测/集成证据、H7–H9 与 P6-1 有明确现状和剩余清单（真实环境 P6-2/P6-3 未完成项列明未验），统一提交审核；不逐提交派审。

---

## 5. 验收与未验证项

### 5.1 本轮可判伪证据要求

- Manifest：新/旧声明互斥、unknown group/item、duplicate、device camera/notifications、hostAccess、fileHandlers、stored key round-trip、旧 manifest 继续解析。
- 权限：未声明/关闭/重新打开、活动 run abort、session observe 撤销结束、tool/connector next-call 拒绝、speech microphone 关闭拒绝、host navigation 撤销结束订阅、iframe 重载/重建。
- 页面桥：命名空间方法存在、能力探测、用户手势、postMessage 来源、Host UI/Navigation 快照白名单、files 队列与订阅、旧壳失败形状。
- 隔离/生命周期：现有 owner lease/port/termination/supervisor/memory/update/presentation lease 测试继续通过；共享端口同源风险有明确测试/文档。

### 5.2 明确未验证（不得写成通过）

- 真实 Chromium + 已构建 WebUI 下逐项打开 14 个 Mini App（含 2 个本地包）——未做。
- 真实登录账号的 connector 连接/凭据/撤销（`matrix`、`email_workbench_credentials`）——未做，依赖 P2/云 OAuth 与真实账号。
- 真实 ASR 后端 + 真实麦克风/PCM 样本（speech）——未做，只验证契约/代理/单测。
- 真实浏览器 `getUserMedia`（microphone/camera）与 Notification 权限/用户授权——未做。
- OS 原生打开/文件关联/桌面通知与窗口语义（pet 等）——平台限制或依赖 P5d/P3，未实现/未验。
- 外部工具/网络依赖（微信开发者工具、高德 key、本地渲染/ffmpeg 等）与真实模型 turn——未做，P6 真机/真实环境验收。
- Desktop 二进制自身的 Launchpad 旧写入逻辑与当前权限行为未随本分支修改；跨客户端旧写覆盖/权限共享的最终一致性仍需真实双客户端验证。

---

## 6. 参考文件

- 当前工作区关键路径：`packages/shared/src/miniapp-surface.ts`、`packages/shared/src/miniapp-speech.ts`；`packages/local-runtime-v2/src/service/plugin-system/plugin/package/miniapp/{reader,validation,types}.ts`、`service/plugin-system/plugin/runtime/miniapp/{permissions,controller}.ts`、`service/miniapp/{agent,tool-*,speech,memory,process,supervisor}/**`；`packages/webui/src/server/miniapp/{bridge,proxy,route-shim}.ts`；`packages/webui/src/client/features/miniapp/**`；`packages/agent-extension/src/miniapp-diagnostics.ts`；相关测试见 `packages/local-runtime-v2/test/**/miniapp*`、`packages/webui/test/unit/miniapp*`、`packages/webui/test/integration/miniapp*`、`packages/webui/test/browser/miniapp*`。
- Desktop 只读证据：`minimax-webui/app/node_modules/@mavis/shared/dist/{miniapp-surface,miniapp-permissions,miniapp-host}.js`、`minimax-webui/app/node_modules/@mavis/local-runtime-v2/dist/service/plugin-system/plugin/package/miniapp/{validation,permissions}.js`、`minimax-webui/app/dist/main/modules/browser/{miniapp-preload,miniapp-host,miniapp-host-preload,miniapp-files-preload,miniapp-file-open,miniapp-device-permissions,miniapp-loopback-auth,miniapp-loopback-origin,miniapp-window-handle}.js`。
- e712 固定计划及其五附件（只读，不覆盖）：SHA256 `8e88f06416f75cb84a372ae9d4ef6008593fc1fc91ef4296ff97470407c2bde3`；e716 复审 SHA256 `c09ad0aa84ba8b5c88f403cbb893609f9db31a913d344ba2273ea98e05f4c77d`。
