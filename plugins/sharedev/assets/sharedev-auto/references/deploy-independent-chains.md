# 独立配置链部署（Template H / I / J / K / M / N）与只读运维链（L）

## 独立配置链部署（Template H / I / J / K / M / N）

Template H（PaaS 应用/视图）、Template I（自建应用/菜单）、Template J（ERP-DSS 连接器）、Template K（云星空 ERP Sync Data V1 集成流）、Template M（Web/App 主导航）、Template N（权限管理：N-1 角色—人员关系 / N-2 数据权限）均为**独立配置链**，不插入 CRM `Object → … → PWC` 顺序，也不改走 Template B/C。Template K 不要并入 Template J；Template M 不要改走 Template H/I；Template N 不要改走 C/H/I/M，N-1 与 N-2 也**不互相改走**，且 N-1 **不含角色定义变更**。

### Template N-2（数据权限）

编排器职责：分类 → 需求确认 → 加载 `Skill: sharedev-data-auth` → 意图分流（基础权限 / 临时权限 / 操作中心）→ 只读直通，或按 L1/L2 走写入 → **部署确认**后才执行写 Action。

分闸：只读查询与 `common-privilege pull` 可直通；`push`、临时权限批量删除、操作中心写 Action 必须单独授权。

- cwd 必须 `<enterpriseRoot>`
- 基础权限修改先 `common-privilege pull --all`；只改 `PermissionType`，保留其它字段
- `PermissionType`：1 私有 / 2 公开只读 / 3 公开读写；用户只说「公开」必须追问
- `push` 与 `data-temporary-rights-batch-delete` **不可逆**，执行前展示筛选条件与影响范围并确认
- `data-privilege-basic-reset` 作用于**当前企业全部对象**，不是单对象
- `tenantId` 只取当前企业，由操作中心注入；禁止让用户指定
- 共享规则 v1 与规则组 v2 是两套模型，未指明版本先询问
- `team-role-*` 用 `--role-type` 定位，不是对象 API Name
- **已知限制**：`common-privilege pull/list` 在部分租户未开通（`COMMAND_NOT_FOUND`），改走 `data-privilege-basic-save` / `data-privilege-basic-reset` action 通道
- 字段共享 `create` 的 `--rules` 必须用 `fieldName`/`operate`/`ruleOrder`/`fieldType`，`operate` 只认大写 `IS`/`ISN`/`IN`/`NIN`（否则 HTTP 500 或 320002500）

内部顺序：意图分流 → （基础权限）`pull` → 解析 `PermissionType` → **摘要确认** → `update` → **部署授权** → `push` → 写后复查；操作中心类走「查询当前状态 → 计算增量 → 摘要 → 确认 → 写 → 复查」。

### Template J（ERP-DSS 连接器配置综合）

编排器职责：分类 → 需求确认 → 加载 `Skill: sharedev-erpdss-std-connector` → 技能内部 HARD-GATE（文档路径、dcId）→ **部署确认**后再进入阶段2/3。技能原文写「compile 通过后直接 push，不问代码审查」；在 sharedev-auto 下仍受编排器部署确认 HARD-GATE 约束。

分闸：对象导入（J-2）与 APL compile/push/bind（J-3a/J-3b）可分开授权。未给真实 host/账号禁止把文档示例 `erp_api_user` / `example-password` / `https://your-erp-host` 当真推送。

- cwd 必须 `<enterpriseRoot>`
- wrapper 路径：`<spec-dir>/skills/sharedev-erpdss-std-connector/scripts/sharedev_yaml_wrapper.py`
- 系统 Python 无 yaml 时用 `/tmp/erpdss-venv`
- 不要 `object-dev object push`，不要改走 `sharedev-apl-implement`
- 已存在 APL：`pull` 再定向改源码；平台无 `apl update/delete`

内部顺序：阶段0 选定 dcId → 阶段1 本地 YAML → **部署授权（对象导入）** → 阶段2 import → **部署授权（APL compile/push/bind）** → 阶段3 → 阶段4 验证。

### Template K（云星空 ERP Sync Data V1 集成流）

编排器职责：分类 → 需求确认 → 加载 `Skill: sharedev-erpdss-k3cloud` → HARD-GATE（Excel 必需；多候选才问 `dcId`）→ **只读预检** → **部署确认**后再 `--execute`。技能默认只预检；在 sharedev-auto 下仍受编排器部署确认 HARD-GATE 约束。

分闸：预检（K-0）与 `--execute`（K-1）、确认页补齐（K-2）、已启用流更新、字段刷新可分开授权。未授权禁止 `--execute`。

- cwd 必须 `<enterpriseRoot>`
- 批量入口：`<spec-dir>/skills/sharedev-erpdss-k3cloud/scripts/run_v1_batch_pipeline.py`
- 不要手工串联 `parse_excel.py`、确认页生成、单流执行
- 实时元数据为准；模板不得注入 API Name / 选项 value
- 禁止 Cookie/内部 HTTP；`UNCERTAIN` 不得重试
- 验收只认 `08-verification-report.json.verified=true`
- 不要改走 Template J/B/C

