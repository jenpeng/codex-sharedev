# 平台与 CLI 实测坑（本技能结论的来源）

每条都是本轮真实踩到或用取证排除的，写函数前先过一遍。

## 1. 编译期：注入变量必须有元数据声明

`sharedev apl compile` 用**静态类型检查**执行，函数体引用的平台注入变量（`params`、`context` 等）**必须由服务端函数 Parameters 声明**提供，否则：

```
[Static type checking] - The variable [params] is undeclared
```

取证法：

```bash
sharedev apl info <apiName>     # 看 Parameters 段是否 (none)
```

结论（本条已被实测修正）：**硬性要求是「参数必须在服务端声明」，不是「必须零入参」**。

- 已声明的参数可以在函数体直接引用：`sharedev apl create --parameters '[{"name":"mockConfig","type":"String",...}]'` 之后，`mockConfig` 直接可用，compile 通过（实测）；
- 未声明就引用 → 上面那个报错，无解（CLI 只有 `push --parameters <json>` 能回写，属部署动作）；
- 所以两条路都合法：对象专用函数走零入参（数据内置，debug 免 `--params`）；通用函数走单参数（base64 JSON，见 generic-mock-functions.md）。

## 2. Fx.object 返回值取法（文档与实测的差异都在这）

| API | 返回体实测形态 | 正确取法 |
|---|---|---|
| `create(apiName, objectData, details, CreateAttribute)` | `[data: <主对象全字段Map>, details: [:]]` | `createData["data"] as Map` 后取 `_id`；**顶层没有 `_id`**（曾据此写出「创建成功却返回失败」的缺陷） |
| `findOne(apiName, FQLAttribute, SelectAttribute)` | 未命中：`error=false` 且 data 无 `_id`；命中：扁平记录 Map | 先判 `error`，再判 `data != null && data["_id"] != null` |
| `find(apiName, FQLAttribute, SelectAttribute)` | `QueryResult` 对象 | `queryResult["dataList"] as List`（方括号取值，不是 `.dataList`） |
| `batchCreate(apiName, List objects, CreateAttribute)` | 解构 `List<Map>` 成立；提交 3 条→返回条数 3→取到 id 3 | 逐项取 `_id`，并保留「取不到 id 即报失败」出口 |

`batchCreate` 单项是否也带 `[data:...]` 包装**文档未固化** → 代码要同时兼容扁平与包装两种取法，并用「取到 id 数 == 提交条数」反向校验，不一致就如实报失败，绝不谎报成功。

## 3. 查询上限与截断熔断

- `FQLAttribute.limit`：**默认 10，上限 100**。按 50 个名称做幂等预查时不设 limit 就只会回 10 条，漏掉的 40 条会被重复创建。
- 必须同时比较 `total` 与 `dataList.size()`：`total > size` 说明结果被截断 → **熔断终止本次写入**（宁可少写，不写脏数据）。
- 批量写入上限：`batchCreate` 单批 ≤ **500**；作废上限：`batchRemove` 单批 ≤ **30**（数据作废只能用 `remove`/`batchRemove`，禁止 `update` 改 `life_status`）。

## 4. 平台限制（limit.md）

| 项 | 值 |
|---|---|
| Fx.object 调用次数 | ≤300/函数 |
| Fx.function / Fx.http / Fx.message | ≤50/函数 |
| 执行时间 | debug 120s、按钮 20s、流程/自定义控制器/事件监听 300s、计划任务 600s、校验函数 50s、其他默认 15s |
| 内存 | 新函数 256MB |
| 单条数据单位时间 | 一分钟 ≤100 次 |

本技能的样例函数目标是**调用次数恒定**：单条 = 1 `findOne` + 1 `create`；批量 = 1 `find` + 1 `batchCreate`。任何「循环里调 API」的写法都违规（禁止循环内 API 调用、禁止 Range 表达式、禁止闭包内 owner/this/delegate）。

## 5. CLI debug 的轮询窗口不够用（最容易误判的一条）

实测：50 条 `batchCreate` 耗时超过 CLI 轮询上限，CLI 报

```
sharedev ERROR  Server polling exceeded the maximum retry count.   (exit code 1)
```

**但函数在服务端继续跑完，数据照常落库**。次轮因待创建为空、短路只跑 1 次 `find`，339ms 就正常返回。

所以：

