# 流程布局导出细节（Phase 3c 详参）

流程布局（`layout_type=detail` + `namespace=flow`）与普通 detail 是两套命名空间，`layout pull` 不带 `--namespace flow` 时只取普通 detail，流程布局 100% 漏包（入口命令见 SKILL.md Phase 3c）。

## 三条实测铁律

1. **不能靠 `layout list` 表格解析 apiName。** 该表 `api_name` 列宽固定，长名会折行（实测 `layout_flow_sdve` 与 `rify__c` 分处两行），按行正则必漏。脚本改为**pull 后扫本地文件、读 CDATA 里的 `namespace` 字段**判定，以落盘产物为唯一权威。
2. **不能凭"对象有审批流"推断有流程布局。** 实测客户、销售订单都有审批流，但两者流程布局均为空；必须逐对象 pull 探测，`layout list --namespace flow` 对无布局对象返回空表且不报错。
3. **CLI 的 pull 固定写入 cwd 的 `tenant-config/`**，所以脚本必须在 `<enterpriseRoot>` 下执行，拉完再把文件复制进 `<exportRoot>`，保持交付包隔离（与 `pull_all.sh` 策略一致）。

## 流程布局规格（导出侧只校验、不修改）

`layout_type=detail`、`namespace=flow`、`flow_ui_version≥820`、`layout_structure_type=1`、`is_default=false`、`enable_mobile_layout=false`、`mobile_layout=null`、`buttons=[]`、`form_component` 在顶层 `components[]` 而非 `tabs` 内。详细规格见 `sharedev-layout/references/flow-layout-spec.md`。

## 主从流程布局的关联列表名必须从字段定义取，不能臆造

主布局的 `multi_table` 组件需要 `related_list_name` + `field_api_name`，正确来源是从对象的主从字段定义：

```bash
# 从对象的 master_detail 字段里读 target_related_list_name
python3 - <<'PY'
import re,json
t=open('tenant-config/objects/<ChildObj>/fields/<master_field>.field-meta.xml').read()
d=json.loads(re.search(r'CDATA\[(.*?)\]\]>',t,re.S).group(1))
print('target_related_list_name =', d['target_related_list_name'])
print('target_related_list_label =', d['target_related_list_label'])
print('target_api_name =', d['target_api_name'])
PY
```

实测：`NewOpportunityLinesObj.new_opportunity_id` → `target_related_list_name = new_opportunity_lines_list`、`target_api_name = NewOpportunityObj`。`related_list_name` 形如 `target_related_list_<id>__c` 的通用模板**不适用于所有对象**，必须以字段定义的实际值为准。
