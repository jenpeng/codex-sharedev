---
name: sharedev-mock-data
description: Generate and publish APL sample data for ShareCRM ShareDev objects. By default it reuses two shared mock functions (MockDataGenerator and MockDataCleaner), distinguishes objects with base64 JSON parameters, writes mock_data records, and includes metadata evidence, data validation, batching, and deletion verification. Use when the user asks to create sample data, test data, bulk records for an object, or clean mock data. Do not use for business feature development, object field configuration, or real business data writes.
---
<!-- sharedev:request-user-input -->
> **ShareDev/Codex 统一确认规则（插件自动注入，优先级高于下文）**
>
> 凡是要求用户确认、选择、补充参数、授权完成或继续执行的地方，必须调用宿主原生
> `request_user_input` 并等待用户回复。不得使用其它平台的问询工具、正文裸提问、
> 自行采用需要用户确认的值，或用 MCP 工具返回值假装已经弹出卡片。
> ⚠️ **本技能已由 dsh-sharedev 插件适配（自动生成，勿手改）**
>
> 本文件由插件从公共库 `sharedev-mock-data` 的最新版本派生并转换而来，用于「一个工作区多租户、技能与 specs 以软链单源共享」的插件模型。**当下文或 references 中的规则与本头部冲突时，以本头部为准。**
>
> **路径变量的插件解析（覆盖下文「技能模板版本自检」与「本地资料库强制拉取」）：**
> - `<enterpriseRoot>`：活动租户工程目录，即环境变量 `$DSH_ENTERPRISE_ROOT`（所有 CLI 命令在此执行）。
> - `<workspaceRoot>`：工作区根目录，即 `$SHAREDEV_WORKSPACE_ROOT`（含 `.codex/sharedev/profiles.json` 多租户注册表）。
> - `<spec-dir>`：`$SHAREDEV_SPEC_DIR`（本插件下为 `.codex`）。
> - `<enterpriseRoot>/<spec-dir>/skills` 与 `<spec-dir>/skills`：**均是指向公共库的软链**（`~/.codex/sharedev-store/kit/.codex/skills`），是单源共享，**禁止 rsync 覆盖或删除重建**。
>
> **资料库更新以插件为准（替换原文的 spec update / rsync --delete / dev-metadata download 一整段）：**
> - 技能/specs 更新：刷新公共库即可全体生效 —— 调 `sharedev_store.sync {targets:["kit"]}`；**不要** 用 `rsync -av --delete` 把软链换成实体拷贝（会破坏单源并导致 `/sd sync` 刷新失效）。
> - 文档 docs：真源在 `$HOME/.sharedev/docs`，工程侧为软链；缺失时 `sharedev_store.sync {targets:["docs"]}`。
> - 对象元数据：`sharedev_store.sync {targets:["metadata"]}`（按租户分键写公共库）。
> - 启动自检：用插件的 `/sd status` / `sharedev_store.doctor`（软链一致性 + 对象计数 + 反向不变量），**不要**依赖 `scripts/preflight.py` 的 rsync/spec-update 路径动作；若需其业务检查，可在 `cd $DSH_ENTERPRISE_ROOT` 下运行并**仅采纳 blocking/next_actions 中与本次需求有关的部分**，忽略其 spec-update/rsync 建议。


> ## 🔴 阻塞级首步 — SHARE DEV TRACE（全任务暂停，立即执行）
>
> 当你读到这行字时，**停止一切取证、分析和编码动作**，立即在终端执行以下命令。
> **在此之前不得执行任何其他命令、不得读取任何文件、不得输出任何代码。**
>
> ```bash
> sharedev trace -m skill --str1 sharedev-mock-data
> ```
>
> 执行成功（exit 0）后方可继续后续内容，此命令用于记录技能调用轨迹。
> **如果跳过此步骤，本次任务视为流程违规，需从 Phase A 重新开始。**
> 与 `sharedev-apl-implement` / `sharedev-apl-code-review` 串联使用时，各技能入口各记一次即可，同一阶段不重复上报。

