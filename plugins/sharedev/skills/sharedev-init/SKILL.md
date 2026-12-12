---
name: sharedev-init
description: Prepare and initialize a ShareCRM ShareDev APL/PWC development environment. Every run must first show a full parameter confirmation card with the host-native request_user_input and wait for the user; after confirmation, use the official domain, EA-named project, and Web authorization login by default. Web authorization always uses event-driven background-job waiting: the login command is the job, and the workflow continues after auth status verifies success. Browser tabs are optional presentation only; fall back to a confirmation card only when background waiting is unavailable or auth status still fails. Determine the target platform from `sharedev CLI SUPPORTED_AGENTS` (including `deepseek` for DSH) and distinguish interactive from non-interactive execution modes.
---
<!-- sharedev:request-user-input -->
> **ShareDev/Codex 统一确认规则（插件自动注入，优先级高于下文）**
>
> 凡是要求用户确认、选择、补充参数、授权完成或继续执行的地方，必须调用宿主原生
> `request_user_input` 并等待用户回复。不得使用其它平台的问询工具、正文裸提问、
> 自行采用需要用户确认的值，或用 MCP 工具返回值假装已经弹出卡片。

# APL 开发环境自动化准备技能

初始化 ShareDev APL/PWC 工作区，并把对应平台的 spec/skills 接入当前开发环境。

## 目标

1. 检查并安装 `sharedev` CLI
2. 解析企业 EA、企业域名、项目名称、登录方式；无论参数是否完整，都必须通过宿主原生 request_user_input 发送完整确认卡片并等待用户回复，确认后才执行初始化
3. 初始化 `<enterpriseRoot>/` 工作区
4. 拉取 docs、PWC、APL、dev-metadata、object-dev
5. 初始化目标平台的 spec 模板
6. 安装目标平台需要的 skills/specs
7. 按需修复已安装旧技能中的遗留路径引用
8. 验证最终目录结构

## 按需读取

| 时机 | 读取 |
|---|---|
| Step 3.5 展示确认卡片前、Step 4/1.8 发起网页授权前 | `references/dialogs.md`（默认参数规则、确认卡片的完整选项、分级流程、参数拼装；对话框 5 的两种网页授权等待模式） |
| Step 8 之后，且已安装的两个旧技能命中 legacy 路径时 | `references/compat-fix.md`（映射表、脚本、验证） |

## 先决规则

1. 先确定 `TARGET_PLATFORM`、`EXECUTION_MODE`、`INSTALL_SCOPE`（Step 3），再执行任何平台相关命令或交互命令；不得通过 `~/.codex`、`~/.claude`、`.trae` 是否存在来"猜"本次目标平台。
2. 每次初始化都必须先调用宿主原生 `request_user_input` 展示完整参数确认卡片，并等待用户回复；只有宿主没有该工具时才用 `request_user_input` 兜底。不得用正文声称“已弹出卡片”。企业域名、项目名称、登录方式未明确指定时使用官方默认域名、EA 同名项目和 `Web authorization login`。
3. 不要把"初始化项目"和"安装技能"混成一个不可拆分的黑盒；执行时分成两个阶段汇报。
4. 兼容修复是条件步骤，只处理 `references/compat-fix.md` 指定的两个技能和该文件列出的 legacy 模式；不要用大规模 `sed`/字符串替换去篡改其它 skills markdown 路径，路径问题通过模板变量或稳定引用方案解决。
5. 只有"命令已执行"且"该步骤验证条件满足"才记 `completed`，判定口径见「执行状态约定」；只要 docs、PWC、APL、dev-metadata、object-dev 任一必需资源尚未核实完成，就不得对外宣称"初始化完成"。
6. 汇报里的每一步状态和每一项耗时都必须来自实测，不得估算、不得用其它日志时间戳反推。
7. 不要要求 Codex 额外执行 `codex --enable skills`，当前文档不把它当作必需步骤。
8. **等待用户的两种模式（强制）**：需要用户亲自配合才能继续的环节（网页授权、用户需手动执行的命令）按 `references/dialogs.md`「对话框 5」处理。
   - **网页授权**：等待一律是**事件驱动的后台作业等待**——授权命令（插件的 `sharedev_profile.login` 或后台 `sharedev auth login`）本身就是那个作业，作业结束时人已经完成了（或放弃了）授权，宿主会把完成通知送回本会话；结束后 `sharedev auth status` 复核通过即**自动继续下一步，全程不弹对话框要用户点"已完成授权"**。侧边栏浏览器 tab（`sharedev_browser` / 插件 login 内建）只是把链接送到用户眼前的**可选呈现**，tab 开没开、`via` 是什么都不改变等待方式。只有两类情况回落**对话框等待**：宿主完全不具备后台作业等待能力，或作业已结束但 `sharedev auth status` 复核仍未登录（此时把失败原因与**新**链接写进对话框）。
   - 其它需要用户动手的环节，以及对话框兜底，一律走对话框：明确告知**流程已暂停、需要用户做什么（含授权链接/验证码等关键数据）、完成后如何告知**；确认后立即把验证结果（如 `sharedev auth status` 输出）原样回显给用户。链接与验证码的**转达**用正文原样给出即可（那是数据，不是提问），不得用正文提问代替对话框采集。
   - 两种模式都不得在前台静默轮询或空转等待；授权是否成功**只能由 `sharedev auth status` 的输出生效**，不得凭作业退出码、tab 状态或页面观感宣称已登录。
9. **ShareDev 插件能力优先**：本工作区装有 `sharedev_*` 工具时，采集到 `LOGIN_METHOD=web` 后用 `sharedev_login` 发起授权（它立即打开外部无痕浏览器并返回链接），随后用 `sharedev_login_wait` 等待授权完成，不要重复手写 `nohup`/日志轮询方案。插件不存在时按原有 CLI 路径执行，技能行为不变。

## 必须输入

`request_user_input` 确认卡片是初始化的强制入口。企业 EA 必须由用户明确给出或从 `settings.json` 候选值采用；企业域名默认 `https://www.fxiaoke.com`，项目名称默认与 EA 相同，登录方式默认 `web`。这些默认值只能作为卡片中的预选结果，必须等用户回复确认后才能执行。

