/**
 * The public store: one tenant-agnostic kit region plus per-profile metadata keys.
 *
 * Layout (default `~/.dsh/sharedev-store`; `storeRoot` is configurable):
 *
 *   kit/.dsh/{skills,specs,AGENTS.md}   ← unpacked from `sharedev spec init --agent deepseek`
 *   kit/version.json                    ← kit version + last sync stamp
 *   docs → ~/.sharedev/docs             ← the CLI's fixed global docs root, linked in
 *   dev-metadata/<profile>/objects      ← tenant-keyed; one tenant never sees another's
 *   .locks/ .trash/
 *
 * Projects reach the store only through symlinks, so a refresh writes one place.
 * Kit and metadata writes stage into a sibling temp directory and publish with a rename
 * while a lock file is held, so a reader never observes a half-synced tree.
 *
 * @module dsh-sharedev/store
 */

import {
  closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readlinkSync, readdirSync, realpathSync,
  renameSync, rmSync, statSync, unlinkSync, writeFileSync, writeSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { createDirLink } from './fslink.js'
import { homedir } from 'node:os'
import path from 'node:path'

/** Agent platform → skills dir, mirroring the CLI's SUPPORTED_AGENTS (verified on 0.0.5-rc.11). */
export const SPEC_DIRS = {
  general: '.agents', 'claude-code': '.claude', codex: '.codex', cursor: '.cursor',
  qoder: '.qoder', trae: '.trae', 'trae-cn': '.trae', workbuddy: '.workbuddy', deepseek: '.dsh',
}

/** Keys become directory names, so they are restricted before any path is built. */
const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

/** @returns {string} */
export const defaultStoreRoot = () => path.join(homedir(), '.codex', 'sharedev-store')

/** @param {string} storeRoot @returns {object} every store region, with key helpers */
export function storePaths(storeRoot) {
  const root = path.resolve(storeRoot || defaultStoreRoot())
  const kit = path.join(root, 'kit')
  return {
    root,
    kit,
    kitPlatform: (specDir) => path.join(kit, specDir || '.codex'),
    kitSkills: (specDir) => path.join(kit, specDir || '.codex', 'skills'),
    /**
     * The aggregated skills dir the project links to: every entry is a per-skill symlink to
     * `kitSkills` EXCEPT plugin-owned skills (sharedev-auto), which point to the bundle's
     * adapted assets. Keeping `.dsh/skills` a single symlink to this dir preserves the
     * whole-dir-link model while ensuring the served sharedev-auto is the adapted one.
     */
    kitSkillsAggregated: (specDir) => path.join(kit, specDir || '.codex', 'skills-adapted'),
    kitSpecs: (specDir) => path.join(kit, specDir || '.codex', 'specs'),
    versionFile: path.join(kit, 'version.json'),
    /**
     * Product docs. `sharedev docs download` takes no target path and always writes the
     * global `~/.sharedev/docs`, so the store exposes that location under its own stable
     * path: project → store/docs → ~/.sharedev/docs. `doctor` verifies the double hop by
     * opening a concrete file rather than trusting `existsSync` on the outer link.
     */
    docs: path.join(root, 'docs'),
    docsSource: path.join(homedir(), '.sharedev', 'docs'),
    metadata: (key) => path.join(root, 'dev-metadata', assertKey(key)),
    metadataObjects: (key) => path.join(root, 'dev-metadata', assertKey(key), 'objects'),
    locks: path.join(root, '.locks'),
    trash: path.join(root, '.trash'),
  }
}

/** Reject a profile key that could escape the store when used as a directory name. */
export function assertKey(key) {
  if (typeof key !== 'string' || !KEY_PATTERN.test(key)) {
    throw new Error(`非法 profile key: ${JSON.stringify(key)}（只允许字母、数字与 . _ -，长度 1-64）`)
  }
  return key
}

/**
 * Create the store skeleton.
 *
 * `store/docs` is made a link to the CLI's fixed global docs root, because `sharedev docs
 * download` accepts no target path: copying would create a second, staler tree.
 * Everything else the store owns it must have produced itself.
 */
export function ensureStore(storeRoot) {
  const p = storePaths(storeRoot)
  for (const dir of [p.root, p.kit, p.locks, p.trash]) mkdirSync(dir, { recursive: true })
  if (existsSync(p.docsSource) || !existsSync(p.docs)) {
    const made = linkPath(p.docs, p.docsSource, { force: false })
    if (made.state === 'conflict' && isLink(p.docs)) linkPath(p.docs, p.docsSource, { force: true })
  }
  // The kit region is deliberately NOT bootstrapped from any existing skills directory:
  // a user-level `~/.dsh/skills` holds personal skills, and a project's copy may hold local
  // customization. The store owns the kit only after a real `spec init` staging run, so
  // what projects link to is exactly what the store last synced.
  return p
}

/** Lock file for one name, keyed by hash so any label is path-safe. */
function lockFile(storeRoot, name) {
  let hash = 5381
  for (let i = 0; i < name.length; i += 1) hash = ((hash << 5) + hash + name.charCodeAt(i)) | 0
  return path.join(storePaths(storeRoot).locks, `${(hash >>> 0).toString(16)}-${Buffer.from(name).length}.lock`)
}

/**
 * Run `fn` while holding a named lock.
 * @throws when another live process already holds it
 */
export async function withLock(storeRoot, name, fn) {
  ensureStore(storeRoot)
  const file = lockFile(storeRoot, name)
  let fd
  try {
    fd = openSync(file, 'wx', 0o600)
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    const held = alivePid(file)
    throw new Error(`锁被占用: ${name}${held ? `（pid ${held} 仍存活）` : '（残留锁，可用 sharedev_store.unlock 释放）'}`)
  }
  try {
    writeSync(fd, String(process.pid))
    closeSync(fd)
    return await fn()
  } finally {
    try {
      unlinkSync(file)
    } catch { /* already released */ }
  }
}

function alivePid(file) {
  try {
    const pid = Number(readFileSync(file, 'utf8').trim())
    if (!Number.isSafeInteger(pid) || pid <= 0) return undefined
    process.kill(pid, 0)
    return pid
  } catch {
    return undefined
  }
}

/** Release a lock whose holder is gone, or report the live owner. */
export function unlock(storeRoot, name) {
  const file = lockFile(storeRoot, name)
  const held = alivePid(file)
  if (held !== undefined) return { released: false, heldBy: held, note: '持有进程仍在运行，未释放' }
  try {
    unlinkSync(file)
    return { released: true, stale: true }
  } catch (error) {
    return { released: false, error: error.code }
  }
}

/**
 * Copy a subtree in-process (no `/bin/cp` dependency, which a sandbox may block).
 * Symlinks are skipped: that is what keeps a project's hand-made link out of the store.
 * @returns {number} file count
 */
export function copyTree(from, to) {
  mkdirSync(to, { recursive: true })
  let entries
  try {
    entries = readdirSync(from, { withFileTypes: true })
  } catch {
    return 0
  }
  let files = 0
  for (const entry of entries) {
    if (entry.name === '.DS_Store') continue
    const src = path.join(from, entry.name)
    const dst = path.join(to, entry.name)
    if (entry.isSymbolicLink()) continue
    if (entry.isDirectory()) files += copyTree(src, dst)
    else if (entry.isFile()) {
      mkdirSync(path.dirname(dst), { recursive: true })
      writeFileSync(dst, readFileSync(src))
      files += 1
    }
  }
  return files
}

/** Move `from` onto `destination`, keeping the previous real directory as `.trash` input. */
export function publish(from, destination, { keepOld = true } = {}) {
  const backup = existsSync(destination) && !isLink(destination) ? `${destination}.old-${Date.now()}` : null
  if (backup) renameSync(destination, backup)
  else if (isLink(destination)) unlinkSync(destination)
  try {
    renameSync(from, destination)
  } catch (error) {
    if (backup) renameSync(backup, destination)
    throw error
  }
  if (backup && !keepOld) rmSync(backup, { recursive: true, force: true })
  return { backup }
}

function isLink(target) {
  try {
    return lstatSync(target).isSymbolicLink()
  } catch {
    return false
  }
}

/**
 * Point `linkTarget` at `source`, or report what is in the way. A real directory holding
 * data is never removed silently — the caller must confirm and pass `force`.
 * @returns {{state: 'created'|'already'|'conflict'|'missing-source'|'error', detail?: string, kind?: string, error?: string, code?: string}}
 */
export function linkPath(linkTarget, source, { force = false, backupRoot, link = createDirLink } = {}) {
  if (!existsSync(source)) return { state: 'missing-source', detail: `源不存在: ${source}` }
  const want = path.resolve(source)
  // Refuse before anything is moved: when the link path already resolves to the source
  // through a linked parent, retiring it would delete the store's own data.
  try {
    if (realpathSync(linkTarget) === realpathSync(source) && !lstatSync(linkTarget).isSymbolicLink()) {
      return { state: 'already', detail: '同一对象（父链已指向公共库）' }
    }
  } catch { /* absent or unreadable: proceed normally */ }
  let stat
  try {
    stat = lstatSync(linkTarget)
  } catch {
    stat = undefined
  }
  if (stat) {
    if (stat.isSymbolicLink()) {
      const current = safeReadlink(linkTarget)
      if (current && path.resolve(path.dirname(linkTarget), current) === want) return { state: 'already' }
      if (!force) return { state: 'conflict', detail: `已是软链但指向别处: ${current}` }
      unlinkSync(linkTarget)
    } else if (stat.isDirectory()) {
      if (!force) return { state: 'conflict', detail: `同名真实目录，含 ${countEntries(linkTarget)} 项，不会被静默删除` }
      retire(linkTarget, backupRoot)
    } else {
      if (!force) return { state: 'conflict', detail: '同名真实文件' }
      retire(linkTarget, backupRoot)
    }
  }
  mkdirSync(path.dirname(linkTarget), { recursive: true })
  const linked = link(want, linkTarget)
  if (!linked.ok) {
    // Reported, never thrown: the caller's report must say WHY linking failed and what to
    // do about it (Windows privilege), not surface a raw EPERM stack.
    return { state: 'error', detail: linked.hint || linked.error, error: linked.error, code: linked.code }
  }
  return { state: 'created', kind: linked.kind }
}

/** Move a real path aside into the store trash instead of deleting it. */
function retire(target, backupRoot) {
  if (!backupRoot) {
    rmSync(target, { recursive: true, force: true })
    return
  }
  mkdirSync(backupRoot, { recursive: true })
  renameSync(target, path.join(backupRoot, `${Date.now()}-${path.basename(target)}`))
}

function safeReadlink(target) {
  try {
    return readlinkSync(target)
  } catch {
    return ''
  }
}

function countEntries(target) {
  try {
    return readdirSync(target).length
  } catch {
    return 0
  }
}

/** @returns {{kind: 'link'|'dir'|'file'|'missing', target?: string, entries?: number, bytes?: number}} */
export function inspectPath(target) {
  let stat
  try {
    stat = lstatSync(target)
  } catch {
    return { kind: 'missing' }
  }
  if (stat.isSymbolicLink()) {
    const targetPath = safeReadlink(target)
    return { kind: 'link', target: targetPath, entries: countEntries(target), bytes: dirBytes(target) }
  }
  if (stat.isDirectory()) return { kind: 'dir', entries: countEntries(target), bytes: dirBytes(target) }
  return { kind: 'file', bytes: stat.size }
}

const MAX_WALK = 3000

/** Byte estimate over real files only; bounded so a huge tree cannot stall a read. */
function dirBytes(target) {
  let total = 0
  let visited = 0
  const stack = [target]
  while (stack.length && visited < MAX_WALK) {
    const dir = stack.pop()
    visited += 1
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (entry.isFile()) {
        try {
          total += statSync(full).size
        } catch { /* unreadable */ }
      }
    }
  }
  return total
}