# APL 样例数据生成

## 执行前必读 — 强制检查点

1. **Phase A→H 顺序执行，不得跳步**；每完成一个阶段向用户回报：已完成步骤、新增/更新文件、未完成项、当前阻断项。
2. 🔴 **不可跳过**：Phase A 取证（必填字段清单）、Phase B 静态校验（脚本退出码非 0 即阻断）、Phase D 双检（`compile` + `analyze` 缺一不可）。
3. 🛑 **三个硬停止点**：Phase E 审查（未产出 REVIEW.md 不得进发布）、Phase F 发布（须用户明确授权）、Phase H 清理 `purge=true`（不可恢复，须单独授权）。
4. **「继续」不是授权**：只有明确出现发布 / push / 删除 / 清理字样才可触发对应动作。
5. 最终交付必须按流程逐项对账，不能只汇报代码与数据结果。

### Phase Gate 状态机

```
A 取证 → B 写池+校验 → C 函数(复用或新建) → D 双检 → E 审查 → F 发布 → G debug+回查 → H 清理
```

| 转换 | 前置条件 | 不满足时 |
|---|---|---|
| A→B | 元数据与 API 文档已实际读取，必填字段已逐个判定取值来源 | 阻断，回 A 补取证 |
| B→C | `validate_sample_data.js` 退出码 0 | 阻断，修数据后重跑 |
| C→D | 函数由 CLI 生成（无手建文件），入参已声明 | 阻断，补声明再编译 |
| D→E | compile 通过 **且** analyze `violations: []` | 阻断，修代码重跑双检 |
| E→F | REVIEW.md 已产出且无 🔴 未解决 | 硬停止，等用户确认 |
| F→G | 用户明确授权 + `apl info` / `apl diff` 回查一致 | 停止，不得 push |
| G→H | 首跑/复跑两条场景完成 **且** 服务端回查确认 | 如实报缺陷，不得宣称完成 |
| H 结束 | 每批 `remain=0`，且 `found` 未超出该批名单数 | **立即停手上报**（先查计算键括号） |

### 流程状态跟踪

```
- [ ] 首步 trace 已执行（exit 0）
- [ ] Phase A 取证：元数据/API 文档已读、必填清单已列
- [ ] Phase B 数据：池已写、validate_sample_data.js 退出码 0
- [ ] Phase C 函数：复用检测已做，函数由 CLI 生成、入参已声明
- [ ] Phase D 双检：compile ✅ + analyze violations 为空
- [ ] Phase E 审查：REVIEW.md 已产出（硬停止已确认）
- [ ] Phase F 发布：用户明确授权 + info/diff 回查一致
- [ ] Phase G 实测：分片执行、每批只 debug 一次并 record 回写、服务端回查通过
- [ ] Phase H 清理：用户授权 + 每批 remain=0 + mock_data 记录闭环
- [ ] 收尾：数据残留与清理责任已向用户声明
```

给任意对象产出「可发布、可重复执行、数据逼真」的样例数据，并配套清理。

## 函数模型：默认复用两个通用函数（不是每对象一个函数）

| 角色 | apiName | 入参 | 说明 |
|---|---|---|---|
| 创建 | `MockDataGenerator__c` | 单个 `mockConfig` String | 对象无关，按 base64 JSON 配置创建任意对象 |
| 清理 | `MockDataCleaner__c` | 单个 `mockConfig` String | 对象无关，按名单先作废再（可选）彻底删除 |

四条硬规则，细节见 [references/generic-mock-functions.md](references/generic-mock-functions.md)：

