# 清理与删除（样例数据的退场路径）

样例数据写进去容易、删掉难。本文件是配套的清理侧规范，全部来自一次真实清理（82 条：54 客户 + 20 联系人 + 8 商机）。

## 1. 删除是两个动作，不是一步

| 阶段 | API | 语义 | 单次上限 |
|---|---|---|---|
| 作废 | `Fx.object.batchRemove(String apiName, List objectIds, RemoveAttribute attribute)` | 进**回收站**，可恢复 | **≤30 条** |
| 单条作废 | `Fx.object.remove(String apiName, String id)` | 进回收站 | 1 条 |
| 彻底删除 | `Fx.object.bulkDelete(String apiName, List objectIds, Boolean forceDelete)` | `true` = 不可恢复 | **建议 ≤20 条** |
| 单条彻底删除 | `Fx.object.delete(String apiName, String objectId)` | 只能删**已作废**数据 | 1 条 |

两条硬约束：

- `bulkDelete` **只对回收站里已作废的数据生效** → 必须「先 `batchRemove` 作废，再 `bulkDelete` 彻底删除」，不能跳步；
- `batchRemove` 只对 `life_status = 正常` 的数据生效 → 已经作废过的会失败。

`RemoveAttribute` 建议关副作用，避免清理动作又触发一遍流程：

```groovy
RemoveAttribute rmAttr = RemoveAttribute.builder()
    .triggerApprovalFlow(false)
    .triggerWorkflow(false)
    .skipFunctionAction(true)
    .build()
```

## 2. 判成败只能靠回查，不能靠返回值（实测）

两个坑：

1. **`batchRemove` 成功时返回的 data 是 `null`，但 `error=false`** —— 拿不到「删了几条」，不能用返回值统计数量。
2. 🔴 **`bulkDelete` 返回 `APIResult`，它没有 `success` 属性**。规范文档 `API-SIGNATURES.md` 写的 `if (result.success)` **会被静态编译拒绝**：

   ```
   [Static type checking] - No such property: success for class: com.fxiaoke.functions.model.APIResult
   ```

   实测它打印出来是 `[false, null, success!]` —— 形态上像 `(error, data, message)` 三元组（**这是推测，未取证**），但属性访问方式不存在。唯一能确定的是：**别用返回值判断删除成败**，见下一节。
3. 因此唯一可靠的判定是**再查一次**：删除后用同样的名单 `find`（`needInvalid(false)` 只看正常态），`total` 必须为 0 才算删干净。函数返回值里的 `deleted` 要用「命中数 − 残留数」算，不要用 API 返回算。

```groovy
Integer remainAccount = v3Err ? -1 : ((v3Res == null || v3Res["total"] == null) ? 0 : (v3Res["total"] as Integer))
Integer deletedTotal = foundTotal - remainTotal   // 而不是 bulkDelete 返回的条数
```

## 3. 分批要「固定边界展开」，不能写循环

禁止循环内 API 调用，所以 54 条客户不能 `each { batchRemove }`。做法是按上限写死边界：`subList(0, size<30?size:30)` 一批、`size>30` 再 `subList(30, size)` 一批；彻底删除同理按 ≤20 切三批。完整可抄代码见 [cleanup-templates.md](cleanup-templates.md) 的 Step 3 / Step 4。

`subList` 的边界要用三元式夹住，别写 `0..<n` 这类 Range 表达式（会触发 SecurityException）。

## 4. 删除范围必须名单化，禁止「全表清空」

租户里通常有**别人的数据**。实测这个演示租户：客户表 55 条（我们造的 54 + 原有 `test01`）、商机表 9 条（我们造的 8 + 原有 `啊啊啊`）。按 `create_time` 或「limit 拉一批就删」会误伤。

正确做法：

1. **名单来自样例池本身**，用配套脚本提取，不要手抄：

   ```bash
   node <skillDir>/scripts/extract_sample_names.js \
     --spec <skillDir>/assets/cleanup-spec.example.json --out /tmp/cleanup_out
   ```

   它输出每个对象的 dry-run filter、可直接粘贴的 Groovy 名单字面量、以及合计条数。
   🔴 **池里被临时追加又删掉的补测行、单条函数里的 `String xxx = "..."` 常量都不在 `sampleRows` 里**，必须写进 spec 的 `extraValues`，否则漏删（本次 54 = 池内 50 + 补测 3 + 单条 1，漏一项就删不干净）。
2. **dry-run 先确认命中数**：照脚本输出的 `query-by-fields` 命令逐个跑，命中数必须等于名单数。`EMPTY_RESULT`（确实没有）与 `LIMIT_EXCEEDED`（查询根本没执行，`--limit` 超 50 会静默返回这个）是两回事，必须读 `queryMeta.notices`。
3. **删除顺序先子后父**：联系人 → 商机 → 客户，避免引用悬空。
4. **不可恢复动作要单独授权**：「继续」不等于「可以彻底删除」。清理函数里也别放开关参数 —— 把 `forceDelete=true` 写死在函数里时，函数名和注释就要写明它不可恢复。

## 5. 清理函数的返回契约

```groovy
return ["success": clean, "found": foundTotal, "removed": removedTotal, "deleted": deletedTotal,
        "failures": failures, "message": doneMessage]
```

`clean` 的判据是「验证残留 = 0 且三次回查都没报错」，不是「API 没返回错误」。

## 6. 两个必踩的编译坑（本次实测）

| 现象 | 原因 | 正确写法 |
|---|---|---|
| `[Static type checking] - Cannot find matching method java.lang.String#positive()` | 字符串跨行拼接把 `+` 放在**行首**，被解析成对字符串取正 | `+` 放**行尾**：`String s = "a" +` 换行 `    "b"` |
| analyze 报 `The variable '[rr1]' is not used`（priority 3） | 三元组解构出来的中间变量没用到 | 用它记日志：`log.info("作废返回: " + rr1)` —— 既消警告又留取证 |

## 7. Groovy 方法里不能用 Fx / log

脚本级注入的 `Fx`、`log` 在**自定义方法体内不可解析**（同 `params undeclared` 的根因：静态编译只认脚本作用域注入）。所以删除逻辑要么写在脚本顶层，要么把 `Fx` 结果当参数传进方法。清理函数的分批逻辑因此全部内联展开。
