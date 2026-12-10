# 属性分级分类（迁移覆盖判定表）

判定依据：`sharedev-field/references/field-props-matrix.md`（类型专属属性矩阵）、`field-spec.md`（公共骨架）、`system-fields.md`（`name`/`owner` 特例），以及配置包安装实测。

## 分级定义

| 级别 | 名称 | 处置 | 违规后果 |
|---|---|---|---|
| A | 业务语义属性 | 按包原样覆盖 | 目标端沿用平台默认值，业务语义丢失（实测丢过编号规则、业务类型名） |
| B | 身份 / 审计 / 生命周期 | 保留目标端，禁止回写源端值 | `_id` 冲突、跨租户脏 id（实测服务端会自行改写 `_id`） |
| C | 平台自管内部属性 | 不覆盖，接受目标端值 | 无意义覆盖、diff 永远清不掉 |
| D | 显示名（按业务类型存储） | 走 `field show-name-list` → `field upsert-show-names` | 写 `field-meta.xml` 不生效，误以为已迁移 |
| E | 平台明确拒绝项 | 记录原始错误码 + 补救路径 | 反复重试、把失败说成成功 |
| F | id 类引用属性（存源端记录 id） | **连键删除**（属性名和值一起去掉），不是置空 | 源租户 id 写进目标端 → 指向不存在的记录，功能静默失效 |

## A 类属性清单（覆盖）

公共骨架：`type`、`label`、`is_required`、`is_unique`、`is_active`、`is_index`、`is_single`、`is_encrypted`、`inherit_type`、`is_extend`、`define_type`、`api_name`、`describe_api_name`

类型专属：

| 适用类型 | 属性 |
|---|---|
| text / long_text / big_text | `default_value`、`default_is_expression`、`default_to_zero`、`max_length`、`min_length`、`pattern`、`input_mode`、`is_show_mask`、`remove_mask_roles`、`help_text`、`expansion__empty_prompt`、`expansion__support_markdown` |
| number / currency / percentile | `decimal_places`、`length`、`round_mode`、`display_style`、`step_value`、`hide_decimal_zero`、`display_decimal_places`、`display_round_mode`（提交遵循 `length = max_length − decimal_places`） |
| date / time / date_time | `time_zone`、`date_format`、`not_use_multitime_zone` |
| select_one / select_many / true_or_false | `options`、`option_type`、`option_api_name`、`disable_after_filter`、`expansion__show_tag`、`expansion__display_mode`、`expansion__display_mode_page` |
| auto_number | `condition`、`prefix`、`postfix`、`serial_number`、`start_number`、`auto_number_type`、`func_api_name`、`default_value`、`is_readonly` |
| object_reference / object_reference_many | 必填 `target_api_name`、`target_related_list_name`、`target_related_list_label`；按需 `wheres`、`where_type`、`related_wheres`、`action_on_target_delete`、`relation_outer_data_privilege`、`add_to_layout` |
| master_detail | 必填同上三项；按需 `show_detail_button`、`is_create_when_master_create`、`is_required_when_master_create` |
| quote / formula | `quote_field`、`quote_field_type`、`expression`、`expression_type`、`return_type`、`enable_multi_lang` |
| employee / department | `is_single`、`department_list`、`optional_type`、`default_value` |
| location | `is_geo_index`、`auto_location`、`range_limit`、`radius_range` |
| country / province / city / district / town / village | `cascade_parent_api_name`（层级指向父级） |
| group 组件字段 | `group_type`、`embedded_fields`、`used_in`、`is_support_town`、`is_support_village`、`is_support_zip_code`、各 relation 字段 |

## B 类属性清单（保留目标端）

`_id`、`tenant_id`、`out_tenant_id`、`create_time`、`created_by`、`last_modified_time`、`last_modified_by`、`package`、`version`、`index_version`、`status`、`label_r`、`description`、`is_need_convert`、`is_index_field`、`auto_adapt_places`

## C 类属性清单（不覆盖）