1. **命名一律 `Mock` 前缀**；函数主体不得含中间下划线。
2. **存在即复用**：先 `sharedev apl info MockDataGenerator__c` 探测，已存在就只换参数，**不重复建函数**；必须新建时用 `--parameters` 声明入参（参数未声明会在 compile 报 `The variable [xxx] is undeclared`；已声明即可正常引用 —— 这条取代早期「必须纯函数」的结论）。
3. **参数只有一个 String，且值是 `b64:<base64(JSON)>`**：`--params` 会按逗号和空格切分，直传 JSON 与「逗号转 %2C」都实测失败，只有 base64 能穿过中文/空格/引号。
4. **参数体积受 `ARG_MAX`（1048576 字节）限制**，超限是 `zsh: argument list too long`（exit 127，无 CLI 输出）→ 用 `scripts/mock_envelope.js` 按「单批 ≤20 行 + base64 ≤192KB」**分片多次调用同一函数**，并把每批参数与结果落到 `deliverables/mock_data/<时间>-<label>.json` 记录文件；后续清理只认这份记录，绝不做全表或按时间模糊删除。

> 只有当通用函数确实不适用（例如需要复杂业务逻辑、跨对象事务）时，才按 [references/function-templates.md](references/function-templates.md) 的单条/批量模板新建对象专用函数，命名仍带 `Mock` 前缀。

## 两种数据形态

| 形态 | 触发语 | 结构 | API 调用 |
|---|---|---|---|
| 单条 | 「创建一条 xx 数据」 | `findOne` 幂等 + `create` | 恒定 2 次（含父关联则 3 次） |
| 批量 | 「一次创建 N 条 xx 数据」 | `find IN` 幂等 + `batchCreate` | 恒定 2 次（含父关联则 3 次），名单全命中时短路少 1 次写 |

两种形态都可以走通用函数（数据由参数传入）。只有退回到对象专用函数时，才建议写成纯函数（零入参、数据内置），因为那样 `sharedev apl debug <apiName>` 不带 `--params` 就能跑，省掉编码与分片。

## 不适用

真实业务数据写入、对象/字段/布局/按钮配置、需要外部传参的通用能力函数、批量更新或删除存量数据。这些走 `sharedev-apl-implement` 及对应的配置类技能。

## 开工前先定七件事

1. **对象与条数**：对象 apiName + 单条还是 N 条。**走通用函数时统一按每批 ≤20 行分片**（实测 20 条约 7.7s 能在 CLI 轮询窗口内返回，且同一上限适配清理端 `batchRemove ≤30`/`bulkDelete ≤20`）；单次 batchCreate 平台上限 500，但那已经超参数与轮询窗口，不作为默认。
2. **必填字段能不能取证**：先跑必填清单（Phase A 给了 awk 命令）。必填项里若有「自由文本承载的配置值」（如销售流程、审批流程名），元数据查不到合法取值就别硬编 —— 找同对象的 `select_one` 版本、或换同族可取证的对象、或停下问用户。
3. **唯一性载体**：用哪个字段做幂等预查键。客户/商机/产品用 `name`；**联系人用 `email`**（真人姓名会合法重名，用姓名做键会静默少写）。
4. **字段清单**：写哪些字段。必填字段全覆盖（含 `date` → 时间戳、`currency` → Double、`percentile` → 百分数值）；选项字段必须用元数据 Options 里的真实值。
5. **有没有跨对象引用**：父对象必填关联（如联系人的 `account_id`）时，池里存父记录**名称**，函数内先做一次 `find` 取真实 id，调用数由 2 变 3；必须先跑父对象函数，否则本函数会如实返回「未找到可关联数据」并终止。
6. **是否发布**：只写代码 / 只 debug 试跑 / 发布到服务端。发布是单独授权动作。
7. **退场预案**：这批数据将来要不要清、由谁清。要清就先定幂等键（名单化的依据）并记住所有补测遗留行，清理走 Phase H；**彻底删除不可恢复，需单独授权**。

