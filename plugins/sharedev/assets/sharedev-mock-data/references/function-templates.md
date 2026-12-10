# 单条 / 批量模板骨架与池 schema

> **本文件是回退路径。** 默认请复用 `MockDataGenerator__c` / `MockDataCleaner__c` 两个通用函数（见 [generic-mock-functions.md](generic-mock-functions.md)），只有当通用函数确实不适用（需要业务逻辑、跨对象事务、或不能带参数）时，才按这里的模板新建对象专用函数，命名仍须带 `Mock` 前缀。
> 下面第 1 条「纯函数」是**专用函数**的推荐形态（零入参 → `sharedev apl debug <apiName>` 免 `--params`）；它不是通用规则，带参数同样合法，只要参数已在服务端 `Parameters` 里声明。

命名：单条 `<Verb><Object>__c`（如 `MockAccountOne__c`），批量 `<Verb><Object>Batch__c`（如 `MockAccountBatch__c`）。函数名主体**不得含下划线**（结尾 `__c` 除外）。

两条硬要求，两种形态共用：

1. **零入参、零注入变量**（专用函数推荐形态）：不引用任何未声明的注入变量 —— 未声明会报 `The variable [xxx] is undeclared`；
2. **调用次数恒定**：幂等预查 1 次 + 写入 1 次，循环体内零 API。

## 1. 单条形态（1 findOne + 1 create）

```groovy
// 唯一性由常量保证；换对象时只改这一段
String accountName = "<业务唯一的样例名称>"
Map objectData = [ /* 字段: 值，全部取自对象元数据 */ ]

String trimmedName = accountName.trim()
if (trimmedName.isEmpty()) {                       // 防御式出口
    return ["success": false, "created": false, "objectId": "", "message": "名称不能为空"]
}

FQLAttribute dupFql = FQLAttribute.builder()
    .columns(["_id", "name"])
    .queryTemplate(QueryTemplate.AND(["name": QueryOperator.EQ(trimmedName)]))   // 每条件独立 Map
    .build()
def (Boolean dupError, Map exist, String dupMsg) = Fx.object.findOne("<Obj>", dupFql, SelectAttribute.builder().build())
if (dupError) { return ["success": false, "created": false, "objectId": "", "message": "查重失败: " + dupMsg] }
if (exist != null && exist["_id"] != null) {       // 幂等命中
    return ["success": true, "created": false, "objectId": exist["_id"] as String, "message": "同名数据已存在，未重复创建"]
}

def (Boolean err, Map data, String msg) = Fx.object.create("<Obj>", objectData, [:], CreateAttribute.builder().build())
if (err) { return ["success": false, "created": false, "objectId": "", "message": "创建失败: " + msg] }

// 🔴 create 返回体是 [data: 记录Map, details: Map]，id 在 data._id
Map created = data == null ? null : (data["data"] as Map)
String newId = created == null || created["_id"] == null ? "" : (created["_id"] as String)
if (newId.isEmpty()) { return ["success": false, "created": false, "objectId": "", "message": "创建成功但未取到记录ID"] }
return ["success": true, "created": true, "objectId": newId, "message": "创建成功"]
```

返回契约（五键，三类出口一致）：`success` / `created` / `objectId` / `message` / `<名称回显键>`。

## 2. 批量形态（1 find IN + 1 batchCreate）

