# 多技能产物协调

| 项目类型 | 产物路径 |
|---------|------|
| 文档 | `<enterpriseRoot>/deliverables/YYYY-MM-DD-<功能名称>/` |
| PWC 代码 | `<enterpriseRoot>/pwc/plugins/<Name>__c/source/` |
| APL 代码 | `<enterpriseRoot>/package/fx/custom/apl/script/<Name>.function.groovy` |
| 对象配置 | `<enterpriseRoot>/tenant-config/objects/<ApiName>/` |
| 自定义按钮 | `<enterpriseRoot>/tenant-config/objects/<ApiName>/buttons/<buttonApiName>.button-meta.xml` |
| 映射规则 | `<enterpriseRoot>/tenant-config/object-mappings/<ruleApiName>.object-mapping-meta.xml` |
| 全局变量 | `<enterpriseRoot>/tenant-config/global-variables/<api_name>.global-variable-meta.xml` |
| 通用选项集 | `<enterpriseRoot>/tenant-config/option-sets/<ApiName>.option-set-meta.xml` |
| 审批流 | `<enterpriseRoot>/tenant-config/approval/<srcWorkflowId>/` |
| BPM 流程 | `<enterpriseRoot>/tenant-config/bpm/<sourceWorkflowId>/` |
| 阶段推进器 | `<enterpriseRoot>/tenant-config/stage/<sourceWorkflowId>/` |
| 工作流 | `<enterpriseRoot>/tenant-config/workflow/<srcWorkflowId>/` |
| OneFlow | `<enterpriseRoot>/tenant-config/oneflow/<srcWorkflowId>/` |
| 打印模板 | `<enterpriseRoot>/tenant-config/print-templates/<templateId>.xml` |
| 邮件模板 | `<enterpriseRoot>/tenant-config/email-templates/<templateId>.xml` |
| ERP-DSS YAML/报告 | `<enterpriseRoot>/output/erpdss-connector.yaml`、`erpdss-objects.yaml`、`erpdss-create-report.yaml`、`erpdss-apl-meta.yaml`、`erpdss-apl-report.yaml` |
| ERP-DSS 业务 APL | `<enterpriseRoot>/package/fx/custom/apl/script/`（`erpdss` namespace） |
| ERP-DSS 鉴权库 | `<enterpriseRoot>/package/fx/custom/apl/` 下 `library` namespace 的 `ErpAuth*.class.groovy` |
| 云星空集成流 | `{taskDir}/flows.json`、`agent-handoff.json`、`08-verification-report.json`、`待确认清单.html`（`--task-dir`，建议 `<enterpriseRoot>/output/v1-flow-<name>/`） |
| 主导航配置 | Web：`<enterpriseRoot>/tenant-config/web-navigations/<apiName>.web-navigation.xml`；App：`<enterpriseRoot>/tenant-config/mobile-navigations/<id>.mobile-navigation.xml` |
| 角色快照 | `<workspaceRoot>/<enterpriseEA>/tenant-config/roles/role-snapshot.xml`（唯一一份；运行时中间态，非可部署元数据） |

纯配置项目（Template C）不创建 deliverables 目录，配置文件直接写入 `tenant-config/`。
Template F 项目（Flow Definition）配置文件直接写入 `tenant-config/<flow-type>/`。L1-F 轻量场景不创建 deliverables；L2-F+ 标准场景必须先创建 `<enterpriseRoot>/deliverables/YYYY-MM-DD-<功能名称>/` 并写入 `prd.md`、`arch.md`、`plan.md`。
Template J 项目 YAML/报告写入 `<enterpriseRoot>/output/`；L1 不创建 deliverables；L2+ 必须先创建 deliverables 并写入 `prd.md`、`arch.md`、`plan.md`。连接对象不走 `tenant-config/objects/`。
Template K 项目产物写入 `{taskDir}/`（由 `--task-dir` 指定，建议 `<enterpriseRoot>/output/v1-flow-<name>/`）；L1 不创建 deliverables；L2+ 必须先创建 deliverables 并写入 `prd.md`、`arch.md`、`plan.md`。集成流不走 `tenant-config/objects/`，也不走 Template J 的 `output/erpdss-*.yaml`。
Template L 无 YAML/`taskDir` 交付，不创建 deliverables；输出是证据链结论（`FOUND` / `NOT_FOUND` / `AMBIGUOUS` / `UNAVAILABLE`）及知识库参考链接。
Template M 项目产物写入 `tenant-config/web-navigations/`（Web）或 `tenant-config/mobile-navigations/`（App）；L1 不创建 deliverables；L2+ 必须先创建 `<enterpriseRoot>/deliverables/YYYY-MM-DD-<功能名称>/` 并写入 `prd.md`、`arch.md`、`plan.md`。导航 XML 由 CLI 生成，不走 `tenant-config/objects/`。
Template N-1 只读查询不产出文件；写入流程产出唯一快照 `tenant-config/roles/role-snapshot.xml`（运行时中间态，**不是**可部署元数据）。写入 L1 不创建 deliverables；写入 L2+ 必须先创建 deliverables 并写入 `prd.md`、`arch.md`、`plan.md`。角色关系不走 `tenant-config/objects/`，也**不支持角色定义变更**。

---

