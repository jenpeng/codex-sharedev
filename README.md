# codex-sharedev — ShareDev plugin marketplace for Codex CLI

一个 **Codex plugin marketplace** 仓库：`codex plugin marketplace add` 可直接从 GitHub 在线安装。
能力来自 [jenpeng/dsh-sharedev](https://github.com/jenpeng/dsh-sharedev)（DeepSeek Harness 版插件），
本仓库复用其 `lib/` 模块，不重写业务逻辑。

## 安装### 方式 A：git 源（推荐）


    codex plugin marketplace add jenpeng/codex-sharedev

等价写法（源码 `codex-rs/cli/src/marketplace_cmd.rs` 支持四种来源）：

    codex plugin marketplace add https://github.com/jenpeng/codex-sharedev
    codex plugin marketplace add jenpeng/codex-sharedev@main
    codex plugin marketplace add ./codex-sharedev

查看与升级：

    codex plugin marketplace list
    codex plugin marketplace upgrade sharedev
    codex plugin marketplace remove sharedev

装完在租户目录执行一次，把 82 个技能落到 `.codex/skills/`（kit 原生支持 codex）：

    cd <租户目录> && sharedev init --agent codex

## 发布包（zip）

Codex 的 `marketplace add` 只接受 git 源或本地路径，zip 需先解压：

```bash
# 下载 Release 附件（或自行 ./pack.sh 构建）
unzip codex-sharedev-1.1.0.zip
cd codex-sharedev
codex plugin marketplace add "$(pwd)"     # 本地路径即 marketplace 根
```

`./pack.sh` 从工作树构建 zip 并**对解压出的副本**跑两套测试（18/18 + 协议层）——
测的是产物本身，不是仓库树，所以绿色的 zip 就是可交付的 zip。当前发布包：
`codex-sharedev-1.1.0.zip`（474 KB），挂载在仓库 v1.1.0 Release 上。

## 布局

    marketplace.json              marketplace 索引
    plugins/sharedev/
    ├── .codex-plugin/plugin.json 插件元数据
    ├── .mcp.json                 stdio MCP 声明
    ├── server.mjs                MCP 服务器（零依赖 JSON-RPC）
    ├── capabilities.mjs          建库 / 软链 / 完整同步链
    ├── lib/                      从 dsh-sharedev 复制的模块（见 lib/SOURCE.json）
    └── AGENTS.md                 工作纪律

## 工具面（8 个）

| 工具 | 作用 | 写闸 |
|---|---|---|
| `sharedev_status` | CLI 版本与是否落后 npm、公共库、租户登录态、阻断项 | 只读 |
| `sharedev_env` | 建库/聚合目录/软链是否真的在位 | 只读 |
| `sharedev_profiles` / `sharedev_profile_use` | 租户清单与切换 | 本地注册表 |
| `sharedev_setup` | 建公共库骨架 + 逐租户软链（幂等） | 本地写入 |
| `sharedev_sync` | 完整链：kit → version → 技能适配 → 聚合 → 修链接 | 写本地库 |
| `sharedev_login` | 设备码登录，返回链接（Codex 无侧边栏） | 需浏览器 |
| `sharedev_run` | 透传 sharedev 子命令 | 写操作需 `confirm:true` |

## schema 依据

`marketplace.json` 的字段严格对齐 `openai/codex` 的 `codex-rs/core-plugins/src/marketplace.rs`：

- 顶层 `RawMarketplaceManifest { name, interface?, plugins[] }`，`rename_all = "camelCase"`
- 条目 `RawMarketplaceManifestPlugin { name, source, policy?, category?, ...flatten }`
- `source` 为 tagged enum：`{"source":"local"|"git"|"npm", ...}`，local 形态带 `path`
- MCP 走 `.mcp.json` 的 `mcpServers`；stdio 支持 `command`/`args`/`env`（`codex-rs/config/src/mcp_types.rs`）

## 验证与已知边界

    cd plugins/sharedev && node sync-lib.mjs && node test-capabilities.mjs && node test.mjs

- `test-capabilities.mjs` **18/18**：沙盒临时目录 + 注入假 `syncKit`，含"聚合目录被替换 → 链接悬空 → syncFull 修复"的回归
- `test.mjs` 协议层全绿（真起进程走 stdio 握手与 8 个工具调用）
- **未实测**：开发机未安装 Codex，故 `marketplace add` 的真实加载行为未验证；
  以及 `.mcp.json` 里 `args` 相对路径的解析规则。若加载失败，把 `args` 改为绝对路径并写在
  `~/.codex/config.toml` 的 `[mcp_servers.sharedev]` 里即可绕过。

依赖：Node.js ≥ 20 与 `sharedev` CLI（`npm i -g @share-crm/sharedev-cli`）。无 CLI 时工具会如实报"不可用"。

## 插件自带 assets（修复记录）

第一版 `findAssetRoot` 去探测**同级的 `dsh-sharedev` checkout**，错在两点：从 GitHub
安装的插件根本没有那个邻居；marketplace 重排后连开发树也超出了候选深度——探测静默返回
`null`，5 个插件自有技能（`sharedev-init` 与 4 个适配副本）就这样从聚合里消失了。

现在 `sync-lib.mjs` 把 `assets/`（73 个文件）一并打进 `plugins/sharedev/`，
`findAssetRoot` 只认 `插件目录/assets`（env `SHAREDEV_ASSET_ROOT` 仍可覆盖）。
对应地，原先那条 `found === null || existsSync(found)` 的断言永远不会失败——null 探测
正是它该拦的 bug 却照样放行——已改为要求解析到含 `sharedev-init` 的真实目录。

## 技能文本的宿主适配（codexify）

`assets/` 里的技能文本来自 DSH 插件，说的是 DSH 的目录。`sync-lib.mjs` 在复制后按规则改写
（可重放：下次 sync 自动重做，不会被"公共库覆盖"问题吞掉）：

| 原文 | 改为 | 理由 |
|---|---|---|
| `` `$DSH_SHAREDEV_WORKSPACE_ROOT` `` ×4 | `` `$SHAREDEV_WORKSPACE_ROOT` `` | Codex 侧没有 DSH 环境变量 |
| `` `$DSH_SPEC_DIR`（本插件下为 `.dsh`）`` ×4 | `…（本插件下为 `.codex`）` | 宿主规格目录 |
| `…/kit/.dsh/skills` ×4 | `…/kit/.codex/skills` | store 内按 agent 分区 |
| init 的"当前宿主是 DSH 时直接用 `deepseek`…"段 | 改为 `codex` / `~/.codex` 表述 | 该段教的是当前宿主怎么装 |
| init 的 `<spec-dir>=.dsh` 段 | `<spec-dir>=.codex` | 同上 |

配套把代码默认值一起改了（否则文档说 `.codex`、代码建 `.dsh` 的链）：
`server.mjs` 的 `SPEC_DIR`、`capabilities.mjs` 三处 `specDir` 默认、测试里的 `SPEC` — 共 5 处 → `.codex`。
store 因此使用 `kit/.codex` 区域，与 DSH 侧 `kit/.dsh` 互不干扰。

**故意没改的 `.dsh`**（改了会让文档对不上代码）：

- `<workspaceRoot>/.dsh/sharedev/profiles.json`（6 处）—— 多租户注册表的物理路径，
  `lib/profiles.js:21` 的 `REGISTRY_DIR` 常量与宿主无关，Codex server 读的就是它
- `~/.dsh/sharedev-store` —— 公共库根，与 DSH 安装共用同一份 kit
- `sharedev-auto` 的平台矩阵行与 `preflight.py` 的 `SPEC_DIRS` 集合、init 表格里的
  `| deepseek | DSH | .dsh |` 行 —— 它们是跨宿主枚举，本来就该包含 `.dsh`

每条规则都断言命中数（`min`），0 命中即报错退出——前两次回归都是"静默没生效"，
所以这次让脚本自己拒绝悄悄失败。
