# 部署顺序编排

> 此文档包含完整的部署步骤和命令。部署阶段由编排器（主代理）直接执行。**子代理禁止包含任何 push/deploy 命令。**

---

## ⚠️ 强制前置步骤：切换到 `<enterpriseRoot>` 目录

**在执行任何部署命令之前，agent 必须先 `cd` 进入 `<enterpriseRoot>` 目录（即 `<workspaceRoot>/<enterpriseEAName>`）。**

```
cd <enterpriseRoot>
```

**原因：**
- `sharedev apl push`、`sharedev apl compile`、`sharedev apl create` 依赖 `<enterpriseRoot>/.git` 仓库和 `<enterpriseRoot>/package/` 目录
- `sharedev pwc deploy`、`sharedev pwc create` 依赖 `<enterpriseRoot>/.sharedev/settings.json` 和 `<enterpriseRoot>/pwc/` 目录
- `sharedev object-dev * push` 依赖 `<enterpriseRoot>/tenant-config/` 符号链接
- 从 `<workspaceRoot>` 执行这些命令会因找不到 git 仓库、源文件而失败

**禁止从 `<workspaceRoot>` 直接执行 sharedev CLI 命令。所有命令的 `cwd` 必须设置为 `<enterpriseRoot>`。**

---

## 🚫 强制确认硬停止

> **在执行任一部署命令之前，必须硬停止并等待用户明确授权（"确认发布"/"确认"/"推送"）。不得自动执行任何 push/deploy 命令。此规则适用于 Template A/B/C/D/E/H/I/J/K/M/N 所有模板，为最高优先级硬停止点。Template L（只读运维）默认不进入部署确认；若用户要求写操作，写动作仍受本硬停止约束。**

**硬停止前必须输出：**
1. 列出所有待推送/部署项目的完整清单（文件路径 + 对应命令 + 部署顺序）
2. 明确提示："以上项目将按顺序部署，是否确认？请输入'确认发布'/'确认'/'推送'继续。"

---

## 强制部署顺序

```
Object → Option Set → Field → Layout → Scene → Layout Rule → Validation Rule → Duplicate Rule → Mapping Rule → Global Variable → Currency → Tag → Import Setting → Button → APL → Object Extension → PWC → Print Template → Email Template
```

**不可更改此顺序。** 每一步成功后才执行下一步。未涉及通用选项集时跳过 Option Set；字段配置存在 `option_type=general` 时，必须先部署对应 `option_api_name`。未涉及租户场景/列表视图时跳过 Scene；涉及时必须在 Field/Layout 后、Layout Rule 前部署。Global Variable 独立于对象字段体系，在 Mapping Rule 后、Button 前部署；若字段公式引用全局变量，须在 Field 后配置。未涉及全局变量时跳过 Global Variable。Currency 独立于对象字段体系，在 Global Variable 后、Button 前部署；未涉及币种汇率时跳过 Currency。Tag 独立于对象字段体系，在 Currency 后、Button 前部署；其 describe_api_names 引用的对象须已存在；未涉及标签时跳过 Tag。Import Setting（对象导入规则）依赖对象与字段已存在，在 Tag 后、Button 前部署；本地文件只能来自 `import-setting pull`（无 create），推送的聚合必须七段完整；涉及前验证/预处理函数块时，须等 APL 已部署后执行（延后到步骤 9 之后）；未涉及导入配置时跳过 Import Setting。Object Extension（对象业务扩展）绑定已部署 APL 函数，在 APL 后、PWC 前部署；编排阶段仅允许"已有配置 pull→update"分支（其绑定函数必然已部署），新建分支须等 APL 已部署且 function_api_name 来自带 `--bind` + `--space` 的 apl list 实测；未涉及扩展页签时跳过 Object Extension。Print/Email Template（打印/邮件模板）独立于对象字段体系（仅绑定 `objDescApiName` 对应对象需已存在），在 PWC 后部署；本地 XML 状态机（pull/create 本地 → push 推送，push 后 post-pull 对账）；未涉及模板时跳过。