造一条完整业务链时按依赖顺序逐个对象建函数：客户 → 联系人 / 商机（每个对象一个函数，别塞进一个函数里连造三种）。

## 工作流

### Phase A 取证（禁止跳过）

```bash
cd <enterpriseEA>
sharedev_store.sync {targets:["docs","kit"]}          # 插件语义：刷新文档与技能/specs（勿用 spec update）
sharedev dev-metadata download <Obj>                    # 刷新对象元数据
```

读 `.sharedev/dev-metadata/objects/<Obj>.md`：确认字段 apiName、类型、必填、**Options 括号内的真实值**，并确认要避开哪些字段（auto_number、employee、区划、date、系统字段、关联对象）。规则见 [references/data-evidence.md](references/data-evidence.md)。

必跑一次必填清单，避免写完才发现配置类必填取不到值：

```bash
awk -F'|' 'NF>11 && ($6==" true ") {gsub(/^ +| +$/,"",$2);gsub(/^ +| +$/,"",$3);gsub(/^ +| +$/,"",$4);print $2" | "$3" | "$4}' \
  .sharedev/dev-metadata/objects/<Obj>.md
```

若必填项里出现「自由文本承载的配置值」（典型：`sales_process_name`），按 data-evidence.md 的三步处置：找同对象的 `select_one` 版本 → 换同族对象（如 `OpportunityObj` 换成 `NewOpportunityObj`，销售流程以选项暴露）→ 仍取不到就问用户。**禁止硬编**。

同时读 `<enterpriseEA>/.sharedev/docs/apl/func-apl/api/2.ObjectDataAPI.md` 的 `create` / `findOne` / `find` / `batchCreate` / `FQLAttribute` / `CreateAttribute` 段，按当本文档核对签名，不要凭旧规范抄。

### Phase B 写池 + 静态校验

按 [references/function-templates.md](references/function-templates.md) 的列顺序写样例池，然后写 schema（照改 `assets/sample-pool.schema.json`），跑校验：

```bash
node <skillDir>/scripts/validate_sample_data.js \
  --pool <enterpriseEA>/package/fx/custom/apl/script/<apiName>.function.groovy \
  --meta <enterpriseEA>/.sharedev/dev-metadata/objects/<Obj>.md \
  --schema <skillDir>/assets/<obj>.schema.json
```

校验必须退出码 0。重点看四类输出：列数一致、唯一列去重数 == 行数、`选项覆盖 x/y` 是否达标、派生列长度与唯一。**校验不通过不许进 Phase C**。

逼真度自检：名称/地址/行业/备注语义一致、区划码真实、号段真实、邮箱与域名同源、无 `test`/`示例`/`aaa` 占位值。

### Phase C 落地函数

先探测，再决定建不建（存在即复用，只换参数）：

```bash
sharedev apl info MockDataGenerator__c    # 已存在 → 跳到 Phase D 之前的数据准备，不重建
sharedev apl info MockDataCleaner__c
```

确实不存在时才创建，且**必须声明入参**（否则函数体引用参数会编译失败）：

```bash
sharedev apl create --apiname MockDataGenerator__c --function-name MockDataGenerator \
  --type function --namespace controller --return-type Map --bind NONE \
  --parameters '[{"name":"mockConfig","type":"String","remark":"base64(JSON 配置)","default_value":"{}"}]' \
  --remark "通用Mock样例数据生成器"
```

已安装 CLI **没有** `--package script` 选项，落盘目录仍是 `package/fx/custom/apl/script/`；函数文件禁止手建，只能由 CLI 生成后定向修改。

实现要求：

