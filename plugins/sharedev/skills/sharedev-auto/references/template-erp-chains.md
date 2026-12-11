# ERP 与运维类技能链模板（J / K / L / N / G）

> Template J（ERP-DSS 自定义连接器）、K（云星空 ERP Sync Data V1 集成流）、L（ERP Sync Data 咨询与运维排障）、N（角色管理）、G（样例数据可选链）。
>
> 这些链彼此独立，且都**不要**改走 Template B/C。Template G 是唯一 opt-in 链，编排器不得自动注入。

***

## Template J: ERP-DSS 自定义连接器（配置类综合）

`sharedev-erpdss-std-connector` 是**连接器配置综合技能**：把 ERP 接口需求文档转为 ERP-DSS 连接对象、字段和 APL 绑定，并留下可检查的 YAML 报告。本链是**独立配置链**，与 Object→PWC、通用 APL 链互不依赖。技能内部会生成 `erpdss` namespace 业务 APL + `library` 鉴权库 `ErpAuth`，**不要**改走 Template B（`sharedev-apl-implement`）或 Template C（CRM 对象）。

编排器职责：分类 → 需求确认 → 加载 `Skill: sharedev-erpdss-std-connector` → 技能内部 HARD-GATE（文档路径、dcId）→ **部署确认**后再进入阶段2 对象导入 / 阶段3 compile·push·bind。技能原文写「compile 通过后直接 push，不问代码审查」；在 sharedev-auto 下仍受编排器 **部署确认 HARD-GATE** 约束——授权前停在阶段1 本地 YAML，授权后才允许对象导入与 APL push/bind（对象导入与 APL push 可分闸授权）。

### L1 链（轻量：已给 dcId 且接口范围无歧义）

```
sharedev-erpdss-std-connector → (部署授权: 对象导入 / APL compile·push / bind-apl)
```

| 阶段 | Skills 工具调用                            | Phase Gate                                                                                                     | 部署模式                                          |
| -- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| 0  | `Skill: sharedev-erpdss-std-connector` | 未给 `dcId` 必须 `erpdss stream query-data-center-info`，筛 `channel == "STANDARD_CHANNEL"` 后问用户；禁止默认第一条、禁止猜测 `dcId` | 写入 `output/erpdss-connector.yaml`             |
| 1  | 同上                                     | 阅读接口文档生成 `erpdss-objects.yaml`；字段名严格跟文档大小写                                                                     | 仅本地 YAML                                      |
| 2  | 🔴 **部署授权（对象导入）**                      | 展示待导入对象清单与 `create_erpdss_objects.py` 命令                                                                       | `import-by-tree-node` / `batch-upsert-fields` |
| 3  | 🔴 **部署授权（APL compile/push/bind）**     | compile 对照 **remote metadata parameters**；失败阻断 bind；鉴权库 `ErpAuth` 不 `bind-apl`                                 | `sharedev apl compile/push` + `bind-apl`      |
| 4  | 验证                                     | `list-real-objects` / `list-fields`；绑定结果以 `erpdss-apl-report.yaml` 为准；`list-apl-by-object` 有缓存，不作为校验           | 只读回查                                          |

### L2 链（文档型：来自接口文档/文件至少 L2）

```
write-prd-spec → write-arch → write-plans → sharedev-erpdss-std-connector → (部署授权)
```

### 红线与要点

- 未给 `dcId` 必须阶段0 查询后问用户；禁止默认第一条、禁止猜测 `dcId` / ERP host / 账号。文档示例 `erp_api_user` / `example-password` 不可当真。

- `erpdss` 操作必须经 `sharedev_yaml_wrapper.py` 发一/二/三级命令；wrapper 路径用 `<spec-dir>/skills/sharedev-erpdss-std-connector/scripts/`，不要用技能内默认的 `skills/` 相对路径。系统 Python 无 `yaml` 时用 `/tmp/erpdss-venv`。

- APL 生命周期走 `sharedev apl`（`info` / `create` / `pull` / `compile` / `push`）。平台**无** `apl update/delete`；`create --parameters` 需 `default_value`，且不能用同一 `apiName` 重建。

