# 文档生成流程

> 此文档包含 PRD、Arch、Plan、Review 各文档的生成规则和模板。模板特定的文档要求见 `references/template-details.md`。

---

## 文档要求速查

| 模板 | PRD | Arch | Plan | Review |
|------|-----|------|------|--------|
| A (PWC) | ✅ `Skill: sharedev-pwc-write-prd-spec` | ✅ `Skill: sharedev-pwc-write-arch` | ✅ `Skill: uidev-plan` | ✅ `Skill: uidev-cr` |
| B (APL) | ✅ `Skill: sharedev-pwc-write-prd-spec`（APL 适配） | ✅ `Skill: sharedev-pwc-write-arch`（APL 适配） | ✅ `Skill: uidev-plan` | ✅ `Skill: sharedev-apl-code-review` |
| C (Config L2+) | ✅ `Skill: sharedev-pwc-write-prd-spec`（配置适配） | — | ✅ `Skill: uidev-plan` | — |
| C (Config L1) | ❌ 可跳过（单字段/布局调整无歧义时） | — | ❌ 可跳过 | — |
| D (混合) | ✅ `Skill: sharedev-pwc-write-prd-spec` | ✅ `Skill: sharedev-pwc-write-arch` | ✅ `Skill: uidev-plan` | ✅ `Skill: sharedev-apl-code-review` + `Skill: uidev-cr` |
| E (全栈) | ✅ `Skill: sharedev-pwc-write-prd-spec` | ✅ `Skill: sharedev-pwc-write-arch` | ✅ `Skill: uidev-plan` | ✅ `Skill: sharedev-apl-code-review` + `Skill: uidev-cr` |
| H (PaaS 配置 L1) | ❌ 可跳过 | — | ❌ 可跳过 | — |
| H (PaaS 配置 L2+) | ✅ `Skill: sharedev-pwc-write-prd-spec`（配置适配） | ✅ `Skill: sharedev-pwc-write-arch` | ✅ `Skill: uidev-plan` | — |
| I (自建应用/菜单 L1) | ❌ 可跳过 | — | ❌ 可跳过 | — |
| I (自建应用/菜单 L2+) | ✅ `Skill: sharedev-pwc-write-prd-spec`（配置适配） | ✅ `Skill: sharedev-pwc-write-arch` | ✅ `Skill: uidev-plan` | — |
| J (ERP-DSS 连接器 L1) | ❌ 可跳过（已给 dcId 且接口范围无歧义） | — | ❌ 可跳过 | — |
| J (ERP-DSS 连接器 L2+) | ✅ `Skill: sharedev-pwc-write-prd-spec`（配置适配） | ✅ `Skill: sharedev-pwc-write-arch` | ✅ `Skill: uidev-plan` | — |
| K (云星空集成流 L1) | ❌ 可跳过（Excel 已给且 dcId 无歧义） | — | ❌ 可跳过 | — |
| K (云星空集成流 L2+) | ✅ `Skill: sharedev-pwc-write-prd-spec`（配置适配） | ✅ `Skill: sharedev-pwc-write-arch` | ✅ `Skill: uidev-plan` | — |
| L (ERP Sync Data 运维) | ❌ 跳过 | ❌ 跳过 | ❌ 跳过 | ❌ 跳过 |

**红线：** 即使是最简单的 APL 函数，也必须产出 PRD 和 Plan。跳过文档导致返工的代价远超写文档的时间。来自 ERP 接口文档/文件的连接器需求至少 L2，不得因技能内部会生成 APL 而改走 Template B 审查链。来自 Excel/文件的云星空集成流需求至少 L2，不得因含对象映射与字段而改走 Template J/B/C。Template L 咨询/排障默认跳过全部文档阶段，不得因出现“同步”一词改走 Template J/K。

---

## 文档产出路径

所有文档统一输出到 `<enterpriseRoot>/deliverables/` 下按日期和功能名称组织的子目录：

```
<enterpriseRoot>/deliverables/
├── 2026-05-07-account-approval-flow/
│   ├── prd.md
│   ├── arch.md
│   ├── plan.md
│   └── REVIEW.md
└── 2026-05-08-customer-search-plugin/
    ├── prd.md
    ├── arch.md
    ├── plan.md
    └── REVIEW.md
```

