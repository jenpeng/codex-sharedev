---

name: sharedev-auto
description: Intelligent orchestration skill for ShareCRM ShareDev. Accepts a one-line request or a Word document, analyzes the requirement, and calls the relevant PWC/APL/Object/Field/Option Set/Record Type/Layout/Scene/Layout Rule/Validation Rule/Mapping Rule/Global Variable/Currency/Tag/Object Import/Object Extension/Button/PaaS App/Custom App/Menu/Main Navigation/Role Management/ERP-DSS connector/Kingdee Cloud (K3Cloud) integration flow/ERP Sync Data troubleshooting chains for end-to-end delivery. Use for new feature requests, Word requirement documents, object and business-type configuration, form/layout rules, currencies, tags, object import and extension, buttons, PaaS apps, custom menus, main navigation, role and personnel relationships, ERP connector documentation, K3Cloud integration flows, ERP Sync Data consulting and incident diagnosis, or any multi-skill ShareDev development task.
version: 0.0.1
---
<!-- sharedev:request-user-input -->
> **ShareDev/Codex 统一确认规则（插件自动注入，优先级高于下文）**
>
> 凡是要求用户确认、选择、补充参数、授权完成或继续执行的地方，必须调用宿主原生
> `request_user_input` 并等待用户回复。不得使用其它平台的问询工具、正文裸提问、
> 自行采用需要用户确认的值，或用 MCP 工具返回值假装已经弹出卡片。
> ⚠️ **本技能已由 dsh-sharedev 插件适配（自动生成，勿手改）**
>
> 本文件由插件从公共库 `sharedev-auto` 的最新版本派生并转换而来，用于「一个工作区多租户、技能与 specs 以软链单源共享」的插件模型。**当下文或 references 中的规则与本头部冲突时，以本头部为准。**
>
> **路径变量的插件解析（覆盖下文「技能模板版本自检」与「本地资料库强制拉取」）：**
> - `<enterpriseRoot>`：活动租户工程目录，即环境变量 `$DSH_ENTERPRISE_ROOT`（所有 CLI 命令在此执行）。
> - `<workspaceRoot>`：工作区根目录，即 `$SHAREDEV_WORKSPACE_ROOT`（含 `.codex/sharedev/profiles.json` 多租户注册表）。
> - `<spec-dir>`：`$SHAREDEV_SPEC_DIR`（本插件下为 `.codex`）。
> - `<enterpriseRoot>/<spec-dir>/skills` 与 `<spec-dir>/skills`：**均是指向公共库的软链**（`~/.codex/sharedev-store/kit/.codex/skills`），是单源共享，**禁止 rsync 覆盖或删除重建**。
>
> **资料库更新以插件为准（替换原文的 spec update / rsync --delete / dev-metadata download 一整段）：**
> - 技能/specs 更新：刷新公共库即可全体生效 —— 调 `sharedev_store.sync {targets:["kit"]}`；**不要** 用 `rsync -av --delete` 把软链换成实体拷贝（会破坏单源并导致 `/sd sync` 刷新失效）。
> - 文档 docs：真源在 `$HOME/.sharedev/docs`，工程侧为软链；缺失时 `sharedev_store.sync {targets:["docs"]}`。
> - 对象元数据：`sharedev_store.sync {targets:["metadata"]}`（按租户分键写公共库）。
> - 启动自检：用插件的 `/sd status` / `sharedev_store.doctor`（软链一致性 + 对象计数 + 反向不变量），**不要**依赖 `scripts/preflight.py` 的 rsync/spec-update 路径动作；若需其业务检查，可在 `cd $DSH_ENTERPRISE_ROOT` 下运行并**仅采纳 blocking/next_actions 中与本次需求有关的部分**，忽略其 spec-update/rsync 建议。


# ShareDev 智能编排

## 概述

`sharedev-auto` 是 ShareDev 技能体系的智能编排器：输入检测 → 需求分析 → 产品线判定 → 技能链推荐 → Phase Gate 协调 → 部署编排。

`<spec-dir>` 是宿主规格目录名（`sharedev init --agent <值>` 的 `skillsDir`）：`.trae`（Trae/Trae CN）、`.claude`、`.codex`、`.qoder`、`.cursor`、`.workbuddy`、`.dsh`、`.agents`。相对路径以 `<workspaceRoot>` 为基准。

