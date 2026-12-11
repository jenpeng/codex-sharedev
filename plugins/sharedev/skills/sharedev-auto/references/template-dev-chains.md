# 开发类技能链模板（A~F）

> Template A/B/C/D/E/F 的完整阶段表。

***

## Template A: 纯 PWC 开发链

```
write-prd-spec → write-arch → write-plans → implement → review-code → finish-development
```

| 阶段 | Skill 工具调用                                             | Phase Gate | 说明                                                                                                                                               |
| -- | ------------------------------------------------------ | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1  | `Skill: sharedev-pwc-write-prd-spec`                   | ✅ 用户确认 PRD | 生成产品需求文档                                                                                                                                         |
| 2  | `Skill: sharedev-pwc-write-arch`                       | ✅ 用户确认架构   | 🔴 生成技术架构设计。**Skill 载入后自动强制读取** **`references/spec-web.md`（或** **`spec-mobile.md`）+** **`feature-web.md`（或** **`feature-mobile.md`），未读完不可生成内容。** |
| 3  | `Skill: uidev-plan`                      | ✅ 用户确认计划   | 生成实施计划                                                                                                                                           |
| 4  | `Skill: uidev-execute`                        | ❌ 自动执行     | 同步 PWC 资源（create/pull）并逐任务实施 PWC 代码                                                                                                              |
| 6  | `Skill: uidev-cr` → 按统一模板产出 REVIEW\.md | ✅ 用户确认审查   | 代码审查（详见 `references/review-process.md`）                                                                                                          |
| 7  | `Skill: uidev-finish`               | 🚫 强制停止    | 部署上线；必须等待用户明确授权，不得自动执行                                                                                                                           |

***

## Template B: 纯 APL 开发链

```
write-prd-spec → write-arch → write-plans → apl-init → apl-implement → apl-code-review → (push)
```

| 阶段 | Skill 工具调用                                             | Phase Gate | 说明                                                                                                                                               |
| -- | ------------------------------------------------------ | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1  | `Skill: sharedev-pwc-write-prd-spec`（APL 适配）           | ✅ 用户确认 PRD | 明确函数职责、输入输出、业务规则；产出 `prd.md`                                                                                                                     |
| 2  | `Skill: sharedev-pwc-write-arch`（APL 适配）               | ✅ 用户确认架构   | 🔴 确定 namespace、返回类型、API 调用链路、数据流。**Skill 载入后强制读取 APL 约束（`ns_range.md`** **+** **`CORE-RULES.md`）+ PWC spec/feature 文档；未读完不可生成内容。** 产出 `arch.md` |
| 3  | `Skill: uidev-plan`                      | ✅ 用户确认计划   | 拆解实现任务，确定文件结构；产出 `plan.md`                                                                                                                       |
| 4  | `Skill: sharedev-apl-init`                             | ❌ 自动执行     | 环境准备                                                                                                                                             |
| 5  | `Skill: sharedev-apl-implement`                        | ✅ 用户确认代码   | 代码实现                                                                                                                                             |
| 6  | `Skill: sharedev-apl-code-review` → 按统一模板产出 REVIEW\.md | ✅ 用户确认审查   | 编译验证 + 代码分析 + 审查报告（详见 `references/review-process.md`）                                                                                            |
| 7  | —                                                      | 🚫 强制停止    | APL push；必须等待用户明确授权，不得自动执行                                                                                                                       |

***

## Template C: 对象配置链

```
write-prd-spec → write-arch → write-plans → object → option-set → field → layout → record-type → scene → layout-rule → validation-rule → duplicate-rule → mapping-rule → global-variable → currency → tag → object-import → object-extension → template-print → template-email → (push)
```

