# 经验知识库

> 此文档汇总所有在实践中积累的陷阱、约束和正确做法。执行对应阶段时按类型查阅。

---

## CLI 命令行陷阱

| # | 陷阱 | 错误用法 | 正确用法 |
|---|------|---------|---------|
| 1 | APL create 参数 | `sharedev apl create --api-name X` | `sharedev apl create --apiname X` |
| 2 | APL compile 参数 | `sharedev apl compile --apiname X` | `sharedev apl compile X`（positional arg） |
| 3 | APL push 参数 | `sharedev apl push --apiname X` | `sharedev apl push X`（positional arg） |
| 4 | APL analyze 参数 | `sharedev apl analyze --apiname X` | `sharedev apl analyze X`（positional arg） |
| 5 | Object push 命令 | `sharedev object-dev object push --objectApiName <Obj>` 或手动 `sharedev config push` | `sharedev object-dev object push --apiName <Obj>` |
| 6 | Field push 命令 | 更新字段或多余字段时循环 `field push` / 用 `object push` 批量；或手动 `sharedev config push` | 仅 1 个已上墙字段且无多余字段：`sharedev object-dev field push --objectApiName <Obj> --fieldApiName <Field>`。更新字段或未上墙多余字段（即使只有 2 个）：在 Field 步骤用 `sharedev object-dev layout push --objectApiName <Obj> --layoutApiName <Layout> --type detail`（底层 `update-designer-layout`；勿提前到 Object 步骤；选项集须先行；勿编造 `update-designer` 子命令） |
| 7 | Layout push 命令 | `sharedev config push` | `sharedev object-dev layout push --objectApiName <Obj> --layoutApiName <Layout> --type <edit\|detail>` |
| 8 | Layout Rule push 命令 | 手动 `sharedev config push` | `sharedev object-dev layout-rule push --objectApiName <Obj> --ruleApiName <Rule>` |
| 9 | Mapping Rule push 命令 | 手动 `sharedev config push` | `sharedev object-dev object-mapping push --ruleApiNames <Rule>` |
| 10 | Mapping Rule pull 命令 | `sharedev object-dev object-mapping pull --apiname X` | `sharedev object-dev object-mapping pull --ruleName <name>` 或 `--force --yes` |
| 11 | 设计器推送后字段 status 残留 | `layout push`（`update-designer-layout`）成功后因字段 XML 仍是 `new`/`modified` 再逐个 `field push` | 设计器推送成功即视为字段已发布；不要据此重推同一批字段，也不要再对同一条 detail/edit 重复 `layout push` |
| 12 | ERP-DSS wrapper 路径 | 用技能内默认 `skills/` 相对路径或裸 `sharedev erpdss` | `<spec-dir>/skills/sharedev-erpdss-std-connector/scripts/sharedev_yaml_wrapper.py`；只发一/二/三级命令 |
| 13 | ERP-DSS Python 无 yaml | 系统 Python 直接跑 wrapper（PEP 668 / 无 PyYAML） | 使用 `/tmp/erpdss-venv` |
| 14 | ERP-DSS APL 生命周期 | `sharedev apl update` / `delete`，或同 apiName 再 `create` | 平台无 update/delete；已存在则 `pull` 再改源码；`create --parameters` 需 `default_value` |
| 15 | ERP-DSS compile 对照 | 按本地形参写 `syncArg`，远端 Parameters 为空仍裸声明 | compile 对照 **remote metadata parameters**；空 Parameters 用 `getBinding()` 读取 `syncArg` |
| 16 | 云星空批量入口 | 手工串联 `parse_excel.py`、确认页生成、单流执行 | `<spec-dir>/skills/sharedev-erpdss-k3cloud/scripts/run_v1_batch_pipeline.py`（cwd `<enterpriseRoot>`） |
| 17 | 云星空默认预检 | 未授权就加 `--execute` | 默认只预检；编排器 HARD-GATE 授权后再保存 |
| 18 | 云星空已启用流 | 更新已启用流不加开关 | 必须 `--allow-enabled-update` |
| 19 | 云星空 UNCERTAIN | create 结果不确定时直接重试 | 先发现并确认实际 `streamId`，不得直接重试 |
| 20 | 云星空模板注入 | 从对象字段模板写入 API Name / 选项 value | 模板只用于 label/组件规则；API Name 来自本次实时元数据 |
| 21 | ERP Sync Data 咨询误进日志 | 因出现“同步”一词就查运行日志 | 先意图分流；咨询型只查知识库，不索要企业/时间/数据 ID |
| 22 | traceId 当 logId | 用 `traceId` 调全链路或当 `logId` 补节点 | `traceId` 是分布式追踪 ID，`logId` 是全链路日志 ID，两者不能互相替代 |
| 23 | 空结果当未同步 | 映射/日志/中间表空结果断言“从未同步” | 空结果只表示当前条件未命中；结论用 `NOT_FOUND`/`UNAVAILABLE`，不得断言源端无数据 |
| 24 | 名称无 ployDetailId 查映射 | 只用 `dataName` 调 `query-sync-data-mappings` | `dataName` 不能独立调映射，必须先有唯一 `ployDetailId`；名称不能传给全链路 |
| 25 | Ops 走 J/K 或 Cookie | 把排障改走连接器/集成流创建，或用 fx-ops/SQL/Cookie | 独立 Template L 只读；写操作另授权；字段刷新转交 K 的 `--refresh-k3-fields` |