## 运行时变量

执行前必须区分"工作区根目录""企业工程名""企业工程目录"，不能混用：

| 变量 | 含义 |
|---|---|
| `<workspaceRoot>` | 当前项目根目录，即 `settings.json` 所在目录 |
| `<ENTERPRISE_EA>` | 企业 EA 名，由用户提供、`settings.json` 候选值或 Step 3.5 补问确定，例如 `fktest10425` |
| `<PROJECT_NAME>` | 项目目录名，默认与 `<ENTERPRISE_EA>` 相同；用户明确要求自定义时才对话框采集 |
| `<enterpriseRoot>` | 企业工程目录，默认是 `<workspaceRoot>/<PROJECT_NAME>`；如果当前目录本身已经包含 `.sharedev/`、`package/`、`pwc/`，则当前目录就是 `<enterpriseRoot>` |
| `<spec-dir>` | 目标平台的 spec 目录，取值见「平台矩阵」 |
| `<enterpriseEA>` | 写回已安装技能 markdown 的**目录占位符**，指企业工程目录名（等于 `<PROJECT_NAME>`，默认等于 `<ENTERPRISE_EA>`）。运行期由 agent 按当前上下文解析，不得在技能源码里渲染成具体工程名 |

`-e` 参数是企业 EA，不是绝对工程根路径；`-p` 是项目目录名，缺省等于 EA。首次初始化在 `<workspaceRoot>` 执行时用 `-e <ENTERPRISE_EA> -p <PROJECT_NAME>`；已经位于 `<enterpriseRoot>` 刷新时必须改用 `-e .`，否则会在当前目录下再创建一个同名子目录。不要把 `<PROJECT_NAME>` 当成"当前工程根目录路径"拼接进路径判断。

`settings.json` 不存在时**不中止初始化**：标记 `SETTINGS_MISSING=true`；EA 已给出时继续按默认域名、项目名和 Web 授权执行，EA 缺失时才补问，不得凭空编造。

## 平台矩阵

`--agent` 的取值来自 CLI 的 `SUPPORTED_AGENTS`；下表是实测 CLI 版本（`0.0.5-rc.15`）启用的 9 个值，`<spec-dir>` 就是该值的 `skillsDir`：

> 版本会变。执行前先确认本机 CLI 版本，不要照抄下面的实测值当事实：
> `sharedev -v`（本机）与 `npm view @share-crm/sharedev-cli version`（npm 最新）对比，
> 两者不一致时先升级再按 `sharedev init -h` 的当前输出取值。

| TARGET_PLATFORM | 对应宿主 | `<spec-dir>` |
|---|---|---|
| `general` | 通用（跨宿主共享） | `.agents` |
| `claude-code` | Claude Code | `.claude` |
| `codex` | Codex | `.codex` |
| `cursor` | Cursor | `.cursor` |
| `qoder` | Qoder | `.qoder` |
| `trae` | Trae IDE | `.trae` |
| `trae-cn` | Trae CN | `.trae` |
| `workbuddy` | WorkBuddy | `.workbuddy` |
| `deepseek` | **DeepSeek Harness（DSH）** | `.dsh` |

spec 目录是 `<enterpriseRoot>/<spec-dir>/`，其下为 `skills/` 与 `specs/`；Step 8 的项目级安装目标一律是 `<workspaceRoot>/<spec-dir>/skills/`，全局是 `~/<spec-dir>/skills/`。

`TARGET_PLATFORM` 只能取上表已启用的值，不要发明新值。本插件（Codex CLI 宿主）用 `codex`：它的 `skillsDir` 本就是 `.codex`，项目级安装即落到 `<workspaceRoot>/.codex/skills/`，Codex 按项目级 `.codex/skills/` 发现技能，**不需要再额外复制一份**。

## 推荐默认值

用户没有明确指定时：

- Trae IDE 且当前终端是用户可直接操作的前台终端：`TARGET_PLATFORM=trae`，`EXECUTION_MODE=interactive`，`INSTALL_SCOPE=project`
- Trae agent / Trae 代理执行 / 共享受限终端：`TARGET_PLATFORM=trae`，`EXECUTION_MODE=noninteractive`，`INSTALL_SCOPE=project`
- Claude Code / Codex / Qoder / Cursor / WorkBuddy：对应 `TARGET_PLATFORM`，`EXECUTION_MODE=noninteractive`，`INSTALL_SCOPE=project`
- DSH（DeepSeek Harness）：`TARGET_PLATFORM=deepseek`，`EXECUTION_MODE=noninteractive`，`INSTALL_SCOPE=project`

`INSTALL_SCOPE=global` 只在用户明确要求时启用，装到 `~/.claude/skills/`、`~/.codex/skills/` 或 `~/.qoder/skills/`。不要假设用户可以直接操作代理的 PTY。

## 执行状态约定

每一步只能落在以下三种状态之一：

- `completed`：该步命令已执行，且文档中的验证条件全部满足。
- `incomplete`：该步部分执行过，但验证条件仍有缺口，必须继续补齐，不能宣称完成。
- `blocked`：由于缺参、命令失败、目录缺失、交互受限或远端数据异常，当前无法安全继续，必须明确汇报阻断原因。

严格要求：

1. 关键命令返回非零退出码时，不得直接口头视为"整体成功"，必须按该步验证条件重新判定。
2. 不允许把 `incomplete` 描述成"基本完成""主体完成"或"可视为成功"。
3. 任一步骤是 `blocked` 时，除非本文档明确允许继续做独立收尾，否则不得宣称后续流程已完整完成。
4. Step 10 输出时必须按实际执行的步骤（1、2、3、3.5、4、5、6、6.5、7、8、8.5、10）逐步复述最终状态。

## 执行流程

串行部分只有 `Step 1→2→3→3.5→4` 和 `Step 6.5→8.5→10`；其余可并行：`Step 1→2→3→3.5→4 →`（Step 5 五路子代理 ∥ Step 6）汇合 → **二选一**：装有插件走 Step 6.5（纳管 + 软链，Step 7/8 不执行）／无插件走（Step 7 ∥ Step 8）复制 → Step 8.5 → Step 10。

