# 命令陷阱与正确写法

所有命令的 cwd 必须是 `<enterpriseRoot>`。以下每条都来自实测，不是推测。

## 参数陷阱表

| 场景 | 错误写法 | 正确写法 | 实测症状 |
|---|---|---|---|
| APL 创建 | `--api-name`、`--package script` | `--apiname`；**本 CLI 无 `--package`** | `error: unknown option '--package'` |
| APL compile / analyze / push | `--apiname X` | `sharedev apl compile X`（位置参数） | 报 not tracked 或参数错 |
| APL push 说明 | `--comment "…"`（包内说明常见） | `-m` / `--remark`（必填） | 参数不识别或提交说明缺失 |
| 字段创建 | `field create --apiName owner` | `field create --fieldApiName owner` | `Invalid arguments: fieldApiName is required.` |
| 字段更新 | 直接手写 `field-meta.xml` | `field update --objectApiName <obj> --apiName <field> --data '<json>'`（仅本地） | 手写易漏服务端契约 |
| 字段推送 | 用 `object push` 代替 | 属性收敛用 `field push --objectApiName <obj> --fieldApiName <field>`；新建对象才用 `object push` | 混淆导致整批失败或字段不落 |
| 验证规则列表 | `validate-rule list --objectApiName <obj>` | `validate-rule list --apiName <obj>` | 直接打印 help |
| 验证规则推送 | `--validationRuleApiName` | `validate-rule push --objectApiName <obj> --apiName <rule>` | 参数不识别 |
| 布局推送 | 漏 `--type` | `layout push --objectApiName <obj> --layoutApiName <L> --type detail\|edit\|list\|list_layout` | `Invalid layout type:` |
| 场景推送 | `--sceneApiName`（单数） | `scene push --objectApiName <obj> --sceneApiNames <A,B>` | 参数不识别 |
| 元数据下载 | 省略 `--output` | `dev-metadata download --all --output dev-metadata` | 落点到 `.sharedev/docs/dev-metadata/objects/`，技能引用路径全错 |
| 文档下载 | 期望落到企业目录 | 实际固定写 `~/.sharedev/docs/`，无参数可改 | 反复 `docs download` 无效 |

## zsh / 终端陷阱

| 陷阱 | 说明 | 规避 |
|---|---|---|
| `set -- $str` 不分割 | zsh 默认不对未加引号变量做词分割，循环里 `set -- $cmd` 会让 `$2/$3` 为空 | 显式写全参数，或用 `${=str}`，或改用 python subprocess 数组 |
| `${pipestatus[1]}` | zsh 取管道首段退出码用 `pipestatus`（小写、1 起始）；bash 写法是 `PIPESTATUS[0]` | 跨 shell 脚本要分支处理 |
| `object pull --force` 弹交互 | 出现 `status. Continue? ○ Yes / ● No`，非交互终端默认 No，命令未真正执行 | 不能把它当回读手段；改用 `field list`、`layout list`、`validate-rule list` 或 push 自带 post-pull |
| 中文与 `$字段$` | shell 双引号会展开 `$business_trip_x$` | JSON 一律走单引号或 subprocess 数组传参 |

## 结构性事实（影响方案设计）

| 事实 | 影响 |
|---|---|
| APL 跟踪状态写在 `.sharedev/snapshot/metadata.json`，只有 `apl create` / `apl pull` 会写入，CLI **没有**"采纳本地文件"命令 | 手工 cp 的函数无法 compile/analyze/push；迁移必须 `create` 后回覆盖源码 |
| `apl create` 会在服务端创建函数（v1 为模板骨架） | 若不 push 源码，远端留着空壳函数；授权时按远端写对待 |
| `object push` 对不存在于远端的对象走 createDescribe，一次携带 `fields/` 全部字段 | 新建对象无需逐字段 push；字段属性收敛（已有字段）才用 `field push` |
| `object-meta.xml` 的 `<extra>.fields` 与 `fields/` 数量不一致是常态 | `<extra>` 只是快照，不作为创建来源判断依据 |
| 平台在创建自定义对象后**不会**自动生成默认布局（实测 `layout list` 空表） | 无布局即无"上墙"，页面上看不到字段 |
| 平台是否自动生成 `owner` 不保证（实测未生成） | `owner`/`owner_department` 等副产物需显式补建 |
| 验证规则正确目录与根标签：`validate-rules/` + `<ObjectValidateRule>` | 包内若为 `<ObjectLayoutRule>` 或带源端 `_id`/`tenant_id`，push 必失败 |
| 字段显示名与导入导出表头开关按业务类型存服务端，不在字段 XML | 需 `upsert-show-names`，且为整业务类型替换 |
| `dev-metadata` 对象字典表列头是 `Required / Active / Index`，无唯一性列 | 不能据字典判 `is_unique`；以 `field push` 的 post-pull 文件为准 |
| 布局迁移必检三键：`ui_event_ids` / `events` / `is_deal_ui` | 只查 `events` 会误判"UI 事件为 0"（实测 edit 布局有 5 个 `ui_event_ids` 但无 `events`）。含 `ui_event_ids` 的布局直接 push 会带上源端事件 id；正确做法 = 删 `ui_event_ids` 键、保留 `events`、同层补 `"is_deal_ui": true` |
| 按钮 content 是嵌套结构：顶层键为 `button` / `handler_list` / `i18nInfoList` / `ignore_default_role` / `post_actions` / `roles`，源端后动作 id 存在 `button.actions`，顶层**无** `actions` 键 | **`button.actions` 不能删除**（CLI push 校验必填）。它引用的是同文件内 `post_actions[].id`，属文件内自洽配对而非跨租户引用——用 `scripts/clean_meta_xml.py --rebuild-actions` 从 post_actions[].id 重建即可。`post_actions` 定义体原样保留 |
| convert 按钮引用 `object_mapping_api_name`，包内无 `object-mappings/` 目录时映射规则缺失 | 该按钮判**不可迁**，登记缺口交用户决策；不得伪造映射规则或改按钮类型绕过 |

