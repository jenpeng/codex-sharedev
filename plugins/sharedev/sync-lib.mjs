/**
 * Copy the host-free modules from the sibling dsh-sharedev bundle into ./lib.
 *
 * The Codex adapter deliberately does not reimplement ShareDev logic: one behavior, one source.
 * `browser-channel.js` (the sidebar bridge) and `skills.js` (needs ctx.skills) are skipped
 * because they only mean something inside DSH — and nothing imports them here, so leaving them
 * out is a fact, not a workaround.
 *
 * Run after updating ../dsh-sharedev:  node sync-lib.mjs
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const HERE = path.dirname(fileURLToPath(import.meta.url))
// Maintenance-time source. After the marketplace restructure, `HERE`'s parent no longer sits
// beside the bundle, so the guess moved up a level; the env var stays the authoritative override.
const SOURCE_DIR = process.env.SHAREDEV_BUNDLE_DIR
  || [path.join(path.dirname(HERE), 'dsh-sharedev', 'lib'),
      path.join(path.dirname(path.dirname(path.dirname(HERE))), 'dsh-sharedev', 'lib')].find(existsSync)
  || path.join(path.dirname(HERE), 'dsh-sharedev', 'lib')
const TARGET_DIR = path.join(HERE, 'lib')

/** Host-bound modules: not copied, because a Codex process cannot satisfy their imports. */
const SKIP = new Set(['browser-channel.js', 'skills.js'])

if (!existsSync(SOURCE_DIR)) {
  console.error(`✗ 找不到插件 lib：${SOURCE_DIR}\n  用 SHAREDEV_BUNDLE_DIR=<dsh-sharedev>/lib 指定`)
  process.exit(1)
}

mkdirSync(TARGET_DIR, { recursive: true })
const pkg = JSON.parse(readFileSync(path.join(path.dirname(SOURCE_DIR), 'package.json'), 'utf8'))
const version = pkg.version
const pkgName = pkg.name
let copied = 0
for (const name of readdirSync(SOURCE_DIR)) {
  if (!name.endsWith('.js') || SKIP.has(name)) continue
  cpSync(path.join(SOURCE_DIR, name), path.join(TARGET_DIR, name))
  copied += 1
}