---

## 目录结构陷阱

| # | 陷阱 | 说明 | 解决方案 |
|---|------|------|----------|
| 1 | PWC 源文件路径 | `pwc deploy` 只推送 `source/` 子目录的 JS 文件 | 所有 .js 文件必须放在 `<enterpriseRoot>/pwc/plugins/<name>/source/` 下 |
| 2 | Layout 文件查找 | `object-dev layout push` 从 `<enterpriseRoot>/tenant-config/` 查找 | 确保 `tenant-config/ -> <租户ID>/tenant-config/` 符号链接存在 |
| 3 | .sharedev/settings.json | sharedev CLI 需要此文件存在于 .sharedev/ 目录 | 从根目录 settings.json 复制到 .sharedev/ |
| 4 | Layout 符号链接 | 空目录下的符号链接可能导致路径问题 | 先 `rm -rf tenant-config` 再 `ln -sf <租户ID>/tenant-config tenant-config` |
| 5 | 工作目录错误 | PWC deploy 和 APL push 从 `<workspaceRoot>` 无法找到 git 仓库和源文件 | **所有 sharedev CLI 命令必须在 `<enterpriseRoot>` 目录下执行** |
| 6 | PWC/APL 手动路径 | plan.md 指定的手动路径不是 CLI 管理的路径 | **必须用 CLI `create` 命令创建**：`sharedev pwc create` / `sharedev apl create` |
| 7 | Layout 手动路径 | 直接手写 layout-meta.xml 后 push 失败 | **新建 Layout 必须先用 CLI `create` 命令创建** |
| 8 | 验证规则目录命名 | 手动创建 `validation-rules` 作为目录名 | **目录名必须是 `validate-rules`**，CLI 命令自动生成 |
| 9 | validate-rule push 静默失败 | CLI 从 JSON 中剥离 `api_name` | push 前必须在 XML 的 `<content>` JSON 中手动补回 `"api_name"` |
| 10 | Mapping Rule 目录命名 | 手动创建 `mapping-rules` 作为目录名 + 扩展名 `.mapping-rule-meta.xml` | **目录名必须是 `object-mappings`，扩展名 `.object-mapping-meta.xml`**，CLI pull 自动使用此路径 |
| 11 | Mapping Rule XML 根元素 | 根元素写成 `<ObjectMappingRule>` | **CLI 期望根元素为 `<ObjectMapping>`**（与模板中的 `<ObjectMappingRule>` 不同） |

---

## APL 代码约束

| # | 约束 | 错误示例 | 正确示例 |
|---|------|---------|---------|
| 1 | 禁止 for 循环 | `for (int i=0; i<n; i++)` | 使用 `each` 或 `collect` 或 `join` |
| 2 | 禁止 Range 表达式 | `(0..<n).each {}` | 使用 `errors.join('\n')` |
| 3 | owner 是保留字 | `String owner = ...` | `String ownerValue = ...` |
| 4 | log.error 单参数 | `log.error("msg", e)` | `log.error("msg: ${e.message}")` |
| 5 | == 常量放左边(SecurityException) | `"Add" == interfaceCode` | `interfaceCode == "Add"` |
| 6 | AND 参数每个 Map 限一个键值对 | `AND(["a":1, "b":2])` | `AND(["a":1], ["b":2])` |
| 7 | controller 返回类型是 Map | 返回 `List` 或 `String` | `return [data: resultList]`（Map 格式） |
| 8 | queryTemplate 不支持关联字段点路径 | `["relevant_team.teamMemberEmployee": QueryOperator.IN(userIds)]` | 团队过滤用 `needRelevantTeam(true)` 带出后内存筛选；跨对象用「先查 `_id` 再 `IN` 回查」（见下节） |

