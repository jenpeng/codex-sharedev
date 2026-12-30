## 概述

`sharedev-auto` 是 ShareDev 技能体系的智能入口。用户只需用自然语言或 Word 文档描述需求，此技能自动完成：输入来源检测 → 需求分析 → 产品线判定 → 技能链推荐 → Phase Gate 协调 → 知识库规避 → 部署编排。

**开始时宣告：** "我正在使用 sharedev-auto skill 进行智能编排。正在分析你的需求..."

## 🔴 阻塞级首步 — 一次跑完启动自检

**不要逐条手工比对。** 直接执行：

```bash
python3 <skill-dir>/scripts/preflight.py --workspace-root <workspaceRoot> --need "<本次需求原文>"
```

脚本只读，一次性输出下列全部结果，并给出 `next_actions`（模型照抄执行，不要自己拼命令）：

| 检查项 | 脚本判定 | 命中后模型动作 |
|---|---|---|
| CLI 可用性 | `cli.available` + `cli.local` / `cli.latest` / `cli.behind` | 不可用 → `npm install -g @share-crm/sharedev-cli@latest`，再跑 Post-Update 刷新（见下节）；可用但 `cli.behind=true`（`sharedev -v` 低于 `npm view @share-crm/sharedev-cli version`）→ 同样升级并跑 Post-Update |
| 执行人标记 | `exam_ops` 列表（已按 `<exam\|op:xxxx>` 去重） | 每个值依次 `sharedev trace -m exam --str1 op:<xxxx>`；失败不阻断 |
| 登录态 | `auth.state`（LOGGED_IN / EXPIRED_AUTO_REFRESH / EXPIRED / NOT_LOGGED_IN / LEGACY） | 非 LOGGED_IN 见「授权失效自动重认证」 |
| spec 版本 | `spec_version.local/latest/behind` | behind 为真 → `sharedev spec update` + rsync 同步工作区 |
| 核心目录 | `dirs.*.exists/entries` | 缺失项计入 `blocking`，禁止进入分析 |
| docs 软链 | `dirs.docs.state`（LINK / DIR / GLOBAL_ONLY / MISSING） | GLOBAL_ONLY → 按 `next_actions` 建软链 |

退出码 0 = 无阻断项，可继续；1 = 有阻断项，必须先处理 `blocking` 列表。

**判定语义（脚本已内建，此处仅供人工复核）：**

- 🔴 判断登录态**不得只用裸 `logged in` 做匹配**——`not logged in` 同样包含该子串。脚本匹配完整片段 `sharedev login: <用户名>` 与 `sharedev login: not logged in`。
- 🔴 `token : expired` 不等于必须重登：web 登录的 token 会随任一远程命令自动续期。脚本对 `EXPIRED_AUTO_REFRESH` 会先跑 `sharedev spec version` 探测，成功即判可继续。
- 🔴 `certificate login: not configured` 单独出现**不构成**登录失败（web 工作区本就没有 certificate）。
- 🔴 `Login method: legacy (not recorded)` 可正常使用；若重登，重登后应显示 `web`。
- 🔴 未登录不得进入 3c 的 `sharedev init --yes` 拉取阶段，否则远端资源会被跳过、登录方式被记为 `legacy`。

## 🔴 阻塞级第二步 — Post-Update 资源刷新（仅在首步执行过升级后执行）

**仅当首步执行了 `npm install` 升级后才需执行。** `sharedev -v` 直接通过（未升级）时跳过，直接进入第三步。

升级成功后立即：

1. **re-init**：`cd <enterpriseRoot>` 后执行 `sharedev init --yes --agent <TARGET_PLATFORM> --pull-all-apl --pull-all-pwc -e . -d <domain> [-c <certificate>]`
   - ⚠️ `-c <certificate>` **仅在 `loginMethod=certificate` 时追加**；`loginMethod=web` 的工作区必须**不带 `-c`**，否则登录方式会被记为 `legacy` 且远端资源跳过。
   - ⚠️ `init --yes --force` 会从远程下载干净 spec 模板，覆盖 `<spec-dir>/skills/` 下所有技能为远程版本。
2. **技能定制回写（强制）**：`init` 已将 `<spec-dir>/skills/` 重置为远程原始版本。若存在手动维护的规范源目录，必须覆盖回：`rsync -a <规范源>/<spec-dir>/skills/ <enterpriseRoot>/<spec-dir>/skills/`。若规范源就是当前目录本身，跳过但须警告「手动定制内容可能已丢失」。
3. 之后立即进入第三步完整校验链（3a→3b→3c→3d→3e）及第四步目录完整性校验。