## 2026-11-17 实迁新增勘误

| 坑 | 事实与处置 |
|---|---|
| `apl create` 空 parameters 报错 | parameters 为空数组时**不传** `--parameters`（CLI 必须至少一个元素） |
| `apl create` 覆盖本地源码 | create 会用骨架覆盖同名 groovy；create 后必须用包内源码**回覆盖**，再 compile/push |
| `pwc create` 合并骨架文件 | create 会生成/合并 fileTree、source、images 等骨架；以包内源码重建资源目录，仅保留新建生成的 `.sharedev-meta.json`（维持远端关联） |
| `layout-rule push` 参数名 | 实测只认 `--layoutRuleApiName`；文档写 `--ruleApiName` 会报参数错误 |
| 布局推送报"关联类型的自定义字段超出最大限制：10"(320003500) | layout push 会把本地 `fields/` 全部字段 XML 整包捎带校验；与布局内容无关。用 `scripts/layout_bundle_guard.py quarantine` 移出未成功字段即可 |
| 布局更新报 `301114009 Exception in update layout` | 更新路径载荷 `_id` 必须是远端当前值（远端 _id 可能已变化）；`scripts/layout_id_merge.py` pre-pull 后合并。远端原样回推成功可证明接口正常、问题在包内容 |
| 布局推送报"id不能为空" | 布局 `_id` 不能剥离（与字段不同）；`--keep-id` 保留，更新路径再合并远端值 |
| 字段推送报"引用的字段已被禁用/删除"(320011500) / "选定关联字段不存在" | 被引用字段已创建但未发布（布局未推）。布局推送成功后用 `repush_loop.py` 补推引用方字段即可解开 |
| 字段推送报"子选项xx字段不存在"(201111036) / "关联的对象的过滤条件中引用的字段不存在"(201111077) | 同上：等被引用字段创建+发布后多轮收敛；`repush_loop.py` 承载 |
| `workflow-dev create-definition` 服务端 500 | 先发**最小探针**（空条件 rule）：探针也 500 → CLI/服务端问题，与包内容无关；探针成功 → 逐步定位包内容 |
| `data-field-share-create` 报 `HTTP 500 EXECUTE_FAILED` | **不是租户接口不稳，是 `--rules` 的 `operate` 枚举不合法**（小写/空串/缺失触发后端未捕获异常）。键名须 `fieldName`/`operate`/`ruleOrder`/`fieldType`，`operate` 只认大写 `IS`/`ISN`/`IN`/`NIN`；`receives` 须 `permission`/`receiveType`/`receiveId`/`receiveCascade`（employee=`receiveType:2`）；`--rule-parse` 必传。`data_auth_import.py` 的 `normalize_rules`/`normalize_receives` 已本地拦截 |
| `data-field-share-create` 报 `320002500 共享规则创建失败` | 参数结构对了但值不合法：`operate` 写成大写非法值（`EQ`/`N`/`GT`）或缺 `--rule-parse`；或 `receives` 的 `permission`/`receiveType` 取值错。改对枚举，不是重试 |
| 审批流 deploy 报"节点处理人不存在" | 源租户 person/role id。`scripts/flow_person_remap.py`：person→当前管理员（`cert_userid.py` 解码 certificate），role→`ext_process:["applicant_dept_leader"]` |
| `object-related pull` 覆盖本地清洗文件 | pull 会重写 layouts/buttons 等；pull 后必须重拷包文件并重清洗 |
| `layout list` 默认只列 detail 类型 | 核对布局须按 `--type detail/edit/list/list_layout` 分四次查 |

## 2026-11-17 二次实迁（销售预测包）新增