> 📎 启动自检、授权重认证、workspace 鉴权详见 `references/overview.md`

**🎯 核心约束（每次调用必执行）：**

- **启动自检：** 运行 `python3 scripts/preflight.py --workspace-root <workspaceRoot> --need "<本次需求原文>"`，一次覆盖 CLI、登录态、spec 版本、核心目录、docs 软链与执行人标记；按 `blocking` / `next_actions` 处理，退出码非 0 不得进入需求分析
- **授权兜底：** 命令报 authorization / 未登录 / 凭证缺失时，按 `loginMethod` 分支重认证（certificate → `sharedev config --certificate=...`；web → 后台 `sharedev auth login` 并转达链接与验证码，完成后 `sharedev auth status` 复核）。详见 `references/overview.md`
- **工作目录：** 所有 CLI 命令必须 `cd <enterpriseRoot>`，禁止从 `<workspaceRoot>` 直接执行
- **push 前必检：** `python3 scripts/check_package.py --root <enterpriseRoot> --obj <Obj>`，非零退出禁止部署；详见 `references/knowledge-base.md` → 「package 字段陷阱」
- **APL 查询：** 禁止关联字段点路径过滤；涉及「按相关团队过滤」时先读 `references/apl-relevant-team.md`
- `scheduler_task` namespace 禁止使用 Fx.object API 读写数据
- 禁止并行加载多于 8 个 skills

**产物位置：** 文档在 `deliverables/YYYY-MM-DD-<功能名称>/`；代码在 `pwc/plugins/`、`package/fx/custom/apl/script/`；配置在 `tenant-config/`。

## 技能模板与资料库更新（插件语义）

本工作区的技能与 specs 是**指向公共库的单源软链**，更新只需刷新公共库，无需 rsync/复制；本技能的更新动作统一走插件：

```text
# 技能/specs 最新版：刷新公共库（全体租户软链即刻生效）
sharedev_store.sync { targets: ["kit"] }

# 文档 docs（真源 $HOME/.sharedev/docs，工程侧软链）
sharedev_store.sync { targets: ["docs"] }

# 本期租户对象元数据（按租户分键写公共库）
sharedev_store.sync { targets: ["metadata"] }

# 自检：软链一致性 + 对象计数 + 反向不变量
sharedev_store.doctor { profile: "<活跃租户>" }
```

> 🔴 **不要** 执行 `rsync -av --delete <enterpriseRoot>/<spec-dir>/skills/ <workspaceRoot>/<spec-dir>/skills/`：目标是指向公共库的软链，rsync 会把它换成实体拷贝，破坏单源并让 `/sd sync` 后续刷新失效。
> 🔴 **不要** 用 `sharedev spec update` 覆盖已软链的技能目录；版本更新以 `sharedev_store.sync {targets:["kit"]}` 为准。
> 🔴 `dev-metadata download`/`docs download` 的落点在插件模型下由 store 统一管理，不要手工指定到工程目录覆盖软链。
> 📌 本技能自身也在更新范围内：每次调用都从公共库重新派生（见文首适配头），因此始终跟随上游最新版。



***

## 输入来源与执行模式

**输入模式：** 纯文本 → 直接进 Phase 1；文件路径 → Read 读取（不可读则提示）；粘贴内容 → 视为结构化需求。

**执行模式：** 首次提出需求为分析模式（分析 → 展示分类结果 → 等确认）；用户确认后为执行模式（按技能链调用 → Phase Gate → 部署）。

**路径变量：** `<workspaceRoot>` 含 `settings.json`；`<enterpriseEAName>` 取自 `settings.json.enterpriseEA`；`<enterpriseRoot>` = `<workspaceRoot>/<enterpriseEAName>`（无 `enterpriseEA` 时等于 `<workspaceRoot>`）。

***

## 流程总览

```text
输入检测 → [执行人识别] → [文档解析] → 需求分析/分类 → [需求融合] → 用户确认
         → 按技能链模板执行 → Phase Gate 协调 → 部署
```

> 📎 Phase 0/1/1.5/2 详细规则与模板见 `references/flow-details.md`

### Phase 1：需求分析与分类

输出：产品线分类 + 技能链推荐 + 复杂度级别。