**Template H/I/J/K/M/N 为独立配置链，不插入上述 CRM 对象顺序。Template L 为独立只读运维链，默认不部署。** Flow Definition 同理独立部署。Template J（ERP-DSS）内部顺序为：阶段0 选定 dcId → 阶段1 本地 YAML → **部署授权（对象导入）** → 阶段2 import → **部署授权（APL compile/push/bind）** → 阶段3 → 阶段4 验证。对象导入与 APL push 可分闸授权；编排器停在部署确认，授权后才进入技能内部 compile/push/bind。Template K（云星空集成流）内部顺序为：Excel 解析 → 实时元数据预检 → **部署授权（`--execute`）** → 确认页补齐 → 回读验收。预检与 `--execute`、已启用流更新、字段刷新可分闸授权；编排器停在部署确认，授权前不得传 `--execute`。Template L（ERP Sync Data 运维）内部顺序为：意图分流 → 只读证据链（咨询知识库 / 数据 ID 优先 / traceId 直接日志 / 名称收敛 `ployDetailId`）→ 结论门槛。默认不进入部署确认；写操作必须另单列并获授权。Template M（主导航）内部顺序为：schema → list 查重/候选 → 范围解析 → create/pull 本地 XML → 读回校验 → **部署授权（push）** → 回读复核。查询与 push 可分闸授权；只查询不进入部署确认。Template N（角色管理）内部顺序为：preflight → prepare（生成快照）→ edit → review（重算 hash 防 stale）→ **部署授权（apply）**→ refresh（写后复查，管理角色 2s×3）。只读查询直通、不生成快照、不进入部署确认；**“新建角色”不在本链范围**。

**设计器更新模式：** 更新已有字段，或要把未上墙的多余字段（即使只有 2 个）推到设计器时，在 **Field 步骤**对已有 detail/edit 执行一次 `sharedev object-dev layout push --objectApiName <Obj> --layoutApiName <Layout> --type detail`（底层 `update-designer-layout`，详见步骤 3「设计器更新模式」）。这次 `layout push` 属于 Field 步骤，不要提前到 Object 步骤，也不要用 `object push` 代替。强制顺序仍是 Object → Option Set → Field；字段引用通用选项集时必须先完成步骤 2。命令成功后不要再逐字段 `field push`，同一条 detail/edit 也不要在步骤 4 重复推。

---

## 步骤 1: Object 部署

新建对象与默认布局是同一次 `object push`：`createDescribe` 同时提交 `json_data`、`json_layout`（`include_layout=true`）；`json_list_layout` 为可选，缺省传 null。缺少默认 detail 不得只创建对象。主对象先创建，从对象随后各自携带自己的默认 detail 创建（list 按需）；需要引用从对象的主布局在依赖就绪后更新。回读默认 detail 和本次明确提交的可选 list 后才进入后续步骤，不要再把已随对象创建的默认布局当作新布局重复部署。

```
Pre-check:
  □ 对象目录存在于 <enterpriseRoot>/tenant-config/objects/<Obj>/
  □ object-meta.xml 存在且 status 正确（新建=new，修改=modified）
  □ 命名符合规范（自定义对象 __c 后缀，标准对象不可改 API Name）
  □ 每个新建自定义对象（含从对象）：name/owner 字段 + 恰好一份默认 detail 布局已同步产出；list 为可选，is_default=true 且对象归属一致

执行: cd <enterpriseRoot> && sharedev object-dev object push --apiName <Obj>

错误处理:
  - "API Name conflict" → 检查命名规范，确认不与已有对象冲突
  - "file not found" → 检查 <enterpriseRoot>/tenant-config 符号链接
```

---

## 步骤 2: Option Set 部署

```
Pre-check:
  □ 选项集文件存在于 <enterpriseRoot>/tenant-config/option-sets/<OptionSet>.option-set-meta.xml
  □ api_name 符合 option_<id>__c 格式
  □ 新建时 api_name 不与远端/本地已有选项集冲突
  □ 修改时既有 option value 全部保留，未删除或改名
  □ 若后续字段设置 option_type=general，option_api_name 与本步骤部署的 api_name 一致
  □ 选项集不是为平台系统字段（origin_source/lock_status/life_status 等）服务——这类平台已内置，勿自定义（见 sharedev-option-set HARD-GATE）

执行: cd <enterpriseRoot> && sharedev object-dev option-set push --apiNames <OptionSet>

错误处理:
  - "Invalid option-set content" → 大概率是撞了平台系统保留名（origin_source/lock_status/life_status 等系统字段对应的内置选项集）。不要反复重试或改 content：删掉该自定义选项集，改用平台内置选项/字段内联选项，引用字段无需再挂通用选项集
```

---

## 步骤 3: Field 部署

```
Pre-check:
  □ 目标对象已成功部署
  □ field-meta.xml 存在于 <enterpriseRoot>/tenant-config/objects/<Obj>/fields/
  □ 字段 API Name 不与已有字段冲突
  □ 命名符合 field_<语义英文缩写>__c 格式
  □ status 正确（新建=new，修改=modified）
  □ 若为 formula 字段或表达式默认值：formula-generation.md 已校验
  □ 若 option_type=general：option_api_name 对应通用选项集已按步骤 2 部署

执行: cd <enterpriseRoot> && sharedev object-dev field push --objectApiName <Obj> --fieldApiName <Field>
```

仅当「只改 1 个已上墙字段、没有未上墙多余字段、也不改布局」时使用上面的 `field push`。

### 设计器更新模式（更新字段 / 多余字段，即使只有 2 个）