- 已存在 APL：`pull` 再定向改源码，禁止删文件重建。

- compile 对照 **remote metadata parameters**。远端 `Parameters:(none)` 时函数形参 `syncArg` 会 undeclared；用 `getBinding()` 读取：`Map syncArg = (this.getBinding().hasVariable("syncArg") ? this.getBinding().getVariable("syncArg") : [:]) as Map`。裸 `Map syncArg = [:]` 能编译但会盖住运行时注入。

- 业务 APL 禁止 `while`（WhileStatements）；改用 `each`。禁止 `collect`、连续 `.` 取值。

- 鉴权库 `ErpAuth{suffix}__c`（`--type class --namespace library`）先 compile/push，不绑 `bind-apl`。业务 APL `--namespace erpdss --return-type Map --type function`。

- 创建/更新对象直接 `import-by-tree-node`，禁止预先删除同名对象。

- `list-apl-by-object` / `get-apl-detail` 有缓存，不作为绑定校验。

### 关键命令

| 操作          | 命令                                                                                                                                                                                                               |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 查询连接器       | `cd <enterpriseRoot> && python <spec-dir>/skills/sharedev-erpdss-std-connector/scripts/sharedev_yaml_wrapper.py erpdss stream query-data-center-info`                                                                 |
| 导入对象/字段     | `cd <enterpriseRoot> && python <spec-dir>/skills/sharedev-erpdss-std-connector/scripts/create_erpdss_objects.py output/erpdss-objects.yaml --dcId <dcId> --out-dir output`                                            |
| APL compile | `cd <enterpriseRoot> && sharedev apl compile <ApiName>`                                                                                                                                                          |
| APL push    | `cd <enterpriseRoot> && sharedev apl push <ApiName> --remark "<msg>"`                                                                                                                                            |
| 绑定 APL      | `cd <enterpriseRoot> && python <spec-dir>/skills/sharedev-erpdss-std-connector/scripts/sharedev_yaml_wrapper.py erpdss erp-obj-apl bind-apl --dcId <dcId> --objApiName <Obj> --url <url> --functionApiName <ApiName>` |
| 验证对象        | `cd <enterpriseRoot> && python <spec-dir>/skills/sharedev-erpdss-std-connector/scripts/sharedev_yaml_wrapper.py erpdss erp-object list-real-objects --dcId <dcId>`                                                    |

***


***

## Template K: 云星空 ERP Sync Data V1 集成流（配置类综合）

`sharedev-erpdss-k3cloud` 是**云星空集成流配置综合技能**：根据 Excel（「同步对象梳理」+ 对象 Sheet）和用户确认，创建、修改或验收旧版 ERP Sync Data 1.0 的金蝶云星空 ↔ CRM 集成流。使用已发布的 `sharedev erpdss stream` Action 完成实时元数据查询、受控保存和回读验收。本链是**独立配置链**，只处理固定节点模型，**不要**改走 Template J（自定义连接器）、Template B（通用 APL）或 Template C（CRM 对象/映射规则）。不用于普通连接器或单条数据同步。

编排器职责：分类 → 需求确认 → 加载 `Skill: sharedev-erpdss-k3cloud` → HARD-GATE（Excel 必需；多候选才问 `dcId`）→ **只读预检** → **部署确认**后再 `--execute`。技能默认只预检；在 sharedev-auto 下仍受编排器 **部署确认 HARD-GATE** 约束——授权前停在预检产物，授权后才允许写入。验收以 `{taskDir}/work_flow_NNN/draft/08-verification-report.json.verified=true` 为准。

### L1 链（轻量：Excel 已给且 dcId 无歧义）

```
sharedev-erpdss-k3cloud → (预检) → (部署授权: --execute 保存) → (确认页补齐) → (回读验收)
```