内部顺序：Excel 解析 → 实时元数据预检 → **部署授权（`--execute`）** → 确认页补齐 → 回读验收。

### Template M（主导航配置）

编排器职责：分类 → 需求确认 → 加载 `Skill: sharedev-main-navigation` → 技能内部 HARD-GATE（先读 Web/Mobile schema；创建前 list 查重；更新前 list 唯一定位 + pull 读全量基线）→ **本地 XML 读回校验** → **部署确认**后 `push`。技能默认只查询/只写本地 XML；在 sharedev-auto 下仍受编排器部署确认 HARD-GATE 约束。

分闸：查询（M-0）与本地 XML 生成、远端 `push`（M-1）可分开授权。只查询不得触发任何写入。

- cwd 必须 `<enterpriseRoot>`

- XML 路径：Web `tenant-config/web-navigations/<apiName>.web-navigation.xml`；App `tenant-config/mobile-navigations/<id>.mobile-navigation.xml`

- **禁止** Skill 创建、拼接、覆盖或字符串修改导航 XML；CLI 独占 XML 写入与远端同步

- 适用范围必须走 `sharedev-scope-resolver`；Web Create `allowAll=false`、`required=true`（客户必须明确选择），App Create `defaultPolicy=all`

- Web 全集团用真实部门候选，禁止 `DataID=all/DataType=0`

- 名称 ≤20 字（Web）、可见应用 ≤8 个；更新时保留未修改字段与未知字段

- `LEGACY` 模式范围冲突默认 409；仅用户明确同意迁移才用最新基线 + `REPLACE_EXISTING`

- push 后必须读回 XML 并再次 list；不一致时停止，不自动重复 push

- 不要改走 Template C/H/I；只读 list 不进入部署确认

内部顺序：schema → list 查重/候选 → 范围解析 → create/pull 本地 XML → 读回校验 → **部署授权（push）** → 回读复核。

### Template N-1（角色管理）

编排器职责：分类 → 需求确认 → 加载 `Skill: sharedev-role-management` → preflight（settings / `access role --help` 探针 / 新增人员前 `org-dev user query` 有效性证明）→ 只读直通或快照流程 → **部署确认**后才执行写 Action。

分闸：只读查询与快照生成（N-0）、远端写 Action（N-1）可分开授权。只读查询**不进入部署确认**。

- cwd 必须 `<enterpriseRoot>`

- **能力边界：不支持新建/编辑/删除角色定义、增删改权限项、整体替换人员全部角色**——此类需求停止并说明需 CRM 管理后台完成

- 只读查询直通、不生成快照；写操作必须走 `prepare → edit → review → apply → refresh`

- 快照路径：`<workspaceRoot>/<enterpriseEA>/tenant-config/roles/role-snapshot.xml`（**唯一一份**，无时间戳副本/`latest`）

- 写 Action 是唯一远端写入，**仅在部署确认授权后才可加 `--yes`**；禁止绕过 XML 快照直接写

- 新增人员必须 `sharedev org-dev user query --name` 证明员工有效；`queryUserAllRoles` 不能作为有效性证明

- CRM 主角色保护：已有主角色 → `addBusinessRolesToPerson`（`crmRoleCodes` 含原主角色 + 新增角色）；无主角色且加多个 → 必须让用户指定主角色；**移除命中任一 `defaultRole` → 整批停止**

- 单个写 Action ≤30 条关系；`429/500/超时`不得直接重试；批次失败停止后续，不自动补偿/回滚

- 写后必须复查；管理角色异步，`OK` 后每 2 秒轮询、最多 3 次，未复查不得标 `changed`

内部顺序：preflight → prepare（生成快照）→ edit → review（校验 + 重算 hash 防 stale + 分批 + 主角色分流 + 摘要确认）→ **部署授权（apply）** → refresh（写后复查，管理角色 2s×3）。

---

## 独立只读运维链（Template L）

Template L（ERP Sync Data 咨询与运维排障）是**独立只读运维链**，不是配置交付，不要并入 H/I/J/K/M/N 推送硬停止默认名单，也不改走 Template J/K/B/C。

编排器职责：分类 → 需求确认 → 加载 `Skill: sharedev-erpdss-ops` → 意图分流 → 只读证据链。默认跳过 PRD/Arch/Plan，**也不进入部署确认**。

- 咨询型：只走 L-0 知识库，不索要企业/时间/数据 ID
- 同步失败：并行知识库 + 本次运行证据（L-1 映射 / L-2 日志）
- 混合：通用与实例分开陈述
- 写操作（重试、刷新临时数据、删除中间表、修改集成流或连接器）必须另单列并获授权
- 字段字典刷新转交 Template K 的 `--refresh-k3-fields`，本链不直接执行
- 禁止 fx-ops、SQL、Cookie、内部 HTTP、伪造知识库链接

内部顺序：意图分流 → 只读证据链（咨询知识库 / 数据 ID 优先 / traceId 直接日志 / 名称收敛 `ployDetailId`）→ 结论门槛（`FOUND` / `NOT_FOUND` / `AMBIGUOUS` / `UNAVAILABLE`）。

---