| 产品线 | 模板 |
| --- | --- |
| PWC（插件/组件/图表/校验/移动端/Web） | A ｜ APL（后端函数/定时任务/触发器） | B |
| Object Config（对象/字段/业务类型/布局/规则/查重/场景/按钮/选项集/映射/全局变量/币种/标签/导入/扩展/模板） | C |
| Flow Definition（审批流/BPM/阶段推进器/工作流/OneFlow） | F ｜ PWC+APL | D |
| Full Stack（对象+插件+函数） | E ｜ Mixed（对象+Flow / APL+Flow） | E+F |
| PaaS 应用与视图 | H ｜ 自建应用与菜单 | I ｜ 主导航 | M |
| ERP-DSS 连接器 | J ｜ 云星空集成流 V1 | K ｜ ERP Sync Data 运维 | L |
| 角色—人员关系 / 数据权限 | N ｜ Mock Data（须过确认闸） | G |

**L1 vs L2：** L1=单文件/简单调整；L2=多文件/复杂逻辑。L2+ 必须产出 PRD+Arch+Plan。来自文件/文档至少 L2。

> 📎 完整分类关键词、复杂度判定表、多技术栈识别规则、误判纠正示例见 `references/flow-details.md` → 「第一步：需求分析与分类」。

### Phase 1.5：复杂度→技能链强制自检

- **L1**：跳过文档阶段（配置类），或仅 `write-prd-spec → ...`
- **L2**：`write-prd-spec → write-arch → write-plans → <链路技能>`
- **跨栈**（PWC+APL / 全栈 / Mixed）：至少 L2，子链可并行

已有对象和条件字段、只新增或修改一条查重规则时，L1 仅选用 `sharedev-duplicate-rule`；若同时新建对象或新增条件字段，L2 先安排 `object` / `field`，再安排 `duplicate-rule`。

**独立配置链路由与能力边界：** Template H（PaaS 应用/视图）、I（自建应用/菜单）、J（ERP-DSS 连接器）、K（云星空集成流）、L（ERP Sync Data 运维）、M（主导航）、N（角色管理）各自独立，**不要互相改走、也不要改走 Template B/C**。各链的路由要点、挂载关系与能力边界见 `references/flow-details.md` → 「Phase 1.5 独立链路由与能力边界」。

### Phase 2：用户确认

**硬停止点：** 分类结果展示后，必须等待用户明确确认（"确认"/"执行"/"开始"），不得自动进入执行模式。

***

## 强制文档阅读协议

调用任何 Skill 后必须先加载其 SKILL.md，严格按 Phase Gate 执行，满足 HARD-GATE 后才读 references。必读清单由 `scripts/skill-reading-map.json` 维护；模板短名称 → Skill 调用名称的完整映射见 `references/template-details.md` → 「技能名称映射表（完整版）」，那是单一权威来源。

***

## 技能链模板

> 📎 模板索引入口见 `references/template-details.md`；各链完整阶段表见 `references/template-dev-chains.md`（A~F）、`references/template-config-chains.md`（H/I/M）、`references/template-erp-chains.md`（J/K/L/N/G）

| 模板 | 链 | 用途 |
| -- | -- | -- |
| A | `prd → arch → plan → implement → review → finish` | 纯 PWC |
| B | `write-prd-spec → write-arch → write-plans → apl-init → apl-implement → review → push` | 纯 APL |
| C | `文档 → object → option-set → field → layout → record-type → scene → layout-rule → validation-rule → duplicate-rule → mapping-rule → global-variable → currency → tag → object-import → object-extension → template-print → template-email → push` | 对象配置与租户配置 |
| D | `prd → arch → plan → [APL ∥ PWC] → review → deploy` | PWC+APL |
| E | `prd → arch → plan → [Object ∥ APL ∥ PWC] → review → deploy` | 全栈 |
| F | `[文档 →] flow-def → <flow-skill> → deploy` | Flow |
| G | `确认闸 → sharedev-mock-data` | 样例数据（**opt-in**，不得自动注入） |
| H | `[文档 →] sharedev-paas-app → sharedev-paas-app-view → push` | PaaS 应用与应用视图 |
| I | `[文档 →] sharedev-custom-app → sharedev-custom-menu → push` | 企业自建应用与自定义菜单 |
| J | `[文档 →] sharedev-erpdss-std-connector → 对象导入 / APL compile·push / bind-apl` | ERP-DSS 连接器 |
| K | `[文档 →] sharedev-erpdss-k3cloud → 预检 / --execute / 确认页补齐 / 回读验收` | 云星空集成流 V1 |
| L | `sharedev-erpdss-ops → 知识库 / 数据ID / traceId / ployDetailId` | ERP Sync Data 运维（只读） |
| M | `[文档 →] sharedev-main-navigation → list → create/pull → 授权 → push → 复核` | 主导航 |
| N | **N-1 角色关系**：`sharedev-role-management → 只读直通 / prepare → edit → review → 授权 → apply → refresh`<br>**N-2 数据权限**：`sharedev-data-auth → 只读直通 / pull → update → push / 摘要 → 确认 → 写 → 复查` | 权限管理（N-1 角色—人员关系，**不含角色定义变更**；N-2 数据权限） |