---

## Layout Rule 配置约束

| # | 约束 | 说明 |
|---|------|------|
| 1 | 布局先行 | layout-rule 只能引用已存在布局中的字段，必须先创建 layout |
| 2 | 数量上限 | 每个布局最多 10 条规则（含字段控制和页面控制两种类型） |
| 3 | 不成环 | 条件字段和叶子字段不能相同，否则规则失效 |
| 4 | 主字段唯一 | 同一布局内不同规则的主字段不可重复 |
| 5 | 页面控制互斥 | 同一字段不能同时配置为 hide_field 和 readonly_field |
| 6 | 从对象限制 | 主从同时新建的从对象不允许页面控制规则 |
| 7 | 从对象字段限制 | 从对象布局规则不支持创建人、归属部门、负责人 |

---
## Mapping Rule（映射规则）配置约束

| # | 约束 | 说明 |
|---|------|------|
| 1 | 对象先行 | 源对象与目标对象（及从对象）必须已存在，映射规则依赖两侧字段清单 |
| 2 | 字段清单驱动 | 所有 field_mapping 中的 source/target 字段必须是两侧对象真实存在的字段 |
| 3 | 不支持映射的字段类型 | 引用字段、计算字段、统计字段、自增编号、签名、签到组件不可映射 |
| 4 | 屏蔽目标对象 | 合同、退款、开票、市场活动、拜访这 5 个对象不可作为映射目标 |
| 5 | 单选/多选/业务类型需配 option_mapping | 两侧选项 API Name 不一致时必须配置 option_mapping；支持多对一 |
| 6 | 查找关联跨对象禁止 | 查找关联/主从字段映射时两侧必须关联同一个对象 |
| 7 | 图片/附件个数限制 | 目标字段最大个数 < 源时只映射前 N 个，需在 remark 注明 |
| 8 | 一文件一逻辑规则 | 主规则 + 明细规则 + 配对按钮必须在同一个文件，不可拆分 |
| 9 | 明细规则回指 | 明细规则必须 md_type=1，master_rule_api_name=主规则 api_name，master_api_name=源主对象 |
| 10 | 配对按钮类型 | button_type 固定为 "convert"；describe_api_name=源主对象 API Name |
| 11 | 系统字段勿手填 | _id/tenant_id/create_time 等由平台维护，配置时不填；push 后平台自动注入 |
| 12 | rule_api_name 前缀 | 映射规则用 `map_` 前缀（不是 `rule_`）；按钮用 `button_` 前缀 |

### 映射规则 vs 转换规则（推拉单）

| 特性 | 映射规则 (mapping-rule) | 转换规则 (convert-rule) |
|------|------------------------|------------------------|
| 场景/策略 | ❌ 不支持 | ✅ 支持 |
| 合单依据 | ❌ 不支持 | ✅ 支持 |
| 回写逻辑 | ❌ 不支持 | ✅ 支持 |
| 关闭逻辑 | ❌ 不支持 | ✅ 支持 |
| 超额检查 | ❌ 不支持 | ✅ 支持 |
| 配置复杂度 | **简单** | 复杂 |
| 适用场景 | 直接字段回填、线索转客户/商机 | 完整推拉单流程 |
| CLI 命令前缀 | `sharedev object-dev object-mapping` | `sharedev object-dev convert-rule` |

## 标签（Tag）配置约束

| # | 约束 | 说明 |
|---|------|------|
| 1 | 文件结构双层 | XML 壳为 `<TagGroup>` + `<content>` CDATA JSON + `<status>`；分组顶层字段：label/api_name/tag_define_type/is_active/is_applied_to_all/describe_api_names/group_description/tags[]；标签元素仅 4 字段：label/tag_api_name/is_active/description |
| 2 | 命名正则 | 分组 api_name 与 tag_api_name 均须符合 `^[A-Za-z]([A-Za-z0-9]|_(?!_))+(__c)$`（必须 `__c` 后缀，不允许连续下划线）；租户/分组内唯一、大小写敏感 |
| 3 | tag_define_type 不可变 | `custom`/`system` 创建后不可切换；system 分组不可本地新建，只能 pull 后继承修改 |
| 4 | custom 禁写托管字段 | custom 分组禁写 `is_mutex`、`ranges`（服务端强制清空，写了也不生效） |
| 5 | is_applied_to_all 互斥 | `is_applied_to_all=true` ⇔ `describe_api_names=[]`；指定对象时二者必须互斥一致 |
| 6 | tag_api_name 只增不删改 | 标签 api_name 是历史数据主键，不可删除或重命名；只允许新增或修改 label/is_active/description |
| 7 | post-pull 字段保留 | pull 带回的服务端字段（id/tag_group_id/create_time/last_modified_time/create_user/create_user__r/ranges/is_all/tag_count/tag_group_name 等）在后续编辑中必须原样保留，不得手工删除 |
| 8 | CLI 命令 | `sharedev object-dev tag pull [--apiNames] [--force]` / `create --data '<JSON>'` / `update --data '<JSON>'` / `push --apiNames <T1,T2>`；push 成功后自动 post-pull 对账（status 转 unchanged） |