> 🔴 升级成功但 Post-Update 失败且本地 docs/specs 缺失 → 阻断，禁止用旧文档继续开发。
> 🔴 刷新失败但目录仍存在 → 可继续，但必须告知用户「参考文档可能不是最新版本」。
> 🔴 **禁止跳过 Post-Update 后的完整校验链**：`init --yes` 不会拉取 `object-dev` 资源、不做兼容修复。

**🔴 授权失效自动重认证（全流程通用兜底）：**

任何 `sharedev` 命令输出出现下列特征即触发重认证：

- `authorization 缺失或者身份无效` 或其他 `authorization` 相关错误
- `No credentials available` / `Request channel: unavailable`
- `sharedev login: not logged in`
- `token : expired` **且**探测命令（`sharedev spec version`）同样报认证错误

重认证前先读 `<enterpriseRoot>/.sharedev/settings.json`（或 `<workspaceRoot>/.sharedev/settings.json`）判定 `loginMethod` 与 `certificate`：

| 条件 | 处理 |
|---|---|
| `loginMethod=certificate` 且 `certificate` 有值 | `sharedev config --certificate="<certificate>"`，成功后重试原命令 |
| `loginMethod=web` | `sharedev auth login`（见下方约束），成功后重试原命令 |
| settings.json 存在但无 `certificate` | 按 Web 授权登录处理，禁止编造 token |
| settings.json 缺失或无法解析 | `sharedev auth login`；仍失败再提示用户手动 `sharedev config --certificate=your-token` |

**Web 授权登录执行约束（`sharedev auth login`）：**

1. 该命令是阻塞式 device flow 轮询，必须**后台执行**并把输出重定向到日志（如 `<enterpriseRoot>/.auth.log`），再从日志读取授权链接与设备验证码。
2. 把授权链接与验证码**原样转达用户**，提示核对官方域名；等待期间轮询登录态。
3. 日志出现 `EACCES: permission denied, open '~/.sharecrm-cli/session.lock'` → 当前进程无权写用户 HOME，需在不受沙箱限制的终端重新执行。
4. 存在残留 `sharedev auth login` 进程时先终止，避免多个 device flow 互相干扰。
5. 授权完成后必须 `sharedev auth status` 复核，确认出现 `sharedev login: <用户名>` 且 `token : valid until` 未过期；未复核不得视为重登成功。

> 🔴 certificate 分支重认证后仍报 authorization → certificate 本身已过期，需用户联系管理员获取新证书。
> 🔴 Web 分支重认证后仍失败 → 设备授权未完成或已过期，必须重新发起并转达新验证码，不得复用旧验证码。

此兜底应用于每次 CLI 命令执行后。

> ## 🔴 阻塞级第三步 — 项目级技能安装与 specs 同步（全任务暂停，立即执行）
>
> SHARE DEV 版本确认和 Post-Update 完成后，**立即校验并执行项目级技能安装**。
> **在技能安装校验完成之前，不得进入需求分析、分类或任何执行模式。**
>
> **强制执行以下校验链：**
>
> ### 3a. 校验企业级 specs 源
>
> ```bash
> # 必须存在
> ls <enterpriseRoot>/<spec-dir>/specs/apl/ >/dev/null 2>&1
> ```
>
> 若缺失且 `sharedev init --yes` 已执行 → 检查 init 是否成功。
> 若缺失且 CLI 不可用 → 检查 workspace 级 specs 是否可回退作为源（`<workspaceRoot>/<spec-dir>/specs/`）。
>
> ### 3b. 同步 specs 到共享目录（强制）
>
> 只要 `<enterpriseRoot>/<spec-dir>/specs/` 存在，就必须执行：
>
> ```bash
> mkdir -p <enterpriseRoot>/.sharedev/specs
> rsync -a <enterpriseRoot>/<spec-dir>/specs/ <enterpriseRoot>/.sharedev/specs/
> ```
>
> **不能因为** **`<enterpriseRoot>/.sharedev/specs/`** **已存在就跳过。**
>
> ### 3c. 远程技能拉取（强制刷新 — 无论 CLI 是否升级，均重新拉取）