---

## PRD 文档生成

所有模板的 PRD 阶段遵循统一流程（参考 `sharedev-pwc-write-prd-spec` 技能的检查清单）：

1. **探索项目背景** — 检查已有对象/字段/函数、近期提交、相关文档
2. **提出澄清问题** — 逐一提问，了解目的/约束/成功标准
3. **呈现设计方案** — 展示理解后的需求摘要，附选项和推荐
4. **用户批准后** — 写入 `<enterpriseRoot>/deliverables/YYYY-MM-DD-<功能名称>/prd.md`

### APL PRD 核心内容
- 函数职责描述（做什么、何时触发）
- namespace 和绑定对象
- 输入（context 可用变量）和输出（返回类型）
- 核心业务规则（状态流转、校验条件、数据联动）

### 配置 PRD 核心内容（Template C L2+）
- 配置范围（对象/选项集/字段/布局/规则/全局变量/币种汇率，逐项列出）
- 币种配置需补充读取现有币种状态、币种代码表校验、是否已有本位币等前置核查说明
- 通用选项集定义（API Name、选项 value、颜色、启用/禁用状态、引用字段）
- 字段定义（API Name、类型、选项值、默认值、必填/只读）
- 布局变更（哪个布局、哪个 section、字段顺序）
- 规则逻辑（显示/隐藏/只读条件、依赖关系）
- 全局变量定义（api_name 格式 `var_<id>__g`、type 七选一、value 与 type 语义一致）

**反模式：** "这只是一个小函数/小配置，不需要 PRD" — 即使一句话的需求也有隐含假设，未经审视的假设是返工的最大来源。

---

## Arch 文档生成

> 🔴 **强制步骤 — Arch 阶段必须先加载 Skill 并阅读其 references 文档**
>
> 编排器进入 Arch 阶段后，**必须先用 `Skill` 工具加载 `sharedev-pwc-write-arch`**。该技能自身包含 HARD-GATE，强制执行以下文档阅读：
>
> | 顺序 | 必读文档 | 按端选择 |
> |------|---------|---------|
> | 1 | `./references/spec-web.md` 或 `./references/spec-mobile.md` | PC 端 / 小程序端 / 双端都读 |
> | 2 | `./references/feature-web.md` 或 `./references/feature-mobile.md` | PC 端 / 小程序端 / 双端都读 |
> | 3 | `./.sharedev/dev-metadata/objects/<ObjectApiName>.md` | 按需读取涉及的对象描述 |
>
> **这些文档是技术方案可行性的唯一依据。** Skill 的 HARD-GATE 明确规定：当某个实现方式在上述文档中均未提及时，**禁止**推断、假设或参考通用经验给出方案，必须停下来向用户上报 `⚠️ 文档未覆盖，需要人工确认`。
>
> **加载 Skill 后再按以下流程生成 arch.md，严禁在未加载 Skill、未读完 references 的情况下直接编写。**

当模板 A/B/D/E 触发 Arch 阶段时：

1. **[APL 适用] 加载设计约束** — 读取 `<enterpriseRoot>/.sharedev/specs/apl/ns_range.md` 确认 namespace 和类型约束；读取 `CORE-RULES.md` 确认代码铁律
2. **[PWC 适用] 理解现有代码上下文** — 阅读相关组件的边界、接口、平台 API 用法（由 `sharedev-pwc-write-arch` Skill 的第二步指导）
3. **确定技术选型** — namespace、返回类型、组件边界、是否需要绑定对象
4. **设计 API 调用链路** — Fx.object/Fx.http/SQL 调用计划（APL）；objectApi/appApi/paasApi（PWC）
5. **设计数据流** — context 可用数据 → 逻辑处理步骤 → 返回结果结构
6. **技术决策记录** — 方案选择理由、备选方案、权衡取舍
7. 写入 `<enterpriseRoot>/deliverables/YYYY-MM-DD-<功能名称>/arch.md`