`field push` 一次只打单字段接口，且 `layout_list` 固定为 `[]`，未上墙的多余字段进不了设计器未使用字段。`object push` 的 update 分支 `include_layout=false`，同样不会更新设计器。更新已有字段，或要把未上墙的多余字段（即使只有 2 个）一并落到设计器时，在 **Field 步骤**对已有 detail（或本次目标 edit）执行一次：

```
执行: cd <enterpriseRoot> && sharedev object-dev layout push --objectApiName <Obj> --layoutApiName <Layout> --type detail
```

公开 CLI 入口是 `layout push`。detail/edit 底层走操作中心 `object-dev / layout / update-designer-layout`（本地布局 `status=new` 时为 `create-designer-layout`），一次提交 `layoutData` + `describeData.fields` 全量字段（含未写入 `form_fields` 的多余字段）。不要编造 `sharedev object-dev layout update-designer` 子命令，也不要用 `object push` 代替这条设计器保存。

这次命令虽然和步骤 4 相同，但执行时机在 Field 步骤：步骤 1 只处理对象本身是否需要新建/更新；不要为了带字段而把这次 `layout push` 提前到 Option Set 之前。

设计器更新约束：

- 仅用于对象已在线上存在、且本地已有 detail/edit 布局的场景；新建对象本就通过步骤 1 的 `object push`（createDescribe）携带全部字段，无需再为同批字段走 Field 步骤
- 字段存在 `option_type=general` 时，对应通用选项集必须先完成步骤 2，再执行本次 `layout push`
- `list` / `list_layout` 走 `update-view-layout`，不带完整描述字段，不能当字段落库口
- 布局 XML 只引用字段，不要在 `layoutData` 里给字段写 `status: "new"` 来隐式建字段；新字段定义必须先由 `sharedev-field` 写成 `field-meta.xml`，再由 CLI 组装进 `describeData.fields`
- 推送前遵循 `../../sharedev-layout/references/field-identity.md`：远端过滤 deleted；本地过期字段不能隐式重建，字段身份以目标企业为准。
- 一次提交：单个字段非法可能导致整单失败。失败时根据 message 修正后整体重推；无法定位时再降级为逐字段 `field push` 隔离问题字段（降级后多余字段仍要补一次设计器推送）
- 成功后不要再逐字段 `field push`，同一条 detail/edit 也不要在步骤 4 重复推。若还要发布 list / list_layout，再走步骤 4

保留逐字段 `field push` 的场景：

- 只改 1 个已上墙字段，没有未上墙多余字段，也不改布局
- 字段引用的通用选项集尚未部署、且不便提前部署
- 需要逐字段确认生效状态、隔离失败影响面；隔离完成后若仍有多余字段，补一次设计器推送

---

## 步骤 4: Layout 部署

流程布局按目标 API Name 执行 `sharedev object-dev layout push --objectApiName <Obj> --layoutApiName <Layout> --type detail --namespace flow`，并用同一 scope 执行 `layout pull` 回读。主布局通过 `flow_layout_api_name` 引用从布局时，先推从布局并回读，再推主布局。流程布局不走编辑页开关或角色分配，依赖它的布局规则在步骤 6 处理。

普通页面布局命令如下。

```
Pre-check:
  □ <enterpriseRoot>/tenant-config/ 符号链接存在且可访问
  □ layout 文件存在于 <enterpriseRoot>/tenant-config/objects/<Obj>/layouts/

执行: cd <enterpriseRoot> && sharedev object-dev layout push --objectApiName <Obj> --layoutApiName <Layout> --type <edit|detail>

若步骤 3 已对同一条 detail/edit 做过设计器推送，跳过该布局，只推尚未发布的 list / list_layout（或另一条未推过的 edit/detail）。

错误处理:
  - "action entity not found" → 重试（服务端 API 暂时不可用）
  - "file not found" → 检查 <enterpriseRoot>/tenant-config 符号链接
  - "Internal Server Error" / 500 → 先只读 `layout list` 核验目标状态并保留 trace；不强制 pull 覆盖本地修改。相同输入稳定复现或字段身份冲突时停止重试，不视为瞬时错误。
  - "默认布局不存在" → 核验实际参与的从对象 `edit-status`、对应 edit/detail 布局及分配；不能只检查主对象，也不能用 detail 替代启用状态下需要的 edit。
```

推送 `edit` 类型布局成功后，CLI 自动检查新建编辑页开关，已开启则报告 `already-enabled`，未开启则尝试开启，成功后报告 `enabled`。未开启且没有默认 edit 布局时，布局已保存，开关开启失败，CLI 会给出提示。编排器按 CLI 输出分别汇报布局推送与开关结果，不另调会复制布局的 `sharedev object-dev layout enable-edit`（`EnableEditLayout`）。

