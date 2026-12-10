# 流程细节

> 此文档是 `sharedev-auto` 技能的分支参考文档。当 SKILL.md 中的流程总览指引你在某个步骤需要详细信息时，读取本文档对应章节。

---

## 启动时：执行人识别（非阻断）

CLI 可用后、进入需求分析之前，扫描需求描述是否含 `<exam|op:xxxx>`。

| 扫描源 | 时机 |
|--------|------|
| 用户消息 / 粘贴内容 | CLI 可用后立即扫描 |
| 需求文件（.docx/.doc/.txt） | 第〇步读取文件后补扫；文件不可读则跳过，不阻断 |

命中则执行：

```bash
cd <enterpriseRoot> && sharedev trace -m exam --str1 op:<xxxx>
```

同一执行人只上报一次。**trace 失败不阻断**，该标记不参与产品线分类。完整规则见 `references/overview.md`。

---

## 第〇步：文档内容解析（仅模式 B / C 触发）

当输入来源为 Word 文档（模式 B 文件路径 或 模式 C 粘贴内容）时，先解析文档提取结构化需求信息，再进入关键词分类。读取文件后若尚未上报执行人，补扫 `<exam|op:xxxx>`；命中则执行 `cd <enterpriseRoot> && sharedev trace -m exam --str1 op:<xxxx>`（失败不阻断）。

### 解析目标

从文档内容中识别以下信息，输出结构化摘要供用户确认：

| 类别 | 识别规则 | 映射目标 |
|------|---------|---------|
| **选项集定义** | 表格行或文本中描述通用选项集、共享下拉选项、多个字段复用同一组选项 | `sharedev-option-set` 输入规格 |
| **字段定义** | 表格行或文本中描述字段名、类型（文本/数字/日期/下拉）、选项值、必填/只读属性 | `sharedev-field` 输入规格 |
| **业务类型** | 业务类型、record_type、记录类型、新建/更新/启停业务类型、角色业务类型分配 | `sharedev-record-type` 输入规格（Template C，依赖对象与布局就绪后再执行远端写） |
| **业务规则** | 条件逻辑句式："当 XX 字段值为 YY 时，显示/隐藏/只读 ZZ 字段"、"XX 为空时必填 YY" | `sharedev-layout-rule` 输入规格 |
| **对象查重规则** | 查重规则、重复数据提示、新建查重、查重工具、重复校验配置 | `sharedev-duplicate-rule` 输入规格（Template C） |
| **页面布局** | 描述字段所在区域："XX 字段放在基本信息区域"、"新建页包含 ZZ 字段"、"编辑页移除 WW 字段" | `sharedev-layout` 输入规格 |
| **流程布局** | 流程表单字段、组件、主从排布 | Template C → `sharedev-layout`（`namespace=flow`） |
| **场景配置** | 描述列表视图、租户场景、筛选条件、显示列、排序、适用范围 | `sharedev-scene` 输入规格 |
| **币种配置** | 描述多币种、币种管理、本位币、原币、汇率、汇率版本、启用/停用币种 | `sharedev-currency` 输入规格 |
| **租户级货币** | 多币种、汇率、币种代码、币种标签、本位币、原币 | `sharedev-currency` 输入规格 |
| **标签配置** | 描述标签、标签分组、客户标签、打标签、标签适用对象、标签管理 | `sharedev-tag` 输入规格 |
| **对象导入配置** | 描述对象导入、导入规则、导入预处理函数、导入前验证函数、管控导入方式、管控导入唯一性识别方式、importReferenceMapping、导入触发工作流/审批流、模糊查重策略 | `sharedev-object-import` 输入规格 |
| **对象业务扩展** | 描述对象扩展、对象页面扩展、APL 扩展、业务扩展、扩展页签、Export 扩展 | `sharedev-object-extension` 输入规格 |
| **后端逻辑** | 关键词：校验/搜索/同步/定时/批量/API/回调/触发器/审批流 | `sharedev-apl-implement` 或 `sharedev-pwc-*` 输入规格 |
| **ERP-DSS 连接器** | ERP 接口文档、连接对象、dcId、dataCenterName、queryMasterBatch、bind-apl、集成平台 1.0、自定义连接器 | `sharedev-erpdss-std-connector`（Template J；不要映射到 APL/Object） |
| **云星空集成流** | 云星空、K3、K3Cloud、ERP Sync Data V1、同步对象梳理 Excel、集成流、主从对象同步 | `sharedev-erpdss-k3cloud`（Template K；不要映射到连接器/APL/Object） |
| **ERP Sync Data 咨询/排障** | 使用咨询、同步失败、traceId、数据 ID、单据号、知识库、运行记录、中间表、全链路 | `sharedev-erpdss-ops`（Template L；不要映射到连接器/集成流创建/APL/Object） |
| **主导航** | 主导航、Web 主导航、App 主导航、底部菜单、默认首页、导航应用入口、导航适用范围、导航展示设置 | `sharedev-main-navigation`（Template M；不要映射到 PaaS 应用视图/自定义菜单/CRM 对象） |
| **角色管理** | 角色、业务角色、管理角色、角色成员、给角色加人、从角色移除人员、人员角色、主角色 | `sharedev-role-management`（Template N-1；不要映射到对象/菜单/导航；**不含新建角色**） |
| **数据权限** | 数据权限、基础数据权限、对象权限、私有、公开只读、公开读写、临时权限、临时数据权限、共享规则、字段共享、规则组、团队角色、common-privilege、data-temporary-rights、batch-delete、share-rule、field-share、team-role、功能开关 | `sharedev-data-auth`（Template N-2；**不要映射到对象配置/角色关系**；配可见范围 ≠ 配对象元数据） |
| **对象定义** | 描述自定义对象："新建 XX 对象"、对象属性描述 | `sharedev-object` 输入规格 |