```groovy
// Step 1 选项字典：可读短键 -> 对象真实选项值（GUID/编码），逐个对元数据 Options 校验
Map industryMap = ["IT": "6e22...", "制造": "7d18...", /* ... */]

// Step 2 派生字符池（号段/字母/校验位/邮箱前缀），保证跨行唯一
List telHeads = ["135", "138", /* ... */]
List sampleRows = [
    "名称|440300|制造|8|1|5|CNY|详细地址|example.com|业务备注",   // 列顺序固定，写死在注释里
    /* ... N 行 ... */
]

// Step 3 本地组装（eachWithIndex 是简单遍历，循环体内零 API）
List candidateObjects = []; List candidateNames = []; List invalidRows = []
sampleRows.eachWithIndex { String row, int idx ->
    List cols = row.split("\\|") as List
    if (cols.size() < 10) { invalidRows.add(row); return }
    String industryValue = industryMap[cols[2] as String] as String
    if (industryValue == null) { invalidRows.add(row); return }        // 短键没命中真实选项就跳过，不写脏值
    String tel = (telHeads[idx % telHeads.size()] as String) + ((10000000 + idx * 137) as String)
    candidateObjects.add(["name": cols[0] as String, /* ... 其余字段 ... */ "tel": tel])
    candidateNames.add(cols[0] as String)
}
Integer requestedCount = candidateObjects.size()
if (candidateObjects.isEmpty()) { return ["success": false, "requested": 0, "created": 0, "skipped": 0, "createdIds": [], "message": "样例数据全部无效"] }

// Step 4 幂等预查：一次 find + IN，limit 显式设上限 100，并做截断熔断
FQLAttribute existFql = FQLAttribute.builder()
    .columns(["_id", "name"])
    .queryTemplate(QueryTemplate.AND(["name": QueryOperator.IN(candidateNames)]))
    .limit(100)                                                        // 🔴 默认只回 10 条
    .build()
def (Boolean findError, QueryResult existResult, String findMsg) = Fx.object.find("<Obj>", existFql, SelectAttribute.builder().needInvalid(false).build())
if (findError) { return ["success": false, "requested": requestedCount, "created": 0, "skipped": 0, "createdIds": [], "message": "预查失败: " + findMsg] }

List existList = existResult == null ? [] : (existResult["dataList"] as List)
Object totalObj = existResult == null ? null : existResult["total"]
Integer existTotal = totalObj == null ? 0 : (totalObj as Integer)
if (existTotal > existList.size()) {                                   // 截断 → 熔断，宁少写不写重
    return ["success": false, "requested": requestedCount, "created": 0, "skipped": 0, "createdIds": [], "message": "存量同名数超过单次预查上限100，已终止"]
}
Map existingByName = [:]
existList.each { item ->
    Map rec = item as Map
    String n = rec["name"] as String; String id = rec["_id"] as String
    if (n != null && id != null) { existingByName[n] = id }
}

// Step 5 过滤待创建 + 空名单短路（省掉一次写调用）
List toCreateObjects = []; Integer skippedCount = 0
candidateObjects.each { item ->
    Map obj = item as Map
    if (existingByName.containsKey(obj["name"] as String)) { skippedCount = skippedCount + 1 } else { toCreateObjects.add(obj) }
}
if (toCreateObjects.isEmpty()) {
    return ["success": true, "requested": requestedCount, "created": 0, "skipped": skippedCount, "createdIds": [], "message": "全部 " + skippedCount + " 条均已存在"]
}

// Step 6 一次 batchCreate（单批 ≤500），失败时只记条数与首项，避免整包灌日志
def (Boolean batchError, List<Map> batchData, String batchMsg) = Fx.object.batchCreate("<Obj>", toCreateObjects, CreateAttribute.builder().build())
if (batchError) {
    String firstRow = (batchData == null || batchData.isEmpty()) ? "无" : (batchData[0] as String)
    return ["success": false, "requested": requestedCount, "created": 0, "skipped": skippedCount, "createdIds": [], "message": "批量创建失败: " + batchMsg]
}

// Step 7 取 id：兼容扁平行与 [data: 记录Map] 包装两种返回体
List createdIds = []
if (batchData != null) {
    batchData.each { item ->
        Map rowMap = item as Map
        String rowId = rowMap["_id"] as String
        if (rowId == null || rowId.isEmpty()) {
            Map wrapped = rowMap["data"] as Map
            rowId = wrapped == null ? "" : (wrapped["_id"] as String)
        }
        if (rowId != null && !rowId.isEmpty()) { createdIds.add(rowId) }
    }
}
Boolean fullyCreated = createdIds.size() == toCreateObjects.size()     // 反向校验，不一致即失败
return ["success": fullyCreated, "requested": requestedCount, "created": createdIds.size(), "skipped": skippedCount,
        "createdIds": createdIds, "message": "批量创建完成：新建 " + createdIds.size() + " 条，跳过 " + skippedCount + " 条"]
```

返回契约（六键）：`success` / `requested` / `created` / `skipped` / `createdIds` / `message`，且恒满足 `created + skipped == requested`。

## 3. 跨对象关联与必填字段写法

父对象必填关联（如联系人 `account_id`、商机 `account_id`）在批量模板的 Step 3/4 之间插入一段「父记录预查」：