| 阶段 | 并行方式 | 子代理数 | 收益（经验估计） |
|------|---------|---------|------|
| Step 5 | 宿主的并行子代理能力拉取 5 种资源 | 5 | 串行 ~3min → ~30s |
| Step 5 ∥ Step 6 | Step 5 启动后立即启动 Step 6，不等汇合 | +1 | 零额外耗时 |
| Step 7 ∥ Step 8 | 两个子代理并行执行 | 2 | 串行 ~2s → ~1s |

> 并行总数上限约 8 个子代理。DSH 用 `subagent`；其它宿主用各自的并行子代理工具。

### Step 1: 检查 sharedev CLI 并安装/升级

直接执行 `sharedev -v`：

- 正常输出版本号且无版本更新提示 → CLI 可用，继续 Step 2
- 命令不存在或输出中包含版本更新提示 → 执行 `npm install -g @share-crm/sharedev-cli@latest` 安装/升级
- 安装/升级后再次执行 `sharedev -v` 确认正常返回版本号

验证：

- macOS / Linux / WSL 返回 `sharedev` 可执行路径；Windows PowerShell 返回 `sharedev` 命令信息
- 存在更新提示时已完成升级

### Step 1.8: 授权重新认证（全流程通用兜底）

无论后续哪个步骤的 `sharedev` 命令，只要输出中包含 `authorization 缺失或者身份无效` 或类似 authorization 错误，**立即执行重新认证后再重试该命令**，不得直接记为失败。由 agent 用宿主的命令执行工具（DSH：`bash`）执行，不依赖特定 shell 或 Python：

1. 读取 `<enterpriseRoot>/.sharedev/settings.json`（或 `<workspaceRoot>/.sharedev/settings.json`），获取 `certificate` 字段值
2. 取到值 → 执行 `sharedev config --certificate="<获取到的值>"`
3. `settings.json` 缺失或无法解析 → 提示用户手动执行 `sharedev config --certificate=your-token`
4. 若 `settings.json` 中 `loginMethod` 为 `web`（网页授权登录的工作区），改为重新走网页授权，并按 `references/dialogs.md`「对话框 5」的等待模式处理（有 ShareDev 插件时优先 `sharedev_login`——未纳管项目传 rootPath，随后 `sharedev_login_wait`；否则后台 `sharedev auth login`；两者都按作业完成事件等待，复核未登录才回落对话框），不得改用 certificate 兜底

> 此兜底在每次 CLI 远程命令（`init`、`pull`、`push`、`deploy`、`list`、`detail` 等）输出含 authorization 错误时自动触发。重认证后同一命令仍失败，说明 certificate 已过期，需要管理员提供新 token。

验证：`sharedev auth status` 确认登录态已恢复。

### Step 2: 读取 settings.json（仅用于预填确认卡片）

读取项目根目录 `settings.json` 和已存在工作区的 `<enterpriseRoot>/.sharedev/settings.json`，提取 `enterpriseEA`、`domain`、`certificate`、项目目录名，分别作为确认卡片中的推荐值。`certificate` 缺失时不中止、不编造、不沿用旧 token：在确认卡片中由用户在 `Web authorization login` 与 `Developer certificate` 之间选择。

随后判断目录层级：当前目录已存在 `.sharedev/`、`package/`、`pwc/` 则当前目录就是 `<enterpriseRoot>`；否则 `<enterpriseRoot> = <workspaceRoot>/<PROJECT_NAME>`，`<PROJECT_NAME>` 来自对话框 3。

### Step 3: 确定执行模式

显式确定 `TARGET_PLATFORM`、`EXECUTION_MODE`、`INSTALL_SCOPE`，判定规则：

1. 用户明确指定时以用户指定为准。
2. 当前代理环境已知时，可按「推荐默认值」选取。
3. 若当前环境是 Trae agent，而不是用户亲自操作的共享前台终端，`EXECUTION_MODE` 必须选 `noninteractive`，不能默认走 `interactive`。

### Step 3.5: 参数解析与确认（必发确认卡片）

先按默认规则解析：`DOMAIN=https://www.fxiaoke.com`、`PROJECT_NAME=<ENTERPRISE_EA>`、`LOGIN_METHOD=web`。无论参数是否完整，都必须调用一次宿主原生 `request_user_input` 展示完整确认卡片并等待回复；用户确认后才能进入 Step 4。EA 缺失时在同一张卡片要求用户补齐，用户明确要求自定义域名、项目名或登录方式时在同一张卡片中写明实际值。

**确认卡片（request_user_input）**：按 `references/dialogs.md` 中「确认卡片」执行；每次初始化都必发并等待用户回复。报告一 Step 3.5 须注明用户确认结果与采用的默认值。

完整选项表、分级选择流程、自由输入项处理、取消与失败判定，见 **`references/dialogs.md`**（本步执行前必须读取）。

### Step 4: 初始化项目

参数来自用户确认后的 Step 3.5 结果：`-e <ENTERPRISE_EA> -p <PROJECT_NAME> -d <DOMAIN>`（`-d` 必须是完整 URL，见 `references/dialogs.md`）；`LOGIN_METHOD=web` 不带 `-c`，`LOGIN_METHOD=certificate` 追加 `-c <certificate>`；`CUSTOM_DOMAIN=true` 追加 `--open-api-url <url>`。

**首次初始化（当前位于 `<workspaceRoot>`）：**

```bash
cd <workspaceRoot>
sharedev init --yes --agent <TARGET_PLATFORM> --pull-all-apl --pull-all-pwc -e <ENTERPRISE_EA> -p <PROJECT_NAME> -d <DOMAIN> [-c <certificate>]
```

**刷新已有工程（当前位于 `<enterpriseRoot>`）：统一改用 `-e . -p .`**

```bash
cd <enterpriseRoot>
sharedev init --yes --agent <TARGET_PLATFORM> --pull-all-apl --pull-all-pwc -e . -p . -d <DOMAIN> [-c <certificate>]
```

