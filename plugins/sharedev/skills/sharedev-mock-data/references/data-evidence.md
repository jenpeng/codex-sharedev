# 字段与选项值取证（禁止猜测的唯一合法路径）

样例数据的可信度取决于取证。本文件规定取什么、从哪取、怎么校验。

## 1. 取元数据

```bash
cd <enterpriseEA>
sharedev dev-metadata search <关键词>          # 定位对象 apiName
sharedev dev-metadata info <ObjApiName>        # 看字段摘要
sharedev dev-metadata download <ObjApiName>    # 落 describe markdown
```

落盘位置有两个，二者都要认（本项目实测）：

- `.sharedev/dev-metadata/objects/<Obj>.md` ← 技能变量 `<objectsRoot>`
- `.sharedev/docs/dev-metadata/objects/<Obj>.md` ← `dev-metadata download` 实际写入位置（`.sharedev/docs` 常是指向 `~/.sharedev/docs` 的符号链接）

优先读 `<objectsRoot>`；需要最新值时先 `download` 再读 download 路径，两者不一致时以刚下载的为准并在结论中说明。

## 2. describe 表结构

字段行形如：

```
| apiName | 显示名 | 类型 | 来源 | 必填? | ... | 描述 | - | - | Options |
```

- **Options 在倒数第二格**，形如 `转介绍 (1), 线上注册 (2), ..., 其他 (other)` → 括号内是**写入值**，括号外是标签。
- 取写入值集合：对每个选项字段提取 `\(([^)]+)\)`。
- 写入时**只用括号内的值**，且一律当 String（铁律 1），如 `"1"`、`"other"`、`"enterprise_wechat"`、GUID。

## 3. 必做校验（用配套脚本，别靠肉眼）

```bash
node <skillDir>/scripts/validate_sample_data.js \
  --pool <函数.groovy> --meta <对象.md> --schema <schema.json>
```

脚本会拦住这六类真实踩过的错：

| 缺陷 | 实例 |
|---|---|
| 编造选项值 | 把「高德POI推荐」写成 `14`（真实值是 `poi`）；把「企业微信」写成 `13`（真实值 `enterprise_wechat`） |
| 选项标签当值写入 | 写 `"转介绍"` 而非 `"1"` |
| 跨行重复 | 名称/域名/电话/统一社会信用代码撞车，导致幂等预查与查重规则互相干扰 |
| 长度不对 | 电话不是 11 位、统一社会信用代码不是 18 位 |
| 列数错位 | 某行少一列，组装时 `cols[i]` 全部右移，把地址写进币种 |
| 与既有数据重名 | 新池与已发布函数的样例同名，幂等互相吞掉 |

退出码 0 才算通过；非 0 必须修数据后重跑，禁止跳过。

## 4. 必填字段决定造不造得成，先看它再挑对象

跑完 `--limit 1` 空查询不算取证。必须把必填字段逐个列出并判定取值来源：

```bash
awk -F'|' 'NF>11 && ($6==" true ") {gsub(/^ +| +$/,"",$2);gsub(/^ +| +$/,"",$3);gsub(/^ +| +$/,"",$4);print $2" | "$3" | "$4}' \
  <objectsRoot>/<Obj>.md
```

三类必填，三种处置：

| 必填类型 | 处置 |
|---|---|
| 选项 / 文本 / 数值 | 正常写，选项值取 Options 括号内的值 |
| `date` / `date_time` | **必须写**（别指望跳过），值用时间戳：`Date.now().withMonth(m).withDay(d).toTimestamp()`，月/日作为池列，由 schema 的 pattern 列校验范围 |
| `employee`（`owner` 等） | **不要写**。实测平台按调用身份自动补（回查可见 `owner__r.name` = 当前开发者）。硬编人员 id 反而有风险 |

### 必填的「配置类」字段是最大陷阱

有些必填字段是**自由文本承载的配置值**，元数据里查不到合法取值，猜必错。实测例：`OpportunityObj.sales_process_name`（text，必填），元数据无 Options、`dev-metadata search 销售流程` 也命中 0 个对象，直接 debug 被平台拒：