| 阶段 | Skills 工具调用                      | Phase Gate                                                                              | 部署模式                                                  |
| -- | -------------------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| 0  | `Skill: sharedev-erpdss-k3cloud` | Excel 必需；方向优先由 Excel 解析。多个可用云星空数据中心才问 `dcId`；单一候选自动选择并记录。禁止猜测 `dcId` / Cookie / 内部 HTTP | 解析写入 `{taskDir}/flows.json`                           |
| 1  | 同上                               | `run_v1_batch_pipeline.py` 默认不加 `--execute`；实时元数据预检；模板只用于 label/组件规则，不得注入 API Name      | 仅预检产物（`agent-handoff.json` 为准）                        |
| 2  | 🔴 **部署授权（`--execute`）**         | 仅 `READY` 流写入；已启用流须 `--allow-enabled-update`；`UNCERTAIN` 不得重试，先发现真实 `streamId`          | `create-object-mapping` / `update-integration-stream` |
| 3  | 🔴 **确认页补齐**                     | 阶段一全部回读通过且仍有未决字段时生成 `{taskDir}/待确认清单.html`；用户回复「确定」后读 `confirmation-submission.json`    | `--confirmation-export` + `--execute`                 |
| 4  | 验收                               | 只认 `08-verification-report.json.verified=true`；`post-create-checklist.json` 不替代回读       | 只读回查                                                  |

### L2 链（文档型：来自 Excel/文件至少 L2）

```
write-prd-spec → write-arch → write-plans → sharedev-erpdss-k3cloud → (预检 / --execute / 确认页 / 回读)
```

### 红线与要点

- Excel（「同步对象梳理」+ 对象 Sheet）必需；无 Excel 不得猜测对象对或字段映射。

- 多流任务只使用 `<spec-dir>/skills/sharedev-erpdss-k3cloud/scripts/run_v1_batch_pipeline.py`（cwd `<enterpriseRoot>`）。不要手工串联 `parse_excel.py`、确认页生成、单流执行。单流仅在确有必要时用 `run_v1_flow_pipeline.py`。

- 默认只预检。只有用户明确要求创建或更新时才传 `--execute`；字段刷新同样属于写操作。纯预检刷新云星空字段须显式 `--refresh-k3-fields`。

- 每个任务必须读取实时数据中心、对象和字段元数据。模板与历史流只用于 label 规则和组件规则，不得注入 API Name、选项 value 或企业固定值。

- Excel 未配置 `ORG_Organizations -> ErpOrganizationObj` 且用户未明确拒绝时，必须按 `references/对象字段模板/ORG_Organizations_ErpOrganizationObj.json` 自动追加组织机构流。只有用户明确不创建时才传 `--skip-default-organization-flow`。

- 主对象必须使用实时响应中的 `masterObjectApiName`；从对象必须是同一真实对象下的直属 `fakeErpObject`。CRM→ERP 时目标 ERP 主对象必须 `splitType=NOT_SPLIT`。必填目标字段禁止 `skip`；`master_detail`、`composite_id` 等受保护关联不得猜测。

- `UNCERTAIN` 创建不得重试，先发现并确认实际流 ID。禁止输出或持久化 Cookie、Token、`fs_token`、`FSAuthX`。禁止直接调用内部 HTTP 或未发布命令。`batch-preflight-metadata` / `update-erp-object-fields` 禁止推测调用。

- 不得手工编辑 `flows.json`、`confirmation-items.json`、`confirmation-json/` 或 checkpoint。Agent 回复用户前优先读取 `agent-handoff.json`。

### 关键命令

| 操作    | 命令                                                                                                                                                                                            |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 预检    | `cd <enterpriseRoot> && python3 <spec-dir>/skills/sharedev-erpdss-k3cloud/scripts/run_v1_batch_pipeline.py --excel <xlsx> --task-dir <taskDir> --current-dc-id <K3_DC_ID> --crm-dc-id <CRM_DC_ID>` |
| 保存    | 同上 + `--execute`（仅用户明确创建/更新后；已启用流加 `--allow-enabled-update`）                                                                                                                                  |
| 确认页补齐 | 同上 + `--confirmation-export <confirmation-submission.json> --execute`（已启用流加 `--allow-enabled-update`）                                                                                         |

***


***

## Template L: ERP Sync Data 咨询与运维排障（只读运维类）

