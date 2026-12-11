# Phase 5 推送段固定动作与判读（runbook）

SKILL.md Phase 5 的执行细节：按包内实际存在的段，**推到哪段读哪段**。执行规则（串行/并行、`repush_loop.py` 多轮收敛、时间戳）见 SKILL.md Phase 5；规则依据见 SKILL.md 铁律区。所有命令 cwd = `<enterpriseRoot>`。

## 布局段固定动作序列（踩坑代价最高的两处）

```bash
# 1) fields/ 守卫：把首轮未创建成功的字段 XML 移出（整包捎带会触发许可校验）
python3 <scripts>/layout_bundle_guard.py quarantine \
  --fields-dir tenant-config/objects/<obj>/fields \
  --api-names <未成功字段,逗号分隔> \
  --tmp-dir .sharedev/tmp/deferred-fields-<date>
# 2) 更新路径布局合并远端 _id（新建路径布局直接推）
python3 <scripts>/layout_id_merge.py --pkg <packageRoot>/tenant-config/objects/<obj>/layouts \
  --work tenant-config/objects/<obj>/layouts --object <obj> \
  --apis <api1>,<api2> --types detail,list
# 3) 逐布局推送（detail/edit 先，list 后）；含 UI 事件的 edit 布局：先按铁律 13 重建 events，
#    与 push 同序列原子提交（防失败回写吞掉修改）
sharedev object-dev layout push --objectApiName <obj> --layoutApiName <api> --type <type>
# 4) UI 事件挂载验证：pull 回读 ui_event_ids 应为非空目标端新 id；随后回填各事件 _id 并复推验证幂等
# 5) 布局全部成功后：guard restore 回填可推字段，进入第二轮 repush_loop
```

## 对象段固定动作（`define_type=custom` 必做，铁律 3）

object push 成功 → 取目标端 `field list` 与 `system-fields.md` 规范集合做差集（源端 extra 仅作线索）→ 缺失字段按规范定义在 `fields/` 生成 XML → **重跑 object push（禁用单字段 field push）** → 重推引用布局。差集为空才算本段 completed。

## APL 段固定序列

`apl create`（空参数不传 `--parameters`）→ **包内源码回覆盖**（create 覆盖了本地文件）→ `apl compile` 逐个检查 → push 可编译函数（`-m` 备注）→ 编译失败的登记 blocked 并关联引用方（按钮/流程）。

## 流程段描述前置（工作流 + 审批流，部署前必做，铁律 20）

`python3 <scripts>/fill_flow_desc.py <enterpriseRoot>`（幂等，可用 `--dry-run` 先看影响面），固定排在 `approval-dev deploy` / `workflow-dev create-definition` 之前——空描述会被部署拒绝。

## 审批流段

先 `python3 <scripts>/flow_person_remap.py --dir tenant-config/approval --admin-id <userId>`（person→当前管理员、role→相对角色），再逐个 deploy。

## 数据权限段（包内存在 `tenant-config/data-auth/` 时，铁律 16.5）

先构建 ID 映射表，再重建：

```bash
# 1) 用包内 index.json 的 references 清单，逐类查明目标端对应 ID，写成 idmap.json
#    结构：{"employee":{"1000":"1000"},"department":{"999999":"999999"},
#           "role":{"<源roleCode>":"<目标roleCode>"}}
#    人员：sharedev org-dev user query --name <姓名>
#    部门：sharedev org-dev department query --name <部门名>
#    角色：sharedev access role queryAllBusinessRoles --data '{}'
# 2) 先干跑核对命令序列与未映射项
python3 <scripts>/data_auth_import.py --pkg <packageRoot> --id-map idmap.json --dry-run
# 3) 正式重建（默认缺映射跳过并登记；要强校验用 --on-missing fail）
python3 <scripts>/data_auth_import.py --pkg <packageRoot> --id-map idmap.json \
    [--only share-rules-v1,share-rules,team-roles,field-shares,temporary-privileges,basic-privilege,switches]
# 4) 读回验收
sharedev data-auth data-share-rule-list --page-number 1 --page-size 200   # v1，TotalCount
sharedev data-auth data-share-rule-group-list --page-number 1 --page-size 50
sharedev data-auth data-field-share-list --out-receive false --describe-api-name -1 \
    --permission -1 --status -1 --page-number 1 --page-size 200          # 字段共享（必须带哨兵）
sharedev data-auth team-role-list
sharedev data-auth data-auth-config-query
```

固定动作与判读：

| 现象 | 含义与处置 |
|---|---|
| `unmapped_refs > 0` | 该脚本判 `incomplete`，按提示补 `--id-map` 后重跑，**不得当成成功** |
| `team-role-list` 数量 = 源端数量 | 同名角色走 `skip-exists`，属幂等，不是没执行 |
| `team_roles` 里 `newRoleType` | 目标端自增的新 roleType，后续启停/更新均用它 |
| 开关 `changed: 0` 且 `verified` 未出现 | 目标端已一致，无需改动 |
| `field-shares` / `temporary-privileges` 为空且 availability 标 failed | 该租户接口不可用，写进交付缺口，不要重试 |
| `common-privilege` 报 `COMMAND_NOT_FOUND` | 基础数据权限通道未开通，改 `data-privilege-basic-save` 按清单重建或判 deferred |
| `share-rules-v1` 报 `silent_noop` | upsert 返回 OK 但 list 条数未达预期（v1 在该租户静默不落地），**不得判成功**，登记缺口 |
| `field-shares` 报 blocked（无明细文件） | 源包只有规则列表无 `field-shares-detail.json`，无法重建字段条件组，判 deferred |
| `field-shares` 报 invalid / precheck_blocked | `rules`/`receives` 参数不合法，已被 `normalize_rules`/`normalize_receives` 本地拦截（未发网络请求）。按 log 中 `operate` 枚举要求修正后重跑，这不是接口故障 |
| `field-shares` 报 failed 且响应含 `HTTP 500` | 归一化后仍 500 才是真实服务端错误；先确认 `operate` 为大写合法枚举、`--rule-parse` 已传，再判服务端 |