---

## 步骤 5: Scene 部署

```
Pre-check:
  □ 目标对象已成功部署
  □ scenes 目录存在于 <enterpriseRoot>/tenant-config/objects/<Obj>/scenes/
  □ scene-meta.xml 存在且 API Name 以 __c 结尾
  □ head_field 与 field_list 字段完全一致，顺序一致
  □ wheres 条件组数量 ≤ 3
  □ content JSON 不含 id、tenant_id、created_by、create_time 等运行时字段
  □ 部署前已使用 sharedev object-dev scene create/update 标准化 XML
  □ content JSON 包含 describe_api_name 与 scene 包装字段
  □ ranges 非空；全公司范围可使用 group: ["999999"]

标准化: cd <enterpriseRoot> && sharedev object-dev scene create --objectApiName <Obj> --data '<json>'
或更新: cd <enterpriseRoot> && sharedev object-dev scene update --objectApiName <Obj> --data '<json>'
执行: cd <enterpriseRoot> && sharedev object-dev scene push --objectApiName <Obj> --sceneApiNames <SceneA,SceneB>

错误处理:
  - "Invalid data for scene: Missing required field: describe_api_name" → data 顶层补充 describe_api_name
  - "Invalid data for scene: Missing required field: scene" → data 顶层补充 scene 包装对象
  - "使用范围不能为空" → ranges 至少填入有效 group/member/role，默认全公司用 group: ["999999"]
  - push 成功后 post-pull 报 "Internal Server Error" / 500 → 多为落库后拉取的瞬时错误，场景通常**已推送成功**。用 `scene` 列表/远端核验存在即可，不必因 post-pull 报错而重推
```

---

## 步骤 6: Layout Rule 部署

```
Pre-check:
  □ 目标布局已成功部署
  □ 规则文件存在于 <enterpriseRoot>/tenant-config/objects/<Obj>/layout-rules/
  □ 规则引用字段均存在于布局中
  □ 规则总数 ≤10
  □ 字段控制：主字段未被占用且不成环
  □ 页面控制：同布局同页面类型无冲突

执行: cd <enterpriseRoot> && sharedev object-dev layout-rule push --objectApiName <Obj> --ruleApiName <Rule>
```

---

## 步骤 7: Validation Rule 部署

```
Pre-check:
  □ 目标对象的字段已成功部署
  □ 规则文件存在于 <enterpriseRoot>/tenant-config/objects/<Obj>/validate-rules/<Rule>.validate-rule-meta.xml（根标签 <ObjectValidateRule>）
  □ condition 表达式引用字段均存在且返回值类型为布尔（不含误用键 expression/error_message/block）
  □ scene 为非空 JSON 字符串数组，元素仅限 "create" / "update"（如 ["create","update"]，严禁 "create,edit" 或 "edit"）
  □ enable_blocking / default_to_zero / is_active 均为布尔值
  □ 首次创建需通过 validate-rule create --apiName <Rule> --data '<json>' 生成标准格式；更新已有规则先 validate-rule pull 保留 _id 等运行时字段
  □ 🔴 XML content JSON 中 api_name 字段以 __c 结尾且与文件名一致

执行: cd <enterpriseRoot> && sharedev object-dev validate-rule push --objectApiName <Obj> --apiName <Rule>

错误处理:
  - "Invalid validate-rule content" → 使用 validate-rule create 命令重新生成标准格式后再 push
  - "ACTION_CONFIRMATION_REQUIRED" → 使用 PTY 终端 (tty=true) 执行 push
```

---

## 步骤 7.1: Duplicate Rule 部署

```
Pre-check:
  □ 目标对象与查重条件引用的字段已存在（Object、Field 步骤）
  □ 已加载 sharedev-duplicate-rule，按其流程准备并读回 duplicate-rules/<R>.duplicate-rule-meta.xml
  □ 规则为 NEW 或 TOOL，已核对对象和规则 API Name，并获得部署授权

执行: cd <enterpriseRoot> && sharedev object-dev duplicate-rule push --objectApiName <Obj> --ruleApiNames <R>

验证: 检查 push 的业务结果与 CLI 自动回拉的完整规则，核对 type、enable、规则条件及 XML status=unchanged。
```

未涉及查重规则时跳过本步骤。收到 `CLEAN`（数据清洗规则）需求时说明不支持并停止。删除、独立优先级调整、对象级多规则开关不在命令范围。

---

## 步骤 7a: Mapping Rule 部署

