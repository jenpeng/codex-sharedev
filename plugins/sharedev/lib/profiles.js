/**
 * Profile registry: one entry per ShareDev tenant environment inside a workspace.
 *
 * A profile is a *project-local* fact: the registry lives in
 * `<workspaceRoot>/.dsh/sharedev/profiles.json`, not in plugin Config (Config edits
 * restart the plugin) and not in the store (the store is tenant-agnostic by design,
 * except its keyed `dev-metadata/<profile>` region).
 *
 * Tenant isolation is already native to the sharedev CLI: each enterprise root keeps
 * its own `.sharedev/session.json` carrying that tenant's access/refresh token. The
 * registry only records where each tenant lives; it never copies or proxies a token.
 *
 * @module dsh-sharedev/profiles
 */

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { SPEC_DIRS, assertKey, inspectPath } from './store.js'

/** Directory name of the per-workspace registry. */
const REGISTRY_DIR = path.join('.codex', 'sharedev')
const REGISTRY_FILE = 'profiles.json'

/** @param {string} workspaceRoot @returns {string} */
export const registryPath = (workspaceRoot) => path.join(workspaceRoot, REGISTRY_DIR, REGISTRY_FILE)

/**
 * Load the registry. A missing file reads as an empty registry, and a corrupt file is
 * reported rather than silently replaced, so a hand-edit mistake never erases tenants.
 * @returns {{profiles: object[], activeProfile: string | null, error?: string}}
 */
export function readRegistry(workspaceRoot) {
  const file = registryPath(workspaceRoot)
  if (!existsSync(file)) return { profiles: [], activeProfile: null }
  let raw
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    return { profiles: [], activeProfile: null, error: `注册表损坏: ${String(error?.message || error)}` }
  }
  const profiles = Array.isArray(raw.profiles) ? raw.profiles.filter((p) => p && p.name && p.rootPath) : []
  return { profiles, activeProfile: typeof raw.activeProfile === 'string' ? raw.activeProfile : null }
}

/**
 * Write the registry atomically enough for a single-writer file, creating the parent dir.
 */