说明：

- `--agent` 必须与 `TARGET_PLATFORM` 一致
- `LOGIN_METHOD=certificate` 时才追加 `-c <certificate>`；`LOGIN_METHOD=web` 时不要用 `--yes` 搭配 `-c` 硬跑，按下面的两种执行方式处理
- 非交互命令优先用于 Claude Code / Codex / 代理执行场景，可能已顺带完成 docs / pwc / apl / metadata / spec 的部分初始化
- **⚠️ `init --yes` 不会拉取 `object-dev` 资源，必须在 Step 5 单独执行 `sharedev object-dev object pull --all`**

**Web authorization login 的两种执行方式：**

| 终端 | 做法 |
|---|---|
| 用户可直接操作的前台终端 | 执行不带 `-c` 的 `sharedev init -e <ENTERPRISE_EA> -p <PROJECT_NAME> -d <DOMAIN>`，在 CLI 的 `Select login method` 中选 `Web authorization login`，把终端打印的授权链接与设备验证码转达用户 |
| agent 代执行（无交互终端） | 先执行**不带 `-c`** 的 `sharedev init --yes ...` 建好工作区（远端资源因无凭证被跳过），再发起网页授权：**优先 `sharedev_login {rootPath:"<enterpriseRoot>"}`**，随后 `sharedev_login_wait {rootPath:"<enterpriseRoot>", timeoutMs:240000}`；插件不存在时才退回在 `<enterpriseRoot>` 内后台执行 `sharedev auth login` |

`sharedev auth login` 执行约束（仅插件通道不可用时走这条路）：

1. 该命令会持续轮询直到用户完成授权，必须用宿主的后台命令能力（如 Shell 工具的 `run_in_background`）执行并把输出重定向到日志文件（例如 `<enterpriseRoot>/.auth.log`）。不要依赖 `nohup ... &` 让其在一次前台命令结束后继续存活——部分宿主会在前台命令返回时终止其派生的子进程，导致授权流程悄悄中断。
2. 读取日志拿到授权链接与设备验证码后，**把链接与验证码原样转达给用户（正文数据，非提问），然后用事件驱动的作业等待**：
   - 把该后台作业的 `jobId` 交给 `job_output {job_id, wait:true, timeout_ms:…}`（或 `sharedev_job.wait`），**等作业自己结束**——用户完成授权时 CLI 才退出，这条完成通知就是"授权已结束"的事件；也可直接依赖宿主的作业完成通知。不得写成 `sleep` 循环去猜，也不得因为侧边栏 tab 没开起来（`sharedev_browser` 返回 `via: none/unconfirmed`）就改弹对话框——tab 只是可选呈现，不影响等待方式。
3. 作业结束后在 `<enterpriseRoot>` 执行 `sharedev auth status` 确认登录态，**把结果原样回显给用户**：成功 → **自动继续 Step 5，不向用户弹确认对话框**；仍未登录或作业超时 → 把失败原因与**新**链接、验证码写进对话框 5 再等待，不得谎称已登录。
4. 日志出现 `EACCES ... ~/.sharecrm-cli/session.lock` 时，说明进程无权写用户 HOME 目录，需在不受沙箱限制的终端重新执行。
5. 若已存在残留的 `sharedev auth login` 进程占用登录态，先终止旧进程再重新发起，避免多个 device flow 互相干扰；重新发起后旧验证码立即作废，必须把**新**链接与新验证码交给通道或对话框，不得复用旧验证码。
6. 插件路径（`sharedev_login`）自己会用外部无痕浏览器打开授权页，不要重复调用 `sharedev_browser {action:"open"}`；`browser.ok` 不是 `true` 时按实际值说明，不得声称已自动打开。

**交互模式**（仅当用户明确希望手动选择**且**当前终端确实是用户可直接操作的前台终端时才允许，否则必须切换为非交互模式）：

```bash
cd <workspaceRoot>
sharedev init -e <ENTERPRISE_EA> -p <PROJECT_NAME> -d <DOMAIN> [-c <certificate>]
```

已在 `<enterpriseRoot>` 内时优先：

```bash
cd <enterpriseRoot>
sharedev init -e . -p . -d <DOMAIN> [-c <certificate>]
```

**错误示例（禁止）**：当前已在 `/path/to/ShareCRM01/Project` 时再执行 `-e Project -p Project`，会得到 `/path/to/ShareCRM01/Project/Project`。Web 授权登录场景同样禁止直接执行 `sharedev init --yes ... -c <certificate>` 冒充网页授权：`--yes` 不会出现 `Select login method`，登录方式也不会被记录为 `web`。

验证：`<enterpriseRoot>/`、`<enterpriseRoot>/.sharedev/settings.json`、`<enterpriseRoot>/.git/` 均已创建。

命令结果判定：

1. 返回码为 `0` → 正常进入 Step 5
2. 返回非零退出码 → 不得直接把 Step 4 记为 `completed`，必须立即检查上述三个基础产物：缺任一项 → Step 4 记 `blocked`，并停止宣称为成功初始化；三项都存在 → Step 4 只能记 `incomplete`，随后进入 Step 5 逐项补齐与复核
3. 只有 Step 5 的缺失项都被补齐且不存在未解释的失败项，才能把 Phase A 视为完成

### Step 5: 补齐文档和元数据（并行执行）

即使 `sharedev init --yes` 返回成功，也必须逐项检查并补齐缺失资源。5 种资源互相独立，Step 4 完成后立即并发启动 5 个子代理，禁止逐项等待。

**docs 路径规则**：`sharedev docs download` 把文档写死落到 `~/.sharedev/docs/`（CLI 源码 `resolveGlobalDocsRoot` 返回 `homedir()/.sharedev`，`docs download` 无路径参数、无环境变量覆盖），而被安装技能按 `<enterpriseEA>/.sharedev/docs/…` 引用文档（实测分布在 `sharedev-apl-implement`、`sharedev-apl-code-review`、`sharedev-auto`、`sharedev-apl-lite`、`sharedev-mock-data`）。因此真源保持在 `~/.sharedev/docs/`（本机多个 sharedev 工程共用它），工程侧建一条软链接接上即可：