```
Pre-check:
  □ 源对象与目标对象已成功部署（Object 步骤）
  □ 映射涉及的字段已在两侧对象中存在（Field 步骤）
  □ 🔴 文件路径为 <enterpriseRoot>/tenant-config/object-mappings/<ruleApiName>.object-mapping-meta.xml
  □ 🔴 XML 根元素为 <ObjectMapping>（不是 <ObjectMappingRule>）
  □ ruleList 含主规则（md_type=0）和可选的明细规则（md_type=1）
  □ button 的 button_type="convert"；describe_api_name=源主对象
  □ field_mapping 中字段类型均为支持映射的类型（无引用/计算/统计/自增/签名/签到）
  □ 单选/多选/record_type 字段如选项不一致已配 option_mapping
  □ rule_api_name 格式为 map_<id>__c 且不冲突
  □ 不含系统字段（_id/tenant_id/create_time 等）

执行: cd <enterpriseRoot> && sharedev object-dev object-mapping push --ruleApiNames <Rule>

push 后确认: cd <enterpriseRoot> && sharedev object-dev object-mapping pull --force --yes
检查返回数据的 rule._id 和 button._id 已被平台填充

错误处理:
  - "Invalid object-mapping content" → 检查文件路径是否为 object-mappings/ 和根元素 <ObjectMapping>
  - "id不能为空" → 先 pull 获取服务端已有记录，或确认 push 参数正确
```

## 步骤 7b: Global Variable 部署

```
Pre-check:
  □ 全局变量文件存在于 <enterpriseRoot>/tenant-config/global-variables/<api_name>.global-variable-meta.xml
  □ api_name 符合 var_<id>__g 格式（后缀 __g 而非 __c）
  □ api_name 不与已有变量冲突，且不占用系统预置的 4 个保留 api_name（currentTime__g / currentDate__g / currentDateTime__g / tenantName__g）
  □ define_type 固定为 custom
  □ type 为七种合法值之一（text / long_text / number / currency / date / time / date_time）
  □ value 已填写且与 type 语义一致
  □ content JSON 中不含 _id、tenant_id、create_time 等服务端托管字段
  □ 修改场景：仅允许改 label / value / remarks，禁止改 api_name 和 type；目标变量 define_type 不是 system

执行: cd <enterpriseRoot> && sharedev object-dev global-variable push --apiNames <var_1,var_2>

push 后确认: cd <enterpriseRoot> && sharedev object-dev global-variable pull
检查 pull 结果中变量数量与推送一致且 status=unchanged

错误处理:
  - "api_name conflict" → 检查命名是否符合 var_<id>__g 格式，不与系统预置冲突
  - "Invalid content" → 检查 content JSON 是否误写的服务端托管字段
```

## 步骤 7c: Currency 部署

```
Pre-check:
  □ 币种配置文件存在于 <enterpriseRoot>/tenant-config/currencies/currency.currency-meta.xml，或当前 CLI 识别的 <enterpriseRoot>/tenant-config/multi-currency/<currencyCode>.multi-currency-meta.xml
  □ 已读取现有币种状态，新增 currencyCode 不与已有币种重复
  □ currencyCode/currencyLabel 来自 sharedev-currency 的固定币种列表且配对一致
  □ 有且仅有一个本位币 isFunctional=true，且本位币 exchangeRate 为 "1.000000"
  □ exchangeRate 为 6 位小数字符串，方向为原币→本位币
  □ content JSON 中不含 exchangeRateVersion、id、tenantId、createTime 等服务端托管字段
  □ 多币种开启动作已在系统界面完成；本步骤只负责配置币种与汇率

执行: cd <enterpriseRoot> && sharedev object-dev multi-currency push --currencyCodes <CNY,USD>

push 后确认: cd <enterpriseRoot> && sharedev object-dev multi-currency pull --force --yes
检查 pull 结果中币种数量与推送一致且 status=unchanged

错误处理:
  - "Multi-currency is not enabled" → 先确认系统界面是否已开启多币种，并核对 CLI 当前连接企业；若服务端 currency-list 可查但 push 状态误判，保留原始错误并上报用户
  - "Invalid multi-currency content" → 检查文件路径、根元素、currencyCode 与文件名是否一致、content JSON 是否包含非法字段
```

## 步骤 7d: Tag 部署

```
Pre-check:
  □ 标签文件存在于 <enterpriseRoot>/tenant-config/tags/<group_api_name>.tag-meta.xml
  □ 分组/标签 api_name 符合 ^[A-Za-z]([A-Za-z0-9]|_(?!_))+(__c)$（后缀 __c；tag_api_name 只增不删改，历史数据主键）
  □ tag_define_type 为 custom 或 system；创建后不可切换；system 分组不可本地新建，只能 pull 后继承
  □ custom 分组禁写 is_mutex、ranges（服务端强制清空）
  □ is_applied_to_all=true ⇔ describe_api_names=[]；指定对象时 describe_api_names 引用的对象须已存在
  □ content JSON 中服务端托管字段（id/tag_group_id/create_time/last_modified_time/create_user 等 post-pull 带回字段）原样保留，不手工增删

执行: cd <enterpriseRoot> && sharedev object-dev tag push --apiNames <T1,T2>

push 后确认: push 成功后 CLI 自动 post-pull 对账
检查输出中分组与标签 status=unchanged；如需复核可执行 cd <enterpriseRoot> && sharedev object-dev tag pull

错误处理:
  - "api_name invalid/conflict" → 检查命名正则与分组内唯一性；tag_api_name 不可删除或重命名
  - "Invalid content" → 检查 custom 分组是否误写 is_mutex/ranges、is_applied_to_all 与 describe_api_names 是否互斥一致
  - "tag group not found" → 先 tag pull 确认服务端分组存在；新建分组走 create 后再 push
```