## 对象导入配置（Import Setting）约束

| # | 约束 | 说明 |
|---|------|------|
| 1 | 文件结构与来源 | XML 壳为 `<ObjectImportSetting>` + `<content>` CDATA JSON + `<status>`；本地文件只能来自 `import-setting pull`，**无 public create**，禁止手写新建或虚构 create 命令 |
| 2 | 完整七段聚合 | insert/insertPreProcessing/insertImport/update/updatePreProcessing/updateImport/importReferenceMapping 七段都必须存在；只改用户确认段，其余段原样；禁止稀疏 JSON 覆盖 |
| 3 | updateImport 五禁字段 | 绝不写 trigger_approval_flow/open_approval_flow/import_method/enable_fuzzy_duplicate_switch/fuzzy_duplicate_strategy（更新导入无审批流/模糊查重，写错后端解析异常） |
| 4 | 函数块来源 | function_api_name 必须来自 `sharedev apl list --bind <对象> --space import`；import_type × define_type 按块 key 映射；列表为空或不可用则中断，不得手填 |
| 5 | 唯一性识别行来源 | 三类行：本对象主属性 name 行 / 本对象查找关联行 / 从对象 master_detail 反向回指行；specifiedUniqueFieldApiName 仅限目标对象 `_id` 或 `is_unique=true` 字段；从对象行须逐行与用户确认 |
| 6 | 取值未公开字段 | import_method（样例 `"normal"`）、fuzzy_duplicate_strategy（样例 `"nonBlock"`）等按用户选择生成，禁止臆造样例之外的枚举值 |
| 7 | 服务端归一化 | push 后 post-pull 发现 enable_fuzzy_duplicate_switch 等字段可能被服务端改写（如 import_method=normal 时归零）；以回拉值为准并向用户说明差异 |
| 8 | CLI 命令 | `sharedev object-dev import-setting pull --objectApiNames <A[,B]>` / `update --objectApiName <A> --data '<完整聚合JSON>'` / `push --objectApiNames <A[,B]>`；push 后须 pull 复核 status=unchanged |

## 对象业务扩展（Object Extension）约束

| # | 约束 | 说明 |
|---|------|------|
| 1 | 双路径生命周期 | 已有配置：pull→update→push（不重查 APL，绑定函数已随源链部署）；新建：对象检查 + 同对象扩展查重 + 双条件 APL 查询后才 create |
| 2 | 两级 APL 探测漏斗 | 新建必须同时带 `--bind` 与 `--space`：先 `apl list --bind <对象> --space <ns>`，为空再查 `--bind NONE --space <ns>`；缺任一条件的查询结果无效；禁止手填 function_api_name |
| 3 | namespace 约束严格且各异 | 如 `object_controller_plugin` 仅接受 class 类型函数（拒 function）、不允许对象绑定（强制 --bind NONE）、class API Name 须 PascalCase；以 create 报错信号修正（Invalid namespace / Invalid --apiname / does not allow bound objects） |
| 4 | 载荷合同 | --data 为完整配置对象本身（禁 {config:...} 包装，该包装只在 push 内部边界）；plugin_provider/module_name/methods/function_api_name/name 必填非空；List 等模块不填 module_type；agent_type 填 [] |
| 5 | i18n_info 结构 | 数组结构 [{apiName, defaultValue, languageInfo:{16 语言}}]；apiName 取值 name/description；16 语言键固定（en/zh-CN/zh-TW/ja-JP/vi-VN/it-IT/ru-RU/es-ES/de/fr-FR/pt/id-ID/ko-KR/th-TH/pl-PL/nl-NL） |
| 6 | 唯一性 | 身份 = ref_object_api_name + api_name；同一对象同一 module_name 最多一条 |
| 7 | 新建禁复制服务端字段 | id/tenantId/version/createBy/createTime/lastModifiedBy/lastModifiedTime/objectDescribeApiName/sys_modified_time 禁止写入新建载荷 |
| 8 | post-pull 边界 | 服务端仅注入托管字段与 i18n_info__o:[{}]，**无业务字段归一化**（对比 import-setting 的 enable_fuzzy_duplicate_switch 归零）；业务字段以回拉原样为核验标准 |
| 9 | 证据边界 | provider/methods/module 取值只认远端完整记录（object-extension pull）或明确合同（如 112 Export），禁止跨模块泛化样例 |
| 10 | CLI 命令 | `sharedev object-dev object-extension pull --objectApiName <Obj> [--apiName] [--force]` / `create --data '<JSON>' [--force]` / `update --data '<JSON>'` / `push --objectApiName <Obj> --apiNames <E1[,E2]>` |