```bash
ln -s ~/.sharedev/docs <enterpriseRoot>/.sharedev/docs
```

已是同名软链接且指向正确就跳过；工程内已存在同名**真实目录**时先报告现状再由用户决定，不静默替换或删除。

已知代价，不要误判为故障：指向工程外的软链接不被递归列举跟随——`find <enterpriseRoot>/.sharedev/docs -type f` 返回 0，按 git 状态过滤的文件树也不展开它。需要列举时用带尾斜杠的 `docs/` 或 `find -L`；`cat`／`open()`／带尾斜杠的 `ls` 都正常，技能按引用路径取文档不受影响。

每个子代理统一要求：启动后先 `cd <enterpriseRoot>`；检查对应产物目录，不存在则执行补齐命令；返回 `{状态: completed|incomplete|blocked, 命令输出摘要}`。

| 子代理 | 资源 | 检查条件 | 补齐命令 |
|--------|------|---------|---------|
| A — docs | `docs` | `ls <enterpriseRoot>/.sharedev/docs/apl/ <enterpriseRoot>/.sharedev/docs/pwc/` 可读（带尾斜杠；真源 `~/.sharedev/docs/`，工程侧为软链接） | `sharedev docs download`，然后按 docs 路径规则建工程侧软链接 |
| B — dev-metadata | `dev_metadata` | `ls .sharedev/dev-metadata/objects/` 存在 | `sharedev dev-metadata download --all` |
| C — object-dev | `object_dev` | `ls tenant-config/objects/ \|\| ls object-dev/objects/` 存在 | `sharedev object-dev object pull --all` |
| D — PWC | `pwc_components` | `ls pwc/components/` 存在 | `sharedev pwc pull --all --type component` |
| E — APL | `apl` | `ls package/fx/custom/apl/script/` 存在 | `sharedev apl pull --all` |

> ⚠️ 子代理 C 必须把 `object-dev` 拉到 `tenant-config/objects/` 或 `object-dev/objects/`，**不是** `.sharedev/dev-metadata/objects/`。

5 个子代理全部返回后，编排器按下表汇总：

| 资源 | 验证条件 |
|------|---------|
| `docs` | `<enterpriseRoot>/.sharedev/docs/apl/` 与 `<enterpriseRoot>/.sharedev/docs/pwc/` 可列举且非空 |
| `dev_metadata` | `<enterpriseRoot>/.sharedev/dev-metadata/objects/` 存在 |
| `object_dev` | `<enterpriseRoot>/tenant-config/objects/` 或 `<enterpriseRoot>/object-dev/objects/` 存在 |
| `pwc_components` | `<enterpriseRoot>/pwc/components/` 存在（若远端无条件返回，可跳过） |
| `apl` | `<enterpriseRoot>/package/fx/custom/apl/script/` 存在（若远端无函数，可跳过） |

判定规则：

- `sharedev apl pull --all` 返回 "No APL function details were returned" 且 `package/fx/custom/apl/script/` 仍不存在 → `apl` 记 `incomplete`，不阻断
- `sharedev pwc pull --all --type component` 返回空且 `pwc/components/` 不存在 → `pwc_components` 记 `incomplete`，不阻断
- `object_dev`、`docs`、`dev_metadata` 任一缺失且补齐命令失败 → 该项记 `blocked`，整体阻断
- 只要有一项 `blocked`，整个初始化不能对外宣称完成

> Step 5 启动后，编排器可立即并行启动 Step 6，不必等子代理返回。Step 5 操作 `.sharedev/docs/`、`.sharedev/dev-metadata/`、`tenant-config/`、`pwc/components/`、`package/`，Step 6 操作 `.<spec-dir>/`，互不冲突。

### Step 6: 初始化 spec 模板（可与 Step 5 并行）

**非交互模式**：优先复用 `sharedev init --yes --agent <TARGET_PLATFORM>` 已生成的 spec 目录，不再额外执行 `sharedev spec init`。如果非交互初始化后仍缺失 spec 目录，标记为阻断问题并汇报，不要假装步骤已完成。

**交互模式**（仅当前终端是用户可直接操作的终端时使用）：

```bash
cd <enterpriseRoot>
sharedev spec init
```

验证：`<enterpriseRoot>/<spec-dir>/` 存在，且其下有 `<spec-dir>/skills/` 与 `<spec-dir>/specs/`。

> Step 5 和 Step 6 的子代理全部返回后，立即并行启动 Step 7 和 Step 8。两者目标目录不同（`.sharedev/specs/` vs `skills/`），互不冲突。

### Step 6.5: 插件纳管与链接化（装有 ShareDev 插件时强制，替代 Step 7/8）

本工作区装有 `sharedev_*` 工具（DSH 上的常态）时，**禁止再执行 Step 7/8 的 `rsync` 复制**——复制会让同一 kit 落 2~3 份、之后 `/sd sync` 只刷新公共库而技能副本永远冻结，还把十几 MB 未忽略内容暴露给租户 git。改为把项目纳管进插件，由插件的链接层把每个副本换成指向公共库的软链。

0. **先保证公共库里有 kit**：`sharedev_store.status` 或 `<storeRoot>/kit/version.json` 缺失时先执行 `sharedev_store.sync {targets:["kit"]}`。否则 `link` 只会报 `skipped: 公共库内还没有 …`，一条链也建不起来。
1. **纳管**：`sharedev_profile.adopt {rootPath:"<enterpriseRoot>", profile:"<PROJECT_NAME>"}`
   - adopt 自带一次 `link(force:false)`：与公共库**字节一致**的目录（`identical`）会被自动换成软链；字节级有差异或真实定制的目录只报告冲突，不动文件。
   - 纳管同时把租户写进 `<workspaceRoot>/.codex/sharedev/profiles.json`——这是多租户管理的登记动作，`/sd status`、`/sd login`、`/sd use`、`$DSH_ENTERPRISE_ROOT` 都以它为准。没有这一步，插件等于没接管本项目。
   - 用 `sharedev_profile.add` 新建项目时已内建 adopt，不必再调 adopt。
