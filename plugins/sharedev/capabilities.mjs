/**
 * Environment-building capabilities, ported from the DSH plugin's actions.js sequence.
 *
 * This exists because `syncKit` REPLACES `<store>/kit/<specDir>` — and `skills-adapted` (the
 * symlink farm every tenant link points at) lives INSIDE it. The DSH plugin repairs that in the
 * same call (actions.js:231-252); an adapter that only ran syncKit would leave every linked
 * skills dir dangling. So the sequence here mirrors the plugin step for step:
 *
 *   ensureStore → syncKit → writeKitVersion → refreshAllAdaptedSkills
 *             → buildAdaptedSkillsAggregate → reconcile every required link
 *
 * One thing cannot be ported: the plugin's `assetRoot` is its OWN bundle directory, holding the
 * five skills it owns (sharedev-init plus four adapted copies). Under Agent Plugins 1.0 that
 * directory is the plugin's portable `skills/` root — the same copies Codex discovers as plugin
 * skills and the aggregate links into a tenant. When it is missing, the aggregate is built
 * straight from the kit (no adapted headers) and the result SAYS so instead of pretending the
 * adaptation happened.
 */
import { existsSync, readlinkSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { ensureStore, storePaths, linkPath, writeKitVersion } from './lib/store.js'
import { syncKit } from './lib/cli.js'
import { requiredLinks } from './lib/audit.js'
import {
  refreshAllAdaptedSkills, buildAdaptedSkillsAggregate, reconcileOneSkillsDir, normalizeSkillTree,
  repairStalePluginSkillLinks,
} from './lib/skill-adapt.js'

/** The five skills the DSH bundle owns, i.e. serves from its own assets instead of the kit. */
export const OWNED_SKILLS = [
  'sharedev-init',
  'sharedev-auto',
  'sharedev-config-package-export',
  'sharedev-config-package-migrate',
  'sharedev-mock-data',
]

/**
 * Where the plugin's own skill copies live: the portable `skills/` root, with the pre-1.0
 * `assets/` name still accepted so an old cache dir keeps adapting instead of silently
 * dropping the five owned skills.
 * @param {string} fromDir directory to start searching from
 * @returns {string|null}
 */
export function findAssetRoot(fromDir) {
  const candidates = [
    process.env.SHAREDEV_ASSET_ROOT,
    // The plugin's OWN skill copies, filled by sync-lib.mjs from the bundle it was built from.
    // Probing for a sibling `dsh-sharedev` checkout was wrong twice over: an install from
    // GitHub has no such neighbour, and after the marketplace restructure the dev tree fell
    // outside these depths too — the probe returned null and the five plugin-owned skills
    // (sharedev-init among them) silently never entered the aggregate.
    path.join(fromDir, 'skills'),
    path.join(fromDir, 'assets'),
  ].filter(Boolean)
  return candidates.find((dir) => existsSync(path.join(dir, 'sharedev-init')))
    || candidates.find((dir) => existsSync(dir))
    || null
}

/**
 * Create the store skeleton and every link a profile needs. Never overwrites a real directory:
 * `linkPath` reports `identical`/`error` instead, and only `force` replaces with a trash backup.
 * @param {{workspaceRoot:string, storeRoot:string, specDir?:string, profiles:object[], force?:boolean}} input
 */
export function setupLinks({ workspaceRoot, storeRoot, specDir = '.codex', profiles, force = false }) {
  const paths = storePaths(storeRoot)
  ensureStore(storeRoot)
  const made = []
  for (const profile of profiles) {
    for (const item of requiredLinks(profile, storeRoot, specDir, workspaceRoot)) {
      const result = linkPath(item.link, item.want, { force, backupRoot: paths.trash })
      // linkPath reports through `state`, and it has no `ok` field: treating a missing
      // source as success would claim an environment that was never linked.
      const state = result.state || (result.ok === false ? 'error' : 'linked')
      made.push({ profile: profile.name, target: item.target, link: item.link, want: item.want, state, detail: result.detail || result.error, ...result })
    }
  }
  const done = made.filter((l) => l.state === 'created' || l.state === 'already').length
  const deferred = made.filter((l) => l.state === 'missing-source')
  const failed = made.filter((l) => l.state === 'error' || l.state === 'conflict')
  return {
    storeRoot: paths.root,
    links: made,
    summary: { total: made.length, done, deferred: deferred.length, failed: failed.length },
    // A missing source almost always means the kit has not been synced yet.
    hint: deferred.length ? '有链接未能建立：源目录还不存在。先 sharedev_sync，再重试 setup。' : undefined,
  }
}

/**
 * The full sync, repairing what a bare `syncKit` would break.
 * @param {{workspaceRoot:string, storeRoot:string, specDir?:string, profiles:object[], assetRoot?:string|null, timeoutMs?:number, signal?:AbortSignal, syncKitImpl?:Function}} input
 */
export async function syncFull(input) {
  const specDir = input.specDir || '.codex'
  const paths = storePaths(input.storeRoot)
  ensureStore(input.storeRoot)
  const bundleAssetRoot = findAssetRoot(path.dirname(fileURLToPath(import.meta.url)))
  const effectiveAssetRoot = input.assetRoot === undefined ? bundleAssetRoot : input.assetRoot
  // A prior version's sync may have pinned aggregate entries to an old plugin cache dir.
  // Repair those BEFORE syncKit deletes the kit/region that holds the aggregate.
  const staleRepair = effectiveAssetRoot
    ? repairStalePluginSkillLinks({
      aggregateDir: paths.kitSkillsAggregated(specDir),
      kitSkillsDir: paths.kitSkills(specDir),
      assetRoot: effectiveAssetRoot,
    })
    : { ok: true, repointed: [], refreshed: [] }

  const report = { kit: null, versionWritten: false, adapted: null, aggregate: null, staleRepair, links: [], warnings: [] }

  // Injectable so tests never spawn the real CLI (which would hit the network and replace a
  // real store). Production uses the default.
  const runSync = input.syncKitImpl || syncKit
  const synced = await runSync(paths, specDir, { timeoutMs: input.timeoutMs ?? 240000, signal: input.signal })
  report.kit = { ok: synced.ok, version: synced.version, files: synced.files, skills: synced.skills, error: synced.error }
  if (!synced.ok) {
    report.warnings.push('kit 同步失败，后续修复步骤未执行（当前库状态未被替换）')
    return report
  }
  writeKitVersion(input.storeRoot, { version: synced.version, specDir, files: synced.files })
  report.versionWritten = true

  // Every served skill is authored for more than one host. Normalize all user-ask tools to
  // the Codex-native `request_user_input` here, once, instead of editing 82 skills by hand.
  const kitAskTools = normalizeSkillTree(paths.kitSkills(specDir))
  report.askTools = kitAskTools

  // The aggregate dir was just deleted with the old kit tree; rebuild it before relinking.
  const assetRoot = effectiveAssetRoot
  if (assetRoot) {
    const ownedAskTools = normalizeSkillTree(assetRoot)
    report.askTools = {
      files: kitAskTools.files + ownedAskTools.files,
      replacements: kitAskTools.replacements + ownedAskTools.replacements,
      notices: kitAskTools.notices + ownedAskTools.notices,
    }
    const refresh = refreshAllAdaptedSkills({ kitSkillsDir: paths.kitSkills(specDir), assetRoot })
    report.adapted = { ok: refresh.ok, assetRoot, failed: refresh.failed || [] }
    if (!refresh.ok) report.warnings.push(`技能适配部分失败：${JSON.stringify(refresh.failed || refresh.error)}`)
  } else {
    report.adapted = { ok: true, assetRoot: null, note: '未找到插件自有 skills，聚合直接从 kit 构建（无适配头，功能不受影响）' }
  }

  const built = buildAdaptedSkillsAggregate({
    aggregateDir: paths.kitSkillsAggregated(specDir),
    kitSkillsDir: paths.kitSkills(specDir),
    assetRoot,
    // The function resolves owned names against `assetRoot`; passing null with a non-empty
    // list throws inside its path.join. Without assets there simply are no adapted skills, so
    // the aggregate is a plain mirror of the kit — said out loud in `adapted.note` above.
    ownedSkills: assetRoot ? OWNED_SKILLS : [],
  })
  report.aggregate = { ok: built.ok !== false, reconciled: (built.reconciled || []).length, failed: built.failed || [], error: built.error }

  // Every tenant skills link now has to point back at the rebuilt aggregate.
  for (const profile of input.profiles || []) {
    for (const item of requiredLinks(profile, input.storeRoot, specDir, input.workspaceRoot)) {
      if (!/skills$/.test(item.link)) continue
      const result = linkPath(item.link, item.want, { force: true, backupRoot: paths.trash })
      report.links.push({ profile: profile.name, target: item.target, state: result.state || (result.ok ? 'linked' : 'error'), error: result.error })
    }
  }
  for (const skillsDir of [path.join(input.workspaceRoot, specDir, 'skills')]) {
    if (existsSync(skillsDir)) {
      report.links.push({ target: 'reconciled', ...reconcileOneSkillsDir(skillsDir, paths.kitSkillsAggregated(specDir), paths.kitSkills(specDir), OWNED_SKILLS) })
    }
  }
  return report
}

/**
 * Health of the built environment: does the store exist, is the aggregate present, and does each
 * profile's link resolve to it? Read-only; this is what `sharedev_status` should be able to say.
 */
export function inspectEnvironment({ workspaceRoot, storeRoot, specDir = '.codex', profiles, assetRoot }) {
  const paths = storePaths(storeRoot)
  const aggregate = paths.kitSkillsAggregated(specDir)
  const resolvedAssetRoot = assetRoot === undefined
    ? findAssetRoot(path.dirname(fileURLToPath(import.meta.url)))
    : assetRoot
  // Read-only check for stale links pinned to an older installed plugin version; the caller
  // decides whether to trigger a repair. No filesystem writes here.
  let staleOwnedSkills = []
  if (resolvedAssetRoot && existsSync(aggregate)) {
    for (const name of OWNED_SKILLS) {
      const link = path.join(aggregate, name)
      let target = null
      try { target = readlinkSync(link) } catch { /* absent */ }
      const want = path.join(resolvedAssetRoot, name)
      if (target && path.resolve(target) !== path.resolve(want) && /[\\/]\.codex[\\/]plugins[\\/]cache[\\/]/.test(target)) {
        staleOwnedSkills.push({ name, target, want })
      }
    }
  }
  const out = {
    storeExists: existsSync(paths.kit),
    kitSkills: existsSync(paths.kitSkills(specDir)),
    aggregateExists: existsSync(aggregate),
    staleOwnedSkills,
    docsLink: existsSync(paths.docs),
    profiles: [],
  }
  for (const profile of profiles || []) {
    const items = requiredLinks(profile, storeRoot, specDir, workspaceRoot)
    out.profiles.push({
      name: profile.name,
      links: items.map((item) => ({
        target: item.target,
        present: existsSync(item.link),
        want: item.want,
      })),
    })
  }
  return out
}