## 步骤 7e: Import Setting 部署

```
Pre-check:
  □ 目标对象已存在（object pull found=1）；导入设置文件只能来自 import-setting pull，禁止手写新建或虚构 create 命令
  □ 文件存在于 <enterpriseRoot>/tenant-config/objects/<Obj>/import-settings/<Obj>.import-setting-meta.xml；XML 根为 <ObjectImportSetting>
  □ content JSON 含完整七段（insert/insertPreProcessing/insertImport/update/updatePreProcessing/updateImport/importReferenceMapping）；未改段与 pull 结果一致，无稀疏覆盖
  □ updateImport 不含 trigger_approval_flow/open_approval_flow/import_method/enable_fuzzy_duplicate_switch/fuzzy_duplicate_strategy 五字段（更新导入无审批流/模糊查重）
  □ 函数块（insert/insertPreProcessing/update/updatePreProcessing）function_api_name 来自 apl list --bind <Obj> --space import，非手填；涉函数块但 APL 未部署时，本步骤延后到步骤 9（APL）之后执行
  □ 唯一性识别行仅引用 object_reference/object_reference_many 字段（本对象主属性 name 行除外），specifiedUniqueFieldApiName 来自目标对象 _id 或 is_unique=true 字段
  □ pull 带回的未知字段与服务端兼容字段原样保留；不写 ei（运行时注入）

执行: cd <enterpriseRoot> && sharedev object-dev import-setting push --objectApiNames <Obj1,Obj2>

push 后确认: cd <enterpriseRoot> && sharedev object-dev import-setting pull --objectApiNames <Obj>
检查 XML status=unchanged；注意服务端可能对 enable_fuzzy_duplicate_switch 等字段做业务归一化，以回拉值为准并向用户说明差异

错误处理:
  - "object not found" → 先确认对象已部署（步骤 1），再重试
  - "Invalid content" → 检查七段完整性、updateImport 五禁字段、未知字段是否被删减
  - 函数相关报错 → 确认 APL 已在 import 命名空间部署，且 function_api_name 取自 apl list 实际返回
```

## 步骤 8: Button 部署

```
Pre-check:
  □ 按钮文件存在于 <enterpriseRoot>/tenant-config/objects/<Obj>/buttons/
  □ button_type 正确（映射按钮为 "convert"，普通按钮为 "default" 等）
  □ describe_api_name 指向正确的对象

执行: cd <enterpriseRoot> && sharedev object-dev button push --objectApiName <Obj> --buttonApiName <Btn>
```

**Button 细则：** 按钮依赖对象已存在及其字段清单，推荐放在 Layout 推送之后、APL 之前。新建按钮用 `status=new` 直接 push；更新按钮**必须先 `button pull`** 获取服务端 `_id`，再把 `<status>` 改为 `modified` 并保留 `_id` 后 push。XML 根标签必须为 `<ObjectButton>`（非 `<ObjectCustomButton>`），content 为扁平 JSON（非 `button:{}` 嵌套），后动作字段名为 `actions`（非 `post_actions`）。`button create` 可生成标准骨架。


---

## 步骤 9: APL 部署

```
Pre-check:
  □ compile 通过
  □ analyze 通过（0 violations）
  □ 代码约束全部满足（无 for/range/owner/AND 问题）

执行: cd <enterpriseRoot> && sharedev apl push <ApiName>
```

---

## 步骤 9b: Object Extension 部署