/** @param {number} bytes @returns {string} */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0B'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  return `${index === 0 || value >= 10 ? Math.round(value) : value.toFixed(1)}${units[index]}`
}

/** Read the kit stamp, or `null` when the store was never synced. */
export function readKitVersion(storeRoot) {
  try {
    return JSON.parse(readFileSync(storePaths(storeRoot).versionFile, 'utf8'))
  } catch {
    return null
  }
}

/** Persist the kit stamp. */
export function writeKitVersion(storeRoot, value) {
  const p = storePaths(storeRoot)
  mkdirSync(p.kit, { recursive: true })
  writeFileSync(p.versionFile, `${JSON.stringify({ ...value, at: new Date().toISOString() }, null, 2)}\n`, 'utf8')
}

/** Profile keys that currently hold store metadata. */
export function listMetadataKeys(storeRoot) {
  const dir = path.join(storePaths(storeRoot).root, 'dev-metadata')
  if (!existsSync(dir)) return []
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
  } catch {
    return []
  }
}

/**
 * Recursive name+size signature of a directory, sorted for stability.
 * Symlinks are recorded as their target string, so a linked tree never compares
 * equal to a copied tree by accident.
 * @returns {string | null} sha1 hex, or null when the path is unreadable
 */
export function treeSignature(dir, limit = 20000) {
  const lines = []
  const walk = (current, prefix) => {
    if (lines.length > limit) return
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (entry.name === '.DS_Store') continue
      const full = path.join(current, entry.name)
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isSymbolicLink()) lines.push(`l:${rel}:${safeReadlink(full)}`)
      else if (entry.isDirectory()) {
        lines.push(`d:${rel}`)
        walk(full, rel)
      } else if (entry.isFile()) {
        let size = -1
        try {
          size = statSync(full).size
        } catch { /* unreadable */ }
        lines.push(`f:${rel}:${size}`)
      }
    }
  }
  if (!existsSync(dir)) return null
  walk(dir, '')
  return createHash('sha1').update(lines.join('\n')).digest('hex')
}