`sharedev-erpdss-ops` 是 **ERP Sync Data 咨询与运维排障技能**：解答使用咨询，或排查 CRM 与 ERP 同步异常。适用于检索同步知识库，或用户提供 `traceId`、数据 ID、单据号、连接器、集成流或错误信息并需要定位运行记录的场景。本链是**独立只读运维链**，**不用于创建或修改集成流**，**不要**改走 Template J（自定义连接器）、Template K（创建/修改集成流）、Template B 或 Template C。

编排器职责：分类 → 需求确认 → 加载 `Skill: sharedev-erpdss-ops` → 意图分流 → 只读证据链。默认跳过 PRD/Arch/Plan，**也不进入部署确认**。所有查询默认只读。重试、刷新临时数据、删除中间表、修改集成流或连接器属于写操作，必须另单列并获授权。字段目录过期且用户明确要求刷新时，转交 Template K 的 `--refresh-k3-fields`，本链不直接执行。

证据链目标：`问题锚点 -> 知识库参考 -> 数据 ID 映射/中间表 -> 全链路时间线 -> 节点日志/traceId -> 节点执行结果`。

### L1 链（只读；咨询/排障默认走此链）

```
sharedev-erpdss-ops → (咨询知识库 / 数据 ID 优先 / traceId 直接日志 / 名称收敛 ployDetailId)
```

| 阶段 | Skills 工具调用                   | Phase Gate                                                                                                                                 | 产物 |
| -- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | -- |
| 0  | `Skill: sharedev-erpdss-ops` | 先按意图分流，不能因出现“同步”一词就进日志排查。咨询型：只查知识库，不索要企业/时间/数据 ID。同步失败：并行知识库 + 本次运行证据。混合：通用与实例分开陈述 | 意图分流结论 |
| 1  | 同上                            | 有数据 ID → 映射 + 有时间窗则并行 `query-sync-log`；有 `traceId` → 直接日志链路（不要求先补连接器/流/中间表）；仅名称/单据号 → 先收敛唯一 `ployDetailId` 再用 `dataName`。多个 ID/名称相互独立 | 锚点定位 |
| 2  | 同上                            | 映射命中后查中间表；`query-temp-data` 必填 `dcId` 且不能只传 `dcId+idOrNum` 省略对象。直接日志命中后用 `logId` 补齐同次全部节点。结论门槛：`FOUND` / `NOT_FOUND` / `AMBIGUOUS` / `UNAVAILABLE` | 证据链 |
| 3  | 同上                            | 金蝶只读回读仅在已定位实例后用 `erpdss_stream_commoncurl`。禁止 fx-ops、SQL、Cookie、内部 HTTP、伪造知识库链接。空结果 ≠ 未同步。`traceId` ≠ `logId`。`dataName` 不能独立调映射、不能传给全链路 | 只读结论 |

### 红线与要点

- 咨询/排障不改走 Template J/K/B/C。不能因出现“同步”一词就进运行日志。

- 用户已提供的信息不得重复询问。咨询型问题不得为日志排查索要企业、时间或数据 ID。

- `traceId` 是分布式追踪 ID，`logId` 是全链路日志 ID，两者不能互相替代。时间窗不超过 7 天。

- `dataName` 不能独立调用映射查询，必须先有唯一 `ployDetailId`；名称不能传给 `query-sync-data-trace-by-data-id`。

- `query-temp-data` 必填 `dcId`；不能因 CLI 帮助将对象参数标为可选就省略。

- 空日志、当前流已启用、当前字段存在或接口请求成功，均不能单独证明历史触发或“从未同步”。

- 禁止 `fx-ops`、SQL、数据库、日志平台、Pod、浏览器 Cookie、内部 HTTP；禁止伪造知识库链接或输出 Token/Cookie。

- 写操作必须另单列并获授权。Ops 不直接刷新字段字典。

### 关键命令

| 操作     | 命令                                                                                          |
| ------ | ------------------------------------------------------------------------------------------- |
| 知识库    | `cd <enterpriseRoot> && sharedev erpdss stream search-sync-knowledge --content "<问题>"`      |
| 数据 ID 映射 | `cd <enterpriseRoot> && sharedev erpdss stream query-sync-data-mappings --dataId <ID>`      |
| 同步日志   | `cd <enterpriseRoot> && sharedev erpdss stream query-sync-log --startTime <ms> --endTime <ms> [--dataId <ID>\|--traceId <traceId>]` |