### 解析结果展示模板

```
📄 文档内容解析结果
━━━━━━━━━━━━━━━━━━━━━━
输入来源：<Word 文档路径 / 粘贴内容>

【选项集定义】（N 个）
  • 选项集1：<显示名称> | API：<option_xxx__c> | 选项：<value 列表> | <新建/修改>

【字段定义】（N 个）
  • 字段1：<名称> | 类型：<text/number/date/select_one> | <必填/只读/选项值>
  • 字段2：...

【业务规则】（N 条）
  • 规则1：当 <条件字段>=<值> 时 <动作> <目标字段>
  • 规则2：...

【页面布局】（N 处变更）
  • 布局1：<详情页/编辑页/新建页/列表页> — <描述>
  • 布局2：...

【后端逻辑】（N 个）
  • 逻辑1：<描述>
  • 逻辑2：...

【对象定义】（N 个）
  • 对象1：<名称> — <描述>

是否确认以上解析结果？如有遗漏或错误请补充修正。
```

**硬约束：** 解析结果必须等待用户确认后，才能进入关键词分类和技能链编排。用户可修正、补充或删除解析出的条目。

---

## 第一步：需求分析与分类

解析用户输入（纯文本或 Word 文档解析结果），匹配关键词到产品线。

### 关键词 → 产品线映射