### Arch 文档核心内容
- **PWC 端**：组件职责与边界、入口场景（layout/弹窗/全屏）、平台 API 调用清单、端差异处理
- **APL 端**：技术选型与理由（为什么用 flow 而非 object_handler）、API 调用拓扑（调用次数、查询字段精简计划）
- **共性**：平台限制合规（300 次/300 秒 等）、备选方案与取舍

### 🔴 技术文档自我审查（Arch Skill 内置流程）

`sharedev-pwc-write-arch` 技能在生成 arch.md 后会自动执行：
- 完整性检查：所有章节是否有实质内容，无遗留占位符
- 一致性检查：组件表、API 表、流程图中的名称是否一致
- 可行性检查：方案中每一个 API / 钩子 / 字段是否都能在 spec、feature 或 object-describe 文档中找到出处
- 发现找不到出处的 → 回到 HARD-GATE 上报，不得保留在文档中

**配置场景不需要 Arch（Template C）。** 配置类需求没有技术选型空间，决策点已在 PRD 中覆盖。

---

## Plan 文档生成

Plan 是**编排执行指南**——它的核心职责是告诉 agent："在哪个阶段，调用哪个 Skill，做什么事"。

**Plan 不应该内嵌代码。** 代码由各自阶段的 Skill 在加载后生成。Plan 只管任务调度和 Skill 映射。

### ⚠️ 模式切换

加载 `Skill: uidev-plan` 后，必须明确告知该技能使用**编排器模式（Mode 2）**：

> "你正被 sharedev-auto 编排器调用。请使用编排器模式（Mode 2）生成 plan.md：只描述任务调度和 Skill 映射，不内嵌代码。"

### 🚨 Plan 文档格式铁律

`uidev-plan` 技能的默认模板是为**独立模式（Mode 1）**设计的。当被 `sharedev-auto` 编排器调用时，**必须使用以下格式覆盖默认模板**：

1. Plan 文档**只能包含**三个顶级章节：`## 1. 关联文档` → `## 2. 任务调度表` → `## 3. 逐任务说明`
2. **严禁**包含：文件结构列表、步骤复选框（`- [ ] **步骤**`）、代码块（\`\`\`groovy / \`\`\`xml / \`\`\`vue）、预期描述
3. Plan 文档头部**不得**包含子技能引用注释（`> **对于智能体工作者：**` 等行），仅保留标题和简介
4. 每个逐任务说明**只能**包含 6 个字段：`- **调用**:`、`- **📖 前置阅读**:`、`- **做什么**:`、`- **关键输入**:`、`- **输出文件**:`、`- **验证**:`

### 正确格式

```
# 实施计划 — <功能名称>

---

## ⚠️ 强制前置文档阅读

> 执行本计划中的任何任务前，必须先阅读对应技能在 sharedev-auto SKILL.md 强制文档阅读协议中列出的参考文档。
> 每个任务的 `📖 前置阅读` 字段列出了必须查阅的文档路径。**跳过此步骤直接生成代码/配置/命令是禁止的。**

---

## 1. 关联文档
- PRD: <路径>
- Arch: <路径>

---

## 2. 任务调度表

| # | 阶段 | 📖 前置阅读（执行前必读） | 调用 Skill | 输入 | 输出（产出物） | 验收标准 | 依赖 |
|---|------|------------------------|-----------|------|--------------|---------|------|
| 1 | ... | <直接填写映射表中的文档路径> | Skill: <完整技能名> | ... | ... | ... | — |

---

## 3. 逐任务说明