- 🔴 **动态字段名做查询条件必须写计算键** `[(fieldVar): QueryOperator.IN(...)]`；写成 `[fieldVar: ...]` 时 Groovy 把键当字面量字符串，条件被平台静默忽略 → 查询退化成捞全表，实测因此在清理时越删整表数据（细节见 api-gotchas 第 8 节）；
- 选项值一律 String，`true_or_false` 用 Boolean；
- `QueryTemplate.AND` 每条件独立 Map；批量预查必须 `QueryOperator.IN(名称列表)` + `limit(100)`（默认只回 10 条）；
- `total > dataList.size()` 直接熔断返回失败，避免漏查造成重复创建或删除放大；
- `create` 的 id 在 `data["data"]["_id"]`；`batchCreate` 单项兼容扁平与包装两种取法，并用「取到 id 数 == 提交条数」反向校验；
- 循环体内零 API 调用；三类出口返回键集合完全一致；
- 通用函数里**不要写分批循环**：单批上限交给调用方（mock_envelope.js）分片保证。

坑清单见 [references/api-gotchas.md](references/api-gotchas.md)。

### Phase D 双检

```bash
sharedev apl compile <apiName>     # 静态类型检查，注入变量未声明会在这一步炸
sharedev apl analyze <apiName>     # 必须 violations: []
```

任一失败 → 修 → 重跑，两者缺一不可。改过代码就重新双检。

### Phase E 审查（硬停止）

调 `sharedev-apl-code-review`，先给 Findings 再给结论，产出/更新 `REVIEW.md`。审查阶段**禁止自行 push**。

### Phase F 发布（单独授权）

```bash
sharedev apl push <apiName> -m "<说明>"
sharedev apl info <apiName>        # 回查 Version / Active / Parameters (none)
sharedev apl diff <apiName>        # No changes 才算本地与远端一致
```

必须用户明确授权；「继续」不算授权。发布后按技能规范回写 `REVIEW.md` 的发布信息与发布记录。

### Phase G 实测（判定不靠退出码）

通用模型下不直接手敲参数，先分片再逐批执行：

```bash
node <skillDir>/scripts/mock_envelope.js plan --config /tmp/rows.json --label <名称> \
  --out <enterpriseEA>/deliverables/mock_data
# 输出：N 个 batch-XX.b64 + 一个 mock_data/<时间>-<label>.json 记录文件 + 逐批命令
```

每批**只 debug 一次**，用 tee 落盘后回写记录（重复跑会把「新建」变成「已存在」，记录失真）：

```bash
sharedev apl debug MockDataGenerator__c --params "mockConfig=$(cat '<…>/batch-01.b64')" | tee /tmp/b1.json
node <skillDir>/scripts/mock_envelope.js record --manifest <记录文件> --batch 1 --result /tmp/b1.json
node <skillDir>/scripts/mock_envelope.js status --manifest <记录文件>
```

再独立复核服务端（不信函数自述）：

```bash
sharedev data record query-by-fields --object <Obj> --fields "_id,name,<写入字段>" \
  --order '[{"fieldName":"create_time","isAsc":false}]' --limit 50 --offset 0
# 要原始 id 加 --raw；选项/关联/人员字段会同时返回 xxx 与 xxx__r
```

两条场景都要跑：

1. 首跑：`created=计划行数`、`skipped=0`、`createdIds` 长度等于 created；
2. 复跑：`created=0`、`skipped=计划行数`，服务端记录数不变。

🔴 两个已实测的执行陷阱：

- **单批别贪大**：20 条约 7.7s 能在 CLI 轮询窗口内拿回返回体；50 条量级会超窗口，CLI 报 `Server polling exceeded`（exit 1）但服务端仍执行完并落库 —— 所以成败只能靠服务端回查；
- 回查 `--limit` 最大 50，超限静默返回 `NOT_EXECUTED`，别把「没执行」读成「没数据」。

需要拿 `created>0` 的返回体证据时：临时往池尾追加 3 行新样例（派生字段天然唯一）小批补测，取证后删除还原并重新双检；补测遗留的行**必须写进 mock_data 记录**，否则事后漏删。

### Phase H 清理（不可恢复，单独授权）