```
create data error: 销售流程不能为空, create successful for 0 records
```

处置顺序（照着做，不要跳）：

1. **在同对象上找同名/近名的 `select_one` 字段** —— 配置项若以选项暴露，Options 里就有真实值。上例换成 `NewOpportunityObj.sales_process_id`，Options 直接给出 `销售流程 (661e6c9937a00b0001a88142)`。
2. **同族对象可能有多套（旧/新版并存）** —— `OpportunityObj` 与 `NewOpportunityObj` 同时存在，**选必填项可取证的那一套**，并把选型理由写进函数头注释。
3. 仍取不到 → **停下问用户**，绝不硬编一个看起来合理的名字。

## 5. 其他不写的字段

| 类别 | 例 | 原因 |
|---|---|---|
| 自动编号 | `account_no`、各类 `_no` | 平台生成，手填会撞号或被忽略 |
| 行政区划 | `province`/`city`/`district` | 需真实区划编码，写城市名会落空 |
| 系统字段 | `tenant_id`、`created_by`、`life_status`、`biz_status`、`is_deleted`、`record_type` | 平台维护 |
| 公式 / 汇总 / 换算 | `base_amount`、`probability_amount`、`mc_exchange_rate`、`completed_field_quantity` | 平台算，写了也白写 |
| `data_own_department` 等部门字段 | — | 是 `List<String>`，`as String` 会得到 `"[1017]"` 脏值（铁律 12） |

### 需要写关联对象（`object_reference`）时

必填关联字段（如 `account_id`）**不能硬编环境 id**，改用「父记录名称 → 运行时回查 id」：

- 池里存父记录**名称**列，函数先做一次 `find`（父对象，`IN(父名列表)`，`limit(100)`）建名称→id 映射；
- 组装时映射不到的行**计入无效行并跳过**，绝不写残缺关联；
- 映射表整体为空 → 直接返回失败并提示先跑父对象函数（如「未找到可关联的客户样例数据，请先执行 CreateAccountBatch__c」）；
- 代价：`Fx.object` 调用从 2 次变 3 次（父预查 + 本对象预查 + 写入），仍在 300 限内。

## 6. 数值与百分比刻度

- `currency` / `number` → 写 `Double`（池里保留两位小数字符串，组装时 `cols[i] as Double`）；
- `percentile`（赢率类）→ **按百分数值写**，`100` 表示 100%，不是 `1.0`（红线 #14）；实测落库回查值与写入值一致；
- 落库后带币种的字段会返回 `xxx__r`（如 `CNY - 人民币`），用它核对语义。

## 7. 逼真度要求

样例数据是要给人看、给下游功能当输入用的，不是占位符：

- 名称、地址、行业、备注四者语义一致（深圳的电子公司别写「农产品批发」）；
- 统一社会信用代码第 3-8 位用真实行政区划码（深圳 440300 / 杭州 330100 / 成都 510100 …）；
- 电话用真实号段（135/138/150/186/199 …）；
- 域名与邮箱同源（`sales@lanxinmcu.com` + `https://www.lanxinmcu.com`）；
- 备注写业务语境（来源渠道 + 采购意向 + 规模），避免「测试数据1」。

禁止 `test`/`示例`/`aaa`/`1234` 类占位值进入正式样例池。

### 给未来留一条退路：批次标记

一次性清理时最大的麻烦是「哪些是我造的」分不清。两个约定，成本极低：

1. **备注统一加批次前缀**，形如 `[SAMPLE-20261014] 华南电子展扫码登记，…` —— 清理时可用 `remark LIKE "%[SAMPLE-20261014]%"` 一次圈定范围，不依赖名单；
2. **每个函数固定一个幂等键**（客户 `name`、联系人 `email`、商机 `name`），清理名单直接从池里抽（`scripts/extract_sample_names.js`）。

前缀要写在池的备注列里（而不是代码拼接），否则校验器与 LIKE 都对不上。
