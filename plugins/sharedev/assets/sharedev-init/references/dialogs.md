# Step 3.5 对话框采集细则

对齐 `sharedev init` 交互模式的信息采集顺序：**企业 EA → 企业域名 → 项目名称 → 登录方式**。四项必须由 agent 逐项通过宿主的用户提问对话框工具（DSH：`ask_user_question`）采集，**不得**用正文纯文本提问，**不得**自行填默认值或跳过。除四项采集外，**网页授权等待也必须走对话框**（见文末「对话框 5：网页授权等待」）——所有"流程暂停等用户操作"的时刻都要以对话框形式明确呈现，禁止前台静默轮询。

## 宿主对话框工具缺失时的降级方案（NotifyUser 变通）

适用条件：用工具检索确认宿主确实未提供提问对话框工具（如 `AskUserQuestion`/`ask_user_question`）后才可使用；工具存在时禁止降级。

流程：

1. 将上述四个对话框（含分级选择、`Other` 自由输入说明、取消方式）写成一份问答清单文档 `<workspaceRoot>/.sharedev-init-questions.md`；`settings.json` 有预填值时在对应选项上标注"（来自 settings.json，推荐）"。
2. 通过宿主的 `NotifyUser` 工具携带该文档发起通知，暂停执行等待用户回复。
3. 用户回复文本按各对话框选项原样解析为 `ENTERPRISE_EA`、`DOMAIN`、`PROJECT_NAME`、`LOGIN_METHOD`；有缺项或解析不了时再次发起 `NotifyUser` 追问，不得自行填默认值。
4. 采集完成后删除问答清单文档，并在报告一 Step 3.5 中注明采集通道为 `NotifyUser 变通`。
5. 用户明确回复取消 → Step 3.5 记 `blocked` 并终止。

## 通用规则

1. 每一项都单独发起一次对话框调用；禁止在正文里写"请输入 EA"之类的问题。
2. 每题只给 2–4 个选项（宿主对话框上限），超过时按下面的"分级选择"拆成多轮对话框。
3. 自由输入项（`Other`）：凡需要用户输入文本（EA、自定义域名、Open API 地址、证书 token、自定义项目名）都必须引导用户选 `Other` 填写。
4. 采集结果原样记录到 `ENTERPRISE_EA`、`DOMAIN`、`PROJECT_NAME`、`LOGIN_METHOD`，并在报告一中原样体现，不得事后改写。
5. 能从 `settings.json` 读到的值只能作为推荐项（标注来源），仍必须发起对话框让用户确认。
6. 用户选择"取消初始化"时立即终止，Step 3.5 记为 `blocked`。

## 对话框 1：企业 EA（自由输入）

| 场景 | 选项 |
|---|---|
| 读到候选 EA | ① `<候选EA>（来自 settings.json，推荐）` ② 手动输入（选 `Other` 填写 EA） |
| 无候选 | ① 手动输入 EA（选 `Other` 填写，例如 `fktest10425`） ② 取消初始化 |

## 对话框 2：企业域名（分级选择）

第一轮：

| 选项 | 说明 |
|---|---|
| `www.fxiaoke.com (default)` | CLI 默认环境 |
| `crm.ceshi112.com` | 测试环境 |
| 其他 fxiaoke 预置环境 | 进入第二轮 A |
| 海外 ShareCRM 环境 | 进入第二轮 B |

自定义域名：用户选 `Other` 直接填写完整 URL，并追加"对话框 2-C"收集 Open API 地址，同时把自定义域名记为 `CUSTOM_DOMAIN=true`。

第二轮 A（仅当第一轮选"其他 fxiaoke 预置环境"）：

| 选项 |
|---|
| `ale.fxiaoke.com` |
| `hwcloud.fxiaoke.com` |
| `ucdtest.fxiaoke.com` |

第二轮 B（仅当第一轮选"海外 ShareCRM 环境"）：

| 选项 |
|---|
| `hk.sharecrm.com` |
| `eu.sharecrm.com` |
| `sea.sharecrm.com` |
| `na.sharecrm.com` |

对话框 2-C（仅自定义域名）：采集 `--open-api-url` 值，用 `Other` 填写。

## 对话框 3：项目名称

| 选项 | 说明 |
|---|---|
| `<ENTERPRISE_EA>` | 与 EA 同名（默认，推荐） |
| 当前工作区目录名 | 复用 `<workspaceRoot>` 的目录名 |
| 自定义 | 选 `Other` 填写项目目录名 |

## 对话框 4：登录方式

