# 清理函数模板（作废 → 彻底删除 → 回查验证）

一次性清理函数 `RemoveSampleCrmData__c` 的骨架，实测删掉 82 条样例 CRM 数据（54 客户 + 20 联系人 + 8 商机），零误伤。

## 前置：名单与 dry-run

```bash
node <skillDir>/scripts/extract_sample_names.js --spec <skillDir>/assets/cleanup-spec.example.json --out /tmp/cleanup_out
# 按输出的三条 query-by-fields 命令逐个跑，命中数必须等于名单数
```

名单要点：

- 每个对象一个键（客户 `name`、联系人 `email`、商机 `name`），键就是当初的幂等键；
- 池里被临时追加又删掉的**补测行**、单条函数里的**字符串常量**，都不在 `sampleRows` 里 → 写进 spec 的 `extraValues`；
- 租户内原有的真实数据（本例 `test01` 客户、「啊啊啊」商机）不在名单内，因此不会被碰。**禁止**改成「按 create_time 拉一批就删」。

## 骨架

```groovy
/**
 * 一次性清理：先作废再彻底删除，删完必须回查残留为 0
 * 🔴 bulkDelete(forceDelete=true) 不可恢复；只按名单精确命中
 * 删除顺序：先子后父（联系人 → 商机 → 客户）
 */

// Step 1: 名单常量（由 extract_sample_names.js 生成，直接粘贴）
List<String> accountNames = [ /* ... 54 条 ... */ ]
List<String> contactEmails = [ /* ... 20 条 ... */ ]
List<String> opportunityNames = [ /* ... 8 条 ... */ ]
List<String> failures = []

// Step 2: 按名单查 id —— limit 显式 100，total 大于返回条数就跳过该对象（宁漏删不错删）
FQLAttribute contactFql = FQLAttribute.builder()
    .columns(["_id", "email"])
    .queryTemplate(QueryTemplate.AND(["email": QueryOperator.IN(contactEmails)]))
    .limit(100)
    .build()
def (Boolean cErr, QueryResult cRes, String cMsg) = Fx.object.find("ContactObj", contactFql, SelectAttribute.builder().needInvalid(false).build())
if (cErr) {
    return ["success": false, "found": 0, "removed": 0, "deleted": 0, "failures": ["联系人查询失败: " + cMsg], "message": "查询阶段失败，未执行任何删除"]
}
// 商机、客户同构，各自一次 find（共 3 次）

List contactIds = []
Object cTotal = cRes == null ? null : cRes["total"]
List cList = cRes == null ? [] : (cRes["dataList"] as List)
if (cTotal != null && ((cTotal as Integer)) > cList.size()) {
    failures.add("ContactObj 命中总数 " + cTotal + " 超过返回 " + cList.size() + "，已跳过该对象删除")
} else {
    cList.each { item ->
        Map rec = item as Map
        String id = rec["_id"] as String
        if (id != null && !id.isEmpty()) { contactIds.add(id) }
    }
}

// Step 3: 作废。单批 ≤30，54 条按固定边界拆两批（不是循环）
RemoveAttribute rmAttr = RemoveAttribute.builder()
    .triggerApprovalFlow(false)
    .triggerWorkflow(false)
    .skipFunctionAction(true)
    .build()

Integer removedTotal = 0
if (contactIds.size() > 0) {
    def (Boolean re1, Object rr1, String rm1) = Fx.object.batchRemove("ContactObj", contactIds, rmAttr)
    if (re1) { failures.add("联系人作废失败: " + rm1) } else { removedTotal = removedTotal + contactIds.size() }
    log.info("ContactObj 作废返回: " + rr1)   // 成功时是 null，只能靠回查判定
}
if (accountIds.size() > 0) {
    Integer accSize = accountIds.size()
    Integer accEnd1 = accSize < 30 ? accSize : 30
    def (Boolean re3, Object rr3, String rm3) = Fx.object.batchRemove("AccountObj", accountIds.subList(0, accEnd1), rmAttr)
    if (re3) { failures.add("客户作废失败(第1批): " + rm3) } else { removedTotal = removedTotal + accEnd1 }

    if (accSize > 30) {
        def (Boolean re4, Object rr4, String rm4) = Fx.object.batchRemove("AccountObj", accountIds.subList(30, accSize), rmAttr)
        if (re4) { failures.add("客户作废失败(第2批): " + rm4) } else { removedTotal = removedTotal + (accSize - 30) }
    }
}
if (removedTotal == 0) {
    return ["success": false, "found": foundTotal, "removed": 0, "deleted": 0, "failures": failures, "message": "全部作废失败，未执行彻底删除"]
}

// Step 4: 彻底删除。单次 ≤20；APIResult 没有 success 属性，不要读它
if (contactIds.size() > 0) {
    APIResult cd = Fx.object.bulkDelete("ContactObj", contactIds, true)
    log.info("ContactObj 彻底删除返回: " + cd)
}
if (accountIds.size() > 0) {
    Integer accSize = accountIds.size()
    Integer end1 = accSize < 20 ? accSize : 20
    APIResult ad1 = Fx.object.bulkDelete("AccountObj", accountIds.subList(0, end1), true)
    if (accSize > 20) {
        Integer end2 = accSize < 40 ? accSize : 40
        APIResult ad2 = Fx.object.bulkDelete("AccountObj", accountIds.subList(20, end2), true)
    }
    if (accSize > 40) {
        APIResult ad3 = Fx.object.bulkDelete("AccountObj", accountIds.subList(40, accSize), true)
    }
}

// Step 5: 回查验证 —— 唯一可信的成败判据
FQLAttribute vAccFql = FQLAttribute.builder()
    .columns(["_id"])
    .queryTemplate(QueryTemplate.AND(["name": QueryOperator.IN(accountNames)]))
    .limit(100)
    .build()
def (Boolean v3Err, QueryResult v3Res, String v3Msg) = Fx.object.find("AccountObj", vAccFql, SelectAttribute.builder().needInvalid(false).build())
Integer remainAccount = v3Err ? -1 : ((v3Res == null || v3Res["total"] == null) ? 0 : (v3Res["total"] as Integer))
if (v3Err) { failures.add("客户验证回查失败: " + v3Msg) }
// 联系人、商机同构

Integer remainTotal = 0
if (remainAccount > 0) { remainTotal = remainTotal + remainAccount }
Integer deletedTotal = foundTotal - remainTotal        // 用「命中 - 残留」，不是 API 返回条数
Boolean clean = remainTotal == 0 && !v1Err && !v2Err && !v3Err

return ["success": clean, "found": foundTotal, "removed": removedTotal, "deleted": deletedTotal,
        "failures": failures, "message": "清理" + (clean ? "完成" : "未完全成功") +
        "：命中 " + foundTotal + " 条，作废 " + removedTotal + " 条，验证残留 " + remainTotal + " 条"]
```

## 调用数核算

| 阶段 | 次数 |
|---|---|
| 名单查 id | 3（每对象 1 次 `find`） |
| 作废 `batchRemove` | 4（客户拆 2 批） |
| 彻底删除 `bulkDelete` | 5（客户拆 3 批） |
| 回查验证 `find` | 3 |
| **合计** | **15 次**，远低于 Fx.object 300 限制 |

## 收尾核对（CLI 侧，独立于函数自述）

```bash
cd <enterpriseEA>
for O in AccountObj ContactObj NewOpportunityObj; do
  sharedev data record query-by-fields --object $O --fields "_id,name" --limit 5 --offset 0
done
```

实测结果应为：客户只剩原有的 `test01`、联系人 `EMPTY_RESULT`、商机只剩原有的「啊啊啊」—— 即**样例清零、他人数据不动**。

⚠️ 跑这条之前先确认当前目录是 `<enterpriseEA>`：不在该目录时 CLI 会报 `ENOENT: ~/.sharedev/settings.json`，如果把 stderr 丢了，看起来就像「0 条」，容易误判成已删干净。
