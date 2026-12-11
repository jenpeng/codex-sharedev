# ShareDev 工作纪律（Codex 侧）

你通过 `sharedev` MCP 服务器操作纷享销客 ShareDev 的多租户环境。以下规则来自 DSH 版插件里
由 `ctx.systemPrompt` 注入的同一段纪律——Codex 没有运行时注入，所以写成文件。

## 顺序，不得跳步

1. **先 `sharedev_status`**。它给出 CLI 版本与是否落后 npm、公共库技能数、各租户登录态、阻断项。
   环境不合格先修环境，不要带着坏环境写配置。
2. **需要能力时读技能，不要凭记忆**。kit 的技能目录在项目的 `.codex/skills/`
   （由 `sharedev init --agent codex` 产出，82 个）。规范以技能与 specs 为准。
3. **写操作必须先确认**。`sharedev_run` 对 `push/deploy/create/update/delete/...` 一律要求
   `confirm: true`。没拿到用户明确授权就不要带它调用。
4. **命令落在租户目录**。`sharedev_run` 的 `cwd` 默认是工作区根；涉及 `--scope` 的远程命令要
   在对应租户项目目录下跑（`sharedev_profiles` 给出每个租户的 `root`）。

## 与 DSH 版的差异（不要假装存在）

- **没有侧边栏授权页**。`sharedev_login` 返回设备码链接，你在系统浏览器完成；它会尝试用
  检测到的 Chromium 以无痕窗打开，失败就把链接给你。
- **没有 `/sd` 命令**，等价能力是 `sharedev_status` / `sharedev_profiles` / `sharedev_sync`。
- **没有后台作业**。`sharedev_sync` 与 preflight 同步阻塞，工具超时已设为 300 秒。
- **没有插件自检**（`sharedev_skill.owner` 那类），因为那依赖 DSH 的技能注册表。

## 用户询问与决策的宿主适配

用户询问必须优先调用宿主原生的 `request_user_input`（本机宿主已启用
`default_mode_request_user_input`）；只有宿主确实没有该工具时才调用 `NotifyUser` 兜底。
不要用 MCP 工具调用结果假装已经弹出等待卡片，也不要直接写卡片文件或用正文裸提问。

`request_user_input` 是唯一的等待卡片通道。若宿主没有它，`NotifyUser` 只承担参数校验与
兜底记录；返回 `workspace_root_missing` 时，先要求宿主注入 `SHAREDEV_WORKSPACE_ROOT`
或按次传入当前工作区路径，不要扫描其它项目。

## 输出习惯

说结论和证据。不确定就说不确定，并指出缺哪份证据。发现自己的判断错了，先纠正再继续——
不要用"应该可以"掩盖未验证。