| 阶段 | Skill 工具调用                                 | Phase Gate | 说明                                                                                   |
| -- | ------------------------------------------ | ---------- | ------------------------------------------------------------------------------------ |
| 1  | `Skill: sharedev-pwc-write-prd-spec`（配置适配） | ✅ 用户确认 PRD | 明确配置范围和需求（字段名、类型、布局位置、规则逻辑）；产出 `prd.md`                                              |
| 2  | `Skill: uidev-plan`          | ✅ 用户确认计划   | 确定配置顺序和依赖关系；产出 `plan.md`                                                             |
| 3  | `Skill: sharedev-object`（如需）               | ✅ 用户确认     | 创建对象定义（仅本地文件创建，不推送）                                                                  |
| 4  | `Skill: sharedev-option-set`（如需）           | ✅ 用户确认     | 创建/修改通用选项集（仅本地文件创建，不推送）                                                              |
| 5  | `Skill: sharedev-field`（如需）                | ✅ 用户确认     | 创建/修改字段（仅本地文件创建，不推送）                                                                 |
| 6  | `Skill: sharedev-layout`（如需）               | ✅ 用户确认     | 创建/修改布局（仅本地文件创建，不推送）                                                                 |
| 6a | `Skill: sharedev-record-type`（如需）          | ✅ 用户确认     | 阶段内仅做只读核查（`list`/`role-layout-list`/`detail`/`role-assign-list`）并准备参数；若涉及新建对象或绑定新建布局，**远端写入必须在 Stage 18 完成对应 `object`/`layout` 推送后再确认执行**；已有对象/布局上的变更可在确认后直接远程执行（写后自动刷新本地 `record_type.field-meta.xml`，不生成业务类型草稿 XML） |
| 7  | `Skill: sharedev-scene`（如需）                | ✅ 用户确认     | 创建/修改租户场景（仅本地文件创建，不推送）                                                               |
| 8  | `Skill: sharedev-layout-rule`（如需）          | ✅ 用户确认     | 创建/修改布局规则（仅本地文件创建，不推送）                                                               |
| 9  | `Skill: sharedev-validation-rule`（如需）      | ✅ 用户确认     | 创建/修改验证规则（仅本地文件创建，不推送）                                                               |
| 9a | `Skill: sharedev-duplicate-rule`（如需）       | ✅ 用户确认     | 先加载技能并核对对象和字段；按技能流程 pull 已有规则，create/update 只写本地 XML，推送归入 Stage 18 |
| 10 | `Skill: sharedev-mapping-rule`（如需）         | ✅ 用户确认     | 创建/修改映射规则（仅本地文件创建，不推送）；源/目标对象均需已有                                                    |
| 11 | `Skill: sharedev-global-variable`（如需）      | ✅ 用户确认     | 创建/修改租户级全局变量（仅本地文件创建，不推送）；独立于对象字段体系，可在任意阶段执行；命名须符合 `var_<id>__g` 格式；系统预置 4 个变量只读不可占用 |
| 12 | `Skill: sharedev-currency`（如需）             | ✅ 用户确认     | 创建/修改租户级币种与汇率配置（仅本地文件创建，不推送）；独立于对象字段体系；必须先读取已有币种状态、读取币种代码表并校验币种代码/标签配对               |
| 13 | `Skill: sharedev-tag`（如需）                  | ✅ 用户确认     | 创建/修改标签分组与标签（仅本地文件创建，不推送）；独立于对象字段体系；custom 分组禁写 is_mutex/ranges；describe_api_names 引用的对象须已存在；tag_api_name 只增不删改 |
| 14 | `Skill: sharedev-object-import`（如需）         | ✅ 用户确认     | 配置对象导入规则：先 `import-setting pull` 拉取完整七段聚合，仅改用户确认段后 `update` 本地写回（**不推送**，推送归入 Stage 18）；对象必须已存在；updateImport 禁写审批流/模糊查重五字段；函数块须 `apl list --space import` 确认，空则中断 |
| 15 | `Skill: sharedev-object-extension`（如需）      | ✅ 用户确认     | 配置对象业务扩展：先 `object-extension pull` 对同对象查重，**已有配置仅 pull→update 本地写回**（不推送，推送归入 Stage 18）；新建分支必须绑定已部署 APL 函数，Template C 链内无 APL 阶段，故编排阶段仅允许已有配置分支，**新建延后到 APL 部署之后执行**；唯一性 = ref_object_api_name + api_name，同对象同 module_name 最多一条 |
| 16 | `Skill: sharedev-template-print`（如需）      | ✅ 用户确认     | 创建/修改打印模板（仅本地 XML 创建，不推送）；绑定对象 `objDescApiName`/`apiName`/`isToWord` 必填；修改字段前先 pull 完整内容；`--file` 仅 isToWord=2/3；`outPdf` 仅 Word/Excel/离线Word 类型生效；推送归入 Stage 18 |
| 17 | `Skill: sharedev-template-email`（如需）      | ✅ 用户确认     | 创建/修改邮件模板（仅本地 XML 创建，不推送）；绑定对象 `objDescApiName` 必填；修改字段前先 get/pull 完整模板；`--data` 传完整 JSON 非差量；`fileAttachments` 只能用平台真实文件 ID；推送归入 Stage 18 |
| 18 | —（编排器直接执行）                                 | 🚫 强制停止    | 列出所有待推送项目，等待用户确认后执行推送命令                                                              |