***


***

## Template N: 权限管理（N-1 角色关系 + N-2 数据权限）

本模板是**独立权限管理链**，含两个明确区分的子链，与 Object→PWC、APL、PaaS 应用视图（H）、主导航（M）互不依赖：

| 子链 | 管什么 | 技能 | 典型需求 |
| --- | --- | --- | --- |
| **N-1 角色关系** | 谁属于哪个角色 | `sharedev-role-management` | 把张三加到销售角色 / 查某角色有哪些人 |
| **N-2 数据权限** | 谁能看到哪些数据 | `sharedev-data-auth` | 客户对象设为私有 / 配字段共享规则 / 批量回收临时权限 |

> 🔴 **两个子链不互相改走。** 混合需求（如「给销售角色配客户可见范围」）必须**分别调用两个技能**，不是串成一条链，也不得用其中一个替代另一个。同理**不要把 N-2 改走 Template C** —— 配置对象元数据 ≠ 配置数据可见范围。

---

## Template N-1: 角色管理（角色—人员关系）

`sharedev-role-management` 是**角色与人员关系管理技能**：查询 CRM 业务角色与系统管理角色及其成员，或通过 XML 快照给角色**新增人员**、从角色**移除人员**。

> 🔴 **能力边界（硬性）：** 本技能**只管理“角色 ↔ 人员”关系**，**不管理角色定义本身**。**新建/编辑/删除角色**、**增删改角色权限项**、**整体替换人员全部角色**均**不在范围内**——此类需求必须先在 **CRM 管理后台（设置 → 角色管理）** 完成，再从本链给角色加人。收到「新建角色」类需求时**必须停止并说明范围**，不得改走其他模板（C/H/I/M）或用 `curl`/原始 HTTP 直连后台。

| 请求类型 | 处理方式 |
| --- | --- |
| 只读查询（角色 / 成员 / 人员角色） | **直通**：直接执行只读 Action，**不生成快照**，**不进入部署确认** |
| 写入（给角色加人 / 从角色移除人） | 必须走 `prepare → edit → review → apply → refresh` |

编排器职责：分类 → 需求确认 → 加载 `Skill: sharedev-role-management` → preflight（settings / `access role --help` 探针 / 新增人员前 `org-dev user query` 有效性证明）→ 只读直通或快照流程 → **部署确认**后才执行写 Action。

### L1 链（只读查询直通）

```
sharedev-role-management → (queryAllBusinessRoles / queryAllManagementRoles / queryRolesByName / *RoleMembers / queryUserAllRoles)
```

只读，不生成快照，不进入部署确认。

### L1/L2 写入链（快照流程）

```
[L2: write-prd-spec → write-arch → write-plans →] sharedev-role-management → (prepare → edit → review → 部署授权 → apply → refresh)
```

| 阶段 | Skills 工具调用 | Phase Gate | 产物 |
| -- | --- | --- | --- |
| 0 | `Skill: sharedev-role-management` | 先实调探针（`sharedev access role --help`）；只读请求直接执行，写入请求进入快照流程 | 意图分流结论 |
| 1 | 同上 | prepare：实调 2 个全量角色 CLI + 2 个成员 CLI，用脚本生成 XML 与 `baselineHash` | `tenant-config/roles/role-snapshot.xml`（prepared） |
| 2 | 同上 | edit：已有节点只改 `operation`；新增人员追加 `state="absent" operation="add" major="false"`。新增前须 `org-dev user query --name` 证明员工有效 | edited |
| 3 | 同上 | review：XML 校验 + **重算远端 hash**（防 stale）+ 按域分批（≤30）+ CRM 主角色分流 + 展示 hash 与差异摘要 | 确认门禁 |
| 4 | 同上 | **部署确认**：展示 hash、角色域/编码、人员 ID、主角色影响、批次顺序，获明确授权后才执行写 Action | 远端关系变更 |
| 5 | 同上 | refresh：重新查询实际状态（管理角色须 2s×3 轮询），覆盖生成新的 `prepared` 快照 | 干净基线 |

### 红线与要点