| 关键词/短语 | 产品线 | 涉及技能（含文档阶段） |
|------------|--------|---------|
| 校验、搜索、自动完成、表单、插件、弹窗、列表、按钮、页面交互 | PWC 前端 | prd → arch → plan → subagent-dev → review → finish-dev |
| API、函数、触发器、定时任务、批量、数据同步、回调 | APL 后端 | prd → arch → plan → apl-init → apl-implement → apl-code-review |
| 通用选项集、选项集、共享选项、下拉选项复用、多个字段共用选项 | Option Set 配置 | prd（L2+）→ plan → option-set → field |
| 字段、下拉、选项、必填、文本、数字、日期、新建字段 | Field 配置 | prd（L2+）→ plan → field → layout |
| 业务类型、record_type、记录类型、角色业务类型分配 | Record Type 配置（Template C） | 先查现有业务类型/角色布局；新建对象或绑定新布局时，待 Stage 18 依赖对象与布局推送后确认执行 `sharedev-record-type` |
| 布局、详情页、编辑页、新建页、列表页、页面配置 | Layout 配置 | prd（L2+）→ plan → layout |
| 流程布局、流程表单字段排布、流程表单从对象组件 | Layout 配置（Template C） | `sharedev-layout`（`namespace=flow`），字段规则按需转 `sharedev-layout-rule` |
| 规则、显示条件、隐藏、只读、动态控制、根据XX显示YY、新建页面隐藏 | Layout Rule 配置 | prd（L2+）→ plan → layout（前置检查）→ layout-rule |
| 校验、验证、数据检查、预算不能为负、金额大于零、保存前检查 | Validation Rule 配置 | prd（L2+）→ plan → validation-rule |
| 查重规则、重复数据提示、新建查重、查重工具、重复校验配置 | Object Config | Template C → `sharedev-duplicate-rule`（仅 NEW/TOOL） |
| 对象、新建对象、自定义对象 | Object 配置 | prd → plan → object → option-set → field → layout |
| 打印模板、打印样式、打印设置、纸张、方向、页眉页脚、水印、输出PDF | Print Template 配置 | prd（L2+）→ plan → template-print |
| 邮件模板、email template、邮件主题、邮件正文、发信模板 | Email Template 配置 | prd（L2+）→ plan → template-email |
| 样例数据、测试数据、造数据、批量造某对象记录、清理 mock | Mock Data（opt-in） | Template G：G1 确认闸（用户本轮明确同意）→ `sharedev-mock-data`；**未确认不得调度**，会话先例不算授权 |
| ERP 接口文档、连接对象、dcId、dataCenterName、queryMasterBatch、bind-apl、集成平台 1.0、自定义连接器 | ERP-DSS Connector Config | sharedev-erpdss-std-connector（Template J；不走 APL/Object） |
| 云星空、K3、K3Cloud、ERP Sync Data V1、同步对象梳理、集成流、主从对象同步、字段映射流 | ERP Sync Data V1 Config | sharedev-erpdss-k3cloud（Template K；不走连接器/APL/Object） |
| 使用咨询、同步失败、traceId、数据 ID、单据号、知识库、运行记录、中间表、全链路、没同步过来 | ERP Sync Data Ops | sharedev-erpdss-ops（Template L；不走连接器/集成流创建/APL/Object） |
| 主导航、Web 主导航、App 主导航、底部菜单、默认首页、导航应用入口、导航适用范围、导航展示设置 | Main Navigation Config | sharedev-main-navigation（Template M；不走 PaaS 应用视图/自定义菜单/CRM 对象） |
| 角色、业务角色、管理角色、角色成员、给角色加人、移除人员、人员角色、主角色 | Role Management（N-1） | sharedev-role-management（Template N-1；不走对象/菜单/导航；新建角色需后台，不在本链） |
| 数据权限、基础数据权限、对象权限、私有、公开只读、公开读写、临时权限、临时数据权限、共享规则、字段共享、规则组、团队角色、common-privilege、share-rule、field-share、team-role、功能开关 | Data Auth（N-2） | sharedev-data-auth（Template N-2；不走对象配置/角色关系；权限变更不可逆需单独确认） |

### 复杂度判定