**强制推送确认：** Stage 18 为最高优先级硬停止点。编排器必须：

1. 列出所有已创建/修改的配置文件（对象/选项集/字段/布局/场景/规则/验证规则/查重规则/映射规则/全局变量/币种汇率/标签分组/导入设置/对象扩展/打印模板/邮件模板）的完整路径
2. 展示推送顺序和对应命令（Object → Option Set → Field → Layout → Scene → Layout Rule → Validation Rule → Duplicate Rule → Mapping Rule → Global Variable → Currency → Tag → Import Setting → Button → Object Extension → Print Template → Email Template）
3. **硬停止**等待用户明确说"确认发布"/"确认"/"推送"
4. 只有在用户明确确认后，才可执行 `sharedev object-dev * push` 系列命令

**硬约束：**

- `field` 依赖 `object`（如需新建对象）

- 若字段引用通用选项集，`field` 依赖 `option-set`，且字段必须设置 `option_type=general` + `option_api_name`

- `layout` 依赖 `field`（字段必须在布局前存在）

- `record-type` 依赖 `object`；若创建时绑定了自定义初始布局（`roles[].layout_api_name`），依赖对应布局已在远端存在；组合需求（新建对象或新建布局）必须等 Stage 18 把对象和布局推上远端后再确认执行 `sharedev object-dev record-type` 远端写入；不生成业务类型草稿 XML，严禁通过 `field-meta.xml` 修改 `record_type`

- `scene` 依赖 `object` 和显示/筛选字段；scene-meta.xml 的 `head_field`/`field_list` 引用的字段必须先存在

- `layout-rule` 依赖 `layout`

- `validation-rule` 依赖 `field`（验证规则的 condition 表达式只引用本对象字段，不依赖布局）

- `duplicate-rule` 依赖 `object` 和 `field`。已有对象和条件字段时可直接选用此节点；新对象和新字段须先生成本地配置并在推送规则前完成部署。只支持 NEW/TOOL；收到 CLEAN（数据清洗规则）需求须说明不支持并停止。删除、独立优先级调整、对象级多规则开关不在命令范围。

- `mapping-rule` 依赖 `field`（映射规则的源/目标对象字段必须先存在）

- `global-variable` 独立于对象字段体系，无前置依赖；但字段公式引用全局变量时，需在 field 阶段之后配置

- **命名红线**：`api_name` 必须符合 `var_<id>__g` 格式（后缀 `__g` 而非 `__c`），创建后不可更改；`type` 创建后也不可更改

- **系统预置只读**：`currentTime__g`、`currentDate__g`、`currentDateTime__g`、`tenantName__g` 不可修改/占用

- **严禁跳过前置步骤**。即使用户只提到"加个布局规则"，也必须先确认 layout 存在。

- **L1 简单配置可跳过 PRD/Plan 阶段**（单个字段/布局调整且无歧义时），但 L2 及以上必须产出文档。

***

## Template D: PWC + APL 混合链