> `文档 →` 表示 `write-prd-spec → write-arch → write-plans`（L1 可跳过）。各链的挂载关系、能力边界与不走规则见 `references/flow-details.md` → 「Phase 1.5 独立链路由与能力边界」。
> 🔴 Template C 内部顺序不可并行。Button 在推送阶段统一处理。

**依赖约束：** C 链内 `field` 依赖 `object`、`layout` 依赖 `field`、`record-type` 依赖远端 `object` 与可选 `layout`（阶段内先只读查询并准备参数，新建对象/布局的组合需求须在 Stage 18 依赖推送完成后再确认执行 `sharedev object-dev record-type` 远端写；不落 XML，严禁走 `field-meta.xml`）、`layout-rule` 依赖 `layout`、`duplicate-rule` 依赖 `object`+条件字段；D/E 的 `[APL ∥ PWC]`、`[Object ∥ APL ∥ PWC]` 可并行，但 E 链 Object 子链仍串行。Flow 先加载 `sharedev-flow-def` 公用规范，输入来自文档即至少 L2-F，不参与 Object→PWC 链条。

> 📎 各链完整依赖、Template F 复杂度判定与部署回填见 `references/template-dev-chains.md`。

***

## 多子代理并行执行

**触发条件：** plan.md 调度表中存在 ≥2 个互不依赖的任务。用 `Task`（`subagent_type: general_purpose_task`）单条消息并发启动，最大 8 个；同一对象目录写入串行，不同对象/顶层目录可并行；全部返回后再进入下一阶段。子代理指令用 `python3 scripts/build_subagent_query.py --plan <plan.md> --task <N> --prd <prd>` 生成（内置「先 cd <enterpriseRoot>」与「禁止 push/deploy」）。

> 📎 并行策略、派发前置门控、汇合与失败处理见 `references/parallel-execution.md` 和 `references/sub-agent-template.md`。

***

## 文档生成流程

**红线：** 即使最简单的 APL 函数，也必须产出 PRD 和 Plan。

加载 `Skill: uidev-plan` 后按 Mode 2 执行 3 步：① 宣告模式（禁止代码块/复选框/文件结构，仅含 3 章节，表头含 `📖 前置阅读` 列）② 后处理注入协议章节 + 前置阅读列（唯一真源 `scripts/skill-reading-map.json`，用 `scripts/build_subagent_query.py --plan ... --list` 填充）③ 质量门禁 `python3 scripts/validate_plan.py <plan.md>`，7 项任一不过即丢弃重写。

> 📎 适用规则、REVIEW.md 模板、文档产出路径见 `references/document-generation.md` 和 `references/review-process.md`。

***

## 经验知识库

> 📎 命令行陷阱、APL/PWC 代码约束、各配置类型约束见 `references/knowledge-base.md`；常见坑速查见 `references/pitfalls.md`；PWC 调用 APL Controller 规范见 `references/pwc-apl-controller.md`；按相关团队过滤见 `references/apl-relevant-team.md`；完整红线见 `references/redlines.md`

***

## Phase Gate 协调

### 四大硬停止点（均为 `<HARD-GATE>`）

| 关口 | 何时停止 | 产出物 |
| --- | --- | --- |
| 🔴 需求确认 | Phase 1 后 | 产品线分类 + 技能链 |
| 🔴 复杂度确认 | Phase 1.5 后 | L1/L2 判定 |
| 🔴 样例数据确认闸 | 加载 `sharedev-mock-data` 之前 | 确认结果；未确认则该节点从链中移除 |
| 🔴 部署确认 | 最终推送前 | 推送清单 + 命令预览 |