| 选项 | 用户选择后的处理 |
|---|---|
| `Web authorization login` | `LOGIN_METHOD=web`；init 不带 `-c`，并在 init 之后执行 `sharedev auth login` |
| `Developer certificate` | `LOGIN_METHOD=certificate`；追加对话框 4-B 让用户用 `Other` 粘贴 certificate token，拿到后带 `-c <certificate>` |

对话框 4-B（仅当选择 Developer certificate）：用 `Other` 粘贴 token；若用户未提供可用 token，退回对话框 4 重新选择，不得自行编造。

## 对话框 5：网页授权等待（事件驱动等待为主，对话框为兜底）

`LOGIN_METHOD=web` 时，`sharedev_profile.login` / `sharedev auth login` 打印授权链接后必须等用户完成授权。**等待方式一律是事件驱动的后台作业等待**——授权命令本身就是那个后台作业，它退出即授权结束；对话框只在两类兜底场景使用。侧边栏浏览器 tab 只是可选呈现，不影响等待方式。

| 模式 | 适用 | 等待方式 |
|---|---|---|
| A 事件驱动等待（默认） | 宿主有后台作业能力（DSH 恒有） | 授权命令以后台作业运行：插件的 `sharedev_profile.login`（返回 `waitMode: "job-completion"` 与 `jobId`；**已 init 未纳管的项目可传 `rootPath`**）或裸 CLI `sharedev auth login`（`run_in_background` + `.auth.log`）。链接与验证码在正文里原样转达给用户；然后用 `job_output {job_id, wait:true}` / `sharedev_job.wait` 或宿主的作业完成通知**等作业自己结束**，结束即执行 `sharedev auth status` 复核：通过 → **自动继续下一步，不弹对话框**；未通过 → 切模式 B。侧边栏 tab（插件内建或 `sharedev_browser {action:"open"}`）开不起来不算失败，只影响用户从哪里打开链接。 |
| B 对话框等待（兜底） | 宿主无后台作业等待能力；或模式 A 作业已结束但 `sharedev auth status` 复核仍未登录 | 按下文发起对话框，由用户点「已完成授权，继续」 |

两种模式共同的红线：不得在前台静默轮询或空转等待；**授权是否成功只能由 `sharedev auth status` 的输出生效**——作业退出码、tab 已关闭、页面看起来登录了都不算证据；不得谎称已登录。

### 已知故障：open.fxiaoke.com 授权页死循环刷新（实测 2026-12）

症状：打开授权链接后页面在「登录页 ↔ 设备页」之间无限弹跳刷新，无法进入验证码输入页。

根因（服务端，插件不可修）：`https://open.fxiaoke.com/oauth2.0/device` 302 到登录页时把 `returnUrl` 降级成 `http://`（网关未取 `X-Forwarded-Proto`）；登录页看到已登录会话后跳回 http 的 returnUrl，open 网关在 http 域下校验不到 Secure 会话 cookie，再次 302 回登录页，形成回环。

处置（写入转达话术，不弹额外对话框）：

1. CLI 是纯服务端轮询，**授权在哪个浏览器完成都算数**——遇到死循环立即改走系统默认浏览器：先登录 `https://www.fxiaoke.com`，再打开授权链接输入验证码。
2. 不要反复刷新侧边栏 tab 或重发授权链接来"等它自己好"；连续两轮未完成就按模式 B 转达链接并给出上面的绕过步骤。
3. 该问题只影响 `open.fxiaoke.com` 网关；测试环境（crm.ceshi112.com 等）未观察到。

### 模式 A：事件驱动等待（默认）

1. 发起前先终止已存在的旧 `sharedev auth login` 进程，避免多个 device flow 互相干扰（重新发起后旧验证码作废）。
2. **发起**：优先用插件的登录入口——`sharedev_profile.login {profile:"<profile>", waitMs: 12000}`；项目已 init 但尚未纳管（注册表里还没有这个 profile）时，改传 `sharedev_profile.login {rootPath:"<enterpriseRoot>", waitMs: 12000}`（临时构建授权对象，不写注册表，纳管仍是 adopt 的事）。它已内建"后台跑 CLI + 解析链接与验证码 + 尝试开侧边栏 tab + 结束后自动关 tab"。返回值中 `login.url` / `login.code` 是要转达给用户的关键数据，`jobId` + `waitMode: "job-completion"` 说明该怎么等。
   - 只有插件不存在时才自己跑 CLI：后台命令 + 输出重定向到 `<enterpriseRoot>/.auth.log`；拿到链接后可补一次 `sharedev_browser {action:"open", url, code, domain}` 把授权页交给右侧栏（返回 `ok:false`/`via` 非 `opened` 不算失败，链接已在正文转达）。