```
write-prd-spec → write-arch → write-plans → [APL ∥ PWC implement] → review → deploy
```

| 阶段 | Skill 工具调用                                                                                   | Phase Gate | 并行                                                               |
| -- | -------------------------------------------------------------------------------------------- | ---------- | ---------------------------------------------------------------- |
| 1  | `Skill: sharedev-pwc-write-prd-spec`                                                         | ✅          | —                                                                |
| 2  | `Skill: sharedev-pwc-write-arch`                                                             | ✅          | 🔴 技术架构设计。**Skill 强制读取 PWC spec/feature 文档 + APL 约束；未读完不可生成内容。** |
| 3  | `Skill: uidev-plan`                                                            | ✅          | —                                                                |
| 4a | `Skill: sharedev-apl-implement`                                                              | ❌          | ∥                                                                |
| 4b | `Skill: uidev-execute`                                                              | ❌          | ∥                                                                |
| 5  | `Skill: sharedev-apl-code-review` + `Skill: uidev-cr` → 按统一模板合并产出 REVIEW\.md | ✅ 用户确认审查   | 详见 `references/review-process.md`                                |
| 6  | `Skill: uidev-finish`                                                     | 🚫 强制停止    | 部署上线；必须等待用户明确授权，不得自动执行                                           |

**重要：** 阶段 4b 由 `uidev-execute` 内部处理资源同步（create/pull）后再编写代码，无需编排器介入。

> 📎 阶段 4a/4b 的并行执行方式 → 详见 `references/parallel-execution.md`

***

## Template E: 全栈链

```
write-prd-spec → write-arch → write-plans → [Object+Layout+Scene+Layout Rule ∥ APL ∥ PWC implement] → review → deploy
```

| 阶段 | Skill 工具调用                                                                                                                                                                                                                                                                                          | Phase Gate | 并行                                                                                                                 |
| -- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------ |
| 1  | `Skill: sharedev-pwc-write-prd-spec`                                                                                                                                                                                                                                                                | ✅          | —                                                                                                                  |
| 2  | `Skill: sharedev-pwc-write-arch`                                                                                                                                                                                                                                                                    | ✅          | 🔴 全栈技术架构设计。**Skill 强制读取 PWC spec/feature 文档 + APL 约束（`ns_range.md`** **+** **`CORE-RULES.md`）+ 对象元数据；未读完不可生成内容。** |
| 3  | `Skill: uidev-plan`                                                                                                                                                                                                                                                                   | ✅          | —                                                                                                                  |
| 4a | `Skill: sharedev-object` → `Skill: sharedev-option-set`（如需） → `Skill: sharedev-field` → `Skill: sharedev-layout` → `Skill: sharedev-scene`（如需） → `Skill: sharedev-layout-rule` → `Skill: sharedev-validation-rule`（如需） → `Skill: sharedev-mapping-rule`（如需） → `Skill: sharedev-global-variable`（如需） → `Skill: sharedev-tag`（如需） → `Skill: sharedev-object-import`（如需） → `Skill: sharedev-object-extension`（如需） | ❌ 内部按依赖顺序  | ∥                                                                                                                  |
| 4b | `Skill: sharedev-apl-implement`                                                                                                                                                                                                                                                                     | ❌          | ∥                                                                                                                  |
| 4c | `Skill: uidev-execute`                                                                                                                                                                                                                                                                     | ❌          | ∥                                                                                                                  |
| 5  | `Skill: sharedev-apl-code-review` + `Skill: uidev-cr` + 配置核查 → 按统一模板合并产出 REVIEW\.md                                                                                                                                                                                                 | ✅ 用户确认审查   | 详见 `references/review-process.md`                                                                                  |
| 6  | `Skill: uidev-finish` → 按顺序部署                                                                                                                                                                                                                                                    | 🚫 强制停止    | 部署上线；必须等待用户明确授权，不得自动执行                                                                                             |

