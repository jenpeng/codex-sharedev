# 通用 Mock 函数模型（命名、单参数、分片、记录文件）

本技能**不再为每个对象生成一个新函数**。所有样例数据的创建与清理共用两个通用函数，靠传参区分。

## 1. 命名规范

| 角色 | apiName | 说明 |
|---|---|---|
| 创建 | `MockDataGenerator__c` | 唯一创建入口，对象无关 |
| 清理 | `MockDataCleaner__c` | 唯一清理入口，对象无关 |

- 🔴 本技能生成的 APL 函数一律 **`Mock` 前缀**（`Mock<用途>__c`），一眼可辨是造数函数，且函数名主体不得含下划线（结尾 `__c` 除外）。
- 函数文件由 CLI 生成，落在 `package/fx/custom/apl/script/`。

## 2. 复用优先：存在就不重建

开工前先探测，别直接 create：

```bash
cd <enterpriseEA>
sharedev apl info MockDataGenerator__c   # 报不存在才需要创建；存在即复用
sharedev apl info MockDataCleaner__c
```

- 已存在 → 只改参数（换对象、换数据），**不重复创建函数**；确有必要改代码时先 `sharedev apl pull`，再定向修改，禁止手建/覆写文件。
- 需要新建 → 必须带参数声明（见下），否则函数体引用参数会编译失败。

```bash
sharedev apl create --apiname MockDataGenerator__c --function-name MockDataGenerator \
  --type function --namespace controller --return-type Map --bind NONE \
  --parameters '[{"name":"mockConfig","type":"String","remark":"base64(JSON 配置)","default_value":"{}"}]' \
  --remark "通用Mock样例数据生成器"
```

> 修正一条旧结论：技能早期写「必须纯函数、零入参」，根因是 `params` 未声明会报 `The variable [params] is undeclared`。
> 实测结论应为：**参数只要在服务端 Parameters 里声明，就可以正常引用**（`sharedev apl info` 能看到 `mockConfig String`，compile 通过）。
> 所以「无参纯函数」只是可选风格，不再是硬性规则；真正硬性的是**参数必须声明**。

## 3. 参数只有一个，且必须转译

入参固定为单个 `String`（名字 `mockConfig`），内容是一段 **base64 编码后的 JSON**，函数内再解码 + `Fx.json.parse`。

### 为什么必须 base64（全部实测）

| 尝试 | 结果 |
|---|---|
| 直接传 JSON | ❌ `--params` 按**逗号**切分：`Invalid --params value "\"count\":3}"` |
| 逗号转 `%2C` | ❌ 仍然被**空格**切分：`Invalid --params value "年框采购"`（备注里的空格就炸） |
| `b64:<base64>` | ✅ 中文、空格、引号、花括号全穿过；`=` 填充也安全 |

```groovy
byte[] decoded = Fx.crypto.base64.decode(mockConfig.substring(4))
String jsonText = new String(decoded, "UTF-8")
Map cfg = Fx.json.parse(jsonText) as Map
```

- `Fx.crypto.base64.decode(String)` 出自 `9.CryptoAPI.md`；转字符串用 `new String(bytes, "UTF-8")`，**别用 `StringUtils`/`Strings`**（沙箱里 `getClass()` 之类也会被判 SecurityException，探针实测过）。

### 参数体积上限：分片，不是硬塞

| 实测参数大小 | 结果 |
|---|---|
| 87436 字符 / 349580 / 699104 | ✅ 完整到达函数 |
| 1228852 字符 | ❌ `zsh:1: argument list too long: sharedev`，**exit 127** |
| 1365388 字符 | ❌ 同上 |

限制来自 **OS 的 `ARG_MAX = 1048576` 字节**（且要与全部环境变量共享），不是平台。超过就是一条 shell 错误，CLI 什么都不输出 —— 极易被误读成「没数据」。

**解法：把数据分片，多次调用同一个函数**，由 `scripts/mock_envelope.js` 完成：

- 单次参数 base64 预算默认 **192KB**（远低于实测安全线 699K，给环境变量留余量）；
- 单次行数默认 **20**（同时满足清理端 `batchRemove ≤30`/`bulkDelete ≤20`，且实测 20 条 batchCreate 约 7.7s，能在 CLI 轮询窗口内拿回返回体）；
- 单行本身就超预算时脚本报错并要求给该行长文本瘦身 —— 不鼓励调大预算去撞 `ARG_MAX`。

```bash
node <skillDir>/scripts/mock_envelope.js plan --config /tmp/rows.json --label crm-accounts --out <enterpriseEA>/deliverables/mock_data
```

产出 3 批 `.b64` 参数文件 + 一个记录文件，并打印逐批命令：

```bash
sharedev apl debug MockDataGenerator__c --params "mockConfig=$(cat '…/batch-01.b64')"
```

## 4. mock_data 记录文件（创建与清理的唯一事实源）

位置：`<enterpriseEA>/deliverables/mock_data/`，文件名 **`<yyyyMMdd-HHmmss>-<label>.json`**（时间在前，天然按时间排序）。
配套：同名 `.parts/`（创建参数）与 `.clean.parts/`（清理参数）目录。

```json
{
  "kind": "mock-data-manifest", "label": "crm-accounts", "createdAt": "…",
  "objectApiName": "AccountObj", "idempotentKeyField": "name",
  "parentLookup": null,
  "functions": { "generate": "MockDataGenerator__c", "clean": "MockDataCleaner__c" },
  "totals": { "rows": 45, "chunks": 3 },
  "chunkPolicy": { "chunkRows": 20, "maxBase64Bytes": 196608, "argMaxBytes": 1048576 },
  "batches": [ { "index": 1, "keys": ["…"], "rowCount": 20, "paramBytes": 14120, "partFile": "…", "result": { "created": 20, "skipped": 0, "createdIds": ["…"], "message": "…" } } ]
}
```

要点：

- `batches[].keys` 是**计划名单**，清理命令由它生成：`mock_envelope.js clean-plan --manifest <记录文件>` → 不依赖运行结果，也不靠 `create_time` 猜范围，**杜绝误删别人数据**；
- 回写结果必须**每批只 debug 一次**：`… | tee 结果文件` 再 `mock_envelope.js record --result 结果文件`。
  实测教训：同批跑两次 debug，第二次会变成 `created=0/skipped=20`，记录里的 created 就失真了；
- `mock_envelope.js status --manifest <记录文件>` 汇总各批 `created/skipped` 与计划行数的差异。

## 5. 记录文件驱动清理

```bash
node <skillDir>/scripts/mock_envelope.js clean-plan --manifest <enterpriseEA>/deliverables/mock_data/<时间>-<label>.json
# 多对象时按「先子后父」顺序清理：联系人 → 商机 → 客户
sharedev apl debug MockDataCleaner__c --params "mockConfig=$(cat '…/clean-01.b64')"
```

配置形如 `{"objectApiName":"AccountObj","idempotentKeyField":"name","keys":[…≤20],"purge":true}`；
`purge:true` 不可恢复，需用户明确授权。每批返回 `remain` 必须为 0 才算删净。