3. **转达**：链接与验证码用正文原样给出（这是数据不是提问），附安全提示与 open.fxiaoke.com 死循环的绕行步骤（见下）。
4. **等待**：`job_output {job_id, wait:true, timeout_ms:…}`（或 `sharedev_job.wait`）等作业结束；作业结束就是"用户已在浏览器完成（或放弃）授权"的事件。不得 `sleep` 轮询，不得因 tab 状态改弹对话框。
5. 作业结束后在 `<enterpriseRoot>` 执行 `sharedev auth status`：
   - 已登录 → 把输出原样回显给用户，说明"授权已完成，侧边栏授权页（若开过）已由插件关闭"，直接继续 Step 5，**不需要再向用户确认**（这一步等价于模式 B 中用户选「已完成授权，继续」）。
   - 仍未登录，或作业超时（`endedBy: timeout`）→ 切模式 B：把失败原因与最新链接、验证码写进对话框 5 再等待。
6. `browser.state` 不是 `opened` 时，不得向用户声称"已自动打开授权页"，按实际值说明并给出可点击的链接。

### 模式 B：对话框等待（兜底）

**触发条件**：宿主无后台作业等待能力，或模式 A 的作业已结束但 `sharedev auth status` 复核仍未登录。

**发起前准备**：

1. 用宿主的后台命令能力（如 Shell 工具的 `run_in_background`，不要依赖 `nohup &` 存活）启动授权命令，输出重定向到 `<enterpriseRoot>/.auth.log`
2. 从日志读出授权链接与设备验证码；发起前先终止已存在的旧 `sharedev auth login` 进程，避免多 device flow 互相干扰
3. 重新发起后旧验证码作废，对话框里必须写**最新**的链接与验证码

**问题文本（必须包含）**：

- 状态声明：`⏸️ 流程已暂停：正在等待你完成网页授权（Step 4 登录）`
- 完整授权链接与设备验证码（原样）
- 安全提示：请核对官方域名（以日志打印的域名为准），不要在仿冒页面输入账号密码，不要转发链接或验证码
- 结尾告知：完成后请选择"已完成授权"

**选项**：

| 选项 | 用户选择后的处理 |
|---|---|
| `已完成授权，继续` | 执行 `sharedev auth status` 验证：已登录 → 把状态输出原样回显给用户，继续 Step 5；仍未登录 → 把失败原因写入下一轮对话框 5 继续等待，不得谎称已登录、不得静默重试 |
| `重新获取验证码` | 终止旧授权进程 → 重新发起 → 用新链接与新验证码再次发起对话框 5（旧验证码作废要在选项描述里注明） |
| `取消初始化` | 终止授权进程并确认无残留 → 按主文档「终止报告」要求输出终止报告，流程记 `blocked` |

**连续失败处理**：用户连续 3 轮"重新获取验证码"仍未完成授权 → 终止流程，输出终止报告并说明可能的网络/权限原因（如 `EACCES ... session.lock`）。

**降级**：宿主确认没有提问对话框工具时，按「NotifyUser 变通」以问答清单方式等待授权完成，视为本对话框的等效通道，报告一中注明。模式 A 成立时优先模式 A，不必先走一轮对话框。

**报告一**：Step 4 说明里必须写明用的是哪种等待模式（`事件驱动作业等待` 或 `对话框等待`）、侧边栏 tab 是否成功打开（可选呈现，如实记录），以及 `sharedev auth status` 的实测结论；不得把模式 A 的自动继续写成"用户已确认"。

## `-d` 必须是完整 URL

上表的域名选项按 CLI 交互列表原样显示为裸主机名，但 `sharedev init -d` 只接受完整 URL：传裸主机名会直接 `Invalid enterprise domain URL. Use a full URL` 返回非零退出码。因此采集值没有协议前缀时，传参补 `https://`（例如 `crm.ceshi112.com` → `https://crm.ceshi112.com`）。`DOMAIN` 的**记录值仍按用户所选原样保留**，`.sharedev/settings.json` 落库的是补全后的 URL。

## 采集完成后的命令参数

```text
-e <ENTERPRISE_EA>  -p <PROJECT_NAME>  -d <完整 URL 形式的 DOMAIN>
LOGIN_METHOD=web         → 不带 -c
LOGIN_METHOD=certificate → 追加 -c <certificate>
CUSTOM_DOMAIN=true       → 追加 --open-api-url <url>
```