**重要：** 阶段 4a 内部严格按 `object → option-set → field → layout → scene → layout-rule → validation-rule → mapping-rule → global-variable → tag → object-import → object-extension` 顺序执行，不可并行化；未引用通用选项集时跳过 `option-set`，未配置租户场景/列表视图时跳过 `scene`，未涉及全局变量时跳过 `global-variable`，未涉及标签时跳过 `tag`，未涉及导入配置时跳过 `object-import`，未涉及扩展页签时跳过 `object-extension`（编排阶段仅允许"已有配置 pull+update"，新建须绑定 APL 函数，延后到 4b APL 部署之后执行）。阶段 4c 由 `uidev-execute` 内部处理资源同步后再编写代码。

> 📎 阶段 4a/4b/4c 的并行执行方式 → 详见 `references/parallel-execution.md`

***

## Template F: Flow Definition 链

```
flow-def → <flow-skill> → [部署确认] → (创建即部署)
```

| 阶段 | Skill 工具调用                                                                                                            | 部署模式                 | 说明                                                                                                                                                                              |
| -- | --------------------------------------------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1  | `Skill: sharedev-flow-def`                                                                                            | ❌ 仅预读                | 加载公用数据结构规范（gateway-conditions / rule / assignee-config / node-types），不生成任何文件                                                                                                    |
| 2a | `Skill: sharedev-bpm-def` / `sharedev-approval` / `sharedev-stage-def` / `sharedev-workflow-def` / `sharedev-oneflow` | ❌ 仅生成配置              | flow-skill 内部完成需求提取、配置生成，保存到 `tenant-config/<flow-type>/<temp-dir>/`，**此时 deploy CLI 尚未执行**。Skill 名称以映射表 YAML `name` 为准，不要用目录名 `sharedev-approval-def` / `sharedev-oneflow-def` |
| 2b | 🚫 **配置摘要确认（强制硬停止）**                                                                                                  | —                    | flow-skill 内部或编排器展示配置摘要（名称、入口对象、节点结构、处理人、触发条件、适用范围等），使用 `request_user_input` 等待用户明确确认"确认部署"                                                                                        |
| 2c | flow-skill 继续执行                                                                                                       | ✅ **用户确认后执行 deploy** | 用户确认后，flow-skill 执行 deploy CLI。部署完成后回填 sourceWorkflowId 到本地目录名。**若用户选择"需要修改"，返回 2a 修改配置**                                                                                       |

### 部署确认闭环说明

Flow Definition 采用**创建即部署**模式，但 deploy CLI 执行前必须有用户确认环节。

与 Template C（对象配置链）的"配置/部署分离"对比：

| 维度     | Object 配置链（Template C） | Flow Definition 链（Template F）          |
| ------ | ---------------------- | -------------------------------------- |
| 部署时机   | 最后统一部署                 | 用户确认后立即部署（skill 内部）                    |
| 用户确认机关 | 编排器级别的"🚫 强制停止"        | **2b 阶段的配置摘要确认 🚫**（flow-skill 内部或编排器） |
| 确认前状态  | 配置已生成未推送               | 配置已生成 **deploy 未执行**                   |
| 确认后动作  | 编排器执行 push 系列命令        | flow-skill 执行 deploy CLI               |
| 子代理执行  | 可以（不含 deploy）          | 编排器直接调用 skill，不经过子代理                   |

### L2-F+ 标准链（含文档阶段）

```
write-prd-spec → write-arch → write-plans → flow-def → <flow-skill> → (创建即部署)
```

| 阶段 | Skill 工具调用                           | Phase Gate       | 部署模式             |
| -- | ------------------------------------ | ---------------- | ---------------- |
| 1  | `Skill: sharedev-pwc-write-prd-spec` | ✅ 用户确认 PRD       | ❌ 仅文档            |
| 2  | `Skill: sharedev-pwc-write-arch`     | ✅ 用户确认架构         | ❌ 仅文档            |
| 3  | `Skill: uidev-plan`    | ✅ 用户确认计划         | ❌ 仅文档            |
| 4  | `Skill: sharedev-flow-def`           | ❌ 仅预读            | ❌ 仅预读            |
| 5a | `Skill: sharedev-<flow-skill>`       | ❌ 自动执行           | ❌ 仅生成配置          |
| 5b | 🚫 **配置摘要确认**                        | ✅ **用户确认"确认部署"** | —                |
| 5c | flow-skill 继续执行                      | ❌ 自动执行           | ✅ 用户确认后执行 deploy |