| 复杂度 | 判定条件 | 技能链编号 |
|--------|---------|-----------|
| **L1 - 单一配置** | 仅涉及 1 条配置产品线（option-set/field/record-type/layout/scene/layout-rule/validation-rule/duplicate-rule/template-print/template-email 之一） | Template C（子集） |
| **L2 - 完整配置** | 涉及 Object→Option Set→Field→Layout→Scene→Layout Rule→Validation Rule→Duplicate Rule→Global Variable→Currency→Tag→Import Setting→Object Extension→Print Template→Email Template 中的多环节 | Template C |
| **L1-M/L2-M - 样例数据（opt-in）** | 生成/清理测试样例数据，业务数据写入而非元数据变更；仅当用户本轮明确点名 | Template G（G1 确认闸前置） |
| **L1/L2 - PaaS 应用配置** | 平台应用/应用视图，不走 Object→PWC | Template H |
| **L1/L2 - 自建应用/菜单** | 企业自建应用/自定义菜单 | Template I |
| **L1/L2 - ERP-DSS 连接器** | ERP 接口文档建设连接对象/字段/APL 绑定；已给 dcId 且范围无歧义为 L1，来自文件/文档至少 L2 | Template J |
| **L1/L2 - 云星空集成流** | Excel「同步对象梳理」配 ERP Sync Data V1 集成流；Excel 已给且 dcId 无歧义为 L1，来自 Excel/文件至少 L2 | Template K |
| **L1 - ERP Sync Data 运维** | 使用咨询或同步异常排查；只读证据链，默认不部署 | Template L |
| **L1/L2 - 主导航配置** | Web/App 主导航的创建或更新；单条导航轻量配置为 L1，来自文件/文档或多导航批量至少 L2 | Template M |
| **L1 - 角色管理（只读）** | 查询角色/成员/人员角色；直通只读，不生成快照、不进入部署确认 | Template N-1 |
| **L1/L2 - 角色管理（写入）** | 给角色加人/从角色移除人；单角色单批次为 L1，多角色/多人员批量至少 L2。**新建角色不在范围内** | Template N-1 |
| **L1 - 数据权限（只读/单对象）** | 查询权限与规则；改单个对象 `PermissionType`；直通，不出现 PRD/Plan | Template N-2 |
| **L2 - 数据权限（写入）** | 批量改权限、共享规则、字段共享、规则组、团队角色、临时权限规则；需 PRD + Plan | Template N-2 |
| **L3 - 纯代码** | 仅涉及 PWC 或 APL 之一 | Template A 或 B |
| **L4 - 混合** | PWC + APL（无对象配置） | Template D |
| **L5 - 全栈** | 同时涉及对象配置 + PWC + APL | Template E |

### 多技术栈识别规则（关键）

需求描述中如果**同时出现**以下三类关键词中的至少两类，且涉及实际数据交互，必须优先判定为跨技术栈模板，不得仅按单一产品线处理：

| 技术栈 | 关键词信号 |
|--------|-----------|
| **Object Config** | 对象、字段、布局、新建/编辑页、字段失去焦点、页面字段、原生对象查重规则 |
| **APL** | 查询、校验、后端逻辑、自动触发、函数、controller |
| **PWC** | 插件、组件、页面增强、横幅、跳转、前端展示、交互 |

**强制升级规则：**
- **原生查重按 Template C 配置。** “重复提示”“自动查重”等字样不单独构成 PWC 或 APL 需求。只有明确需要自定义查重逻辑或函数时，才将查重部分路由到 APL。收到 `CLEAN`（数据清洗规则）需求时，说明不支持并停止。
- Object Config + PWC → 至少 Template C + PWC，或 Template E
- APL + PWC → **Template D**（PWC+APL）
- **Object Config + APL + PWC → 必须 Template E（Full Stack）**
- 任何跨栈需求，即使描述简短，复杂度至少 L2，必须产出 PRD+Arch+Plan
- **ERP-DSS 虽含对象导入与 APL，仍走 Template J，禁止升 Template B/C/E**
- **云星空集成流虽含对象映射与字段，仍走 Template K，禁止升 Template J/B/C/E**
- **ERP Sync Data 咨询/排障虽含“同步”，仍走 Template L，禁止升 Template J/K/B/C/E**
- **主导航配置虽含“应用/菜单/导航”，仍走 Template M，禁止升 Template C/H/I/E**
- **角色/人员关系需求虽含“人员/权限”字样，仍走 Template N-1；数据权限（数据可见范围、共享规则、字段共享、团队角色）走 Template N-2；两者禁止升 Template C/H/I/M/E，且不互相改走。N-1 的“新建角色”不在范围内，必须停止并说明需在 CRM 管理后台创建**