- **不支持角色定义变更**（新建/编辑/删除角色、增删改权限项）——停止并说明范围，需后台操作。

- 只读查询不得触发任何写入；写操作必须走完整快照流程，**禁止绕过 XML 快照直接对写 Action 加 `--yes`**。

- 快照目录只保留**唯一一份** `role-snapshot.xml`，不生成时间戳副本或 `latest`。

- 新增人员必须用 `sharedev org-dev user query --name` 证明员工有效；`queryUserAllRoles` **不能**作为员工有效性证明。

- CRM 主角色保护：人员已有主角色 → 用 `addBusinessRolesToPerson`，`crmRoleCodes` 同时含原主角色 + 新增角色、`majorRoleCode` 用原主角色；无主角色且加多个 → 必须让用户指定主角色；**移除目标等于任一 `defaultRole` → 整批停止**（产品保护，非故障）。

- 单个写 Action ≤30 条关系；`429/500/超时`不得直接重试写入；任一批次失败停止后续写入，**不自动补偿或回滚**。

- 管理角色写入异步：Action 返回 `OK` 仅表示受理，必须每 2 秒复查、最多 3 次，未复查不得标 `changed`。

- 不向用户输出内部协议细节；不使用 `curl`/浏览器/原始 HTTP 替代 Sharedev Action。

### 关键命令

| 操作 | 命令 |
| --- | --- |
| 全量角色（必须两个都调） | `cd <enterpriseRoot> && sharedev access role queryAllBusinessRoles --data '{}'` / `sharedev access role queryAllManagementRoles --data '{}'` |
| 按名查角色 | `cd <enterpriseRoot> && sharedev access role queryRolesByName --data '{"roleNames":["<名称>"]}'` |
| 角色成员 | `cd <enterpriseRoot> && sharedev access role queryBusinessRoleMembers --data '{"roleCodes":["<角色编码>"]}'`（管理域用 `queryManagementRoleMembers`） |
| 人员全部角色 | `cd <enterpriseRoot> && sharedev access role queryUserAllRoles --data '{"userId":"<人员ID>"}'` |
| 员工有效性证明 | `cd <enterpriseRoot> && sharedev org-dev user query --name <姓名>` |
| 生成快照 | `python3 <spec-dir>/skills/sharedev-role-management/scripts/prepare-role-snapshot.py --business-roles <f> --management-roles <f> --business-members <f> --management-members <f> --tenant-id <t> --environment <env> --workspace-root <workspaceRoot> --enterprise-ea <enterpriseEA>` |
| 校验快照 | `python3 <spec-dir>/skills/sharedev-role-management/scripts/validate-role-snapshot.py <snapshot.xml>` |
| 加人（人员已有 CRM 主角色） | `cd <enterpriseRoot> && sharedev access role addBusinessRolesToPerson --data '{"userIds":["<id>"],"crmRoleCodes":["<原主角色>","<新角色>"],"majorRoleCode":"<原主角色>"}' --yes` |
| 加人（人员无主角色且单角色） | `cd <enterpriseRoot> && sharedev access role addPeopleToBusinessRole --data '{"userIds":["<id>"],"crmRoleCodes":["<角色>"],"majorRoleCode":"<角色>"}' --yes` |
| 加人（管理角色） | `cd <enterpriseRoot> && sharedev access role addPeopleToManagementRole --data '{"userIds":["<id>"],"systemRoleCodes":["<角色>"]}' --yes` |
| 移除人员 | `cd <enterpriseRoot> && sharedev access role removePeopleFromBusinessRole --data '{"roleCode":"<角色>","userIds":["<id>"]}' --yes`（管理域用 `removePeopleFromManagementRole`） |

> 📎 快照路径：`<workspaceRoot>/<enterpriseEA>/tenant-config/roles/role-snapshot.xml`（**唯一一份**）。所有写 Action 仅在**部署确认授权后**才可加 `--yes`。

---

## Template N-2: 数据权限（sharedev-data-auth）

`sharedev-data-auth` 管理三类能力：**基础数据权限**（对象级私有/公开只读/公开读写）、**临时数据权限**（批量删除、精确回收、规则增改启停）、**36 个操作中心数据权限操作**（共享规则、字段共享、规则组、团队角色、功能开关与清单查询）。

