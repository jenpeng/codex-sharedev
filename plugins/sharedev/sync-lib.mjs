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

// ── assets travel with the plugin ─────────────────────────────────────────────
// These are the five skills the bundle serves from its own directory rather than the kit.
// Without them the aggregate loses sharedev-init, so the adapter must carry a copy.
const assetSource = path.join(path.dirname(SOURCE_DIR), 'assets')
const assetTarget = path.join(HERE, 'assets')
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
  console.warn(`⚠ 未找到 ${assetSource}：插件将没有自有技能 assets`)
}