**典型误判纠正：**

> “给客户对象加一条查重规则，名称完全相同就提示重复”
>
> ❌ 错误：按“查重”直接编写 APL 函数
> ✅ 正确：**Template C → `sharedev-duplicate-rule`**，使用 `NEW` 的精确匹配（`PRECISE`），按用户确认的保存策略提示重复。

> “客户新建/编辑页，手机号失焦时调用自定义后端函数按自定义规则匹配，页面顶部横幅列出重复客户并支持跳转”
>
> ❌ 错误：仅匹配到“插件/页面增强”→ Template A
> ✅ 正确：同时涉及 Object Config（新建/编辑页、字段）、APL（自定义查重函数）、PWC（横幅、跳转）→ **Template E**

> “根据 API.md 给测试集成连接器加料品/订单查询接口并 bind-apl”
>
> ❌ 错误：命中“API/函数/对象”→ Template B 或 Template C
> ✅ 正确：ERP-DSS 自定义连接器配置综合 → **Template J**（不要改走 `sharedev-apl-implement` 或 CRM 对象链）

> “按这份同步对象梳理 Excel 把云星空物料/客户同步到 CRM”

> ❌ 错误：命中“对象/字段映射/同步”→ Template J 或 Template C 或 Template B
> ✅ 正确：云星空 ERP Sync Data V1 集成流配置综合 → **Template K**（不要改走自定义连接器、`sharedev-apl-implement` 或 CRM 对象链）

> “某单号没同步过来 / 这个 traceId 是什么意思 / ERP Sync Data 怎么配字段映射”
>
> ❌ 错误：命中“同步/字段映射”→ Template K 或 Template J 或 Template B
> ✅ 正确：ERP Sync Data 咨询与运维排障 → **Template L**（咨询只查知识库；排障走只读证据链；不要创建或修改集成流）

> “新建一个 Web 主导航，把 CRM 和测试工作台放到左侧，全公司可用”
>
> ❌ 错误：命中“应用/菜单”→ Template H（PaaS 应用视图）或 Template I（企业自建应用/自定义菜单）或 Template C
> ✅ 正确：租户主导航配置 → **Template M**（先 list 查重、范围走 scope-resolver、create 本地 XML 后 push 前须获授权）

> “新建一个自定义角色，然后把张三加进去”
>
> ❌ 错误：尝试用技能直接创建角色，或改走 Template C/H/I/M，或用 `curl` 直连后台
> ✅ 正确：**新建角色不在 Template N-1 范围内**（须在 CRM 管理后台创建）→ 停止并说明范围；其中「给已有角色加人」走 **Template N-1**（prepare→edit→review→apply→refresh，含主角色保护与员工有效性证明）

### 分类结果展示模板

```
📋 需求分析结果
━━━━━━━━━━━━━━━━━━━━
📄 输入来源：Word 文档                          ← 仅模式 B/C 时显示
• 类型：<需求类型>
• 复杂度：L<1-5> <描述>
• 涉及技能：<技能列表>
• 推荐技能链：<Template X>
• 预计 Phase Gate 数量：<N> 个确认点

是否按此方案执行？
```

---

## 第1.5步：需求融合（仅同时存在概述 + Word 文档时触发）

当用户既提供了一句话概述又提供了 Word 文档（模式 B/C + 文本概述共存）时，需要对两个来源的需求进行融合。

### 融合优先级

| 优先级 | 来源 | 说明 |
|--------|------|------|
| **高** | Word 文档内容 | 文档中的详细规格（字段名、类型、规则条件、布局位置）以文档为准 |
| **低** | 一句话概述 | 概述确定整体方向和边界，仅当文档中未覆盖某一维度时作为补充 |

