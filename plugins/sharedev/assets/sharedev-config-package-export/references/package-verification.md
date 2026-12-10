# 封包校验清单（Phase 6 详参）

`verify_package.py` 已内置其中可程序化的检查项（流程布局规格、清单与实物一致等）；人工复核按下表逐项过。

- 每个对象各面数量与 `<workDir>/_inventory/counts.json` 一致：fields / layouts（分四型）/ layout-rules / scenes / buttons / validate-rules。
- **查重规则**：`duplicate-rules.json` 的 `pulled` 与磁盘文件一一对应；每条规则的 `issues` 必须为空（重点：`pending_rules.rules` 非空、顶层不残留 `rules`/`show_num`/`show_fields`；TOOL 无 `sort` 且 `wheres="[]"`）。
- **流程布局**：`counts.json` 的 `flow_layouts.total` 与磁盘上 `namespace=flow` 的布局文件数一致；`flow-layouts.json` 的 `pulled` 清单与实物一一对应（`verify_package.py` 已内置这两项）。
- **流程布局规格**：每个流程布局 `layout_type=detail`、`flow_ui_version≥820`、`layout_structure_type=1`、`is_default=false`、`enable_mobile_layout=false`、`mobile_layout=null`、`buttons=[]`、含 `type=form` 组件且不在 `tabs` 内。
- `<workDir>/meta/apl/*.json` 数量 == `package/fx/**/*.groovy` 数量。
- 每个 PWC apiName 在 `pwc/` 下有目录。
- 每个 convert 按钮的 `object_mapping_api_name` 在 `object-mappings/` 下有对应文件。
- 所有流程 JSON 无服务端 `id`/`ruleId`（导出即交付态，避免安装侧再剥）。
- 流程定义目录数 == `<workDir>/_inventory/flow-count.json` 中 `workflow.written` / `approval.written`（证明是本次 detail 拉取，不是旧快照）。
- `flow-count.json` 的 `custom_variable_flows` 所列文件仍含 `custom_variable##` 或 `customVariableTable`。
- 布局含 `ui_event_ids` 时，`manifest.gaps` 必须有对应条目。
- `manifest.prerequisite_objects` 与 Phase 5 扫描的缺失对象集合一致（不多不漏）。