/**
 * Content signature of a tree: hashes every regular file's bytes.
 *
 * `treeSignature` compares names and sizes, which is a cheap first pass but can be fooled
 * by an edit that keeps a file's length. Before a real directory is swapped for a store
 * link, this verifies the two trees are byte-equal. The walk is bounded: past the limit the
 * comparison reports `unknown`, and callers must then ask instead of acting.
 *
 * @returns {{kind: 'equal'|'different'|'unknown', files: number, bytes: number}}
 */
export function contentSignature(dir, otherDir, limitBytes = 64 * 1024 * 1024) {
  if (!existsSync(dir) || !existsSync(otherDir)) return { kind: 'unknown', files: 0, bytes: 0 }
  let files = 0
  let bytes = 0
  const stack = [[dir, otherDir, '']]
  while (stack.length) {
    const [left, right, rel] = stack.pop()
    let entries
    let rightEntries
    try {
      entries = readdirSync(left, { withFileTypes: true })
      rightEntries = readdirSync(right)
    } catch {
      return { kind: 'unknown', files, bytes }
    }
    // Extra entries at any depth mean the trees differ, even when every shared file matches.
    const leftNames = new Set(entries.map((entry) => entry.name))
    if (rightEntries.some((name) => name !== '.DS_Store' && !leftNames.has(name))) {
      return { kind: 'different', files, bytes }
    }
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (entry.name === '.DS_Store') continue
      const l = path.join(left, entry.name)
      const r = path.join(right, entry.name)
      const key = rel ? `${rel}/${entry.name}` : entry.name
      let rStat
      try {
        rStat = lstatSync(r)
      } catch {
        return { kind: 'different', files, bytes }
      }
      if (entry.isSymbolicLink() !== rStat.isSymbolicLink()) return { kind: 'different', files, bytes }
      if (entry.isSymbolicLink()) {
        if (safeReadlink(l) !== safeReadlink(r)) return { kind: 'different', files, bytes }
        continue
      }
      if (entry.isDirectory()) {
        if (!rStat.isDirectory()) return { kind: 'different', files, bytes }
        stack.push([l, r, key])
        continue
      }
      if (!entry.isFile() || !rStat.isFile()) return { kind: 'different', files, bytes }
      let hash
      try {
        const buffer = readFileSync(l)
        bytes += buffer.length
        hash = createHash('sha1').update(buffer).digest('hex')
      } catch {
        return { kind: 'unknown', files, bytes }
      }
      let other
      try {
        other = readFileSync(r)
      } catch {
        return { kind: 'different', files, bytes }
      }
      if (hash !== createHash('sha1').update(other).digest('hex')) return { kind: 'different', files, bytes }
      files += 1
      if (bytes > limitBytes) return { kind: 'unknown', files, bytes }
    }
  }
  return { kind: 'equal', files, bytes }
}
