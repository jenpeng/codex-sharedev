# PWC 调用 APL Controller 交互规范

> PWC 前端调用后端 APL Controller 的 5 项接口约定。

> **触发时机：** 当 PWC 插件（尤其是 `edit_plugin`）需要调用 APL `controller` namespace 函数时，必须遵守以下交互格式，否则会出现 APL 端参数为空或前端解析失败的问题。

### 1. `call_controller` 参数格式

`FxUI.userDefine.call_controller(apiName, parameters)` 的第二个参数 **必须是数组**，每个元素为 `{type, name, value}`。

| 错误写法 | 正确写法 |
|---------|---------|
| `call_controller('XXX__c', {tel: '123', currentId: ''})` | `call_controller('XXX__c', [{type:'string', name:'tel', value:'123'}, {type:'string', name:'currentId', value:''}])` |
| `call_controller('XXX__c', [{tel: '123'}])` | `call_controller('XXX__c', [{type:'string', name:'tel', value:'123'}])` |

> 推荐多参数场景：APL 端只声明一个 `Map` 类型参数，PWC 端传 `[{type:'map', name:'params', value:{...}}]`，可显著降低参数拼接错误率。

### 2. 返回值解析注意 `functionResult` 包装层

`call_controller` 返回结构示例：

```js
{
  Result: { StatusCode: 0, ... },
  Value: {
    functionResult: { code: 0, data: [...], message: 'success' },
    status: 2,
    success: true
  },
  statusCode: 0
}
```

前端解析时必须先取 `response.Value`，再判断是否存在 `functionResult` 包装层：

```js
let result = response && (response.code !== undefined ? response : response.Value);
if (result && result.functionResult !== undefined) {
    result = result.functionResult;
}
// 现在 result.code / result.data / result.message 才可用
```

### 3. APL Controller 函数参数声明

APL 函数必须通过 CLI 创建时显式声明参数，函数体中直接使用同名变量，**不得重复声明**。

```bash
sharedev apl create \
  --apiname QueryDuplicateAccountByTelV2__c \
  --function-name QueryDuplicateAccountByTelV2 \
  --type function \
  --namespace controller \
  --return-type Map \
  --parameters '[{"name":"tel","type":"String","remark":"手机号","default_value":""},{"name":"currentId","type":"String","remark":"当前记录ID","default_value":""}]' \
  --remark "根据手机号查询重复客户V2" \
  --package script
```

函数体中直接写 `tel` 和 `currentId`，不要 `def tel = ...`。

### 4. edit_plugin 获取字段变更数据

`form.change.end` 钩子通过 `context.collectChange()` 获取变更：

```js
const changeObj = context.collectChange();
const phoneNumber = changeObj && changeObj.masterUpdate && changeObj.masterUpdate.tel;
```

| 字段 | 说明 |
|------|------|
| `masterUpdate` | 主对象更新的字段键值对 |
| `blurField` | 当前触发变更的字段 API Name |
| `mdAdd` / `mdUpdate` / `mdDel` | 从对象新增/更新/删除数据 |

备选方案：通过 `context.dataGetter.getMasterData()` 获取完整主数据。

### 5. 全链路流程判定（关键）

当需求或问题同时涉及 **APL + PWC + 对象配置（字段/布局/规则等）** 时，即使表面上是“修复一个小问题”或“插件不生效”，其实质也是 **Full Stack 全栈链路**，必须按 Template E 执行完整流程：

```text
PRD → Arch → Plan → [Object ∥ APL ∥ PWC] → Review → Deploy
```

**典型全栈场景：**

| 场景 | 涉及技术栈 | 应走模板 |
|------|-----------|---------|
| 对象字段 + APL 函数 + PWC 插件联动 | Object Config / APL / PWC | Template E |
| 布局字段规则 + 前端插件 + 后端查询 | Layout Rule / PWC / APL | Template E |
| 自定义按钮 + APL 逻辑 + 对象字段更新 | Button / APL / Object | Template E |

**执行要点：**

1. **识别即暂停**：排查过程中一旦发现同时涉及多个技术栈，立即向用户说明这是全栈需求，建议补齐 PRD/Arch/Plan。
2. **文档后补**：若因紧急救火先完成了代码修复，事后必须 retroactively 产出 `PRD.md`、`ARCH.md`、`TASKS.md`、`REVIEW.md`，并存入 `deliverables/YYYY-MM-DD-<需求名称>/`。
3. **Review 不可省略**：全栈链路必须通过 `sharedev-apl-code-review` 和 `uidev-cr`（或对应端 checklist）分别审查 APL 和 PWC，最后由编排器汇总审查结论。
4. **部署顺序**：严格 `Object Config → APL → PWC`，不可颠倒。

> 🔴 **反例**：本次“客户手机号查重插件修复”最初仅按 PWC bug 排查处理，后续才逐步涉及 APL 参数声明和 Layout 挂载，导致未走全链路流程。此类场景应从一开始识别为 Template E。

---