## 对象配置约束

| # | 约束 | 说明 |
|---|------|------|
| 1 | 先读后写 | 生成对象配置前必须先读取 `tenant-config/objects/` 确认是否已存在、API Name 是否冲突 |
| 2 | 命名即契约 | 自定义对象 API Name 必须使用 `__c` 后缀；标准对象（package 类型）不可修改 API Name |
| 3 | 新建必产副产物 | 新建自定义对象时，**必须**同步产出 `name` 字段、`owner` 字段和默认 detail 布局。移动端摘要 list 按需生成 |
| 4 | 不默认生成 edit 布局 | edit 布局（新建/编辑页）和 list_layout（Web 端列表页）不是默认配置，需用户显式触发 |
| 5 | 功能开关最小化 | 仅启用用户明确需要的功能开关，不默认全开 |
| 6 | 标准与自定义分离 | 标准对象（define_type=package）只能修改功能开关和显示名；新建时状态用 `new`，修改时用 `modified` |
| 7 | **对象与布局必须写 `package: "CRM"`** | 自定义对象及其所有布局（detail/edit/list/list_layout）的 content JSON 必须包含 `"package": "CRM"`，否则 `sharedev object-dev object push` 会报 `Package can not be null`。这是服务端强校验，但对象/布局技能的示例未将其列为必填，生成时必须主动写入 |

### package 字段陷阱（来自实战）

**问题现象：**
- 对象 push 时报 `Package can not be null`
- 布局 push 时报 `id不能为空`（远端已生成默认布局但本地无 `_id`）或 `列表页布局格式错误`

**根因：**
- `sharedev-object` / `sharedev-layout` 的技能文档仅在示例里写了 `"package": "CRM"`，字段表中未标必填，导致首次生成时容易遗漏。
- 自定义对象的默认 detail 随 `createDescribe` 一次提交，显式配置的默认 list 也随同提交。后续变更先回读实际布局和服务端身份，避免重复推送默认布局。

**正确做法：**
1. 生成对象 `object-meta.xml` 时，content JSON 中显式写入 `"package": "CRM"`。
2. 生成所有布局时，content JSON 中显式写入 `"package": "CRM"`。
3. push 对象前自检：
   ```bash
   cd <enterpriseRoot> && python3 <skill-dir>/scripts/check_package.py --root . --obj <Obj>
   ```
   存在 `MISSING` 时脚本以非零退出码阻断，禁止进入部署阶段（同一命令也覆盖 layouts 目录）。
4. 若布局 push 失败且提示 `id不能为空`，先执行 `sharedev object-dev layout pull --objectApiName <Obj> --layoutApiName <Layout> --type <Type> --force --yes` 取回服务端 `_id` 和完整结构，再重新挂载自定义按钮/场景后 push。
5. Web 端 `list_layout` 必须包含 `list_component` 组件，且 `button_info` 需按 `render_type` 分组（`list_normal`/`list_batch`/`list_single`），并包含 `view_info`、`filters_info` 等字段；直接复制 detail 组件结构会报 `列表页布局格式错误`。

---

## 字段配置约束