### 融合规则

1. **字段定义**：以 Word 文档中表格/描述为准；若概述中提到文档未覆盖的字段，追加到末尾并标注 `📝 来自概述`
2. **业务规则**：以 Word 文档中条件描述为准；概述中的规则思路作为验证补充
3. **页面布局**：以 Word 文档中的区域分配为准；概述中的布局偏好仅用于确认整体方向
4. **后端逻辑**：以 Word 文档中的详细描述为准；概述中的总体目标用于校验逻辑完整性
5. **对象定义**：以 Word 文档中的对象描述为准；概述用于补充业务背景

### 冲突检测

当概述与文档存在矛盾时（如概述说「只需校验」，文档要求「校验+搜索联想」）：

1. 列出冲突点，格式如下：

```
⚠️ 需求冲突检测
━━━━━━━━━━━━━━━━━━━━━━
发现 <N> 处冲突，请确认以哪个来源为准：

冲突 1：<维度>
  • 概述：「<概述内容>」
  • 文档：「<文档内容>」
  → 建议：以文档为准（更详细具体）

冲突 2：...
```

2. 默认推荐以文档为准，但必须等待用户明确选择
3. 用户可选择「全部以文档为准」「逐条指定」或「融合两者」

---

## 第二步：用户确认

**硬停止点：** 分类结果展示后，必须等待用户明确确认（"确认"/"执行"/"开始"），不得自动进入执行模式。

---

## Phase 1.5 独立链路由与能力边界

**PaaS 应用与应用视图（配置类，Template H）：** L1 = `sharedev-paas-app`（list 唯一定位/无则 create）→ `sharedev-paas-app-view`（list 查重/候选查询/确认/create）→ 推送授权；L2 = write-prd-spec → write-arch → write-plans → 上述配置链 → 推送授权。本链是**独立配置链**，与 Object→PWC、APL 链互不依赖；同时**支持挂载已部署的 PWC 组件/插件**——视图页面组件候选（custom\_comp）与工具栏候选（含 PWC 插件，如 `paasapp_plugin`）均可将 PWC 资源作为挂载来源，经视图 options 候选 + SUPPORTED\_WEB\_COMPONENT\_TYPES 交集门禁后实例化。因此 PWC 是 H 链的挂载候选来源之一，**不是**本链的绑定依赖。

**企业自建应用与自定义菜单（配置类，Template I）：** L1 = `sharedev-custom-app`（list 唯一定位/无则 create）→ `sharedev-custom-menu`（list 查重/候选查询/确认/create）→ 推送授权；L2 = write-prd-spec → write-arch → write-plans → 上述配置链 → 推送授权。本链是**独立配置链**，与 Object→PWC、APL 链互不依赖；同时**支持结合 PWC 挂载使用**——PWC 组件/插件经 `sharedev-custom-page`（或其组件方案技能）挂载到 Web/移动自定义页面布局后，`sharedev-custom-menu` 把菜单指向该页面（`apiName` 取自正式候选），`sharedev-custom-app` 承载应用壳。挂载动作发生在**页面布局层**（custom\_comp 平铺、无 props 嵌套），菜单/应用本身不直接写 PWC 字段；PWC 是可选的挂载来源，**不是**本链的绑定依赖。

**ERP-DSS 连接器配置（配置类综合，Template J）：** L1 = `sharedev-erpdss-std-connector`（阶段0 选定 dcId → 阶段1 生成本地 YAML → 部署授权 → 阶段2 对象导入 → 阶段3 APL compile/push/bind → 阶段4 验证）；L2 = write-prd-spec → write-arch → write-plans → 上述技能。本链是**独立配置链**，与 Object→PWC、通用 APL 链互不依赖。技能内部会生成 `erpdss` namespace 业务 APL + `library` 鉴权库 `ErpAuth`，**不要**改走 Template B（`sharedev-apl-implement`）或 Template C（CRM 对象）。未给 `dcId` 必须阶段0 查询 `STANDARD_CHANNEL` 后问用户，禁止默认第一条、禁止猜测 `dcId`。来自接口文档/文件至少 L2。