let commit = null
try {
  commit = execFileSync('git', ['-C', path.dirname(SOURCE_DIR), 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim()
} catch { /* not a git checkout */ }

writeFileSync(path.join(HERE, 'lib', 'SOURCE.json'), JSON.stringify({
  name: pkgName, version, commit, copiedAt: new Date().toISOString(), skipped: [...SKIP],
}, null, 2) + '\n')

console.log(`✓ 已复制 ${copied} 个模块（源 ${pkgName}@${version}${commit ? ` ${commit}` : ''}；跳过 ${[...SKIP].join(', ')}）`)

// ── plugin-owned skills travel with the plugin ───────────────────────────────
// These are the five skills the bundle serves from its own directory rather than the kit.
// Without them the aggregate loses sharedev-init, so the adapter must carry a copy.
const assetSource = path.join(path.dirname(SOURCE_DIR), 'assets')
const assetTarget = path.join(HERE, 'skills')
let assetFiles = 0
if (existsSync(assetSource)) {
  const copyTree = (src, dst) => {
    mkdirSync(dst, { recursive: true })
    let n = 0
    for (const entry of readdirSync(src, { withFileTypes: true })) {
      const a = path.join(src, entry.name); const b = path.join(dst, entry.name)
      if (entry.isDirectory()) n += copyTree(a, b)
      else { cpSync(a, b); n += 1 }
    }
    return n
  }
  assetFiles = copyTree(assetSource, assetTarget)
  console.log(`  assets: ${assetFiles} 个文件已随插件打包`)
} else {
  console.warn(`⚠ 未找到 ${assetSource}：插件将没有自有技能 skills/`)
}

// ── codexify: spec-dir semantics rewrite applied to every copied skill copy ────
// The bundle's assets speak DSH. The replacements below are the HOST-FACT rules only.
// `.codex` is this plugin's own physical namespace — the registry, the store root and the
// workspace skills dir are per-platform (`.dsh` belongs to DSH, never shared), so every
// mention of those paths is rewritten, not just the spec-dir. The platform-matrix rows and
// preflight's SPEC_DIRS set are deliberately untouched: they ENUMERATE every host.
// Each rule asserts its hit count: a silent 0-match would ship DSH text to Codex users,
// which is exactly how the last two regressions in this port happened.
const ASSET_RULES = [
  { all: true, old: '`$DSH_SHAREDEV_WORKSPACE_ROOT`', nw: '`$SHAREDEV_WORKSPACE_ROOT`', min: 1 },
  { all: true, old: '`$DSH_SPEC_DIR`（本插件下为 `.dsh`）', nw: '`$SHAREDEV_SPEC_DIR`（本插件下为 `.codex`）', min: 1 },
  { all: true, old: '.dsh/sharedev/profiles.json', nw: '.codex/sharedev/profiles.json', min: 1 },
  { all: true, old: '~/.dsh/sharedev-store', nw: '~/.codex/sharedev-store', min: 1 },
  { all: true, old: '/kit/.dsh/skills', nw: '/kit/.codex/skills', min: 1 },
  { file: 'sharedev-init/SKILL.md', old: '当前宿主是 DSH 时直接用 `deepseek`：它的 `skillsDir` 本就是 `.dsh`，项目级安装即落到 `<workspaceRoot>/.dsh/skills/`，DSH 按项目级发现根（`<projectRoot>/.dsh/skills`，最高优先级）直接发现，**不需要再额外复制一份**。',
    nw: '本插件（Codex CLI 宿主）用 `codex`：它的 `skillsDir` 本就是 `.codex`，项目级安装即落到 `<workspaceRoot>/.codex/skills/`，Codex 按项目级 `.codex/skills/` 发现技能，**不需要再额外复制一份**。', min: 1 },
  { file: 'sharedev-init/SKILL.md', old: '`<spec-dir>=.dsh` 且 `<enterpriseRoot>` 与 `<workspaceRoot>` 不同层时（例如工程目录建在工作区里），这份安装副本就是 DSH 在当前工作区的可发现入口；DSH 的用户级根另有 `~/.dsh/skills` 与 `~/.agents/skills`。',
    nw: '`<spec-dir>=.codex` 且 `<enterpriseRoot>` 与 `<workspaceRoot>` 不同层时（例如工程目录建在工作区里），这份安装副本就是 Codex 在当前工作区的可发现入口；Codex 的用户级目录为 `~/.codex`。', min: 1 },
]
// Which "all" files the rules must have touched at least once, summed across files.
const totals = {}
for (const file of walkFiles(assetTarget)) {
  let text = readFileSync(file, 'utf8')
  let changed = false
  for (const rule of ASSET_RULES) {
    if (rule.file && !file.endsWith(rule.file)) continue
    const hits = text.split(rule.old).length - 1
    if (!hits) continue
    text = text.split(rule.old).join(rule.nw)
    changed = true
    totals[rule.old.slice(0, 24)] = (totals[rule.old.slice(0, 24)] || 0) + hits
  }
  if (changed) writeFileSync(file, text)
}
for (const rule of ASSET_RULES.filter((r) => !r.file)) {
  const got = totals[rule.old.slice(0, 24)] || 0
  if (got < rule.min) { console.error(`⚠ 规则未命中（应 ≥${rule.min}，实得 ${got}）：${rule.old.slice(0, 48)}… kit 文本可能已变，请核对后更新规则`); process.exitCode = 1 }
}
for (const rule of ASSET_RULES.filter((r) => r.file)) {
  if (!totals[rule.old.slice(0, 24)]) { console.error(`⚠ 定点规则未命中：${rule.file} — ${rule.old.slice(0, 40)}…`); process.exitCode = 1 }
}
console.log(`  codexify: ${Object.entries(totals).map(([k, v]) => `${v}×${k.split('\n')[0].slice(0, 20)}`).join('; ')}`)

function walkFiles(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fp = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walkFiles(fp))
    else if (entry.name.endsWith('.md') || entry.name.endsWith('.py')) out.push(fp)
  }
  return out
}
