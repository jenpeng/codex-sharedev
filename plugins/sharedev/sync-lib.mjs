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
const SOURCE_DIR = process.env.SHAREDEV_BUNDLE_DIR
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