### 任务 1: <任务名称>
- **调用**: `Skill: <完整技能名>`
- **📖 前置阅读**: <直接填写映射表中的文档路径，至少 1 个，禁止留空或写占位符>
- **做什么**: <用自然语言描述>
- **关键输入**: <来自 PRD/Arch 的需求规格>
- **输出文件**: <精确文件路径>
- **验证**: <如何确认完成>
```

### 任务调度表示例（Template E 全栈，含 📖 前置阅读列）

```markdown
| # | 阶段 | 📖 前置阅读（执行前必读） | 调用 Skill | 输入 | 输出 | 验收标准 | 依赖 |
|---|------|------------------------|-----------|------|------|---------|------|
| 1 | 对象定义 | 📖 `references/object-spec.md` | Skill: sharedev-object | PRD 对象定义 | AnnualBudget__c.object-meta.xml | 对象创建成功，API Name 不与已有冲突 | — |
| 2 | 通用选项集 | 📖 `references/naming-conventions.md` + `references/option-set-spec.md` | Skill: sharedev-option-set | PRD 选项集定义 | option-set-meta.xml | api_name 合规，value 唯一且未删改既有 value | — |
| 3 | 字段配置 | 📖 `references/field-types.md` + `field-spec.md` | Skill: sharedev-field | PRD 字段定义 | field-meta.xml (×N) | 字段 API Name/类型/必填与 PRD 一致，通用选项集引用正确 | 1,2 |
| 4 | 布局配置（含流程布局） | 📖 `references/layout-spec.md` | Skill: sharedev-layout | PRD 布局需求 | detail/edit/flow 对应的 layout-meta.xml | 字段分组合理，readonly 设置正确 | 3 |
| 5 | 场景配置 | 📖 `references/operators.md` | Skill: sharedev-scene | PRD 场景需求 | scene-meta.xml (×N) | head_field 与 field_list 一致，筛选条件和范围正确 | 1,3,4 |
| 6 | APL 实现 | 📖 `ns_range.md` → `CORE-RULES.md` → 场景文档 → `ObjectDataAPI.md` | Skill: sharedev-apl-implement | PRD 后端逻辑 | EvtXxx.function.groovy | compile + analyze 通过 | — |
```

**关键约束：**
1. Plan 文档**只描述做什么、用什么 Skill、输入输出是什么**，不内嵌代码
2. 每个任务的「调用 Skill」列必须使用完整技能名（如 `Skill: sharedev-field`）
3. 「📖 前置阅读」列内容必须直接来自上方「📖 前置阅读填充规则」映射表，**禁止空白**
4. 并行任务可标注 `∥` 在依赖列
5. Phase Gate 用 `✅` 标注（PRD/Arch/Plan/Review/Deploy 需要用户确认）
6. 文件路径必须精确
7. **Plan 文档不得包含 `- [ ]` 复选框、步骤编号、代码块**——这些是独立模式的产物

---

## 📖 前置阅读填充

**生成 plan.md 时禁止留空或填写占位符。** 唯一真源是 `scripts/skill-reading-map.json`（技能 → 必读文档 + HARD-GATE 要点），不要再手工查表或凭记忆填写。

填充方式（三种等价，优先用脚本）：

```bash
# 1) 列出 plan 的任务及各任务前置阅读来源（plan / map / ❌缺映射）
python3 <skill-dir>/scripts/build_subagent_query.py --plan <plan.md> --list

# 2) 生成某任务的完整子代理指令（含必读文档、HARD-GATE、固定约束）
python3 <skill-dir>/scripts/build_subagent_query.py --plan <plan.md> --task 2 --prd <prd路径>