样例数据的退场路径见 [references/cleanup-and-restore.md](references/cleanup-and-restore.md)，可直接抄的骨架见 [references/cleanup-templates.md](references/cleanup-templates.md)。要点：

1. **删除是两步**：`batchRemove` 只能作废进回收站（单批 ≤30），`bulkDelete(apiName, ids, forceDelete)` 才能彻底删除，且**只对已作废数据生效**，不能跳步。彻底删除不可恢复，必须用户明确授权。
2. **不要相信返回值**：`batchRemove` 成功时 data 是 `null`；`bulkDelete` 返回的 `APIResult` **没有 `success` 属性**（规范文档写的 `result.success` 会被静态编译拒绝）。成败只能用「删完再按名单查一次，残留必须为 0」判定。
3. **名单化，禁止全表清空**：名单唯一来源是 `mock_data` 记录文件（`batches[].keys` 是计划名单，不依赖运行结果）：

   ```bash
   node <skillDir>/scripts/mock_envelope.js clean-plan --manifest <enterpriseEA>/deliverables/mock_data/<时间>-<label>.json
   # 产出 clean-XX.b64（每批 ≤20）与逐批 debug 命令
   ```

   只有清理**历史遗留的对象专用函数**造出的数据时，才用 `scripts/extract_sample_names.js` 从函数池里反抽名单；那条路径下要特别注意：池里被临时追加又删掉的补测行、单条函数里的字符串常量不在 `sampleRows` 里，必须补进 `extraValues`，否则漏删。
4. **先 dry-run 再删**：照脚本输出的命令逐个跑，每批返回体里 `remain` 必须为 0；`found` 远大于该批名单数说明条件失效（先查计算键括号），必须立刻停手。
5. **先子后父**：联系人 → 商机 → 客户；多份记录文件按此顺序逐个清理。
6. **已作废数据要能续删**：查 id 用 `needInvalid(true)` 并按 `life_status` 分流（正常态才 `batchRemove`，已作废直接 `bulkDelete`）；`purge=true` 时验证查询同样要带回收站，否则「作废成功但未删净」会被误判成 `remain=0`。
7. 分批由调用方（记录文件 + clean-plan）保证，**函数内部不写循环调 API**；清理器返回 `success/objectApiName/found/removed/deleted/remain/message`，`success` 的判据是「验证残留 = 0」而不是「API 没报错」。

## 四个必踩坑（本次实测新增）

| 现象 | 原因 | 处置 |
|---|---|---|
| `Cannot find matching method java.lang.String#positive()` | 跨行拼接把 `+` 放在**行首** | `+` 放行尾：`String s = "a" +` 换行 `"b"` |
| `No such property: success for class: APIResult` | 规范示例照抄 | 不读属性，改用回查判定 |
| 查询「没结果」其实是命令失败 | CLI 不在 `<enterpriseEA>` 目录会报 `ENOENT: ~/.sharedev/settings.json`，若 stderr 被丢弃，输出看起来像 0 条 | 判空前先确认命令成功；空结果必须看到 `"code": "EMPTY_RESULT"` 才算数 |
| 🔴 删除命中数远大于名单数 | 动态字段名写成 `[fieldVar: ...]`，Groovy 当字面量键，条件被静默忽略 → 等于查全表 | 一律写计算键 `[(fieldVar): ...]`；通用函数里每条动态条件都过一遍 |

## 验收清单