```
Pre-check:
  □ 目标对象已存在（object pull found=1）；先 object-extension pull 对同对象查重：已有配置仅 pull→update 后推送，不重复 create
  □ 唯一性 = ref_object_api_name + api_name；同一对象同一 module_name 最多一条
  □ 新建配置：function_api_name 必须来自带 --bind + --space 的 apl list 实测（先 --bind <Obj> --space <ns>，为空再查 --bind NONE --space <ns>），禁止手填；APL 未部署时本步骤整体延后到步骤 9 之后
  □ 注意部分 namespace 约束严格：如 object_controller_plugin 仅接受 class 类型函数且强制 --bind NONE（不允许对象绑定），候选函数只可能出现在 NONE 层；class API Name 须 PascalCase
  □ --data 为完整配置对象本身（禁 {config:...} 包装）；plugin_provider/module_name/methods/function_api_name/name 必填非空；List 等模块不填 module_type；i18n_info 为数组结构且覆盖 16 语言
  □ 新建禁复制 id/tenantId/version/createBy/createTime/lastModifiedBy/lastModifiedTime/objectDescribeApiName/sys_modified_time 等服务端托管字段

执行: cd <enterpriseRoot> && sharedev object-dev object-extension push --objectApiName <Obj> --apiNames <Ext1,Ext2>

push 后确认: cd <enterpriseRoot> && sharedev object-dev object-extension pull --objectApiName <Obj>
检查 status=unchanged；业务字段应原样回传，服务端仅注入托管字段与 i18n_info__o（无业务归一化），以回拉值为准
```

---

## 步骤 10: PWC 部署

```
Pre-check:
  □ JS 文件在 <enterpriseRoot>/pwc/plugins/<Name>/source/ 子目录
  □ 插件已在服务端创建（pwc create 先执行）
  □ <enterpriseRoot>/.sharedev/settings.json 存在

执行: cd <enterpriseRoot> && sharedev pwc deploy <PluginName>

验证: 输出 files=N, source=N，source 数量 = 实际 JS 文件数
```

---

***

## 部署后验证 Checklist

推送完成后逐项确认：

- [ ] `sharedev object-dev object pull --apiName <Obj>` 验证对象 `status=unchanged`
- [ ] `sharedev object-dev layout list --objectApiName <Obj>` 确认 layouts 数量一致
- [ ] 若推送 edit 布局：按 CLI 输出核对开关已开启、原已开启或开启失败，分别记录布局和开关结果
- [ ] 若推送 duplicate-rule：核对自动回拉的规则条件、`enable` 与 XML `status=unchanged`
- [ ] 若推送 mapping-rule：`sharedev object-dev object-mapping pull --force --yes` 确认 `_id` 已填充
- [ ] 若推送 global-variable：`sharedev object-dev global-variable pull` 确认变量列表一致
- [ ] 若推送 tag：确认 tag push 自动 post-pull 输出分组/标签 `status=unchanged`（必要时 `sharedev object-dev tag pull` 复核）
- [ ] 若推送 import-setting：`sharedev object-dev import-setting pull --objectApiNames <Obj>` 确认 `status=unchanged` 且七段值与推送一致（enable_fuzzy_duplicate_switch 等字段可能被服务端归一化）
- [ ] 若推送 object-extension：`sharedev object-dev object-extension pull --objectApiName <Obj>` 确认 `status=unchanged` 且业务字段与推送一致（服务端仅注入托管字段与 i18n_info__o，无业务归一化）
- [ ] 若推送 APL：`sharedev apl list | grep <ApiName>` 确认函数存在且版本递增
- [ ] 若推送 PWC：`sharedev pwc deploy` 输出中 `source=N` 与实际 JS 文件数一致
- [ ] 所有 post-pull 文件 `status=unchanged`

---

## 仅配置类部署（Template C）

当仅涉及 object/option-set/field/layout/scene/layout-rule/validation-rule/duplicate-rule/mapping-rule/global-variable/currency/tag/import-setting/object-extension/template-print/template-email 时：
- L2+ 配置：必须先产出 prd.md + plan.md，写入 deliverables 目录
- L1 配置：可跳过文档阶段，直接执行配置操作
- 仅执行步骤 1-7e、11、12 中涉及的部分；object-extension 仅限"已有配置 pull→update"后的 push（归入配置推送确认批次，其绑定函数已随源链部署）
- 跳过步骤 9 和 10（APL/PWC 部署）；object-extension 新建分支须绑定 APL 函数，必须改走含 APL 部署的链（Template B/E），不在仅配置类部署范围

---

***

***

## Flow Definition 部署命令与配置回填

Flow Definition 独立于上述 CRM 对象链条，可在任意时间点部署；各类型使用自己的 `--workflow` / `--rule` 参数，**不与 Object/Field 共享 push 命令**。

### 关键部署命令

| 类型 | 新建命令 | 更新命令 |
|------|---------|---------|
| 审批流 | `sharedev approval-dev deploy --updateType "create" --workflow ... --rule ... --execution ...` | `--updateType "update"`（需 detail 回写 id/ruleId） |
| BPM | `sharedev bpm-dev create-definition --name ... --entryType ... --workflow ... --extension ... --rule ...` | `update-definition`（需 detail 提取系统字段） |
| 阶段推进器 | `sharedev stage-dev deploy --name ... --entityId ... --activities ... --rule ...` | `update --sourceWorkflowId <id>` |
| 工作流 | `sharedev workflow-dev create --name ... --sourceWorkflowId ... --entityId ... --triggerTypes ... --rule ... --workflow ...` | `update --id <version-id>` |
| OneFlow | `sharedev flow-dev deploy --subType ... --sourceWorkflowId ... --name ... --activities ... --transitions ...` | `sharedev flow-dev save-as`（编辑保存）+ `deploy`（部署上线） |