**云星空集成流配置（配置类综合，Template K）：** L1 = `sharedev-erpdss-k3cloud`（Excel 已给且 K3/CRM dcId 无歧义：解析 → 只读预检 → 部署授权 `--execute` → 确认页补齐 → 回读验收）；L2 = write-prd-spec → write-arch → write-plans → 上述技能。本链是**独立配置链**，只处理 ERP Sync Data V1 固定节点模型，**不要**改走 Template J（自定义连接器）、Template B 或 Template C。必需 Excel（「同步对象梳理」和对象 Sheet）；多候选云星空数据中心才问 `dcId`，单一候选自动选择。默认只预检，用户明确创建/更新才 `--execute`。来自 Excel/文件至少 L2。不用于普通连接器或单条数据同步。

**ERP Sync Data 咨询与运维排障（只读运维类，Template L）：** L1 = `sharedev-erpdss-ops`（先按意图分流：咨询型只查知识库；同步失败并行知识库 + 本次运行证据；混合则通用与实例分开陈述）。本链是**独立只读运维链**，不要改走 Template J/K/B/C。默认跳过 PRD/Arch/Plan，也不进入部署确认。写操作必须另单列并获授权；字段字典刷新转交 Template K 的 `--refresh-k3-fields`。不能因出现“同步”一词就进日志排查。

**主导航配置（配置类，Template M）：** L1 = `sharedev-main-navigation`（list 查重/候选 → create·pull 本地 XML → 读回校验 → **部署授权** → push → 读回 XML + list 复核）；L2 = write-prd-spec → write-arch → write-plans → 上述技能 → 推送授权。本链是**独立配置链**，**不要**改走 Template C（CRM 对象）、Template H（PaaS 应用视图）或 Template I（企业自建应用与自定义菜单）——三者虽同含“应用/菜单”字样，但主导航是**租户最外层应用入口**。适用范围必须调用 `sharedev-scope-resolver`：Web Create 要求客户明确选择（`allowAll=false`、`required=true`），App Create 可默认所有员工（`defaultPolicy=all`）；Web「全集团」必须查真实部门候选，禁止 `DataID=all/DataType=0`。`create`/`update` 只写本地 XML，**push 前必须展示业务摘要 + 目标 XML + 命令并获明确授权**，push 后必须读回 XML 并再次 list 复核。只查询（list）不得触发任何写入。详见 Template M。

**角色管理（角色—人员关系，Template N-1）：** 只读查询（角色/成员/人员角色）**直通**——直接执行只读 Action，**不生成快照、不进入部署确认**；写入（给角色加人 / 从角色移除人）L1 = `sharedev-role-management`（preflight → prepare → edit → review（重算 hash 防 stale）→ **部署授权** → apply → refresh），L2 = write-prd-spec → write-arch → write-plans → 上述技能。本链是**独立管理链**，**不要**改走 Template C/H/I/M。🔴 **能力边界**：只管理“角色 ↔ 人员”关系，**不含角色定义变更**（新建/编辑/删除角色、增删改权限项、整体替换人员全部角色）——收到此类需求**必须停止并说明需在 CRM 管理后台创建**，不得用 `curl`/原始 HTTP 直连。写入强制规则：新增人员前必须 `org-dev user query --name` 证明员工有效（`queryUserAllRoles` 不作有效性证明）；遵守 CRM 主角色保护（**移除命中任一 `defaultRole` → 整批停止**）；单个写 Action ≤30 条；`OK` 不等于成功（管理角色须 2s×3 轮询）；失败不自动重试/回滚。快照唯一文件 `tenant-config/roles/role-snapshot.xml`。详见 Template N。

