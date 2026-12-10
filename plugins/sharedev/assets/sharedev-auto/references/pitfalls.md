# 常见坑速查

> 按场景分组的「错误做法 → 正确做法」速查表。

## 常见坑速查

| 场景 | 陷阱 | 正确做法 |
|------|------|---------|
| Object 创建 | 不读已有配置直接生成 | 先读 `tenant-config/objects/` |
| Object 创建 | 新建自定义对象忘写副产物 | 同步产出 name/owner 和默认 detail，list 按需生成 |
| Field 创建 | 字段类型随便选，后续后悔 | 查阅 field-types.md |
| Field 创建 | formula 字段不校验公式 | 先读 formula-generation.md |
| Field 推送 | 更新字段或多余字段（即使只有 2 个）循环 `field push` / 用 `object push` | 对已有 detail/edit 一次 `layout push`（底层 `update-designer-layout`） |
| **对象配置参考** | **参考预置对象（如 ContactObj）的字段结构写自定义对象字段** | 自定义对象（`__c` 后缀）的配置只能参考其他自定义对象 |
| **对象配置参考** | **从预置对象 layout 抄 `top_info`/`operation_log` 等组件到自定义对象** | 自定义对象 layout 只参考其他自定义对象的 layout 结构 |
| PWC 部署 | JS 不在 source/ 子目录 | 所有 JS 放入 source/ |
| 部署 | 先 PWC 后 APL 导致关联失败 | 严格 Object→…→APL→PWC |
| 工作目录 | 从 workspaceRoot 执行 CLI | **所有 CLI 命令先 cd `<enterpriseRoot>`** |
| APL 代码 | for 循环 SecurityException | 用 each/collect/join |
| APL 代码 | owner 编译错误 | 改名 ownerValue |
| APL 代码 | @codeName 注释改 functionName 无效 | 改 `metadata.json` 的 `functionName` + snapshot diff + --force push |
| APL 查询 | `relevant_team.teamMemberEmployee` 点路径过滤团队 | `relevant_team` 是 `embedded_object_list`，不可穿透；改用 `SelectAttribute.needRelevantTeam(true)` 带出后内存筛选 |
| APL 查询 | 想用 `validateFilterField(false)` 绕过字段校验 | 7.6 后默认 true 且**改 false 不生效**，没有绕法，只能改写法 |
| APL 查询 | `getTeamMember` 传 List 批量取成员 | 签名是单条 `dataId`，只用于单条详情；批量走 `needRelevantTeam(true)`，循环逐条调用计入 `Fx.object` 300 次/函数上限 |
| APL 查询 | `needRelevantTeam(true)` 后以为 `limit` 限制的是筛选结果 | 团队筛选在**内存**中，`limit` 限制过滤前行数，必须 `skip` 翻页取全候选 |
| APL 查询 | 跨对象条件写成穿透过滤（`account.name` 等） | 先查关联对象取 `_id` 列表，再 `["_id": IN(ids)]` 回查本对象 |
| APL 查询 | `find` 不设 limit 就认为能取全量 | `limit` 默认 10、上限 100，超量必须 `skip` 翻页，否则静默丢数据 |
| APL 查询 | 需求说「某人可见的数据」却手工筛团队成员 | 优先与用户确认能否用 `filterByDataRight(true)` 按数据权限过滤 |
| APL 查询 | 想「从团队成员对象反向查」 | 本租户无独立团队成员对象，该路径不可用；改用 `owner`/`data_own_department` 等自身字段 |
| 文档流程 | 写完代码直接部署跳过审查 | APL compile+analyze、PWC uidev-cr 缺一不可 |
| **数据权限** | **字段共享 create 报 HTTP 500 就以为是租户接口不稳、反复重试** | **根因是 `--rules` 的 `operate` 枚举不合法**（小写/空串/缺失）。键名须 `fieldName`/`operate`/`ruleOrder`/`fieldType`，`operate` 只认大写 `IS`/`ISN`/`IN`/`NIN`；`receives` 须 `permission`/`receiveType`/`receiveId`/`receiveCascade`（employee=`receiveType:2`）；`--rule-parse` 必传。用 `sharedev-config-package-migrate/scripts/data_auth_import.py` 的 `normalize_rules`/`normalize_receives` 做本地预校验，别手工拼参数 |
| **数据权限** | **见 `data-field-share-create` 报 320002500 就重试** | 参数结构已对但值不合法：`operate` 是大写非法值（`EQ`/`N`/`GT`）、缺 `--rule-parse`、或 `receives` 的 `permission`/`receiveType` 取值错。改枚举，不是重试 |
| Flow 审批 | `right.type` 为空对象 `{}` 导致部署报错 | 必须填 `{"name":"text"}` 或 `{"name":"number"}` |
| Flow 审批 | 数字 value 加引号导致 "Invalid numeric value" | 数字不加引号：`"value":10000` |
| Flow BPM | assignee 和 groupHandler 共存导致冲突 | groupHandler 时 assignee 为 `{}` |
| Flow BPM | parallelGateway serialNumber 不全为 0 | 全部出线 serialNumber 设为 0 |
| Flow Stage | `stageId` 编造而非来自 option value | 从字段 options 取 value，不是 label |
| Flow Stage | deploy 不传 `--rule` 导致不自动挂上 | 部署必须带 `--rule "$(cat rule.json)"` |
| Flow Workflow | 定时触发缺 quartzRule | triggerTypes 含 5 时必须配 rule.quartzRule |
| Flow Workflow | sourceWorkflowId 用了审批流格式 | 必须 `crmwf` 开头 `_crmwf` 结尾 |
| Flow 通用 | 不先加载 `flow-def` 直接写条件 | gateway 条件和 rule 条件是两套操作符，必须读 flow-def 确认 |
| Button 推送 | 用 `object push` 代替按钮独立推送 | 按钮必须用 `sharedev object-dev button push` |
| Button XML | 根标签写成 `<ObjectCustomButton>` | 服务端要求 `<ObjectButton>` |
| Button content | 写成 `button:{}` 嵌套 + `post_actions:[]` | 必须为扁平 JSON + `actions:[]` |
| Button content | 后动作 `action_paramter` 未字符串化 | `action_paramter` 的值必须是 JSON 字符串 |
| Button 不可见 | 按钮只写到 `buttons/` 目录，未挂到 layout | 必须在 layout 的 `head_info.buttons[]` 中引用该按钮的 api_name |
| Tag 命名 | 分组/标签 api_name 不带 `__c` 后缀或含连续下划线 | 必须符合 `^[A-Za-z]([A-Za-z0-9]|_(?!_))+(__c)$` |
| Tag 内容 | custom 分组写了 is_mutex/ranges | 服务端强制清空；这两个字段禁止写入 |
| Tag 内容 | is_applied_to_all 与 describe_api_names 冲突 | `true ⇔ 空数组`，二者必须互斥一致 |
| Tag 修改 | 删除/重命名已有 tag_api_name | api_name 是历史数据主键，只增不删改 |
| Tag 编辑 | 手工删掉 post-pull 带回的服务端字段 | id/审计时间/ranges 等带回字段必须原样保留 |
| Import Setting 新建 | 虚构 import-setting create 命令或手写缺段文件 | 无 create；生命周期固定 pull→update→push |
| Import Setting 覆盖 | 用稀疏 JSON 只写确认段覆盖聚合 | 七段必须完整；未改段原样保留 |
| Import Setting 字段 | 给 updateImport 写审批流/模糊查重字段 | 五字段只属于 insertImport；写入导致后端解析异常 |
| Import Setting 函数 | 不跑 apl list 手填 function_api_name | API Name 是运行时数据，必须来自 `apl list --space import` 实际返回 |
| Import Setting 复核 | push 成功即认为全部字段原样落库 | 服务端可能归一化（如模糊查重开关），必须 post-pull 对账 |
| Object Extension 新建 | 不跑 apl list 手填 function_api_name | 新建必须双条件实测：先 `--bind <对象> --space <ns>`，为空再查 `--bind NONE --space <ns>` |
| Object Extension 载荷 | --data 写成 {config:{...}} 包装 | --data 是完整配置对象本身；config 包装只在 push 内部边界 |
| Object Extension i18n | i18n_info 写成对象 | 必须为数组 [{apiName, defaultValue, languageInfo:{16 语言}}] |
| Object Extension 命名空间 | 按其他模块习惯猜测类型/绑定 | namespace 约束各异：如 object_controller_plugin 仅收 class 且强制 --bind NONE；以 create 报错信号修正 |
| Object Extension 复核 | push 后按归一化预期改写本地业务字段 | 该接口仅注入托管字段（含 i18n_info__o）无业务归一化；以回拉原样为准 |
| Flow OneFlow | definition 变量引用被 shell 展开为空 | 用 `spawnSync` 传数组参数，禁用 shell 拼接 |
| Flow OneFlow | `variables` 写成对象而非数组 | `customVariableTable` 与 `variables` 必须都是数组 |
| Custom App | list 返回空结果不等于不存在 | 空结果可能是权限范围限制，不得当作不存在证明；仍按业务字段确认 |
| Custom App | 直接用名称定位 appId | `appId` 仅供内部定位，来自 list 返回；create 后本地为 `local-<key>`，push 后期望值以 post-pull/list 为准 |
| Custom App | create 缺登录地址 | `appLoginUrl` 与 `webLoginUrl` 至少一个非空；两者都空则 create 失败 |
| Custom App | update 想改登录地址/类型/状态 | 合同不允许；update 只允许 `appName/appDesc/appLogo/appAdmins` |
| Custom Menu | create 只对 menuApiName 查重，忽略显示名 name | 服务端按显示名 name 查重拒绝("Custom menu name already exists")；create 前必须对 **name 与 menuApiName 双重精确查重** |
| Custom Menu | update 想改菜单目标/类型/终端 | 合同不允许；update 只允许 `name` 和/或非空 `scopeList`，目标/类型/终端不可变 |
| Custom Menu | 菜单目标页面 apiName 手工拼接 | 必须来自正式候选（Web：`custom-menu page-options`；App：`custom-page list --platform mobile`）；页面 push 后以服务端权威值（post-pull 规范化）为准 |
| Custom Menu | 用空 scopeList 清空范围 | 不支持清空；空数组会被拒绝，缺省不修改范围 |
| Custom Page | 组件候选/交集缺失仍直接写页面 | 必须经 `sharedev-custom-page-component` 校验；Web `custom_comp` 必须 ∈ SUPPORTED_WEB_COMPONENT_TYPES 且候选与组件文档同时命中 |
| Custom Page | custom_comp 写入双层 props | 页面 XML 组件必须**平铺**（无 `props` 包裹层）；pull 回来带 props 的读数，push 前须还原为平铺，否则产生 `props.props` 触发 Internal server error |
| PWC 挂载 | 想直接在 custom-app/custom-menu content 写 PWC 字段 | 合同不支持；挂载动作发生在**页面布局层**（custom_comp），菜单/应用只把页面/应用作为入口承载，PWC 是可选的挂载候选来源 |
| PWC 挂载 | custom_comp_url 手工猜测 | 必须来自部署后正式候选（组件进入页面组件候选时的 `custom_comp_url`），缺失时阻断 |
| PWC 挂载 | custom-comp 实例 api_name 自定义 | Web 实例名由系统规则生成 `custom_comp_widget_{5位}__c`，不得手工编造或跨技能复用 |
| ERP-DSS | 把连接器需求改走 Template B/C | 独立 Template J；单技能内部完成 dcId→YAML→导入→APL 绑定 |
| ERP-DSS | 未给 dcId 默认第一条 / 猜测连接器 | 阶段0 `query-data-center-info` 筛 `STANDARD_CHANNEL` 后问用户 |
| ERP-DSS | 猜测 ERP host / 账号，或把文档示例当真 | 禁止把 `erp_api_user` / `example-password` / `https://your-erp-host` 当真推送 |
| ERP-DSS | 已存在 APL 删文件重建 | 必须 `pull` 再定向改源码；平台无 `apl update/delete`；同 apiName 不能 create 重建 |
| ERP-DSS | 裸 `Map syncArg = [:]` | 远端 Parameters 为空时：`Map syncArg = (this.getBinding().hasVariable("syncArg") ? this.getBinding().getVariable("syncArg") : [:]) as Map`；裸赋值能编译但会盖住运行时注入 |
| ERP-DSS | 业务 APL 用 `while` | WhileStatements 禁止；改用 `each`。禁止 `collect`、连续 `.` 取值 |
| ERP-DSS | 鉴权库 `ErpAuth` 也 bind-apl | 鉴权库 `--namespace library` 只 compile/push，不绑 bind-apl |
| ERP-DSS | 用 `list-apl-by-object` 校验绑定 | 该接口有缓存；绑定结果以 `erpdss-apl-report.yaml` 为准 |
| ERP-DSS | `erpdss` 直接拼 CLI 或发非一/二/三级命令 | 必须经 wrapper；对象导入用 `create_erpdss_objects.py`，不要 `object-dev object push` |
| 云星空 | 把 K3/集成流需求改走 Template J/B/C | 独立 Template K；Excel→预检→受控保存→回读验收，不走自定义连接器或 CRM 对象 |
| 云星空 | 无 Excel 猜测对象对 | 必需「同步对象梳理」和对象 Sheet；无文件先问用户 |
| 云星空 | 未授权就 `--execute` | 默认只预检；编排器 HARD-GATE 授权后再保存 |
| 云星空 | 从模板注入 API Name / 选项 value | 实时元数据为准；模板只提供 label/组件规则 |
| 云星空 | 持久化 Cookie/Token/`fs_token` | 禁止输出或写入任务目录 |
| 云星空 | `UNCERTAIN` 创建直接重试 | 先发现实际 `streamId` 再续建 |
| 云星空 | 已启用流不加 `--allow-enabled-update` | 更新已启用流必须带该开关 |
| 云星空 | 手工编辑 `flows.json` / confirmation / checkpoint | 完整确认页导出是阶段二唯一业务输入 |
| ERP Sync Data 运维 | 把咨询/排障改走 Template J/K/B/C | 独立 Template L；只读证据链，不创建/不修改集成流 |
| ERP Sync Data 运维 | 因出现“同步”一词就进日志排查 | 先意图分流；咨询型只查知识库 |
| ERP Sync Data 运维 | `traceId` 当 `logId` | 两者不能互相替代；用户同时提供时作为同一时间窗内独立过滤条件 |
| ERP Sync Data 运维 | 空结果断言未同步 | 空日志/空映射 ≠ 从未同步；用 `NOT_FOUND`/`UNAVAILABLE` |
| ERP Sync Data 运维 | 名称无 `ployDetailId` 查映射 | `dataName` 不能独立调映射，须先收敛唯一集成流 |
| ERP Sync Data 运维 | 用 fx-ops / SQL / Cookie / 内部 HTTP | 禁止；实施侧只用已发布 `sharedev erpdss stream` 只读命令 |
| ERP Sync Data 运维 | Ops 直接刷新字段字典 | 转交 Template K 的 `--refresh-k3-fields`；写操作必须另单列并获授权 |