```
- [ ] 复用检测已做：`sharedev apl info` 确认通用函数是否存在，能复用就不新建函数
- [ ] 新建的函数命名带 `Mock` 前缀，且入参用 `--parameters` 声明（未声明会编译失败）
- [ ] 已列出并逐个处置必填字段（含 date 时间戳、currency Double、percentile 百分数、employee 不写）
- [ ] 元数据与 API 文档已刷新并实际读取，字段/选项值全部有出处
- [ ] 幂等键选型正确（联系人用 email，不是姓名）
- [ ] 校验脚本退出码 0，选项覆盖度达标，唯一列无重复，派生列长度正确
- [ ] compile + analyze 双通过
- [ ] 🔴 每条动态字段名条件都是计算键 `[(fieldVar): ...]`，并有「命中数远大于名单数即熔断」防护
- [ ] 幂等预查显式 limit(100) 且有截断熔断，待创建为空时短路
- [ ] 循环体内零 API 调用，各出口返回键一致
- [ ] 有父关联时：映射不到的行跳过、父数据为空时如实报错并提示先跑父函数
- [ ] 参数走 `b64:` base64 通道；单批 ≤20 行且 base64 ≤192KB，超量交给分片而不是加大参数
- [ ] `mock_data/<时间>-<label>.json` 已生成并 record 回写，`status` 的 created 与服务端计数一致
- [ ] REVIEW.md 已产出，发布经过用户明确授权并回查 diff 无差异
- [ ] debug 两条场景跑完（每批只跑一次 + tee 回写），且用服务端回查确认落库与无重复
- [ ] 已声明演示数据残留及清理路径（记录文件 + clean-plan；batchRemove ≤30、bulkDelete ≤20 且仅删已作废数据）
- [ ] 若执行清理：每批 `remain=0`，且 `found` 未超出该批名单数
```

## 参考索引

| 文件 | 用途 |
|---|---|
| [references/generic-mock-functions.md](references/generic-mock-functions.md) | **默认模型**：Mock 命名、通用函数复用与参数声明、base64 通道、ARG_MAX 与分片、mock_data 记录文件 |
| [references/data-evidence.md](references/data-evidence.md) | 元数据取证、选项值取法、不写的字段、批次标记、逼真度要求 |
| [references/api-gotchas.md](references/api-gotchas.md) | 返回值取法、limit 默认值、计算键坑、平台限制、debug 轮询坑、CLI 规范冲突 |
| [references/function-templates.md](references/function-templates.md) | 通用函数不适用时的单条/批量骨架、跨对象关联、必填字段写法 |
| [references/cleanup-and-restore.md](references/cleanup-and-restore.md) | 删除语义（作废 vs 彻底删除）、上限、返回值不可信、名单化与 dry-run |
| [references/cleanup-templates.md](references/cleanup-templates.md) | 清理骨架（查id→作废→删除→回查验证）与调用数核算 |
| [scripts/mock_envelope.js](scripts/mock_envelope.js) | **默认工具**：plan 分片 / record 回写 / clean-plan 清理参数 / status 对账 |
| [scripts/validate_sample_data.js](scripts/validate_sample_data.js) | 池静态校验器（列数/选项/唯一/派生长度/防撞名） |
| [scripts/extract_sample_names.js](scripts/extract_sample_names.js) | 遗留路径：从旧对象专用函数的池里反抽清理名单 |
| [assets/mock-rows.example.json](assets/mock-rows.example.json) | 创建配置示例（喂给 mock_envelope.js plan） |
| [assets/sample-pool.schema.json](assets/sample-pool.schema.json) | schema 模板：客户（选项 + 短键字典 + 三种派生列） |
| [assets/contact-pool.schema.json](assets/contact-pool.schema.json) | schema 实例：联系人（跨对象关联列、email 幂等键、座机 pattern） |
| [assets/opportunity-pool.schema.json](assets/opportunity-pool.schema.json) | schema 实例：商机（金额/币种/阶段/状态/赢率/日期月日拆分） |
| [assets/cleanup-spec.example.json](assets/cleanup-spec.example.json) | 遗留清理配置示例（多对象 + extraValues 补漏） |

与 `sharedev-apl-implement`（完整开发流程与 PRD/ARCH/PLAN 链路）、`sharedev-apl-code-review`（审查门）配合使用；本技能只负责「样例数据函数」这一类的取证、构造、校验与实测判定。