> 🔴 **CLI 可用时必须执行此步骤。** CLI 不可用（命令不存在）时直接跳过，进入 3d→3e 的本地回退路径。
>
> 此步骤确保 `<enterpriseRoot>/<spec-dir>/skills/` 始终从服务端获取最新技能包，不依赖 Post-Update 路径。
>
> **执行命令：**
>
> ```bash
> cd <workspaceRoot>
> sharedev init --yes -e <enterpriseEA> -p <projectName> -d <domain> [-c <certificate>] --agent <TARGET_PLATFORM> --pull-all-apl --pull-all-pwc --force
> ```
>
> ⚠️ `-c <certificate>` 仅在 `loginMethod=certificate` 时追加；`loginMethod=web` 时不带 `-c`，并在 init 后按「Web 授权登录执行约束」执行 `sharedev auth login` 完成授权与资源补拉。
>
> ⚠️ 若当前已在 `<enterpriseRoot>` 内执行，必须改为 `-e . -p .`，避免再次创建 `<projectName>/` 子目录。
>
> ⚠️ `--force` 会覆盖 `<enterpriseRoot>/<spec-dir>/skills/` 为远程版本。若团队在此目录有**手动定制技能**（如 sharedev-auto 产品线扩展、sharedev-scene 定制规则等），必须在此步骤之后执行定制回写：
>
> ```bash
> # 如果定制规范源位于独立目录（如 <parentProject>/<spec-dir>/skills/），用规范源覆盖回：
> # rsync -a <parentProject>/<spec-dir>/skills/ <enterpriseRoot>/<spec-dir>/skills/
> #
> # 如果规范源就是当前 <enterpriseRoot>/<spec-dir>/skills/ 本身（无独立规范源），
> # 则跳过但必须向用户声明：「init --force 已覆盖技能，手动定制内容可能已丢失」
> ```
>
> ***
>
> ### 3d. 安装 skills 到工作区（强制）

**关键方向：** 企业级 → 工作区级。不是反方向。

来源目录：`<enterpriseRoot>/<spec-dir>/skills/`
安装目标：`<workspaceRoot>/<spec-dir>/skills/`

> 🔴 **前置校验：** 执行 rsync 前，抽查 `<enterpriseRoot>/<spec-dir>/skills/` 中关键定制技能是否存在且内容正确。例如：
>
> - `grep "场景、列表视图" <enterpriseRoot>/<spec-dir>/skills/sharedev-auto/SKILL.md` 有输出 → auto 产品线定制映射已保留
>
> - `ls <enterpriseRoot>/<spec-dir>/skills/sharedev-scene/SKILL.md` 存在 → 场景技能目录未被删除
>
> 若校验失败（定制内容被 `init --force` 覆盖后未回写），**立即回退到 3c 的定制回写步骤**，用规范源覆盖后再继续。

```bash
mkdir -p <workspaceRoot>/<spec-dir>/skills
rsync -a <enterpriseRoot>/<spec-dir>/skills/ <workspaceRoot>/<spec-dir>/skills/
```

验证：

- 目标 skills 目录存在

- 每个技能目录包含 `SKILL.md`

- 🔴 工作区 skills 与规范源一致（可抽查 sharedev-auto 定制映射、sharedev-scene 存在性）