未获明确确认前不得进入下一阶段。部署确认必须列完整推送清单并等用户授权（"确认发布"/"确认"/"推送"）；Flow 部署确认见 `references/template-dev-chains.md` → Template F；Template L 默认不进入部署确认，写操作仍受该闸约束。**样例数据确认闸**仅当用户**本轮**明确点名才视为触发，会话先例、既有 `deliverables/mock_data/` 产物、已部署 Mock 函数都不构成授权；mock-data 内部的审查/发布/purge 硬停止独立存在。

**递进铁律：** 用户确认后才能下一阶段；禁止跳过 Skill 直接读写文件；硬停止点不可跳过；Flow 的创建即部署独立于 Object→PWC 链条。

**Skill 不可用时：** 若技能在 `<spec-dir>/skills/` 存在则从路径加载；缺失时按链路影响决定跳过或阻断。查重规则节点必须先加载 `Skill: sharedev-duplicate-rule`，不可用时读取 `<enterpriseRoot>/<spec-dir>/skills/sharedev-duplicate-rule/SKILL.md`（其他宿主见同级或已安装路径），仍读不到则停止该节点，禁止凭 `--help` 拼接流程。

## 部署顺序编排

**强制顺序（不可更改，未配置项跳过）：** `Object → Option Set → Field → Layout → Record Type → Scene → Layout Rule → Validation Rule → Duplicate Rule → Mapping Rule → Global Variable → Currency → Tag → Import Setting → Button → APL → Object Extension → PWC → Print Template → Email Template`。Template H/I/J/K/M/N 为独立配置链不插入本顺序（N-2 数据权限同属独立链）；Template L 默认不部署；Flow 独立部署。

关键约束：字段批量变更在 Field 步骤用 `object push` 携带；`option_type=general` 前先完成 Option Set；Import Setting 只能来自 pull 且须七段完整；Object Extension 新建须 APL 先部署；Button 在 Layout 后、APL 前。

> 📎 各步骤细则与部署后 Checklist：`references/deployment-orchestration.md`｜每步命令与前置检查：`references/deploy-command-table.md`｜独立配置链 H/I/J/K/M/N 与只读链 L：`references/deploy-independent-chains.md`｜多技能产物协调：`references/deploy-multi-skill.md`

***

## 红线（绝不触犯）

- 跳过阻塞级检查直接进入需求分析；跳过分类直接实现；用户确认前自动进入执行模式或执行任何 push/deploy
- 命中 `<exam|op:xxxx>` 且 CLI 可用时故意跳过 `sharedev trace -m exam`
- Flow 部署前未获确认；部署失败后反复猜测重试、不记录原始错误、不回查文档
- 手动创建 PWC/APL/Layout 文件（必须 CLI create）；用 `@codeName` 改 APL 服务端名称
- 自定义对象参考预置对象结构；PWC 用 `document.querySelector` 全局选择器
- Plan 含代码块/复选框即交审查（未用 Mode 2、未过 `validate_plan.py`）
- 未经样例数据确认闸就调度 `sharedev-mock-data`——会话先例不构成授权
- 把 J/K/L/M/N 需求改走 Template B/C 或互相串链；只查主导航或只读角色时执行写入
- 未给 dcId 猜连接器、未授权传 `--execute`、对已存在 APL 删文件重建、`traceId` 当 `logId`、排障动用 fx-ops/SQL/Cookie
- 角色写入绕过 XML 快照、移除命中 `defaultRole` 仍执行、`OK` 即判成功、改建角色定义

> 📎 按领域分组的完整红线清单见 `references/redlines.md`。

***

## 快速参考

> 📎 需求→模板映射表见 `references/template-details.md` → 「典型需求 → 模板映射」

### References 与脚本索引

**常用入口：** `overview.md`（启动自检）、`flow-details.md`（分流与分类）、`document-generation.md`（PRD/Plan）、`template-details.md`（模板索引与技能名称映射）、`deployment-orchestration.md`（部署）、`knowledge-base.md`（约束与坑）、`pitfalls.md`（常见坑速查）、`redlines.md`（完整红线）。

**脚本：** `scripts/preflight.py`（启动自检）、`scripts/validate_plan.py`（plan 门禁）、`scripts/build_subagent_query.py`（子代理指令）、`scripts/check_package.py`（package 自检）、`scripts/skill-reading-map.json`（技能→必读文档唯一真源）。
