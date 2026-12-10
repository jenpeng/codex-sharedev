# 按相关团队（relevant_team）过滤查询（来自实战）

> 需求出现「我是团队成员的单据」「按相关团队过滤」「查某人所在团队负责的客户」这类语义时**必读**，禁止直接写 `relevant_team.xxx` 点路径。

> **触发时机：** 需求出现「我是团队成员的单据」「按相关团队过滤」「查某人所在团队负责的客户」这类语义时，必须先读本节，**禁止直接写 `relevant_team.xxx` 点路径**。

**错误写法（编译能过，过滤不生效）：**

```groovy
// ❌ 试图穿透 embedded_object_list 过滤其子字段
.queryTemplate(QueryTemplate.AND(
    ["record_type": QueryOperator.IN(accountTypes)],
    ["relevant_team.teamMemberEmployee": QueryOperator.IN(userIds)]
))
```

**根因：**
- `relevant_team`（相关团队）在几乎所有预置对象上都存在（AccountObj / ProductObj / QuoteObj / EnterpriseInfoObj …），字段类型是 **`embedded_object_list`**（嵌入式对象集合），不是普通引用字段；`teamMemberEmployee` 只是团队成员结构体里的**键名**，不是当前对象上可查询的列。
- `queryTemplate` 只能过滤**当前对象自身的字段**（`_id`、`name`、`owner`、`record_type`、`account_id` …）。官方文档中所有 QueryTemplate 示例均只使用自身字段，**无任何点路径示例**，不支持「穿过」关联字段去过滤关联结构里的子字段。
- 🔴 **权威依据**：`SelectAttribute.validateFilterField`（是否校验筛选字段）在 7.6 之后**默认为 true 且改为 false 不生效**（`2.ObjectDataAPI.md` SelectAttribute 字段表）。即平台会强制校验过滤字段合法性，点路径会被直接拒绝，**没有任何「关掉校验」的绕法**。
- 本租户 `dev-metadata/objects/` 下**没有独立的团队成员对象**，因此「从团队成员对象反向查」在 APL 中**没有可用路径**，不要按这个思路设计。

**方案 A — 优先用对象自身可查字段表达业务意图（能表达就不要碰团队）**

| 业务语义 | 自身可查字段 | 写法 |
|---|---|---|
| 某人负责的 | `owner`（employee） | `["owner": QueryOperator.IN(userIds)]` |
| 某部门归属的 | `data_own_department`（department） | `["data_own_department": QueryOperator.IN(deptIds)]` |
| 挂在某客户下的 | `account_id` 等关联字段 | `["account_id": QueryOperator.EQ(targetAccountId)]` |

**方案 B — 跨对象条件：先查关联对象取 `_id` 列表，再 `IN` 回查本对象**

```groovy
// 第一步：过滤条件全部是「被查对象自身的字段」
def (Boolean error, QueryResult result, String msg) = Fx.object.find(
    "ContactObj",
    FQLAttribute.builder()
        .columns(["_id"])
        .queryTemplate(QueryTemplate.AND([["account_id": QueryOperator.EQ(targetAccountId)]]))
        .limit(100).skip(0).orderBy(["_id": 1]).build(),
    SelectAttribute.builder().build()
)
if (error) { log.error("查询联系人失败: ${msg}") }
List contactIds = result.dataList.collect { x -> x._id }

// 第二步：用 ID 列表回查本对象自身字段
[["_id": QueryOperator.IN(contactIds)]]
```
- 关联字段（如 `account_id`）是**当前对象自己的字段**，可以直接匹配它的值；查的是 `account_id` 本身的值，而不是穿过它查 `account_id.xxx`。
- 🔴 `FQLAttribute.limit` 默认 **10**、上限 **100**；ID 列表可能超过 100 时必须用 `skip` 翻页取全，否则静默丢数据。

**方案 C — 按团队成员过滤（推荐）：`needRelevantTeam(true)` 一次带出团队 + 内存筛选**

`SelectAttribute` 有官方开关 **`needRelevantTeam`**（是否需要相关团队，默认否）。开启后查询结果直接携带团队数据，**一次调用拿全，不需要循环逐条请求**。

```groovy
def (Boolean error, QueryResult result, String msg) = Fx.object.find(
    "AccountObj",
    FQLAttribute.builder()
        .columns(["_id", "name", "record_type", "owner", "relevant_team"])
        .queryTemplate(QueryTemplate.AND([["record_type": QueryOperator.IN(accountTypes)]]))
        .limit(100).skip(0).orderBy(["_id": 1]).build(),
    SelectAttribute.builder().needRelevantTeam(true).build()
)
if (error) { log.error("查询客户失败: ${msg}") }

List matched = result.dataList.findAll { x ->
    List team = x.relevant_team as List
    team && team.any { m -> m.teamMemberEmployee == userId }
}
```
- 团队结构体的键：`teamMemberEmployee`、`teamMemberRole`、`teamMemberPermissionType`、`teamMemberType`、`outTenantId`、`teamMemberName`。
- ⚠️ 官方文档只定义了 `needRelevantTeam` 开关与团队成员键名，**未给出返回体样例**；首次落地必须先 `log.info` 打印一条返回记录，确认 `relevant_team` 的实际嵌套形态后再写筛选，禁止凭猜测直接上线。
- 🔴 团队过滤发生在**内存**而非 SQL：`limit` 限制的是**过滤前**的行数。因此必须 `skip` 翻页取全量候选，否则结果不完整（这是该方案最容易踩的坑）。

**方案 D — 单条详情场景才用 `getTeamMember`**

```groovy
// 签名是单条 dataId，不接受 List；仅适用于已确定单条记录的场景
List team = Fx.object.getTeamMember("AccountObj", accountId).result() as List
Boolean hit = team.any { x -> x.teamMemberEmployee == userId }
```
- 🔴 **禁止**用它在 `each` 里逐条扫候选集：既违反「禁止循环内 API 调用」，又计入 `Fx.object` **300 次/函数** 上限（`limit.md`）。批量场景一律走方案 C。
- 团队成员**写**接口（`addTeamMember` / `editTeamMember` / `deleteTeamMember` / `changeOwner` / `batchChangeOwner` / `addOutTeamMember`）另有 **100 次/函数** 上限，与读接口分开计。

**方案 E — 业务意图其实是「某人能看到哪些数据」时，用数据权限开关**

```groovy
SelectAttribute.builder().filterByDataRight(true).build()   // 按数据权限过滤（默认 false）
```
- 相关团队在 CRM 里本质是**数据权限**来源之一；需求说「我能看到的 / 团队可见的」时，`filterByDataRight(true)` 往往比手工筛成员更准确，优先与用户确认意图。

**写团队相关查询前的自检清单：**
1. 过滤键里含 `.` 吗？含 → 一定是错的（`validateFilterField` 强制校验，关不掉），改用方案 B/C。
2. 业务意图其实是「负责人 / 归属部门」吗？是 → 用方案 A，不要绕团队。
3. 业务意图是「某人可见的数据」吗？是 → 先与用户确认能否用方案 E。
4. 用方案 C：是否已 `skip` 翻页取全候选？内存筛选前是否确认行数已覆盖全部匹配数据？
5. 用方案 D：是否确为单条场景？出现在循环里就是错的，改方案 C。
6. `limit` 是否显式设置且 ≤ 100？

