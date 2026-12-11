# 数据权限导出细节（Phase 3b 详参）

数据权限的绝大部分能力是**操作中心直调**，没有本地文件通道；只有 `common-privilege` 有 XML 本地文件，且该通道在部分租户未开通（报 `COMMAND_NOT_FOUND Unknown subcommand "data-auth" for "sharedev access"`）。因此数据权限不能靠 pull 落盘，必须用 list 命令取全量再转成可重放 JSON（入口命令见 SKILL.md Phase 3b）。

## 产物明细（`tenant-config/data-auth/`）

| 文件 | 内容 | 可重建性 |
|---|---|---|
| `share-rules-v1.json` | 共享规则 v1（PascalCase 模型，与 v2 规则组不同套） | ✅ 可重建，但 v1 在部分租户「返回 OK 静默不落地」，安装侧必须回读验证 |
| `share-rule-groups.json` | 共享规则组 v2 | ✅ 可重建（`groupId` 记作 `sourceGroupId`，仅追溯用） |
| `team-roles.json` | 团队角色（含 `sourceRoleType` 线索） | ✅ 可重建，但 `roleType` 目标端自增，安装侧必须读回 |
| `field-shares.json` | 字段共享规则列表 | ✅ 可重建（**list 必须带哨兵参数**，见下） |
| `field-shares-detail.json` | 字段共享明细（逐规则回读 rules/receives，供安装侧重建） | ✅ 可重建；无明细时安装侧 blocked |
| `temporary-privileges.json` | 临时权限「对象级配置」（开关/回收方式/有效期/等级） | ✅ 可重建（对象清单需并集，见下） |
| `config-switches.json` | 功能开关现状（`10`/`20` 语义） | ✅ 可重建（更新须转 `11`/`21`） |
| `common-privilege/` | 基础数据权限 XML（148 个对象） | ✅ 可重建（安装侧走 `data-privilege-basic-save`） |
| `index.json` | 各类数量、可用性、引用 ID 清单、gaps | — |

## 实测接口坑（必须按此实现）

| 接口 | 坑 | 正确做法 |
|---|---|---|
| `data-field-share-list` | 不带过滤参数时后端默认过滤，**恒返回 0 条**，且 `success=true` 假成功 | 必须传 `--out-receive false --describe-api-name -1 --permission -1 --status -1` |
| `data-field-share-list` | 返回对象名在 `entityId` 字段 | 明细回读取 `entityId`，不要读 `describeApiName` |
| `data-field-share-list` | 规则条件用 `fieldValue` 数组 + `operate` 为 `EQ/ISN` 等平台枚举 | 导出原样保留；安装侧归一化（IS/ISN/IN/NIN + value） |
| `data-share-rule-list`（v1） | 字段是 `DataSourceType/DataSourceID`（来源）+ `TargetType/TargetID`（接收）+ `ObjectDescribeApiName`（单数），**没有** `shareIds/receiveIds` | 导出解析成 `sourceRef/targetRef`；`DataSourceType` 实测 1=员工 2=部门 4=角色（与 v2 的字符串前缀 0/2/4 是两套编码） |
| `data-share-rule-list`（v1） | 已删除角色会以 `__NOT_EXIST_ROLE__` 出现 | 记 gaps（`dangling_ref`），不臆造 |
| `data-temporary-privilege-list` | `data-available-object-list` 的 174 个对象**不含 AccountObj/ContactObj** 等内置对象 | 对象清单取「可用清单 ∪ dev-metadata 全量 ∪ 内置兜底」并集再查 |
| `common-privilege pull` | XML 写在 **cwd** 的 `tenant-config/data-auth/common-privilege/`，不是 `--out`；成功时也可能无 JSON 回包 | 以「cwd 产物目录有 XML」为判据，归位到导出目录后清理 cwd 残留 |

## 引用 ID 已结构化

`shareIds`/`receiveIds` 这类 `前缀_ID` 字符串会拆成 `shareRefs`/`receiveRefs`，形如 `{"type":"employee","id":"1000","cascade":false}`。实测前缀编码：

| 前缀 | 主体 | 备注 |
|---|---|---|
| `0` | 员工 | `0_1000` |
| `2` | 部门 | `2_999999`；后缀 `_c` 表示级联，如 `2_999999_c` |
| `4` | 角色 | `4_<roleCode>`，roleCode 是字符串不是数字 |
| `1` / `3` | 圈选部门 / 用户组 | 未实测，按同构处理 |

`index.json.references` 汇总所有需要目标端重新映射的主体 ID，是安装侧 `--id-map` 的输入来源。

## 导出侧铁律

`groupId`、团队角色 `id`、租户/审计字段一律不进交付语义；ID 映射缺口写进 `gaps`，不得凭记忆补 ID。