| # | 约束 | 说明 |
|---|------|------|
| 1 | 对象先行 | 字段必须依附于已存在的对象，目标对象不存在时提示先用 `Skill: sharedev-object` 创建 |
| 2 | 先读已有字段 | 生成字段前必须扫描 `tenant-config/objects/<Obj>/fields/` 目录，确认新字段 API Name 不冲突 |
| 3 | 命名格式 | 自定义字段 API Name 格式 `field_<语义英文缩写>__c`（`<语义英文缩写>` 优先取字段业务含义的语义英文缩写，如 `field_Tel__c`、`field_Qty__c`，禁止无意义随机 id），新建状态用 `new`，修改用 `modified` |
| 4 | 类型选错不可逆 | 字段类型决定数据存储/校验/UI 渲染，选错后无法更改；必须查阅 field-types.md 确认约束 |
| 5 | 公式/表达式先校验 | formula 字段或表达式默认值时，必须先读 formula-generation.md、收集 availableFields/globalVariables |
| 6 | default_is_expression 必须显式 | 表达式默认值须设置 `default_is_expression=true`，字面量默认值须设置 `false`，不可省略 |
| 7 | 一字段一文件 | 每个字段独立一个 XML 文件，不可将多个字段写在同一文件中 |

---

## PWC 服务端操作

| # | 操作 | 说明 |
|---|------|------|
| 1 | create 先于 deploy | 插件需先 `pwc create` 在服务端创建，再 `pwc deploy` 推送本地文件 |
| 2 | plugin-type | objectform 插件使用 `edit_plugin` 类型创建，需 `--limit-obj true --scope-objects <ApiName>` |
| 3 | deploy 验证 | 输出中 `files=N, source=N`，source 数量应等于实际 JS 文件数 |

---

## PWC mateXml.xml 审计

> **触发时机：** 当任务涉及 PWC 插件审计、检查、修复、deploy 时，编排器**必须**读取所有插件的 `mateXml.xml`，对照下方合法值表逐项审计 `<type>` 字段。

**审计规则：**

1. 读取 `<enterpriseRoot>/pwc/plugins/*/mateXml.xml` 中每个插件的 `<client>` 和 `<type>` 值
2. `<type>` 必须在对应 client 的合法值表中，否则标记为违规
3. `<scopeObjects>` 中的 `<object>` 值不应为空
4. `entryFileName` 对于 `client=web` 必须存在且指向实际文件；`client=app` 不应有 `entryFileName`

**`<type>` 合法值表：**

| client | 合法 `<type>` 值 |
|--------|-----------------|
| `web` | `list_plugin`, `edit_plugin`, `detail_plugin`, `approval_detail_plugin`, `approval_todo_list_plugin`, `bpm_detail_plugin`, `bpm_todo_list_plugin`, `stage_detail_plugin`, `step_view_plugin`, `eservice_sop_plugin`, `eservice_callcenter_plugin`, `eservice_checkgroup_plugin`, `eservice_terminal_user_task_plugin`, `eservice_engineer_map_plugin`, `dht_product_detail_plugin`, `dht_website_plugin`, `dashboard_plugin`, `paasapp_plugin`, `selected_list_plugin` |
| `app` | `list_card_plugin`, `list_plugin`, `edit_plugin`, `detail_plugin`, `custom_page_plugin`, `third_app_plugin`, `approval_detail_plugin`, `approval_todo_list_plugin`, `bpm_detail_plugin`, `stage_detail_plugin`, `step_view_plugin`, `eservice_sop_plugin`, `eservice_checkgroup_plugin`, `eservice_terminal_user_task_plugin`, `eservice_engineer_map_plugin`, `paasapp_plugin`, `selected_list_plugin`, `dht_appsite_plugin`, `dht_app_cart_plugin` |

**常见非法值 → 合法值映射表：**

| 非法值 | 合法值（web） | 合法值（app） |
|--------|-------------|-------------|
| `objectform` | `edit_plugin` | — |
| `objectdetail` | `detail_plugin` | — |
| `list` | `list_plugin` | — |
| `detail` | — | `detail_plugin` |
| `listv2` | — | `list_card_plugin` |
| `bpmdetail` | — | `bpm_detail_plugin` |
| `stage` | — | `stage_detail_plugin` |

> 映射后 `scopeObjects` 保持不变（仅修正 type 值，不改变作用对象范围）。

**审计输出模板：**

```
## mateXml.xml 审计结果
| # | 插件 | client | type | 状态 |
|---|------|--------|------|:---:|
| 1 | Xxx__c | web | edit_plugin | ✅ |
| 2 | Yyy__c | app | detail | 🔴 → detail_plugin |
```

---

## 服务端限制

| # | 限制 | 说明 |
|---|------|------|
| 1 | `QueryDescribeListByApiName` API | 部分租户不可用，layout push 的 pre-pull 可能失败，重试通常可解决 |
| 2 | APL push 后需等待 | APL push 成功后服务端可能需要几秒生效，后续测试间隔 3-5 秒 |

---

## 推送确认规则