| 请求类型 | 处理方式 |
| --- | --- |
| 只读查询（查权限 / 看规则 / 看开关） | **直通**，不进入部署确认 |
| L1 写入（单对象改 `PermissionType`、单条临时权限回收） | 直通执行，需展示改动并确认 |
| L2 写入（批量改权限、共享规则、字段共享、规则组、团队角色、临时权限规则） | 必须产出 **PRD + Plan**，再走"摘要 → 确认 → 写 → 复查" |

### L1 链（只读 / 单对象）

```
sharedev-data-auth → (common-privilege list / data-*-list / team-role-list / data-auth-config-query)
```

只读，不进入部署确认。改单个对象 `PermissionType` 属 L1 写入：读取已有配置 → 只改 `PermissionType` → 展示改动 → 确认 → 执行。

### L2 链（文档型写入）

```
[write-prd-spec → write-arch → write-plans →] sharedev-data-auth → (摘要 → 确认 → 写 Action → 写后复查)
```

| 阶段 | 动作 | Phase Gate | 产物 |
| --- | --- | --- | --- |
| 0 | 加载 `Skill: sharedev-data-auth`，按意图分流（基础权限 / 临时权限 / 操作中心） | — | 分流结论 |
| 1 | 基础权限：`common-privilege pull --all` 拉取远端基线（仅查看可用 `list`） | — | 本地 XML 基线 |
| 2 | 解析目标对象与 `PermissionType`（1 私有 / 2 公开只读 / 3 公开读写）；用户只说「公开」必须追问 | — | 确定性参数 |
| 3 | 生成变更摘要（操作、对象/规则、当前值 → 目标值、影响范围） | ✅ 用户确认摘要 | 确认门禁 |
| 4 | 执行写入：基础权限走 `update` → `push`；操作中心走对应 action | **部署确认** | 远端变更 |
| 5 | 写后复查：基础权限 `pull` 确认 `unchanged`；规则类回读 list 条数；权限变更重查功能权限 | — | 验证结论 |

### 红线与要点

- **`PermissionType` 1=私有、2=公开只读、3=公开读写**；用户只说「公开」时**必须追问**是只读还是读写，禁止猜测。

- **基础权限修改必须先 `pull --all`**：即使本地已有文件，远端也可能已变更。仅查看场景用 `list`。

- 只改 `PermissionType`，保留其它字段；不得凭空编造 content JSON。

- `push` 与临时权限批量删除**不可逆**，必须单独确认；`data-privilege-basic-reset` 作用于**当前企业全部对象**，不是单个对象，用户说「重置某个对象」时必须先澄清。

- `tenantId` / 企业 ID **只取当前企业**，由操作中心注入；禁止让用户填写或覆盖。`--target-out-tenant-ids` 等仅用于**外部**租户。

- 共享规则 v1（`SharedRuleIds` 等 PascalCase）与规则组 v2（`sharedRuleGroupIds` 等小驼峰）是**两套模型**，用户未指明版本且上下文无法判断时先询问。

- `team-role-*` 的对象标识是 `--role-type`，不是对象 API Name。

- **不得用 N-2 修改角色定义或角色成员** —— 那属于 N-1；两者不互相改走。

### 已知限制（实测，非推测）

- `common-privilege pull` / `list` 依赖远程接口 `access data-auth get-common-privilege-list`，部分租户**未开通**，报 `COMMAND_NOT_FOUND Unknown subcommand "data-auth" for "sharedev access"`。此时基础权限改走 `data-privilege-basic-save` / `data-privilege-basic-reset` action 通道（两者语义等价）。`update` 只改本地文件，不受影响。

- `data-field-share-create` 的 `--rules` **必须用精确键名与大写枚举**：键名 `fieldName` / `operate` / `ruleOrder` / `fieldType`；`operate` 只认大写 `IS` / `ISN` / `IN` / `NIN`（小写、空串、缺失会触发后端 HTTP 500，**不是接口不稳**）；`receives` 键名 `permission` / `receiveType` / `receiveId` / `receiveCascade`（employee=`receiveType:2`）；`--rule-parse` 必传。可用 `sharedev-config-package-migrate/scripts/data_auth_import.py` 的 `normalize_rules` / `normalize_receives` 做本地预校验。

