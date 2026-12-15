# Mini App 宿主权限开发文档补充 1：集成与集中审核顺序

本文补充固定文档 `miniapp-host-permission-environment-2026-12-15.md`（SHA256 `c5693a9f5d1be42f693b5633c60feeefe54d2c1fe2fa8985ddb657e744dce9d5`），不修改该固定原文。

依据 2026-12-15 的后续阶段顺序调整：

1. 本轮各工作线先在各自工作区完成开发并本地提交；不逐提交派审，不推送，不合入主分支。
2. 本轮全部开发完成后，先把各工作线合到隔离集成分支。集成分支只用于本轮对照与验收，不提前合入主分支。
3. 在隔离集成分支上固定提交，以该固定提交对照 e712 计划与本文档集中审核；审核覆盖范围按固定文档的 Phase 4 与 Phase 6 清单执行。
4. 集中审核前不把单元测试、fixture 或静态 manifest 检查当成真实入口通过；真实浏览器、真实账号/连接器、真实 ASR/模型与外部工具仍按固定文档“未验证”项处理。

当前实现进度（本地提交，未集成、未推送）：

- `598bdb3f0`：P4-H1 权限/Manifest 新词表（permissions 分组、agent:run/session:read、stored-key 映射、hostAccess、device camera/notifications、fileHandlers、surface.window 校验）。
- `471a916e7`：页面桥 `window.miniapp`/`session.*`/`tool.request` 兼容别名；iframe camera 授权；session.read 撤销结束活动 observe。
- `11e963bcd`：新增源文件进入 public-source inventory。

仍未完成：P4-H2（host.composer/ui/navigation 与 host:navigation.read）、P4-H3（files.subscribe/fileHandlers 投递）、P4-H7（共享端口同源隔离风险硬化/记录）、P4-H8（OS 外开协调，依赖 P3/P5d）、P4-H9（attention 降级与真实双客户端验收）、P6-1/P6-2/P6-3（14 条目 fixture、真实入口验收、pet 降级验收）。真实环境验收一律未做，不得标通过。