| # | 规则 | 说明 |
|---|------|------|
| 1 | 强制硬停止 | 所有模板（A/B/C/D/E/H/I/J/K/M/N）的最终推送/部署阶段均为最高优先级硬停止点，必须等待用户明确授权。Template L 默认不部署；若用户要求写操作，写动作仍须等待明确授权 |
| 2 | 推送前预览 | 执行任何 push/deploy 命令前，必须列出所有待推送项目清单（文件路径 + 对应命令） |
| 3 | 不得自动推送 | 任何情况下都不得在无用户确认时自动执行 push/deploy 命令 |

---

## 部署命令参数速查

| 命令 | 正确参数 | 错误写法 |
|------|---------|---------|
| object push | --apiName \<name\> | --objectApiName |
| field push | --objectApiName \<obj\> --fieldApiName \<field\> | --apiName |
| layout push | --objectApiName \<obj\> --layoutApiName \<layout\> --type \<t\> | — |
| scene push | --objectApiName \<obj\> --sceneApiNames \<sceneA,sceneB\> | --sceneApiName（单数） |
| layout-rule push | --objectApiName \<obj\> --layoutRuleApiName \<rule\> | --ruleApiName |
| validate-rule push | --objectApiName \<obj\> --apiName \<rule\> | — |
| tag push | --apiNames \<nameA,nameB\> | --tagApiName（单数） |
| import-setting push | --objectApiNames \<objA,objB\> | --objectApiName（push/pull 用复数） |
| object-extension push | --objectApiName \<obj\> --apiNames \<extA,extB\> | --objectApiNames（push/pull 用单数） |
| APL push | --remark \<msg\>（必填） | 漏掉 -m |
| PWC deploy | --apiname \<name\> --type plugin | 缺少 --type |

---

## CLI 路径铁律 — PWC/APL/Layout 文件必须由 CLI 命令创建

> **在任何情况下，禁止手动创建 PWC、APL、Layout 文件。必须通过 `sharedev` CLI 的 `create` 命令创建。**

| 资源类型 | CLI 创建命令 | CLI 自动落盘路径 | 禁止的手动路径 |
|---------|-------------|----------------|--------------|
| PWC 插件 | `sharedev pwc create --type plugin --apiname <Name>__c --client web --plugin-type detail_plugin` | `pwc/plugins/<Name>__c/source/index.js` | `pwc/<Obj>__c/<scene>/<type>/<Name>.js` |
| APL 函数 | `sharedev apl create --apiname <Name>__c --type function --namespace <ns> --return-type <rt> --bind <Obj>` | `package/fx/custom/apl/script/<Name>__c.function.groovy` | `apl/<Obj>__c/<ns>/<Name>.groovy` |
| 对象 Layout | `sharedev object-dev layout create --apiName <name> --data "<json>"` | `tenant-config/objects/<Obj>/layouts/<name>/layout-meta.xml` | — |
| 场景 Scene | `sharedev object-dev scene create --objectApiName <Obj> --data '<json>'` | `tenant-config/objects/<Obj>/scenes/<SceneApiName>.scene-meta.xml` | — |
| 验证规则 | `sharedev object-dev validate-rule create --apiName <name> --data "<json>"` | `tenant-config/objects/<Obj>/validation-rules/<name>.validation-rule-meta.xml` | — |

> **`<Name>` 语义化命名要求（PWC/APL 通用）**：apiName 中的 `<Name>` 必须使用体现业务语义的语义英文缩写（PascalCase），如 `QueryDuplicateAccountByTelV2__c`、`ErpAuthSap__c`；禁止 `Test1__c`、`NewFunc__c` 等无语义占位名。class 类型强制 PascalCase；namespace 可能追加命名约束，以 create 报错为准修正。

---

## PWC 代码约束（6 条铁律）

| # | 约束 | 正确做法 |
|---|------|---------|
| 1 | 禁止全局选择器选取宿主 DOM | 禁止 `document.querySelector('[data-field-name=...]')` / `document.getElementsByClassName(...)` 等直接操作平台页面 DOM；detail_plugin 通过 `context.dataGetter` 获取数据，DOM 注入仅限通过平台提供的钩子注入 slot |
| 2 | 钩子参数签名必须对照平台文档 | `before` 钩子：`(context, plugin)` → 通过 `context.dataGetter/dataUpdater`；`after` 钩子签名因钩子而异，必须查阅当前钩子的平台文档确认参数表，不得凭其他钩子的签名推断 |
| 3 | 禁止依赖平台内部 DOM 属性 | `data-field-name`、`class` 名等均为平台内部实现，无文档保证，版本升级随时可能变化。字段定位必须通过 label 文本匹配或 layout 描述中的字段 key |
| 4 | `.sharedev-meta.json` 必须含 `type` 字段 | 插件为 `"type": "plugin"`，组件为 `"type": "component"`；CLI create 后立即检查，缺失则补齐 |
| 5 | 注入的 DOM 元素必须有去重检查 | 同一页面多次触发钩子时（如详情页刷新），注入前检查目标元素是否已存在，避免重复创建 |
| 6 | 颜色/样式值使用具体十六进制 | 不使用 `'green'`/`'yellow'` 等语义颜色名，改用 `#28a745`/`#f0ad4e`/`#d9534f` 确保跨浏览器一致 |