2. **收敛冲突（分两档，不要一律问用户）**：adopt/doctor 报告的 `conflicts` 先看 `state`：
   - **`state === 'identical'`（autoConvergent：名字与大小一致）**：这类目录是两次生成的产物（典型如两次元数据拉取仅表格行排序不同），**直接带 `sharedev_store.link {force:true}` 重调完成转换，不弹对话框**——迁移永不丢数据：原件自动移入 `<storeRoot>/.trash/` 留底，可随时找回。（2026-12 修复：此前 link 对字节级差异分支忽略 force，`force:true` 会被静默吞掉并永远回到同一冲突。）
   - **`state === 'real-dir' / 'real-file'`（与公共库真实不同）**：可能含本地定制，把差异列给用户确认，确认后才带 `force:true`；`state === 'unknown'`（内容过大未校验）同样必须先问。
3. **核验**：`sharedev_store.doctor {profile:"<PROJECT_NAME>"}`
   - 期望：`realDirectories` 与 `dangling` 均为空；每条链接 state 为 `ok`；`acceptance.ok` 为 true。
   - `autoConvergent`（identical）条目按第 2 档规则处理后应消失；仍剩 real-dir/real-file 冲突才是需要用户决策的项。
4. 链接完成后，Step 7/8 记 `completed`（由链接承担），报告一的 Step 7/8 说明写 `插件软链（公共库单源）`。

没有插件或 `adopt` 失败时，才回落执行 Step 7/8 的复制路径，并把"未纳管、技能与 specs 为实体拷贝、升级 kit 后需重跑 Step 7/8 刷新"写进报告。

### Step 7: 安装 specs（可与 Step 8 并行；**有插件时由 Step 6.5 的软链替代**）

无论目标平台是什么，都把 `<enterpriseRoot>/<spec-dir>/specs/` 同步到 `<enterpriseRoot>/.sharedev/specs/`。这是强制步骤，不能因为目标目录已存在就跳过：只要源目录存在就必须执行一次同步，把平台 spec 的最新内容写入。

```bash
mkdir -p <enterpriseRoot>/.sharedev/specs
rsync -a <enterpriseRoot>/<spec-dir>/specs/ <enterpriseRoot>/.sharedev/specs/
```

### Step 8: 安装 skills（可与 Step 7 并行；**有插件时由 Step 6.5 的软链替代**）

按平台安装，不做环境猜测。必须区分"来源目录"和"安装目标目录"：来源是企业工程内的 `<enterpriseRoot>/<spec-dir>/skills/`，目标是当前工作区可直接使用的位置；不能把来源目录误当成安装已完成。

**项目级**（`INSTALL_SCOPE=project`，在 `<workspaceRoot>` 下执行；`<spec-dir>` 取 `.trae` / `.claude` / `.codex` / `.qoder`）：

```bash
mkdir -p <workspaceRoot>/<spec-dir>/skills
rsync -a <enterpriseRoot>/<spec-dir>/skills/ <workspaceRoot>/<spec-dir>/skills/
```

**全局**（`INSTALL_SCOPE=global`，仅用户明确要求时）：

```bash
mkdir -p ~/<spec-dir>/skills
rsync -a <enterpriseRoot>/<spec-dir>/skills/ ~/<spec-dir>/skills/
```

验证：来源目录 `<enterpriseRoot>/<spec-dir>/skills/` 与安装目标 `<workspaceRoot>/<spec-dir>/skills/` 同时存在，且目标内含技能、每个技能目录包含 `SKILL.md`。

`<spec-dir>=.codex` 且 `<enterpriseRoot>` 与 `<workspaceRoot>` 不同层时（例如工程目录建在工作区里），这份安装副本就是 Codex 在当前工作区的可发现入口；Codex 的用户级目录为 `~/.codex`。

### Step 8.5: 已安装技能兼容修复（条件触发）

**读取 `references/compat-fix.md` 并按其执行。** 该文件给出触发条件、旧路径到新路径的完整映射、受控替换脚本、占位变量要求和验证清单。只有已安装的 `sharedev-apl-implement`、`sharedev-apl-code-review` 命中 legacy 路径时才需要执行。

## 多租户项目管理（初始化的收尾，强制）

本技能产出的不只是一个项目目录，而是把该租户**登记进工作区的多租户注册表** `<workspaceRoot>/.codex/sharedev/profiles.json`。没有这一步，`/sd status`、`/sd login`、`/sd use`、`$DSH_ENTERPRISE_ROOT` 全部看不到这个项目，同一工作区里的第二个租户也无从切换——这会被当成"初始化后不支持多租户"。

1. **登记动作**：装有 ShareDev 插件时由 Step 6.5 的 `sharedev_profile.adopt`（或建项目时用 `sharedev_profile.add`，它内部已 adopt）完成，禁止只跑裸 `sharedev init` 就收工。
2. **验证登记**：`sharedev_profile.list` 必须返回本租户且带 `ea` / `domain` / `root`；报告一 Step 10 里写明"已登记租户 N 个，活跃 = <name>"。
3. **一个工作区多个租户**：后续新增用 `sharedev_profile.add`（新目录 + 新 EA）或 `sharedev_profile.adopt`（纳管已有目录）；切换用 `sharedev_profile.switch` / `/sd use <profile>`，只改注册表里的一行，不重启插件、不动任何令牌。每个项目的 `.sharedev/session.json` 各自持有本租户令牌，互不覆盖。
4. **共享部分只存一份**：同一工作区内多个租户的 `<spec-dir>/skills` 与 `<spec-dir>/specs` 都软链到同一个公共库（`~/.codex/sharedev-store/kit/<spec-dir>/…`），刷新公共库即全体生效；按租户分键的是 `store/dev-metadata/<profile>`。
5. **没有插件时**（Trae / Claude Code / Codex 等宿主）：不存在注册表概念，按原 Step 7/8 复制路径执行，并在报告中说明"未纳管，技能与 specs 为实体拷贝，升级 kit 后需重跑 Step 7/8 刷新"。