| 坑 | 事实与处置 |
|---|---|
| 删了 `ui_event_ids` 也补了 `is_deal_ui`，布局仍挂不上 UI 事件 | 配置包导出器**只带源端事件记录 id、不带 `events` 定义体**（两包实测均如此）；平台无定义可建。必须按 `sharedev-layout/references/layout-spec.md`「UI 事件配置」重建 events（type/triggers/trigger_describe_api_name/trigger_field_api_names/func_api_name/func_name，语义取自函数头 @codeName/@description），连同 is_deal_ui:true 一起推；成功判据=远端回读 `ui_event_ids` 为目标端新发非空 id |
| 推 events 报 "UI事件数量超出最大限制"(320003500) | 数据更新事件（字段+从对象+onload）每布局上限 3、校验事件上限 5；超限须裁剪，优先找"合并版"函数去重（源端一个函数已覆盖多事件语义） |
| 成功挂载后直接改推别的会重复建事件 | events 无 `_id` = 服务端一律新建。须把远端新发 ui_event_ids 按创建顺序回填到本地 events 各条 `_id` 再归档，并复推验证 id 不变（幂等） |
| **layout push 失败也回写覆盖本地文件** | 失败后本地已变回远端旧态；下一轮基于"以为还在"的修改重推=推了旧版且 SUCCESS。修复内容与 push 必须同序列原子执行，失败重推前先读文件核实 |
| object push 报"选定关联字段不存在(201111077)"提到未隔离字段 | 除 object_reference 外，**quote 字段**（quote_field=`<field>__c__r.xxx`）也依赖被隔离字段，需级联隔离后重推 |
| 布局规则源端"禁用"态迁移后变"启用" | JSON `status` 语义 **0=启用、1=禁用**（与直觉相反）；且 layout-rule push 两条路径（create/update）服务端均强制 status=0，CLI 无法表达禁用态 → 界面手工禁用 + 登记差异 |
| `apl create --namespace` 报 Invalid namespace | 合法值按前缀映射：Btn→button、Proc/Flow→flow、CstmCtrl→controller、UIEvt→ui_event、Scope/ScopeRule→scope_rule、导入函数→import；ui_event/scope_rule/import **必须绑定对象**（NONE 被拒）；无 meta 时从 groovy 头 `@returntype` 注解提取，缺注解按返回语句判定（UIEvent.build→UIEvent、QueryTemplate→QueryTemplate、ValidateResult.builder→ValidateResult、return [...]→Map、无 return→void） |
| `--function-name` 超长被拒 | 上限 40 字符，@codeName 需截断 |
| namespace 探针产生孤儿函数 | create 是远端写操作，探针类命令同样生效且 CLI 无法删除——探针前先评估副作用，用了必须登记 |
| 新自定义对象系统副产物缺口（写死名单必漏） | 平台自动副产物是随版本/主从形态变化的子集：实测先只补 owner，后又发现 `owner_department`、`data_own_organization`（被 6 个布局引用）。对齐口径 = `sharedev-field/references/system-fields.md` 规范集合（**不是**源包 extra.fields，更不是枚举名单）；缺失按规范定义入 `fields/` 后**重跑 object push** |
| 用 `field push` 补建托管系统字段是违规路径 | system-fields.md 明示：黑名单字段推送"成功"也属违规（行为不稳定、语义为平台托管）。系统字段唯一规范入位 = fields/ XML + object push 载荷；本次实测先 field push 补了 owner/owner_department/data_own_organization，后按规范重跑 object push 完成正规定义（时间戳 1794910585/1794910618） |
| 流程 `description` 为空导致部署被拒 | `tenant-config/{workflow,approval}/<id>/workflow.json` 顶层 `description` 必须非空。实测导出包 8 条审批流有 3 条为空串（`apprB5DSZPWL3N__crmappr`、`apprTXHYQV71PV__crmappr`、`apprJ7DYG6S5Q7__crmappr`）。部署前固定执行 `scripts/fill_flow_desc.py <enterpriseRoot>` 补为「由配置包自动部署」（缺失/null/空串/纯空白才补，已有描述不动，幂等） |

## 包内容核对命令片段

| 目的 | 方法 |
|---|---|
| 字段三分类计数 | 遍历 `fields/*.xml` 读 `content.define_type`，按 custom/package/system 计数 |
| 依赖对象存在性 | 收集所有 `target_api_name`，与 `<enterpriseRoot>/.sharedev/dev-metadata/objects/*.md` 比对 |
| 布局 UI 事件三键 | grep 布局 XML/JSON 的 `ui_event_ids`、`events`、`is_deal_ui`，三键分别计数 |
| convert 按钮映射缺口 | 提取 `buttons/*.xml` 的 `object_mapping_api_name`，比对包内是否有 `object-mappings/` 目录 |
| 规则引用完整性 | 提取 `validate-rules/*.xml` 的 `condition` 中 `$字段$` 列表，比对包内字段 |
| 函数依赖 | 读 `.groovy` 的 `@bindingObjectApiName`、`Fx.object.find("<Obj>")`、`Fx.` API 名，与字典和平台文档比对 |
| 覆盖完整性 | 包内 SHA-256 清单 vs 落位后清单，逐文件比对 |