- 🔴 **不能用 debug 的退出码或有无返回体来判断业务成败**；
- 长耗时批量必须**服务端回查**定性（见下），CLI 超时只说明「没等到」，不说明「失败」；
- 想拿到 `created>0` 的返回体，可以临时往池尾追加少量新行（派生字段天然唯一）做小批补测，取证后删除还原。

## 6. 服务端回查（判定的唯一权威）

```bash
sharedev data record query-by-fields --object <Obj> \
  --fields "_id,name,<写入的字段...>" \
  --order '[{"fieldName":"create_time","isAsc":false}]' \
  --limit 50 --offset 0
```

- `--limit` **最大 50**。请求 60 不会报错，而是返回 `execution.reason=LIMIT_EXCEEDED`、`status=NOT_EXECUTED`、records 为空 —— 看着像「没数据」，其实是查询没执行。
- 翻页规则：只有本页成功后，下一页 `offset = 当前 offset + applied limit`；不要重复用同一 offset，也不要用 shell 切片。
- 回查结果里选项字段会同时给 `xxx`（值）与 `xxx__r`（标签），用 `__r` 核对语义一致性最省事。
- 平台会自动补出 `account_no`、`pin_yin`、`phone_number_attribution_*`、`owner`、`data_own_department`、`mc_functional_currency`、`biz_status`、`completed_field_quantity` 等字段，别把这些当成脚本缺陷。

## 7. 类型与选项写入约定

- `select_one`/`select_many`/`multi_select_option`/`object_reference` → 一律按字符串或 List 写，禁止把选项值当数字（`Integer s = 2` 会让比较与查询全落空）。
- `true_or_false` → `Boolean`（`biz_reg_name: true` 实测合规，DATA-TYPE-MAPPING 明确）。
- `date`/`date_time` → Long 时间戳；`percentile` → 百分数值（100 = 100%）。
- 禁止 `instanceof`，禁止 `def` 绕过类型，`log.error()` 只接一个 String，`QueryTemplate.AND` 每个条件独立 Map。

## 8. 🔴 Groovy 计算键必须加括号（本次造成越删整表）

动态字段名做查询条件时：

```groovy
// ❌ 错：键是字面量字符串 "idempotentField"，条件落到不存在的字段上，被平台静默忽略
.queryTemplate(QueryTemplate.AND([idempotentField: QueryOperator.IN(keys)]))

// ✅ 对：括号包起来才是计算键
.queryTemplate(QueryTemplate.AND([(idempotentField): QueryOperator.IN(keys)]))
```

失败方式是**静默的**：不报错、不告警，条件消失，查询退化成「返回该对象前 `limit` 条」。在清理场景里这意味着把整表数据当命中名单删掉。

实测代价：一个 20 键的清理参数返回 `found=46 / deleted=46`（当时表内全部数据），连带删掉了租户原有的 `test01` 客户；修正后同参数 `found=1`。

因此通用函数（对象、字段名都由参数决定）里**每一条动态条件都要检查这对括号**；并且清理函数必须保留「命中数远大于名单数就熔断」的思路 —— 见下条。

## 9. 通用清理函数的三个必做防护

| 防护 | 做法 |
|---|---|
| 名单规模 | 单次 `keys ≤20`（同时满足 `batchRemove ≤30`、`bulkDelete ≤20`），超出由调用方分片，函数内**不要写循环调 API** |
| 命中放大 | `total > dataList.size()` 立即熔断返回失败（条件失效或数据超预期时，宁可什么都不删） |
| 已作废数据 | 查 id 用 `SelectAttribute.builder().needInvalid(true)`，按 `life_status == "invalid"` 分流：正常态才 `batchRemove`，已作废直接 `bulkDelete`（实测对已作废数据再作废会报「数据已作废或已删除」） |
| 删后验证 | `purge=true` 时验证查询也要 `needInvalid(true)` —— 只查正常态会把「作废成功但没删净」误判成 `remain=0` |

`bulkDelete` 返回的 `APIResult` 只能打日志（`[false, null, success!]`），**没有 `success` 属性**；`batchRemove` 成功时 data 是 `null`。删除成败只能由回查 `remain` 决定。

## 10. 参数通道的两个 OS 级边界（详见 generic-mock-functions.md）

- `sharedev apl debug --params` 按**逗号和空格**切分 `name=value` → JSON 必须先转译；实测只有 `b64:<base64>` 能同时穿过逗号、空格、中文与引号。
- 参数大小受 `ARG_MAX = 1048576` 限制，超限是 `zsh: argument list too long`（**exit 127，无任何 CLI 输出**），极易误读成「没数据」→ 解法是分片调用同一函数，不是加大参数。