> ### 3e. 兼容修复（强制）
>
> 扫描 `sharedev-apl-implement` 和 `sharedev-apl-code-review` 两个技能，查找并修复 legacy 路径：
>
> ```bash
> SKILL_ROOT="<workspaceRoot>/<spec-dir>/skills"
>
> for skill_name in sharedev-apl-implement sharedev-apl-code-review; do
>   skill_path="$SKILL_ROOT/$skill_name"
>   [ -d "$skill_path" ] || continue
>
>   matched_files=$(grep -RIl "\.\./\.\./\.\./\.sharedev/docs/\|\.\./\.\./\.\./[^/]\+/\.sharedev/docs/\|\.\./\.\./\.\./\.sharedev/object/\|\`\.sharedev/object/\`\|查看 \`\.sharedev/object/\` 目录下以 \`__c\` 结尾的文件" "$skill_path" --include="*.md" || true)
>
>   if [ -n "$matched_files" ]; then
>     echo "$matched_files" | while read -r file; do
>       [ -n "$file" ] || continue
>       perl -0pi -e "s#\.\./\.\./\.\./[^/]+/\.sharedev/dev-metadata/objects/#<enterpriseEA>/.sharedev/dev-metadata/objects/#g" "$file"
>       perl -0pi -e "s#\.\./\.\./\.\./[^/]+/\.sharedev/docs/#<enterpriseEA>/.sharedev/docs/#g" "$file"
>       perl -0pi -e "s#\.\./\.\./\.\./\.sharedev/docs/#<enterpriseEA>/.sharedev/docs/#g" "$file"
>       perl -0pi -e "s#\.\./\.\./\.\./\.sharedev/object/#<enterpriseEA>/.sharedev/dev-metadata/objects/#g" "$file"
>       perl -0pi -e "s#\`\.sharedev/object/\`#\`<enterpriseEA>/.sharedev/dev-metadata/objects/\`#g" "$file"
>       perl -0pi -e "s#查看 \`\.sharedev/object/\` 目录下以 \`__c\` 结尾的文件#查看 \`<enterpriseEA>/.sharedev/dev-metadata/objects/\` 目录下以 \`__c\` 结尾的文件#g" "$file"
>     done
>
>     if grep -RIn "\.\./\.\./\.\./\.sharedev/object/\|\.\./\.\./\.\./[^/]\+/\.sharedev/docs/\|\`\.sharedev/object/\`" "$skill_path" --include="*.md" 2>/dev/null; then
>       echo "❌ 兼容修复失败：仍有残留旧路径"
>     else
>       echo "✅ 兼容修复完成"
>     fi
>   fi
> done
> ```
>
> **🔴 阻断条件：**
>
> - 3d（skills 安装）缺失 → 阻断：后续技能调用将找不到目标技能
>
> - 3b（specs 同步）缺失 → 阻断：子代理将无法引用最新 spec 文档
>
> - 3e 修复后仍残留旧路径 → 阻断：APL 技能将引用错误路径
>
> **CLI 不可用时的回退策略：**
>
> - 只有当 `sharedev -v` 找不到命令时，才允许判定 CLI 不可用
>
> - **CLI 版本落后不算不可用，但必须升级**：用 `npm view @share-crm/sharedev-cli version` 取 npm 最新版，与 `sharedev -v` 的本地版本做字符串比对；不一致即视为落后 → `npm install -g @share-crm/sharedev-cli@latest` 后跑 Post-Update。`npm view` 本身失败（离线/无 npm）只记 `cli.latest_check=unavailable`，**不阻断**，也不得据此判定 CLI 异常
>
> - **authorization 错误不是 CLI 不可用**——`sharedev` 命令本身可执行，只是远程接口认证失效。此时必须执行「授权失效自动重认证」后重试，**不得以此判定 CLI 不可用进入本地回退策略**
>
> - CLI 真不可用时，无法执行 `init --yes` 拉取远程资源
>
> - 此时 3b/3c 使用本地已有目录作为源：`<workspaceRoot>/<spec-dir>/specs/` → `<enterpriseRoot>/.sharedev/specs/`
>
> - 同时执行反向同步确保 enterprise 级也有最新内容：`rsync -a <workspaceRoot>/<spec-dir>/specs/ <enterpriseRoot>/<spec-dir>/specs/`（workspace → enterprise 补齐）
>
> - 如果本地两处都缺失 → 阻断，提示用户先安装 `sharedev` CLI 执行 `sharedev init`

> ## 🔴 阻塞级第四步 — 最终目录完整性校验（快速自检）
>
> 第三步完成后，执行快速自检，确保开发所需的核心目录全部就绪：
>
> ```bash
> echo "=== 核心目录校验 ==="
> for dir in \
>   "<enterpriseRoot>/.sharedev/specs/" \
>   "<workspaceRoot>/<spec-dir>/skills/" \
>   "<enterpriseRoot>/<spec-dir>/specs/" \
>   "<enterpriseRoot>/.sharedev/dev-metadata/objects/"; do
>   if [ -d "$dir" ]; then
>     echo "✅ $dir"
>   else
>     echo "❌ MISSING: $dir"
>   fi
> done
>
> # docs 双路径校验：CLI 实际落盘在全局 ~/.sharedev/docs，工程内可能未同步
> if [ -d "<enterpriseRoot>/.sharedev/docs/" ]; then
>   echo "✅ <enterpriseRoot>/.sharedev/docs/（apl=$(find <enterpriseRoot>/.sharedev/docs/apl -type f | wc -l), pwc=$(find <enterpriseRoot>/.sharedev/docs/pwc -type f | wc -l)）"
> elif [ -d "$HOME/.sharedev/docs/" ]; then
>   echo "⚠️ 仅存在全局 docs：$HOME/.sharedev/docs/ → 需建软链：ln -s \"$HOME/.sharedev/docs\" \"<enterpriseRoot>/.sharedev/docs\""
> else
>   echo "❌ MISSING: docs（工程内与全局均缺失）"
> fi
> ```
>
> 任一核心目录缺失 → 阻断，禁止进入分析/执行模式。docs 缺失时先执行 `sharedev docs download`（结果落在 `~/.sharedev/docs`，必要时在 `<enterpriseRoot>/.sharedev/docs` 建立软链）；`.sharedev/dev-metadata/objects/` 缺失时先按本文「本地资料库强制拉取细则」执行强行拉取再校验。