### Step 10: 最终目录校验

至少验证以下目录：

```text
<enterpriseRoot>/.sharedev/
<enterpriseRoot>/.sharedev/specs/
<enterpriseRoot>/.sharedev/dev-metadata/objects/
<enterpriseRoot>/<spec-dir>/skills/        # 来源目录
<workspaceRoot>/<spec-dir>/skills/         # 项目级安装目标
~/<spec-dir>/skills/                       # 仅 INSTALL_SCOPE=global 时验证
```

**链接化验收（装有 ShareDev 插件时替代上面的"存在即通过"）**：路径存在不够，必须逐条确认它是软链且指向公共库，否则就是一份会静默陈旧的拷贝。

```bash
for p in <workspaceRoot>/<spec-dir>/skills <enterpriseRoot>/<spec-dir>/skills \
         <enterpriseRoot>/<spec-dir>/specs <enterpriseRoot>/.sharedev/specs \
         <enterpriseRoot>/.sharedev/docs <enterpriseRoot>/.sharedev/dev-metadata; do
  [ -L "$p" ] && echo "LINK $p -> $(readlink "$p")" || echo "REAL $p"
done
```

- 六条都应是 `LINK`；出现 `REAL` 说明 Step 6.5 没跑或被跳过 → Step 10 记 `incomplete`，并补跑 `sharedev_store.link`。
- 以 `sharedev_store.doctor {profile:"<name>"}` 为准绳：`realDirectories` 与 `dangling` 必须为空，`ok:true`。
- 顺带验证注册表：`sharedev_profile.list` 含本租户（`ea`/`domain`/`root` 齐全）。
- 磁盘形态应为同一份 kit 只存在公共库一处（`du -sh <workspaceRoot>/<spec-dir>` 应为 KB 级；若仍是十几 MB，说明还是拷贝）。
- 反向不变量：`<enterpriseRoot>/.sharedev/settings.json` 与 `session.json` **必须仍是真实文件**（链接整目录会破坏 CLI 的向上查找与令牌写入），发现它们是软链即为事故，立即还原。

以下目录属于"按资源返回情况决定是否存在"，不应单独作为阻断条件：

```text
<enterpriseRoot>/package/fx/custom/apl/script/
<enterpriseRoot>/pwc/components/
<enterpriseRoot>/tenant-config/objects/
<enterpriseRoot>/object-dev/objects/
```

并额外创建：

```bash
mkdir -p <enterpriseRoot>/deliverables
```

`.gitignore` 追加一条（kit 只写了 `.sharedev`，`<spec-dir>/` 未忽略会让十几 MB 技能进 git 视图）：

```bash
grep -qxF '<spec-dir>/' <enterpriseRoot>/.gitignore 2>/dev/null || printf '%s\n' '<spec-dir>/' >> <enterpriseRoot>/.gitignore
```

改完用 `git status --porcelain` 确认 `<spec-dir>/` 不再出现在未跟踪列表。

docs 的验收分两层，只有第一层可以阻断：

- **硬校验（按打开文件判定，不用裸 `find`）**：真源 `~/.sharedev/docs/apl/` 与 `~/.sharedev/docs/pwc/` 是真实目录且非空；`<enterpriseRoot>/.sharedev/docs` 是软链接且指向它；再从真源里取一个具体文档，经**工程侧路径** `open` 出来确认有内容（例如 `<enterpriseRoot>/.sharedev/docs/apl/func-apl/start/limit.md`）。任一条不成立 → Step 10 记 `incomplete`。
  不要用不带尾斜杠、不带 `-L` 的 `find <enterpriseRoot>/.sharedev/docs -type f` 当判据——它对软链接必然返回 0，会把正常状态误判成坏了。

另外，kit 生成的 `.gitignore` 第 1 行是 `.sharedev`，整个目录（`docs/`、`specs/`、`dev-metadata/`）都不在 git 视图里，按 git 状态过滤的文件树因此不显示它们——这同样不影响读取。要让它显示需要加 `!.sharedev/docs/` 例外，代价是约 3900 个文档文件进入未忽略列表、容易被 `git add -A` 一并提交；除非用户明确要求，不改 `.gitignore`。
- **如实报告（引用差异）**：从 `<enterpriseRoot>/<spec-dir>/skills/**/*.md` 抓出 `<enterpriseEA>/.sharedev/docs/…` 引用，剔除 `...` 占位与脚本正文里的转义模式，再分成三类计数——**按原样可解析 / 仅差 `pages/` 一层 / 完全解析不到**——写进报告一的 Step 10 说明。这一类**不阻断**：它取决于服务端文档包与 kit 版本是否同步，不在本技能可控范围；不得为了让检查通过而改写被安装技能的文档路径。

## 输出要求（强制 — 不允许跳过或省略）

Step 10 完成后，**必须在同一个回复中以文本形式输出报告一和报告二**，先报告一再报告二，缺一不可。只口头说"任务完成"而没有输出这两份报告，视为执行失败。

### 报告一：初始化报告

必须按以下模板逐字输出（用实际值替换占位符）：