## 11. 幂等键怎么选（选错会静默少写数据）

| 对象 | 可用键 | 不可用 |
|---|---|---|
| 客户 / 商机 / 产品 | `name`（业务名唯一） | — |
| 联系人 | `email`（天然唯一） | ❌ `name`：真人姓名会合法重名，用姓名做幂等会把该写的人跳过 |
| 带业务编码的对象 | 编码字段优先 | 名称类易变字段 |

规则：幂等键必须**在池内唯一**（schema 里给该列开 `unique: true`），且语义上真唯一。校验器只保证池内唯一，业务唯一性要自己判断。

## 12. date / currency / percentile 写入实证

- `date` 用时间戳 Long：`Date.now().withMonth(m).withDay(d).toTimestamp()`（API 出处 `.sharedev/docs/apl/func-apl/data-type/12.Date.md`，`toTimestamp()` 返回 Long）。实测落库值形如 `1796400000000`，回查按时间戳返回 ✅。
- `currency`/`number` → `cols[i] as Double`，实测 `3150000.00` 原值落库，回查显示 `CNY - 人民币`（`mc_currency__r`）。
- `percentile` → 百分数值（赢率 100 即 100%，不是 1.0），实测回查 `probability: 100` 与写入一致。
- 阶段与状态要自洽：`sales_stage`(赢单) 对应 `sales_status`(赢单)，别写出「阶段输单 + 状态进行中」。

## 13. debug 轮询窗口的实测刻度

| 批量条数 | StopWatch 实测 | CLI 是否拿得到返回体 |
|---|---|---|
| 8 条 | 862ms（含 3 次 find） | ✅ |
| 20 条 | 7725ms | ✅ |
| 50 条 | > 25s（推算，3 条补测为 4.1s） | ❌ `Server polling exceeded`，exit 1，但数据照常落库 |

经验阈值：**一次 batchCreate 控制在 30 条以内**能稳定拿到返回体与 `createdIds` 证据；超过就要预留「CLI 看不到结果、必须服务端回查」的判定路径，或临时用少量新行取证（见 SKILL.md Phase G）。

## 14. 平台会自动补什么（别抢它的活）

实测创建客户/联系人/商机时，未写入但被平台补齐的字段：

`owner`（按调用身份，回查可见 `owner__r.name`）、`data_own_department`、`account_no`（自动编号）、`pin_yin`（客户名拼音）、`phone_number_attribution_*`（手机号归属地）、`mc_functional_currency`、`mc_exchange_rate`、`biz_status`、`record_type`、`completed_field_quantity`、`create_time`/`created_by`。

→ 这些一律不写；回查时也别把它们当缺陷。

## 15. 服务端回查的返回形态

- 选项/关联/人员字段会附带显示值：`sales_stage` + `sales_stage__r`、`account_id__r`、`owner__r`；提示码 `DISPLAY_VALUE_APPLIED` 说明默认返回展示值，**要原始 id 时加 `--raw`**。
- `EMPTY_RESULT` 与 `LIMIT_EXCEEDED` 都写在 `queryMeta.notices` 里，`recordResult.records` 是空数组 —— 两种含义完全不同，必须读 notices 再下结论。

## 16. 已确认的技能/CLI 冲突（别再照抄旧规范）

| 规范原文 | 实际 CLI（表头版本以 `sharedev -v` 实测为准，本节结论在 0.0.4-rc.46 ~ 0.0.5-rc.15 间均成立） |
|---|---|
| `sharedev apl create ... --package script` | **无 `--package` 选项**，用 `--apiname/--function-name/--type/--namespace/--return-type/--bind/--remark` 即可，落盘目录仍为 `package/fx/custom/apl/script/` |
| `sharedev init --yes --agent trae --pull-all-apl --pull-all-pwc -e .` | `-e` 要企业 EA 名且非交互强制 `--domain`；刷新 docs/specs 改用 `sharedev docs download` + `sharedev spec update` + `sharedev dev-metadata download <Obj>` |
| 文档路径 `docs/apl/pages/func-apl/api/` | 本项目实际 `docs/apl/func-apl/api/`（无 `pages/` 层） |

遇到规范与现实冲突时：**先取证（`--help`、`info`、已上线函数对照），再按现实执行，并把冲突写进交付文档上报**，不要静默改写规范，也不要照抄规范硬试。