## 角色段（包内存在 `tenant-config/roles/roles.json` 时，铁律 16.5）

数据权限之后执行，三段顺序固定（角色定义 → 功能权限 → 成员关系）：

```bash
# 1) 干跑：核对 roleCode 解析、权限增量、成员分流与未映射项
python3 <scripts>/role_import.py --pkg <packageRoot> --id-map idmap.json --dry-run
# 2) 正式重建（--only roles,permissions,members 任意子集）
python3 <scripts>/role_import.py --pkg <packageRoot> --id-map idmap.json \
    [--only roles,permissions,members]
# 3) 读回验收
sharedev access role queryAllBusinessRoles --data '{}'
sharedev access role queryBusinessRoleMembers --data '{"roleCodes":["<目标roleCode>"]}'
```

固定动作与判读：

| 现象 | 含义与处置 |
|---|---|
| `roles` 大量 `skip-preset` | 预置角色（roleType≠2）目标租户自带同套，跳过是正确行为，不是没执行 |
| `roles` 出现 `skip-exists` | 同名自定义角色已存在，走 roleName 匹配复用其 roleCode，属幂等 |
| `permissions` 报 `no_permission_baseline` | 源包 `permissions=null`（源租户 `queryBusinessRolePermissions` 不可用），**按「无基线不覆盖」跳过**，不得清空目标端权限 |
| `members` 报 `unmapped` | 成员 userId 未在 idmap `employee` 段映射，按提示补映射后重跑，不得当成成功 |
| `members` 报 `write_ineffective`（silent_noop） | 写接口返回 OK 但回读成员数未增加（实测部分写命令存在假成功），以回读裁决，登记缺口 |
| 业务成员分流 | 按成员是否已有主角色分流：有主角色的走 `addBusinessRolesToPerson`（兼属），无主角色的走 `addPeopleToBusinessRole`（主属）；管理成员走 `addPeopleToManagementRole`，脚本自动选择 |

## 流程布局段（包内存在 `namespace=flow` 的布局时，铁律 16.6/16.7）

与普通 detail 布局**分开推**，不走 bundle guard / `_id` merge / 布局分配：

```bash
# 1) 先干跑看依赖顺序（从布局 → 主布局）
python3 <scripts>/flow_layout_push.py --pkg <packageRoot> --dry-run
# 2) 正式推送（自动 push 后 pull 回读校验）
python3 <scripts>/flow_layout_push.py --pkg <packageRoot> [--only Obj1,Obj2]
# 3) 只做回读校验（不推送）
python3 <scripts>/flow_layout_push.py --pkg <packageRoot> --verify-only
```

判读：

| 现象 | 含义与处置 |
|---|---|
| 脚本报 `从布局 N 个 → 主布局 M 个` | 依赖顺序已排好，master 一定在 child 之后推 |
| `namespace=` 不是 flow | CLI 未带 `--namespace flow`，流程布局落错命名空间，必须删掉重推 |
| `flow_ui_version < 820` | 版本被降级（常见于用旧模板覆盖），需修复 XML 后重推 |
| `buttons 非空` / `enable_mobile_layout=true` | 违反流程布局规格，服务端可能静默忽略，须清洗后重推 |
| `缺 type=form 组件` | `form_component` 被放进 `tabs` 或在排布里未引用 |
| 主布局推送失败且报从布局不存在 | 从对象流程布局未先落地，单独补推该从布局后再推主布局 |
| push 报 `Remote layout saved, but local synchronization failed` | **不是失败**（铁律 16.7）：远端已保存，只回读裁决，不重推 |
| 主布局 `multi_table` 的 `flow_layout_api_name` 回读变空 | 从布局未部署或 API 名写错，先确认从布局已在 `--namespace flow` 下存在 |

## 查重规则段（包内存在 `duplicate-rules/` 时，铁律 8.5）

与验证规则同批、排在按钮之前：

```bash
# 1) 结构体检 + 命令预览（重点看 pending_rules 嵌套与 NEW/TOOL 差异）
python3 <scripts>/duplicate_rule_push.py --pkg <packageRoot> --dry-run
# 2) 正式推送（自动 push → pull 回读验服务端 id）
python3 <scripts>/duplicate_rule_push.py --pkg <packageRoot> [--only Obj1,Obj2]
# 3) 只回读校验
python3 <scripts>/duplicate_rule_push.py --pkg <packageRoot> --verify-only
```

判读：

| 现象 | 含义与处置 |
|---|---|
| `320001401 本对象查重规则和联查查重规则不可以都为空` | **不是接口不可用**：`pending_rules.rules` 缺失或为空，修正结构后重推（铁律 8.5） |
| `COMMAND_NOT_FOUND Unknown subcommand "duplicate-rule"` | 该通道确实不可用；先用 `object-dev layout list` 做对照排除登录问题，再用 `--debug` 看 `Open API response` |
| TOOL 回读出现 `sort` | 服务端清理了非法规格；确认包内 TOOL 无 `sort`、`wheres=\"[]\"` |
| 回读 `id` 为空 | 未真正落库，视为失败，不得标 completed |
| 同对象 NEW 规则 `sort` 重复 | 服务端按优先级取最高，重复会导致行为不确定；推送前调整 |
| push 报 pre-pull 失败 | push 内部固定先 `duplicate-rule list`；`--skipOverwriteConfirm` 无法绕过，需先修通道或降级为 deferred |