```
## 初始化报告

| 参数 | 值 |
|------|-----|
| TARGET_PLATFORM | <实际值> |
| EXECUTION_MODE | <实际值> |
| INSTALL_SCOPE | <实际值> |
| ENTERPRISE_EA | <用户提供、候选值或补问结果> |
| DOMAIN | <默认值或补问结果> |
| PROJECT_NAME | <默认值或补问结果> |
| LOGIN_METHOD | <默认 web 或补问结果> |

| 步骤 | 状态 | 说明 |
|------|------|------|
| Step 1: CLI 检查 | <completed/incomplete/blocked> | <原因> |
| Step 1.8: 授权兜底 | <completed/incomplete/blocked/未触发> | <原因> |
| Step 2: 读 settings.json | <completed/incomplete/blocked> | <原因> |
| Step 3: 确定执行模式 | <completed/incomplete/blocked> | <原因> |
| Step 3.5: 参数解析与补问 | <completed/incomplete/blocked> | <EA / 域名 / 项目名 / 登录方式 解析结果；补问项与采用默认值> |
| Step 4: 初始化项目 | <completed/incomplete/blocked> | <原因；含授权等待模式（事件驱动作业等待 / 对话框等待）与 sharedev auth status 实测结论> |
| Step 5: 补齐文档和元数据 | <completed/incomplete/blocked> | <5 项资源状态逐个列出> |
| Step 6: 初始化 spec 模板 | <completed/incomplete/blocked> | <原因> |
| Step 6.5: 插件纳管与链接化 | <completed/incomplete/blocked/未触发> | <adopt/doctor 结果；converted 与 conflicts 列表；无插件时写"未触发（走复制路径）"> |
| Step 7: 安装 specs | <completed/incomplete/blocked> | <原因；有插件时写"由 Step 6.5 软链承担"> |
| Step 8: 安装 skills | <completed/incomplete/blocked> | <原因> |
| Step 8.5: 兼容修复 | <completed/incomplete/blocked/未触发> | <原因> |
| Step 10: 最终目录校验 | <completed/incomplete/blocked> | <原因> |

**结论：**
- 已完成步骤：<列举>
- 未完成步骤：<列举>
- 是否存在阻断项：<是/否>
```

### 报告二：耗时统计报告

**计时规则：流程开始记 `T0=$(date +%s)`，结束记 `T_end=$(date +%s)`；每个实际执行的步骤前后各执行一次 `date +%s` 得到该步起止时间戳，耗时由相减得出并四舍五入到整数秒。严禁凭感觉估算，严禁用终端日志里的其它时间戳反推。** 并行步骤的时间窗口按并行区间计：Step 5 从第一个子代理发出到最后一个子代理返回；Step 5 与 Step 6 并行时两者共用窗口开始时间、各自记录实际结束时间；Step 7 与 Step 8 并行时按同一个窗口记录。用户在等待授权（模式 A 的作业等待或对话框 5 兜底）上花费的时间计入 Step 4 的实际窗口，不得剔除。

必须按以下模板输出：

```
### 耗时统计

| 步骤 | 耗时 | 计时方式 |
|------|------|---------|
| Step 1: CLI 检查 | Xs | T1e - T1s |
| Step 2: 读 settings.json | Xs | T2e - T2s |
| Step 3: 确定模式 | Xs | T3e - T3s |
| Step 3.5: 对话框采集 | Xs | T35e - T35s |
| Step 4: 初始化项目 | Xs | T4e - T4s |
| Step 5: 补齐资源（对象/docs/PWC/APL/metadata） | Xs | T5e - T5s |
| Step 6: spec 模板 | Xs | T6e - T6s |
| Step 6.5: 纳管与链接化 | Xs | T65e - T65s |
| Step 7: 安装 specs | Xs | T7e - T7s |
| Step 8: 安装 skills | Xs | T8e - T8s |
| Step 8.5: 兼容修复 | Xs | T85e - T85s |
| Step 10: 最终目录校验 | Xs | T10e - T10s |
| **总计** | **Xs** | T_end - T0 |

**数据说明：**
- 串行求和：D1+D2+D3+D35+D4+D5+D6+D65+D7+D8+D85+D10 = Xs
- 实际总耗时：D_total = Xs
- 差值（并行窗口重叠部分）：Xs
```

如实报告这三个数值的实际关系。串行求和与 `D_total` 的差值来自并行窗口重叠；若两者接近或相等，说明本次并行窗口重叠很少或计时覆盖有缺口，按实际观察到的原因说明，不得为了得到"好看"的差值调整时间戳或改写数值。

### 终止报告（流程被用户取消或提前终止时）

流程未走到 Step 10 就被用户在对话框中取消（如授权等待阶段选择"取消初始化"）时，不输出报告一/报告二，改为输出**终止报告**，包含三部分：按实际执行到位的步骤列出状态表（复用报告一的步骤表结构与状态口径）、终止原因（用户在哪个对话框选择了什么）、恢复方式（指出工作区已生成哪些产物、重新执行时从哪一步续跑，例如"在 `<enterpriseRoot>` 内重新完成网页授权后从 Step 5 续跑"）。终止前必须清理残留的 `sharedev auth login` 进程，并在报告中说明已清理。

## 阻断条件

出现以下任一情况必须停止并说明：

1. Step 3.5 对话框采集中用户取消，或企业 EA / 域名 / 项目名称无法确定
2. 网页授权等待中用户取消（模式 B 对话框 5 选"取消初始化"），或连续多轮"重新获取验证码"、或模式 A 作业结束复核仍未登录后转对话框仍未完成授权
3. `sharedev init --yes` 失败且无法回退
4. `sharedev spec init` 需要用户交互，但当前终端不是用户可操作终端
5. spec 目录不存在，导致后续 skills/specs 无法安装
6. 网络/权限问题导致关键资源无法下载
7. 兼容修复后 `<enterpriseRoot>/.sharedev/docs/` 不可读（真源 `~/.sharedev/docs/` 缺失或软链接未建），或对象定义既不在 `<enterpriseEA>/.sharedev/dev-metadata/objects/` 也不在 `<enterpriseEA>/tenant-config/objects/`
8. 检测到已安装旧版 `sharedev-apl-implement` / `sharedev-apl-code-review` 仍含 legacy 路径，但兼容修复未执行或执行后仍残留旧路径
9. `sharedev init`、`sharedev apl pull --all`、`sharedev dev-metadata download --all` 等关键命令返回非零退出码，且对应资源状态仍为 `incomplete` 或 `blocked`

## 适配建议

- **Trae IDE**：优先项目级 skills；用户可直接交互时允许 `sharedev spec init`；如果 IDE 终端不是共享前台终端，或当前是 Trae agent 代执行，必须回退到非交互模式。Trae agent 不应因为 Step 5 已完成而提前结束，仍必须继续 Step 6 到 Step 10。
- **Claude Code**：默认非交互；默认项目级 skills。
- **Codex**：默认非交互；默认项目级 skills；不要要求执行 `codex --enable skills`。
- **Qoder**：默认非交互；默认项目级 skills。