---

## PWC 审查强化条款

> 🔴 **PWC 审查禁止"表格填空"式勾选。** `uidev-cr` 执行时，必须打开源代码文件逐行对照 `<spec-dir>/skills/sharedev-pwc-review-code/references/checklist-web.md` 的每条检查项（对应端清单缺失即上报，不得凭经验补），**每完成一条检查即引用对应代码行号作为证据**，而非仅凭记忆勾选。

执行流程：
1. 读取 `<spec-dir>/skills/sharedev-pwc-review-code/references/checklist-web.md` 全部条目（`checklist-mobile.md` 在本 kit 中为 0 字节，无条目可读时按「文档未覆盖」上报）
2. 打开 `source/index.js`，逐行阅读
3. 对每条 checklist 条目：在代码中找到对应行 → 标记结果（✅/❌）→ 如 ❌ 则标注行号和原因
4. 审查结论中必须包含「逐条验证记录」表，不得仅有摘要

---

## 对象配置参考来源隔离（铁律）

> 🔴 **自定义对象的配置参考只能从自定义对象来，不得从预置（非自定义）对象参考。**

| # | 规则 | 说明 |
|---|------|------|
| 1 | **从同来源类型参考** | 生成自定义对象的配置时，只允许参考其他自定义对象（`define_type: custom` / `__c` 后缀）的对应配置作为结构模板和值枚举；禁止参考预置对象（`define_type: package`，无 `__c` 后缀）的配置 |
| 2 | **字段结构隔离** | 预置对象的字段可能有 `is_need_convert`、`last_modified_by`、`last_modified_time` 等系统字段或不适用于自定义对象的属性值。生成自定义对象的 `field-meta.xml` 时不得复制预置对象字段中的这些属性 |
| 3 | **属性值校验** | 从自定义对象字段中参考到的属性值（如 `action_on_target_delete`、`target_related_list_name`、`option_type` 等），必须通过 `sharedev-field` skill 的 spec 文档或 `sharedev-object` 的 specs 文档确认其合法性后再写入 |
| 4 | **布局结构隔离** | 预置对象的 detail/edit 布局可能包含 `top_info`（摘要信息组件）、`operation_log` 等预置组件的引用方式与自定义对象不同。生成自定义对象布局时，只参考其他自定义对象的布局结构 |
| 5 | **自定义按钮区分** | 预置对象的按钮使用 `button-meta.xml` 的 `<ObjectButton>` 根标签，自定义按钮同样使用 `<ObjectButton>`；但按钮的 `action_type`、`post_actions` 等字段的可选值范围可能不同。生成时只参考其他自定义按钮的配置 |
| 6 | **验证规则／布局规则／场景隔离** | 这三类配置的 `fieldSrc` 对象类型、`fieldName`、`operator` 等引用的字段来源必须与被配置对象同类型（自定义对自定义），禁止跨类型参考 |
| 7 | **不可替代元数据查询** | 即使本地已有预置对象的配置目录，也不能以其作为自定义对象配置的参考源。字段类型、引用对象 API Name、选项集引用等必须通过 CLI 查询（`object-dev object pull`、`object-dev field list` 等）获取最新元数据 |

**典型错误场景：**
- ❌ 参考 `ContactObj` 的 `account_id` 字段的 `action_on_target_delete: "cascade_delete"` 写到自定义对象的 lookup 字段 → 自定义对象可能不支持 `cascade_delete` 或不接受特定值
- ❌ 参考 `AccountObj` 的 layout 中 `top_info` 组件的结构写到自定义对象的 layout → 自定义对象可能没有 `top_info` 组件
- ❌ 参考 `AccountObj` 的按钮 `Edit_button_default` 的结构写自定义按钮 → 预置按钮的 `action_type` 值在自定义按钮上可能无效

---

---