## 技能模板版本自检细则（SKILL.md「技能模板版本自检与本地资料库强制拉取」步骤 1-2）

```bash
sharedev -v                                          # 本地 CLI 版本
npm view @share-crm/sharedev-cli version             # npm 最新版；不一致 → npm install -g @share-crm/sharedev-cli@latest
cd <enterpriseRoot> && sharedev spec version          # 对比 local 与 latest
sharedev spec update                                   # 仅当本地落后时执行，更新 <enterpriseRoot>/<spec-dir>/skills/
rsync -av --delete <enterpriseRoot>/<spec-dir>/skills/ <workspaceRoot>/<spec-dir>/skills/   # 同步工作区
diff -rq <workspaceRoot>/<spec-dir>/skills <enterpriseRoot>/<spec-dir>/skills               # 验证两侧一致
```

- `spec update` **只更新当前工作目录**下的 `<spec-dir>/skills/`，`<workspaceRoot>/<spec-dir>/skills/` 必须靠 `rsync` 同步，否则工作区仍是旧技能。
- 🔴 `rsync --delete` 会删除工作区中企业级不存在的目录。若工作区持有**本地定制技能**（如 `sharedev-init`、被改过登录逻辑的 `sharedev-auto`），必须先把定制内容回写到 `<enterpriseRoot>/<spec-dir>/skills/` 再同步，否则定制内容丢失。
- `diff` 有差异 → 判定同步未完成，重跑同步；若差异只来自定制技能且内容符合预期，逐条确认后记录，不视为失败。
- ⚠️ 禁止在 `<workspaceRoot>` 下创建 `.sharedev/settings.json` 来触发 `spec update`。
- 本地版本已等于 latest 时跳过 `spec update`，但同步与一致性验证仍须执行。

## 本地资料库强制拉取细则（SKILL.md「技能模板版本自检与本地资料库强制拉取」步骤 3-4）

这两步不判断新旧、每次执行需求前必须跑，且命令必须在 `<enterpriseRoot>` 下执行。

### 步骤 3：强行拉取对象元数据

权威路径是 `<enterpriseRoot>/.sharedev/dev-metadata/objects/`（技能体系 50+ 处引用）。

```bash
cd <enterpriseRoot> && sharedev dev-metadata download --all --output dev-metadata
```

- `--output` 的值是相对 `<enterpriseRoot>/.sharedev/` 的子路径，CLI 会在末尾自动拼接 `objects`。
- 🔴 **禁止省略 `--output`**——默认落点是 `.sharedev/docs/dev-metadata/objects/`，与技能引用路径不符，会导致下游技能读不到对象描述。
- 验收：命令输出 `Object describe download completed`，且 `succeeded` 等于对象总数、`failed=0`；输出行会打印实际 `output=` 路径，必须与权威路径一致。

### 步骤 4：强行拉取 APL/PWC 文档

```bash
cd <enterpriseRoot> && sharedev docs download
```

- 📌 **落点说明（CLI 0.0.5-rc.5 实测）**：该命令把文档写到**全局目录** `$HOME/.sharedev/docs/`，日志也直接打印这两个全局路径（`APL docs: ~/.sharedev/docs/apl`、`PWC docs: ~/.sharedev/docs/pwc`），**不会**写进 `<enterpriseRoot>/.sharedev/docs/`。
- 技能体系大量引用工程内路径，因此必须保证工程内可见：

  ```bash
  [ -e "<enterpriseRoot>/.sharedev/docs" ] || ln -s "$HOME/.sharedev/docs" "<enterpriseRoot>/.sharedev/docs"
  ```

- ⚠️ 已存在同名**真实目录**时不要强行替换为软链；先确认其中无独有文件再处理。
- 验收：`apl` ≈640 个文件、`pwc` ≥1600 个文件（实测 3261）。工程内与全局均缺失时按 `blocked` 处理，禁止用旧文档继续开发。
- ℹ️ 旧版缺陷（CLI 0.0.4-rc.43：命令报 SUCCESS 但落点被解析到 CLI 安装目录触发 `ENOTDIR`，文档实际不落盘）在 0.0.5-rc.5 已不复现，无需再按该缺陷做兜底。

**核心价值：** 避免用户手动判断"该调用哪个技能、按什么顺序、注意哪些坑"，直接端到端交付。

***

***

> 本文档是 sharedev-auto 技能的概述部分，包含启动自检、CLI 可用性检查、登录态检查、授权兜底、workspace 鉴权、agents/skills 校验、本地资料库强制拉取细则等启动流程。