### 部署前用户确认闭环（🚫 强制停止）

deploy CLI 执行前必须有用户签字环节，两种方式效果等价：

- **方式一（推荐 — flow-skill 内部拦截）**：flow-skill 自身在 deploy 前输出配置摘要并等待确认；各 flow-skill 的 HARD-GATE 已含此要求（如 `sharedev-bpm-def` 的"部署前审核确认"阶段表、`sharedev-stage-def` 的"生成 JSON / deploy 之前用表格汇总已确认项"）。
- **方式二（兜底 — 编排器拦截）**：flow-skill 未自动询问时，编排器在允许 deploy 前自行执行：① 读 `tenant-config/<flow-type>/<temp-dir>/` 下的 `workflow.json` 与 `rule.json`；② 把名称、入口对象、节点结构、处理人、触发条件、适用范围输出为 markdown 表格；③ 用 `request_user_input` 提供"确认部署"/"需要修改"；④ 确认后放行 deploy；⑤ 选择"需要修改"时询问具体改动并回到 flow-skill 修改流程。

### L5-F 混合链风险声明

L5-F 链（Object + APL/PWC + Flow）中 Flow 中途部署成功，但后续 Object/Field/APL/PWC 可能失败，且 Flow 已部署不可回滚，可能导致：

1. **字段不存在错误**：Flow 引用 `${Obj.approval_status__c}` 等字段，但该字段未推送或推送失败，运行时报错
2. **部署不一致**：部分配置上线（Flow），部分未上线（字段/布局）
3. **无回滚机制**：Flow 部署是单向操作，无法恢复到部署前状态

**缓解措施**：优先完成 Object/Field 的本地生成与推送，确认依赖字段就绪后再调度 Flow 技能；plan.md 中把 field 任务排在 flow-def 之前，而非并行。

### 配置文件回填

Flow 部署成功后获得 `sourceWorkflowId`，编排器（或对应 skill）必须：

1. 将 `tenant-config/<flow-type>/` 下的临时目录重命名为 `sourceWorkflowId`
2. 在 `workflow.json` 的 `rule` 中写入 `workflowSrcId`
3. 记录 `sourceWorkflowId` 供后续 update 使用

---

---

## 部署顺序编排（完整）

**强制顺序：** `Object → Option Set → Field → Layout → Scene → Layout Rule → Validation Rule → Duplicate Rule → Mapping Rule → Global Variable → Currency → Tag → Import Setting → Button → APL → Object Extension → PWC → Print Template → Email Template`

不可更改，未配置项可跳过。**Template H/I/J/K/M/N 为独立配置链，不插入上述 CRM 对象顺序；Template L 为独立只读运维链，默认不部署；Flow Definition 独立部署。** 关键约束（细节见本文档对应步骤）：

- 同对象多字段变更时在 **Field 步骤**用 `object push --apiName` 批量携带全部字段，勿提前到 Object 步骤；字段 `option_type=general` 时必须先完成 Option Set
- Tag 在 Currency 后、Button 前，`describe_api_names` 引用的对象须已存在；Global Variable / Currency 同段独立部署
- Import Setting 在 Tag 后、Button 前：本地文件只能来自 `import-setting pull`（无 create），推送 JSON 必须七段完整、updateImport 禁写审批流/模糊查重五字段；涉函数块延后到 APL 之后
- Object Extension 在 APL 后、PWC 前：编排阶段仅允许"已有配置 pull→update"，新建分支须 APL 已部署且函数名来自带 `--bind` + `--space` 的 apl list 实测
- Print/Email Template 在 PWC 后：本地 XML 状态机 pull/create → push → post-pull 对账；Email Template 的 `range` 必须传数组
- Button 依赖对象与字段清单，放 Layout 后、APL 前；更新按钮必须先 `button pull` 取服务端 `_id` 再改 `status=modified`（细则见「步骤 8 Button 细则」）

- Duplicate Rule 在 Validation Rule 后、Mapping Rule 前：使用 `cd <enterpriseRoot> && sharedev object-dev duplicate-rule push --objectApiName <Obj> --ruleApiNames <R>`（仅支持 `NEW`/`TOOL`，禁止 `CLEAN`）

> 📎 完整命令表见 `references/deploy-command-table.md` → 「部署命令汇总」（含每步前置检查）；各步骤 Pre-check、错误处理、push 前 package 自检脚本、部署后验证 Checklist 见本文档对应章节。

***