### 关键命令

| 操作 | 命令 |
| --- | --- |
| 拉取基础权限基线 | `cd <enterpriseRoot> && sharedev data-auth common-privilege pull --all` |
| 只读查看基础权限 | `cd <enterpriseRoot> && sharedev data-auth common-privilege list` |
| 改单个对象权限 | `cd <enterpriseRoot> && sharedev data-auth common-privilege update --apiName <Obj> --data '<json>'` |
| 发布权限到线上 | `cd <enterpriseRoot> && sharedev data-auth common-privilege push --apiNames <Obj1,Obj2>` |
| 共享规则列表 | `cd <enterpriseRoot> && sharedev data-auth data-share-rule-list --page-number 1 --page-size 20` |
| 字段共享列表 | `cd <enterpriseRoot> && sharedev data-auth data-field-share-list --page-number 1 --page-size 20` |
| 团队角色列表 | `cd <enterpriseRoot> && sharedev data-auth team-role-list` |
| 功能开关查询 | `cd <enterpriseRoot> && sharedev data-auth data-auth-config-query`（10 未启用 / 20 已启用） |
| 功能开关更新 | `cd <enterpriseRoot> && sharedev data-auth data-auth-config-update`（11 关闭 / 21 开启） |

> 📎 41 个命令的逐条参数见 `sharedev-data-auth/references/commands.md`。

***


***

## Template G: 样例数据可选链（opt-in）

```
[样例数据确认闸 🚫] → sharedev-mock-data（内部 Phase A→H）→ 数据残留声明
```

**定位：** Template G 是唯一一条 **opt-in 链**——编排器永远不得把它自动注入其他链（A~F/H~N）。它解决"配置/开发完成后需要真实样例数据做验证"的场景，但业务数据写入的风险边界决定了它必须用户显式触发。

| 阶段 | 动作 | Phase Gate | 说明 |
|------|------|-----------|------|
| G0 | 识别需求中出现"造样例数据/测试数据/批量造记录/清理 mock"字样 | — | 仅当**用户本轮输入**明确点名；由会话先例、`deliverables/mock_data/` 既有产物或已部署 Mock 函数推断的一律不算 |
| G1 | 🚫 **样例数据确认闸（硬停止）** | ✅ 用户明确同意 | 用 `request_user_input` 展示：目标对象、行数、是否复用 `MockDataGenerator__c`/`MockDataCleaner__c`、清理策略与残留风险；未确认则该节点从链中移除，主链继续 |
| G2 | `Skill: sharedev-mock-data` | ❌ 技能内部自管 | 由 mock-data 自身 Phase A→H 执行（取证→写池+校验→函数→双检→审查 E→发布 F→实测 G→清理 H），其 E/F(H purge) 硬停止**独立存在**，G1 不替代任何一次 |
| G3 | 收尾声明 | — | 向用户复述：已造数据范围、`mock_data` 记录文件位置、未清理残留及后续清理入口 |

**与主链的关系：**

- G 链不进入强制部署顺序（它写的是业务数据，不是元数据）；若需新建 Mock APL 函数，函数的 push 仍归主链 APL 步骤（步骤 9）管辖，遵循 compile+analyze 双检。
- 与其他链组合时（典型：Template C/E 完成后"造数验证布局与场景"），主链先完成部署确认，G 链在**之后**单独过 G1 确认闸；两闸不可合并。
- 用户本轮直接说"造/清理 mock 数据"时，G1 可与需求确认合并展示，但确认文本必须显式包含行数、对象与清理策略；"继续"不算通过 G1。

**红线：**

- 编排器不得以"上次也用了 mock-data""会话里联合用过"为由调度本链——**同会话先例不是授权**。
- 不得绕过 `sharedev-mock-data` 手写样例数据脚本或直调数据接口。
- 清理只做 `purge=false` 作废路径；`purge=true` 必须走 mock-data 的 Phase H 单独授权。

---

