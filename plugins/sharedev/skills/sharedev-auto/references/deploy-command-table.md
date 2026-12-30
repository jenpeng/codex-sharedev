# 部署命令汇总

| 步骤 | 资源类型 | 命令 | 前置检查 |
|------|---------|------|---------|
| 1 | Object | `sharedev object-dev object push --apiName <Obj>` | 对象目录存在；object-meta.xml 存在；新建时 name/owner 字段 + 默认 detail 布局齐全；list 可选 |
| 2 | Option Set | `sharedev object-dev option-set push --apiNames <OptionSet>` | option-set-meta.xml 存在；API Name 符合 `option_<id>__c`；修改时未删除/修改既有 value |
| 3 | Field | 仅 1 个已上墙字段且无多余字段：`sharedev object-dev field push --objectApiName <Obj> --fieldApiName <Field>`；更新字段或多余字段（即使只有 2 个，Field 步骤内）：`sharedev object-dev layout push --objectApiName <Obj> --layoutApiName <Layout> --type detail`（底层 `update-designer-layout`，见步骤 3「设计器更新模式」） | 对象已部署；field-meta.xml 存在；API Name 不冲突；若引用通用选项集则对应 option-set 已部署；设计器路径需要本地已有 detail/edit 布局；`list`/`list_layout` 不能当字段落库口 |
| 4 | Layout | `sharedev object-dev layout push --objectApiName <Obj> --layoutApiName <Layout> --type <edit\|detail\|list\|list_layout>` | tenant-config 符号链接存在；layout 文件存在 |
| 4a | Record Type | `sharedev object-dev record-type create / update / enable / disable / save-role-assign`（远端直写，不落草稿 XML） | 依赖对象与可选初始布局已在远端存在；写入前展示确认清单并获明确确认；`disable` 前须先通过 `save-role-assign` 清空全部已分配角色；写后自动刷新本地 `record_type.field-meta.xml` |
| 5 | Scene | `sharedev object-dev scene push --objectApiName <Obj> --sceneApiNames <SceneA,SceneB>` | scenes 目录存在；scene-meta.xml 存在；head_field 与 field_list 一致；部署前已用 scene create/update 标准化 XML；content 含 describe_api_name + scene 包装；ranges 非空 |
| 6 | Layout Rule | `sharedev object-dev layout-rule push --objectApiName <Obj> --ruleApiName <Rule>` | 布局已部署；规则数 ≤10；不成环/主字段唯一 |
| 7 | Validation Rule | `sharedev object-dev validate-rule push --objectApiName <Obj> --apiName <Rule>` | 字段已部署；文件在 `validate-rules/` 且根标签 `<ObjectValidateRule>`；`condition`/`message` 齐全且无误用键；`scene` 为非空 JSON 数组（元素仅限 `"create"`/`"update"`，严禁 `"create,edit"` 或 `"edit"`）；`api_name` 以 `__c` 结尾 |
| 7.1 | Duplicate Rule | `sharedev object-dev duplicate-rule push --objectApiName <Obj> --ruleApiNames <R>` | 对象和规则条件字段已部署；规则为 NEW/TOOL；已获得部署授权 |
| 7a | Mapping Rule | `sharedev object-dev object-mapping push --ruleApiNames <Rule>` | 源/目标对象及字段已存在；文件在 object-mappings/ 目录；根元素为 `<ObjectMapping>` |
| 7b | Global Variable | `sharedev object-dev global-variable push --apiNames <var_1,var_2>` | global-variable-meta.xml 存在；api_name 符合 `var_<id>__g` 格式；不占用系统预置 api_name；content JSON 无服务端托管字段 |
| 7c | Currency | `sharedev object-dev multi-currency push --currencyCodes <CNY,USD>` | 币种配置文件存在；currencyCode/currencyLabel 来自固定列表且配对；仅一个本位币；汇率为 6 位小数；不含服务端托管字段 |
| 7d | Tag | `sharedev object-dev tag push --apiNames <T1,T2>` | tag-meta.xml 存在；api_name 符合 `^[A-Za-z]([A-Za-z0-9]|_(?!_))+(__c)$`；custom 分组不含 is_mutex/ranges；is_applied_to_all=true ⇔ describe_api_names=[]；tag_api_name 只增不删改 |
| 7e | Import Setting | `sharedev object-dev import-setting push --objectApiNames <Obj>` | 文件来自 import-setting pull（无 create）；七段聚合完整且未改段原样；updateImport 不含审批流/模糊查重五字段；函数块须 APL 已部署且 function_api_name 来自 apl list；唯一性字段来自目标对象 _id/is_unique |
| 8 | Button | `sharedev object-dev button push --objectApiName <Obj> --buttonApiName <Btn>` | 按钮文件存在；button_type 正确 |
| 9 | APL | `sharedev apl push <ApiName>` --remark "<msg>" | compile + analyze 通过（0 violations） |
| 9b | Object Extension | `sharedev object-dev object-extension push --objectApiName <Obj> --apiNames <Ext1,Ext2>` | 先 object-extension pull 同对象查重；已有配置仅 pull→update；新建须 APL 已部署且 function_api_name 来自带 --bind + --space 的 apl list（部分 namespace 仅收 class 且强制 NONE 绑定）；--data 为完整对象禁 config 包装；i18n_info 覆盖 16 语言；新建禁复制服务端托管字段 |
| 10 | PWC | `sharedev pwc deploy <PluginName> --type plugin` | JS 文件在 source/ 子目录；插件已在服务端创建 |
| 11 | Print Template | `sharedev object-dev print-template push --templateId <id>`（或 `--localkey <key>` / `--all`） | 绑定对象 `objDescApiName` 已部署；本地 XML 状态 new/modified；改前已 pull 完整内容；`--file` 仅 isToWord=2/3；`--data` 传完整 JSON；`outPdf` 仅 Word/Excel/离线Word 生效 |
| 12 | Email Template | `sharedev object-dev email-template push --templateId <id>`（或 `--all`） | 绑定对象 `objDescApiName` 已部署；本地 XML 状态 new/modified；改前已 pull 完整模板；`--data` 传完整 JSON 非差量；`range` 必须为数组形式（非序列化字符串）；`fileAttachments` 仅平台真实文件 ID |
| J-0 | ERP-DSS 连接器查询 | `python <spec-dir>/skills/sharedev-erpdss-std-connector/scripts/sharedev_yaml_wrapper.py erpdss stream query-data-center-info` | 未给 dcId 必须先查 `STANDARD_CHANNEL` 后问用户；禁止默认第一条 |
| J-2 | ERP-DSS 对象导入 | `python <spec-dir>/skills/sharedev-erpdss-std-connector/scripts/create_erpdss_objects.py output/erpdss-objects.yaml --dcId <dcId> --out-dir output` | 阶段1 YAML 已生成；用户已授权对象导入；不要 `object-dev object push` |
| J-3a | ERP-DSS APL compile/push | `sharedev apl compile <ApiName>` → `sharedev apl push <ApiName> --remark "<msg>"` | compile 对照 remote metadata parameters；已存在则 pull 再改，禁止删文件重建 |
| J-3b | ERP-DSS bind-apl | `python <spec-dir>/skills/sharedev-erpdss-std-connector/scripts/sharedev_yaml_wrapper.py erpdss erp-obj-apl bind-apl --dcId <dcId> --objApiName <Obj> --url <url> --functionApiName <ApiName>` | compile/push 已通过；鉴权库 `ErpAuth` 不 bind-apl |
| J-4 | ERP-DSS 验证 | `python <spec-dir>/skills/sharedev-erpdss-std-connector/scripts/sharedev_yaml_wrapper.py erpdss erp-object list-real-objects --dcId <dcId>` | 绑定结果以 `erpdss-apl-report.yaml` 为准；`list-apl-by-object` 有缓存，不作为校验 |
| K-0 | 云星空集成流预检 | `python3 <spec-dir>/skills/sharedev-erpdss-k3cloud/scripts/run_v1_batch_pipeline.py --excel <xlsx> --task-dir <taskDir> --current-dc-id <K3_DC_ID> --crm-dc-id <CRM_DC_ID>` | Excel 必需；cwd `<enterpriseRoot>`；默认不加 `--execute` |
| K-1 | 云星空集成流保存 | 同上 + `--execute` | 仅用户明确创建/更新后；已启用流须加 `--allow-enabled-update` |
| K-2 | 云星空确认页补齐 | 同上 + `--confirmation-export <confirmation-submission.json> --execute` | 阶段一全部验收通过且仍有未决字段；已启用流加 `--allow-enabled-update` |
| L-0 | ERP Sync Data 知识库 | `sharedev erpdss stream search-sync-knowledge --content "<问题>"` | 咨询型只走本步；不能因出现“同步”一词就进日志排查 |
| L-1 | ERP Sync Data 映射 | `sharedev erpdss stream query-sync-data-mappings --dataId <ID>` | `dataName` 不能独立调用；须先有唯一 `ployDetailId` |
| L-2 | ERP Sync Data 同步日志 | `sharedev erpdss stream query-sync-log --startTime <ms> --endTime <ms> [--dataId|--traceId]` | 时间窗 ≤ 7 天；`traceId` ≠ `logId`；空结果 ≠ 未同步 |
| M-0 | 主导航查询/本地 XML | Web：`sharedev interface-dev web-navigation list`、`create --apiName <apiName> --content <JSON>`；App：`sharedev interface-dev mobile-navigation list`、`create --localkey <key> --content <JSON>` | 先读对应 schema，不得混用 Web/App 字段；create/update 只写本地 XML；App 无 detail 接口，更新基线取自 list 的完整 `content` |
| M-1 | 主导航推送 | Web：`sharedev interface-dev web-navigation push --apiName <apiName>`；App：`sharedev interface-dev mobile-navigation push --id <id>` | 唯一远端写入；push 前须展示业务摘要 + 目标 XML + 命令并获明确授权；push 后读回 XML 并再次 list 复核 |
| N-0 | 角色查询/快照 | `sharedev access role queryAllBusinessRoles --data '{}'`、`queryAllManagementRoles --data '{}'`、`queryBusinessRoleMembers --data '{"roleCodes":[...]}'`、`queryUserAllRoles --data '{"userId":"<id>"}'`；快照脚本 `<spec-dir>/skills/sharedev-role-management/scripts/prepare-role-snapshot.py` | 只读查询**直通、不生成快照**；全量角色两个 CLI 必须都调；写操作才进入 prepare→edit→review 流程 |
| N-1 | 角色人员变更 | `sharedev access role addBusinessRolesToPerson --data '{"userIds":[...],"crmRoleCodes":[...],"majorRoleCode":"..."}' --yes`（或 `addPeopleToBusinessRole` / `addPeopleToManagementRole` / `removePeopleFromBusinessRole` / `removePeopleFromManagementRole`） | **唯一远端写入（apply）**；须部署授权后才可加 `--yes`；≤30 条/批；新增人员须 `org-dev user query` 证明有效；写后须复查（管理角色 2s×3） |

### push 前 package 字段自检

```bash
cd <enterpriseRoot>
python3 <skill-dir>/scripts/check_package.py --root . --obj <Obj>
# 多个对象：--obj A__c B__c    整个租户：--all
```

逐文件输出 `package` 状态；存在缺失时列出全部待修文件并以非零退出码阻断部署。修复方式：在这些文件的 content JSON 中显式写入 `"package": "CRM"`。

---