```groovy
// 池内第 0 列是父记录名称；先一次 find 拿真实 id，绝不硬编环境 id
List parentNames = []
sampleRows.each { String row ->
    List cols = row.split("\\|") as List
    if (cols.size() < 2) { return }
    String parentName = cols[0] as String
    if (!parentNames.contains(parentName)) { parentNames.add(parentName) }
}

FQLAttribute parentFql = FQLAttribute.builder()
    .columns(["_id", "name"])
    .queryTemplate(QueryTemplate.AND(["name": QueryOperator.IN(parentNames)]))
    .limit(100)
    .build()
def (Boolean parentError, QueryResult parentResult, String parentMsg) = Fx.object.find("<ParentObj>", parentFql, SelectAttribute.builder().needInvalid(false).build())
if (parentError) { /* 归一返回失败 */ }

List parentList = parentResult == null ? [] : (parentResult["dataList"] as List)
Map parentIdByName = [:]
parentList.each { item ->
    Map parent = item as Map
    String pname = parent["name"] as String
    String pid = parent["_id"] as String
    if (pname != null && pid != null) { parentIdByName[pname] = pid }
}
if (parentIdByName.isEmpty()) {   // 父数据不存在 → 如实报错并提示先跑父函数，不写孤儿数据
    return ["success": false, "requested": 0, "created": 0, "skipped": 0, "createdIds": [], "message": "未找到可关联的父记录，请先执行父对象样例数据函数"]
}
// 组装时每行 parentIdByName[name] as String 取不到 → invalidRows.add(row); return（跳过该行）
```

必填字段类型对照（都要写，不能省）：

| 类型 | 写法 | 实测 |
|---|---|---|
| `date` / `date_time` | `Long d = Date.now().withMonth(m).withDay(dd).toTimestamp()` | 落库 `1796400000000`，回查按时间戳返回 |
| `currency` / `number` | `Double amt = cols[i] as Double` | `3150000.00` 原值入库 |
| `percentile` | 百分数值 `Integer`（100 即 100%） | 回查 `probability: 100` 一致 |
| `employee`（`owner` 等） | **不写**，平台按调用身份自动补 | 回查 `owner__r.name` 已是当前开发者 |
| 配置类必填（选项暴露） | 从元数据 Options 取真实 id/值，写进常量并注明出处 | `sales_process_id` = `661e6c9937a00b0001a88142` |
| 配置类必填（自由文本） | 元数据取不到值 → 换同族可取证对象或问用户 | 硬编会被平台拒：「销售流程不能为空」 |

## 5. 池 schema（供 scripts/validate_sample_data.js）

`assets/sample-pool.schema.json` 是可直接抄改的样例。列定义按池内列顺序逐列写：

| 字段 | 作用 |
|---|---|
| `poolVar` / `delimiter` | 定位 `List <poolVar> = [` 与切列分隔符 |
| `expectRows` | 行数断言（50 条需求就写 50，少一行立刻暴露） |
| `columns[].check` | `text`（非空 + `minLength`）/ `pattern`（正则）/ `option`（值必须 ∈ 元数据 Options）/ `dict`（短键 ∈ 字典，且字典值 ∈ 元数据 Options） |
| `columns[].field` | 对应对象字段 apiName，脚本会去元数据里核对存在性与选项集 |
| `columns[].unique` | 跨行唯一（名称、域名必开） |
| `derived[]` | 按模板公式重算并断言长度与唯一：`telPoolStride`（号段池 + base + idx*stride）、`creditFromArea`（`91` + 区划列 + `MA5` + 序号 + 字母池 + 校验位池 = 18 位）、`mailFromDomain`（前缀池 + 域名列） |
| `notConflictWith` | 与已上线函数的样例名防撞，避免两个函数幂等互相吞 |

脚本会打印选项覆盖度（如 `account_source: 14/14`）与派生列样本，覆盖度不足就说明数据「不逼真」，要补全取值分布。

用法：

```bash
node <skillDir>/scripts/validate_sample_data.js \
  --pool <enterpriseEA>/package/fx/custom/apl/script/<apiName>.function.groovy \
  --meta <enterpriseEA>/.sharedev/dev-metadata/objects/<Obj>.md \
  --schema <skillDir>/assets/<your-object>.schema.json
```

退出码非 0 时禁止进入发布阶段。