`field_num`（平台顺序）、`index_name`（平台索引命名）、`support_area_code`、`enable_clone`、`where_type` 纯展示位、`help_text_type`、`display_mode` 系列中平台回带项

判定方法：两端值不同、但目标端由平台按自身规则分配、且不承载业务语义。有疑问时列入 C 类并在报告中标注。

## D 类（显示名）

| 要点 | 说明 |
|---|---|
| 存储位置 | 服务端按业务类型独立存储，不在 `field-meta.xml`，写 XML 不生效 |
| 命令顺序 | 先 `field show-name-list --objectApiName <obj> --json` 取基线，再 `field upsert-show-names --objectApiName <obj> --recordApiName <rt> --data '<json>'` |
| 载荷 | `{"fieldShowNames":[{"fieldApiName":"x__c","name":"显示名","recordApiName":"default__c"}],"import_header_use_field_show_name":false,"export_header_use_field_show_name":false}` |
| 替换语义 | **整业务类型替换**，少传即删除。基线非空时必须先合并再提交 |
| 证据缺口 | 配置包一般不含源端 `fieldShowNames`。用包内 `label` 填充属推断，必须先向用户声明并取口径 |
| 跳过项 | 包内 `label` 等于 `api_name` 的字段（内部字段未汉化）通常不提交，避免把目标端中文换成英文 |

## F 类：id 类引用属性清单（删除）

包内保存的是**源端记录 id**，跨租户无意义；对应的目标端语义由配对的定义键承载。

| 属性 | 所在位置 | 处置 | 保留的配对定义 |
|---|---|---|---|
| `ui_event_ids` | 布局 content 顶层（detail/edit） | **整键删除**——去掉属性名和值，不是置 `[]`/`null` | `events`（UI 事件定义体）原样保留 |
| `actions` | 按钮 content 的 `button.actions`（源端后动作记录 id 数组，顶层**无** `actions` 键） | **删除** | 顶层 `post_actions`（后动作定义）原样保留 |

**detail/edit 布局三件套**（与上表 `ui_event_ids` 行配套，三条同时做）：

1. 删 `ui_event_ids` 键；
2. 保留 `events` 键及完整值；
3. 同一层级新增 `"is_deal_ui": true`。

口径说明：

- `events` 为空时是否补 `is_deal_ui`：需用户定口径，未定前不得推布局。
- `list` / `list_layout` 布局禁配 events，不做三件套。
- 除摘除这两个 id 键外，**不做其它结构改写**（不扁平化、不重排键），保留包原嵌套结构。
- 区别于 F 类：流程定义内的源端人员/部门 id（如 `1508311088516248`）属 B 类**待重映射**（换值），不是删除；字段审计属性（`_id`/`tenant_id` 等）属 B 类**保留目标端**（服务端自管）。

## E 类（已实测的平台拒绝项）

| 现象 | 错误码/信息 | 处置 |
|---|---|---|
| 主属性唯一性由可重复改为不可重复 | `name不可由可重复变更为不可重复(business code 320002500)` | 不重试。注意切成 `auto_number` 时平台可能自动置真，勿据此重试 |
| 验证规则格式非法 | `Invalid validate-rule content` | 属可修项：用 `validate-rule create --data` 重新生成标准格式后推一次 |
| 对象缺包字段 | `Package can not be null` | content 补 `"package": "CRM"` |
| 设计器路径缺本地布局 | 无报错但字段不上墙 | 先建 detail 布局再推 |

## 分级表模板（写入 deliverables）

```
# 字段属性迁移分级表（待审）
一、五级分类规则（表：级别 / 处置 / 判定依据）
二、属性分级表（A/B/C/D/E 各一节，标注本次是否出现差异）
三、待审执行清单（补建字段 / 属性对齐 / 显示名口径）
四、明确不做（附理由）
五、执行顺序（批准后）
六、审定结论与执行状态（含批次表、命令计数、授权情况）
七、原则修正（本轮教训固化）
```
