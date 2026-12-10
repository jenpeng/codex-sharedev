# codex-sharedev — ShareDev plugin marketplace for Codex CLI

一个 **Codex plugin marketplace** 仓库：`codex plugin marketplace add` 可直接从 GitHub 在线安装。
能力来自 [jenpeng/dsh-sharedev](https://github.com/jenpeng/dsh-sharedev)（DeepSeek Harness 版插件），
本仓库复用其 `lib/` 模块，不重写业务逻辑。

## 安装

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