export function writeRegistry(workspaceRoot, value) {
  const dir = path.join(workspaceRoot, REGISTRY_DIR)
  mkdirSync(dir, { recursive: true })
  const payload = {
    version: 1,
    activeProfile: value.activeProfile ?? null,
    updatedAt: new Date().toISOString(),
    profiles: value.profiles,
  }
  writeFileSync(path.join(dir, REGISTRY_FILE), `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  return payload
}

/**
 * Derive a store-safe profile key from a name.
 * @param {string} name
 */
export function profileKey(name) {
  const cleaned = String(name || '').trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '')
  if (!cleaned) throw new Error('profile 名称需至少包含一个 ASCII 字母或数字')
  return assertKey(cleaned.slice(0, 64))
}

/**
 * Read the CLI's own workspace settings, the authoritative source of EA/domain.
 * @returns {{ok: boolean, settings?: object, error?: string}}
 */
export function readSettings(enterpriseRoot) {
  const file = path.join(enterpriseRoot, '.sharedev', 'settings.json')
  if (!existsSync(file)) {
    return { ok: false, error: `缺少 ${file}；该目录不是 ShareDev 工作区，先跑 sharedev init` }
  }
  try {
    return { ok: true, settings: JSON.parse(readFileSync(file, 'utf8')) }
  } catch (error) {
    return { ok: false, error: `settings.json 解析失败: ${String(error?.message || error)}` }
  }
}

/**
 * Validate and normalize a candidate profile from a directory the user picked.
 * @returns {{ok: true, profile: object} | {ok: false, error: string, hint?: string}}
 */
export function adoptProfile({ workspaceRoot, rootPath, name, agent = 'deepseek' }) {
  const resolved = path.resolve(rootPath)
  if (!existsSync(resolved) || !statSync(resolved).isDirectory()) {
    return { ok: false, error: `目录不存在或不是目录: ${resolved}` }
  }
  const settings = readSettings(resolved)
  if (!settings.ok) return { ok: false, error: settings.error, hint: 'sharedev init -e . -p .' }
  const specDir = SPEC_DIRS[agent] || SPEC_DIRS.deepseek
  let key
  try {
    key = profileKey(name || settings.settings.enterpriseEA || path.basename(resolved))
  } catch (error) {
    return { ok: false, error: String(error?.message || error) }
  }
  const inside = path.relative(path.resolve(workspaceRoot), resolved)
  return {
    ok: true,
    profile: {
      name: key,
      rootPath: resolved,
      relativePath: inside && !inside.startsWith('..') ? inside : '.',
      enterpriseEA: String(settings.settings.enterpriseEA || ''),
      domain: String(settings.settings.domain || ''),
      specVersion: String(settings.settings.specVersion || ''),
      loginMethod: String(settings.settings.loginMethod || 'web'),
      specDir,
      key,
      adoptedAt: new Date().toISOString(),
    },
  }
}

/**
 * Register (or replace) one profile, keeping others untouched.
 */
export function upsertProfile(workspaceRoot, profile, { setActive = true } = {}) {
  const current = readRegistry(workspaceRoot)
  if (current.error) return { ok: false, error: current.error }
  const profiles = current.profiles.filter((p) => p.name !== profile.name)
  profiles.push(profile)
  profiles.sort((a, b) => String(a.name).localeCompare(String(b.name)))
  const activeProfile = setActive || !current.activeProfile ? profile.name : current.activeProfile
  writeRegistry(workspaceRoot, { profiles, activeProfile })
  return { ok: true, profiles, activeProfile }
}

/** @returns {{ok: boolean, profiles?: object[], activeProfile?: string | null, error?: string}} */
export function removeProfile(workspaceRoot, name) {
  const current = readRegistry(workspaceRoot)
  if (current.error) return { ok: false, error: current.error }
  if (!current.profiles.some((p) => p.name === name)) return { ok: false, error: `未注册的 profile: ${name}` }
  const profiles = current.profiles.filter((p) => p.name !== name)
  const activeProfile = current.activeProfile === name ? (profiles[0]?.name ?? null) : current.activeProfile
  writeRegistry(workspaceRoot, { profiles, activeProfile })
  return { ok: true, profiles, activeProfile }
}

/**
 * Point the workspace at one profile. Only `activeProfile` changes: no environment
 * variable is rewritten, no CLI state is touched.
 */
export function setActiveProfile(workspaceRoot, name) {
  const current = readRegistry(workspaceRoot)
  if (current.error) return { ok: false, error: current.error }
  const target = current.profiles.find((p) => p.name === name)
  if (!target) {
    return { ok: false, error: `未注册的 profile: ${name}`, known: current.profiles.map((p) => p.name) }
  }
  writeRegistry(workspaceRoot, { profiles: current.profiles, activeProfile: name })
  return { ok: true, activeProfile: name, profile: target, previous: current.activeProfile ?? null }
}

/** The active profile object, or undefined. */
export function activeProfileOf(workspaceRoot) {
  const { profiles, activeProfile } = readRegistry(workspaceRoot)
  return profiles.find((p) => p.name === activeProfile)
}

/**
 * Per-profile link and file facts, used by status/doctor.
 */
export function profileHealth(workspaceRoot, profile, storePathsValue) {
  const sd = path.join(profile.rootPath, '.sharedev')
  const settingsFile = path.join(sd, 'settings.json')
  const sessionFile = path.join(sd, 'session.json')
  return {
    root: profile.rootPath,
    rootExists: existsSync(profile.rootPath),
    settings: existsSync(settingsFile) ? 'file' : 'missing',
    session: existsSync(sessionFile) ? 'file' : 'missing',
    docs: inspectPath(path.join(sd, 'docs')),
    devMetadata: inspectPath(path.join(sd, 'dev-metadata')),
    skills: inspectPath(path.join(profile.rootPath, profile.specDir || '.codex', 'skills')),
    workspaceSkills: inspectPath(path.join(workspaceRoot, '.codex', 'skills')),
    storeKey: inspectPath(storePathsValue.metadata(profile.key || profile.name)),
  }
}