# 3) 直接查某技能的必读文档
python3 -c "import json;d=json.load(open('<skill-dir>/scripts/skill-reading-map.json'))['skills'];print(json.dumps(d['sharedev-field'],ensure_ascii=False,indent=2))"
```

- plan 的「📖 前置阅读」列已填 → 脚本照用；为空或 `—` → 脚本自动按映射表补全。
- 技能不在映射表且 plan 也为空 → 脚本以退出码 2 阻断派发，需补 `skill-reading-map.json`。
- 新增技能或调整必读文档，**只改 JSON**，不要在各 Markdown 里另建表格。
- 🔴 **硬约束：任务调度表和逐任务说明中，每一行/每一个任务的「📖 前置阅读」字段必须非空。**

---

## REVIEW.md 生成

| 链类型 | Skill 工具调用 | 产出 |
|--------|--------------|------|
| 纯 PWC (A) | `Skill: uidev-cr` | `REVIEW.md`（含 PWC 章节） |
| 纯 APL (B) | `Skill: sharedev-apl-code-review` | `REVIEW.md`（含 APL 章节） |
| 纯配置 (C) | 无需独立审查（PRD/Plan 即审查基准） | — |
| 混合 (D) | `Skill: sharedev-apl-code-review` + `Skill: uidev-cr` → 合并 | `REVIEW.md`（含 APL+PWC 双章节） |
| 全栈 (E) | `Skill: sharedev-apl-code-review` + `Skill: uidev-cr` + 配置核查 → 合并 | `REVIEW.md`（含 APL+PWC+配置三章节） |

> 详细审查执行流程见 `references/review-process.md`。

---

## 强制文档阅读协议

> 在进入执行阶段之前，agent 必须确认已阅读对应技能的参考文档。**禁止凭记忆或猜测生成代码、JSON、XML 或 CLI 命令。**

### 配置类必读文档

| 技能 | 必读的 references 文件 | 关键检查点 |
|------|----------------------|-----------|
| sharedev-object | references/object-spec.md | **🔴 先读取 `tenant-config/objects/` 确认对象 API Name 不冲突；`release_version` 固定为 `"6.4"`；`define_type=custom` 时禁止写 `short_name`；新建对象必须同步产出 `name` + `owner` 字段及默认 detail 布局，list 按需生成；`owner` 的 `is_single` 必须保持 `true`** |
| sharedev-option-set | references/naming-conventions.md + references/option-set-spec.md | **🔴 读取 `tenant-config/option-sets/` 确认 API Name 不冲突；`api_name` 格式 `option_<id>__c`；修改时禁止删除/修改已有 option 的 `value`，只能新增或设 `not_usable=true`；禁止为平台原生字段（如 `origin_source`）新建通用选项集；选项集只承载基础选项，不承载字段级默认值/颜色** |
| sharedev-field | references/field-types.md + field-spec.md + formula-generation.md + system-fields.md | **🔴 确认对象存在并读取已有字段；对照 `system-fields.md` 过滤平台原生字段；标准/预置对象上的自定义字段必须设置 `is_extend=true`，自定义对象不加；`object_reference`/`object_reference_many` 必须固定 `action_on_target_delete=set_null`；formula/表达式默认值按 `formula-generation.md` 生成并正确设置 `expression` 或 `default_value` + `default_is_expression`** |
| sharedev-layout | references/layout-spec.md + designer-structure.md + anti-patterns.md | **🔴 detail 布局必须包含 `form_component` 且其中有且仅有一个 `base_field_section__c` 分组（分组内字段不限定）；`components[]` 与 `layout_structure.layout[]` 必须严格 1:1 计数对齐（multiset 相等）；禁止直接手写 XML，必须通过 `sharedev object-dev layout create` 生成骨架后修改；经用户确认需要独立 edit 布局后先查 `edit-status`。状态为 0 时准备默认 edit 布局，由推送成功后的 CLI 开启开关；UI 事件新增/修改时顶层必须设置 `"is_deal_ui": true`** |
| sharedev-layout-rule | references/layout-rule-spec.md | **🔴 确认目标布局存在且引用的字段在布局中；每布局规则总数 ≤10；字段控制类型中主字段不可出现在同分支的 `show_field`/`required_field`/`readonly_field` 叶子节点中（不成环）；`show_field`/`required_field`/`readonly_field` 元素必须是对象格式 `{"field_api_name": "..."}`，禁止字符串数组；`page` 类型中 `hide_field` 与 `readonly_field` 互斥；主从同时新建的从对象禁止页面控制** |
| sharedev-validation-rule | references/validation-rule-spec.md + references/formula-extension.md + ../sharedev-field/references/formula-generation.md | **🔴 确认对象存在、加载字段清单、读取已有规则；`api_name` 以 `__c` 结尾；`condition` 返回值必为布尔（禁 `expression`/`error_message`/`block`）；`scene` 必须为非空 JSON 字符串数组且元素仅限 `"create"`/`"update"`（严禁 `"create,edit"` 或 `"edit"`）；`enable_blocking`/`default_to_zero`/`is_active` 必为布尔；路径为 `validate-rules/<rule>.validate-rule-meta.xml` + `<ObjectValidateRule>`；从对象主从同时新建时“不阻断”规则不生效，需提醒用户** |
| sharedev-duplicate-rule | references/duplicate-rule-spec.md | **🔴 核对目标对象、条件字段和已有规则；仅支持 NEW/TOOL，CLEAN 不支持；按技能流程确认匹配方式、显示字段和类型专属参数，部署确认后才 push** |
| sharedev-global-variable | references/naming-conventions.md + references/global-variable-spec.md | **🔴 读取 `tenant-config/global-variables/` 确认 API Name 不冲突；`api_name` 格式 `var_<id>__g`（后缀 `__g`）；修改时禁止改 `api_name`/`type`，禁止改系统预置变量（`currentTime__g` 等）；`define_type` 固定为 `custom`；content 中不得写入 `_id`/`tenant_id`/`create_time` 等服务端托管字段** |
| sharedev-button | references/button-spec.md + post-action-types.md | **🔴 确认对象存在、加载字段清单、读取已有按钮；`action_type=custom_function` 的 APL 函数必须已存在，缺失立即阻断；`wheres`/`post_actions(updates)` 引用的字段必须存在于对象字段清单；`param_form` 字段在 `action_paramter` 中必须使用 `$form_field_xxx__c$` 包裹；content 为扁平 JSON，根标签 `<ObjectButton>`；保存后必须提醒去 `sharedev-layout` 挂载** |
| sharedev-mapping-rule | references/mapping-rule-spec.md | **🔴 确认源对象和目标对象存在，涉及从对象同样确认；目标对象不能是合同/退款/开票/市场活动/拜访；`field_mapping` 字段必须存在于两侧且类型在白名单内；单选/多选/业务类型字段两侧选项 API Name 不一致时必须配置 `option_mapping`；同一逻辑的从规则必须在同一文件的 `ruleList` 中，不得拆成多文件** |
| sharedev-convert-rule | references/convert-rule-spec.md | **🔴 确认源对象和目标对象存在，涉及从对象同样确认；`associated_field_api_name` 必须是目标对象上指向源对象的查找关联字段；简单场景 `scene_type=0` 只能配置一对一策略 `strategy=0`；明细规则的 `scene_type`/`strategy`/`is_back_write`/`is_close_logic` 必须置 `null` 继承主规则；同一逻辑的主规则与明细规则必须在同一文件 `ruleList` 中** |
| sharedev-currency | references/currency-spec.md + currency-codes.md | **🔴 读取 `tenant-config/currencies/` 确认已存在币种；`currencyCode`/`currencyLabel` 必须来自 `currency-codes.md` 固定列表且配对一致；整个列表中有且只有一个本位币 `isFunctional=true` 且汇率恒为 `"1.000000"`；新增币种 `currencyCode` 不得重复；`exchangeRate` 必须是 6 位小数字符串，方向为原币→本位币；`exchangeRateVersion` 由服务端生成，不得手填** |
| sharedev-tag | references/naming-conventions.md + tag-spec.md | **🔴 读取 `tenant-config/tags/` 确认分组 API Name 不冲突；分组/标签 `api_name` 符合 `^[A-Za-z]([A-Za-z0-9]|_(?!_))+(__c)$`；`tag_define_type` 创建后不可切换，system 分组只能 pull 后继承；custom 分组禁写 `is_mutex`/`ranges`；`is_applied_to_all=true` ⇔ `describe_api_names=[]`；`tag_api_name` 只增不删改；post-pull 带回的服务端字段原样保留** |
| sharedev-object-import | references/import-config-spec.md | **🔴 对象导入设置无 public create，本地文件只能来自 `import-setting pull`，生命周期为 pull→update→push；推送 JSON 必须七段完整（insert/insertPreProcessing/insertImport/update/updatePreProcessing/updateImport/importReferenceMapping），禁止稀疏覆盖；updateImport 禁写 trigger_approval_flow/open_approval_flow/import_method/enable_fuzzy_duplicate_switch/fuzzy_duplicate_strategy；函数块 function_api_name 必须来自 `apl list --bind <对象> --space import`，为空或涉函数块而 APL 未部署则中断/延后；唯一性识别行仅限本对象主属性 name 行/本对象查找关联行/从对象 master_detail 反向回指行，`specifiedUniqueFieldApiName` 仅限目标 `_id` 或 `is_unique=true` 字段；未涉及段原样保留 pull 未知字段；push 后必须 pull 复核 status=unchanged（服务端可能归一化 enable_fuzzy_duplicate_switch 等字段）** |
| sharedev-object-extension | references/extension-payload-spec.md + module-config.md | **🔴 已有配置仅 pull→update→push（不重查 APL）；新建必须对象检查 + 同对象扩展查重 + 双条件 APL 查询（先 `apl list --bind <对象> --space <ns>`，为空再查 `--bind NONE --space <ns>`），禁止手填 function_api_name；--data 为完整配置对象本身（禁 {config:...} 包装）；plugin_provider/module_name/methods/function_api_name/name 必填非空，List 等模块不填 module_type；i18n_info 为数组结构且覆盖 16 语言；新建禁复制 id/tenantId/version/createBy/createTime 等服务端托管字段；唯一性 = ref_object_api_name + api_name，同对象同 module_name 最多一条；push 后 pull 复核 status=unchanged（服务端仅注入托管字段与 i18n_info__o，无业务归一化）** |
| sharedev-scene | references/operators.md | **🔴 禁止直接手写 XML，必须通过 `sharedev object-dev scene create --data` 生成标准 XML；生成的 `content` 必须包装为 `{"describe_api_name": "<ObjectApiName>", "scene": {...}}` 结构；`ranges` 不能为空（至少填一个适用范围，如 `group: ["00000000000000000000000000000000"]` 表示全公司）；`head_field` 与 `field_list` 顺序和内容一致；`wheres` 最多 3 组；content 中不得保留 `id`/`tenant_id`/`created_by`/`create_time`** |
| sharedev-erpdss-std-connector | SKILL.md + `reference/apl-prompts/*.md` + `reference/api-reference.md` | **🔴 未给 dcId 必须阶段0 查询 `STANDARD_CHANNEL` 后问用户；`erpdss` 只经 wrapper 一/二/三级命令；APL 走 `sharedev apl`；已存在则 pull 再改，禁止删文件重建；compile 对照 remote metadata parameters；鉴权库不 bind-apl；不要改走 Template B/C** |
| sharedev-erpdss-k3cloud | SKILL.md；按需 `references/云星空目标必填默认值规则.md` / `references/对象字段模板/` | **🔴 Excel 必需；批量入口 `run_v1_batch_pipeline.py`；默认只预检；未授权禁止 `--execute`；实时元数据，模板不得注入 API Name；禁止 Cookie；`UNCERTAIN` 不得重试；验收 `verified=true`；不要改走 Template J/B/C** |

### 运维类必读文档

| 技能 | 必读的 references 文件 | 关键检查点 |
|------|----------------------|-----------|
| sharedev-erpdss-ops | SKILL.md；按需 CLI能力说明.md / 排障链路.md / 现象分流与能力边界.md / 同步日志查询参数.md / 金蝶基础资料回读.md | 🔴 只读；先意图分流；不能因出现“同步”一词就进日志排查；咨询型只查知识库；写操作必须另单列并获授权；字段字典刷新转交 Template K 的 `--refresh-k3-fields`；不要改走 Template J/K/B/C |

### APL 类必读文档

| 顺序 | 文件 | 用途 |
|------|------|------|
| 1 | `<enterpriseRoot>/.sharedev/specs/apl/ns_range.md` | 确认 namespace 和返回类型 |
| 2 | `<enterpriseRoot>/.sharedev/specs/apl/references/CORE-RULES.md` | 7条代码铁律 + 禁止行为清单 |
| 3 | `<enterpriseRoot>/.sharedev/docs/apl/func-introduce/apl-func-scene/<场景名>/` | namespace 专属 API 约束 |
| 4 | `<enterpriseRoot>/.sharedev/docs/apl/func-apl/api/2.ObjectDataAPI.md` | 确认 API 方法签名 |

### PWC 类必读文档

| 顺序 | 文件 | 用途 |
|------|------|------|
| 1 | `sharedev-pwc-write-arch` skill 的 `references/spec-web.md`（PC 端）或 `references/spec-mobile.md`（小程序端） | 全局变量/API/组件规范 |
| 2 | `sharedev-pwc-write-arch` skill 的 `references/feature-web.md`（PC 端）或 `references/feature-mobile.md`（小程序端） | 平台功能清单 |
| 3 | `sharedev-layout` skill 的 `references/layout-spec.md` § PWC 插件配置 | 插件挂载格式：plugins + plugin_ 前缀 + client_type/type 映射 |
| 4 | `<enterpriseRoot>/.sharedev/docs/pwc/reference/custom-plugin/web/objectform/` | 插件入口、dataGetter API |


---

## 🔴 Plan 文档生成 — 编排器模式（Mode 2）铁律

**Plan 不应该内嵌代码。** 加载 `Skill: uidev-plan` 后，必须在 SKILL.md 展开后立即覆盖其默认模板：

> "你正被 sharedev-auto 编排器调用。忽略你的 assets/template.md 默认模板，使用编排器模式：❌ 禁止代码块/步骤复选框/文件结构列表/预期描述；✅ 仅含 `## 1. 关联文档` → `## 2. 任务调度表` → `## 3. 逐任务说明` 三个章节。逐任务说明只含 6 字段：调用/📖前置阅读/做什么/关键输入/输出文件/验证。任务调度表头必须用 `| # | 阶段 | 📖 前置阅读（执行前必读） | 调用 Skill | ...`。每行 📖前置阅读必须非空。"

> 🔴 **若 uidev-plan 产出含代码块或步骤复选框，编排器必须丢弃产物并自行重写。**

前置阅读内容的唯一真源与填充命令见上文「📖 前置阅读填充」。

**🔴 plan.md 产出物验证（写入后立即执行，不合格则自行重写）：**

```bash
python3 <skill-dir>/scripts/validate_plan.py <plan.md>
```

脚本逐项输出 7 项门禁的 PASS/FAIL 与行号，退出码非 0 即禁止交付审查：① 无 `- [ ]` 复选框 ② 无代码块 ③ 无 `## 文件结构` ④ 表头含 📖 前置阅读列 ⑤ 每行前置阅读非空 ⑥ 已注入「⚠️ 强制文档阅读协议」章节 ⑦ 每个逐任务说明恰好 6 字段。



---

## 🔴 Plan.md 后处理流程

## 🔴 Plan.md 后处理：注入强制文档阅读协议

编排器对 `uidev-plan` 产出的 plan.md 执行**两项后处理**（缺一不可）：

### 操作 1：在头部注入协议章节

在 `## 1. 关联文档` 之后、`## 2. 任务调度表` 之前，插入 `## ⚠️ 强制文档阅读协议 — 执行前必读` 完整章节（含核心原则、各技能 HARD-GATE 速查表、APL 额外必读文档路径、部署参数速查）。`>` 该协议章节的完整模板见上方 `## ⚠️ 强制文档阅读协议` 中的「各技能 HARD-GATE 速查」表、APL 类额外必读文档表以及本文档开头的「部署参数速查」表——将这些内容组合成一个完整的 `markdown` 块注入。

### 操作 2：注入「📖 前置阅读」列

将任务调度表头改为 `| # | 阶段 | 📖 前置阅读（执行前必读） | 调用 Skill | ...`，并按上方「📖 前置阅读填充映射表」为每行填入内容。

### 后处理检查清单

- [ ] plan.md 已注入「⚠️ 强制文档阅读协议」章节
- [ ] 任务调度表头已新增「📖 前置阅读」列
- [ ] 每行 📖前置阅读列非空
- [ ] 输出文件列中 PWC/APL/Layout 手动路径已追加路径修正声明

### Post-后处理：修正手动路径引用

plan.md 中 PWC/APL/Layout 的输出文件路径必须追加声明：

> ⚠️ 路径修正声明：输出文件路径仅作命名参考。PWC 插件由 `sharedev pwc create` 自动落盘到 `pwc/plugins/<Name>__c/source/`；APL 函数由 `sharedev apl create` 自动落盘到 `package/fx/custom/apl/script/`。**禁止直接 Write 到手动路径。**

---