### L5-F 混合链中的 Flow 时机

L5-F 链（Object + APL/PWC + Flow）中，Flow 的依赖字段（如记录审批状态的 select\_one 字段）必须先部署就绪。编排器应将 field 任务排在 flow-def 之前：

```
Object/Field 推送 → Flow 创建即部署 → Review → 部署剩余项
```

### Flow Definition 文档要求速查

| 复杂度                | PRD | Arch | Plan | Review |
| ------------------ | :-: | :--: | :--: | :----: |
| L1-F（一句话简单 Flow）   |  ❌  |   ❌  |   ❌  |    ❌   |
| L2-F+（文档型/复杂 Flow） |  ✅  |   ✅  |   ✅  |    ❌   |

### OneFlow 说明

OneFlow（Skill 调用名 `sharedev-oneflow`，目录 `sharedev-oneflow-def`）是 Flow Definition 家族中的**特例**——采用**生成→确认→部署**的分离模式，而非创建即部署。


| 特性 | OneFlow | 其他 Flow（审批/BPM/阶段/工作流） |
|------|---------|----------------------------------|
| 部署模式 | 生成→确认→部署（分离） | 创建即部署（耦合） |
| 自检脚本 | ✅ `definition_utils.js validate` + 完整性检查 | ❌ 无 |
| 部署命令 | `sharedev flow-dev deploy` | 各有独立命令 |
| 保存 vs 部署 | 分别提供 `save-as`（保存草案）和 `deploy`（部署上线） | 部署即唯一动作 |
| shell 安全 | ✅ 用 `spawnSync` 传数组参数避免变量展开 | 🔶 直接 shell 拼接 |
| 部署前确认 | ✅ 生成后询问"是否保存/部署"，用户确认后再执行 | 🔶 skill 内部 HARD-GATE |


**流程：** 生成 definition → 自检通过 → 询问用户"是否保存/部署" → 用户确认部署 → `sharedev flow-dev deploy`。用户也可以先选择"保存"（`sharedev flow-dev save-as`，仅写入库不启用），后续再部署。

***

---

## Flow Definition 的「创建即部署」模式

核心要点：flow-skill 内部生成 → 用户确认 → deploy，独立于 Object→PWC 链条；L5-F 链中优先完成 Object/Field 再调度 Flow。

- **与 Template C 的差异**：C 是"配置/部署分离"（实现阶段只写本地文件，最后在 🚫 部署前统一 push）；F 是"创建即部署"（确认机关在 flow-skill 内部 HARD-GATE），且 F 由编排器直接调用 skill、不经子代理
- **例外：OneFlow（`sharedev-oneflow-def`）** 采用生成→确认→部署的分离模式——生成 definition 后先询问"是否保存/部署"，用户明确确认后才执行 `sharedev flow-dev deploy`
- **🚫 部署前必须有用户签字**：优先由 flow-skill 内部拦截；未拦截时编排器兜底（读 `tenant-config/<flow-type>/<temp-dir>/` 的 `workflow.json`/`rule.json` → 输出配置摘要表格 → `request_user_input` 选择"确认部署"/"需要修改" → 确认后放行）
- **L5-F 风险**：Flow 已部署且不可回滚，后续 Object/Field/APL/PWC 失败会造成字段不存在与部署不一致；必须在 plan.md 把 field 排在 flow-def 之前
- **部署后回填**：临时目录改名为 `sourceWorkflowId`、`workflow.json` 的 `rule` 写入 `workflowSrcId`、记录 id 供 update 使用

> 📎 细则见 `references/deployment-orchestration.md` → 「Flow Definition 部署命令与配置回填」与本文档 Template F。

---
