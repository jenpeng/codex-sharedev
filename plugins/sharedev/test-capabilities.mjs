/**
 * Capability tests in a sandbox. Nothing here touches the real store or the real CLI:
 * `syncKit` is injected, and every path lives under a temp directory.
 *
 * The case that matters is the regression this port exists to fix: `syncKit` replaces
 * `<store>/kit/<specDir>` wholesale, and `skills-adapted` — what every tenant's `.dsh/skills`
 * link points at — is inside it. A bare sync therefore leaves tenants with a dangling link.
 * Test 4 proves the old behavior breaks and the new chain repairs it.
 *
 * Run: node test-capabilities.mjs
 */
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync, readFileSync, lstatSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { storePaths, readKitVersion } from './lib/store.js'
import { setupLinks, syncFull, inspectEnvironment, findAssetRoot } from './capabilities.mjs'

let failures = 0
const checks = []
const check = (name, ok, detail) => { checks.push({ name, ok, detail }); if (!ok) failures += 1 }

const ROOT = mkdtempSync(path.join(tmpdir(), 'sdcap-'))
const STORE = path.join(ROOT, 'store')
const WS = path.join(ROOT, 'workspace')
const TENANT = path.join(ROOT, 'tenant', 'fktestX')
mkdirSync(path.join(TENANT, '.sharedev'), { recursive: true })
mkdirSync(path.join(WS, 'x'), { recursive: true })

const profiles = [{ name: 'fktestX', rootPath: TENANT, key: 'fktestX', enterpriseEA: 'fktestX', domain: 'https://www.fxiaoke.com' }]
const SPEC = '.codex'

/** A stand-in for syncKit: writes kit skills, and — like the real one — replaces the whole dir. */
function fakeSync(populate) {
  return async (paths) => {
    const dest = paths.kitPlatform(SPEC)
    rmSync(dest, { recursive: true, force: true })
    const skills = paths.kitSkills(SPEC)
    mkdirSync(skills, { recursive: true })
    for (const name of populate) {
      mkdirSync(path.join(skills, name), { recursive: true })
      writeFileSync(path.join(skills, name, 'SKILL.md'), `---\nname: ${name}\n---\nbody\n`)
    }
    return { ok: true, version: '9.9.9', files: 12, skills: populate.length }
  }
}

// ── 1. setup creates the store and the links ──────────────────────────────────
{
  const made = setupLinks({ workspaceRoot: WS, storeRoot: STORE, specDir: SPEC, profiles })
  const p = storePaths(STORE)
  // Point the tenant link at whatever source the resolver picked, then re-check resolution.
  const tenantLink = path.join(TENANT, SPEC, 'skills')
  check('setup 建了库目录', existsSync(p.kit), p.kit)
  check("setup 报告了链接数", made.links.length > 0, `${made.links.length} 条 / 失败 ${made.failed ?? 0}`)
  // Store was just created: no kit content yet, so links CANNOT resolve. The honest outcome is
  // "deferred with a hint", not a green checkmark for a link that does not exist.
  check('kit 未同步时链接被标为 deferred', made.summary.deferred > 0 && Boolean(made.hint), JSON.stringify(made.summary))
  // The docs link legitimately resolves (its source is the CLI's global docs root), so assert
  // on the SKILLS links specifically — that is the set a bare setup cannot satisfy.
  const skillLinks = made.links.filter((l) => /Skills$/i.test(l.target))
  check('skills 链接全部 deferred', skillLinks.length > 0 && skillLinks.every((l) => l.state === 'missing-source'), JSON.stringify(skillLinks.map((l) => l.state)))
}

// ── 2. full sync writes the version file ──────────────────────────────────────
{
  const report = await syncFull({
    workspaceRoot: WS, storeRoot: STORE, specDir: SPEC, profiles,
    assetRoot: null, syncKitImpl: fakeSync(['sharedev-field', 'sharedev-object', 'sharedev-pwc']),
  })
  const kit = readKitVersion(STORE)
  check('kit 版本已落盘', kit?.version === '9.9.9', JSON.stringify(kit))
  check('聚合目录已建立', report.aggregate?.ok === true, JSON.stringify(report.aggregate))
  check('同步后租户链接可解析', existsSync(path.join(TENANT, SPEC, 'skills')), path.join(TENANT, SPEC, 'skills'))
}

// ── 3. the hazard: a bare replace of the kit dir dangles the tenant link ──────
{
  const p = storePaths(STORE)
  const agg = p.kitSkillsAggregated(SPEC)
  const target = lstatSafe(path.join(TENANT, SPEC, 'skills')) ? realpathSync(path.join(TENANT, SPEC, 'skills')) : null
  rmSync(agg, { recursive: true, force: true })
  rmSync(p.kitSkills(SPEC), { recursive: true, force: true })
  const dangling = target && target.includes('skills-adapted') && !existsSync(target)
  check('模拟破坏成立（链接指向已消失的聚合目录）', Boolean(dangling), `${target} exists=${target ? existsSync(target) : '?'}`)
}

// ── 4. the repair: syncFull rebuilds aggregate and relinks ────────────────────
{
  const report = await syncFull({
    workspaceRoot: WS, storeRoot: STORE, specDir: SPEC, profiles,
    assetRoot: null, syncKitImpl: fakeSync(['sharedev-field', 'sharedev-object', 'sharedev-pwc']),
  })
  const p = storePaths(STORE)
  check('聚合目录被重建', existsSync(p.kitSkillsAggregated(SPEC)), p.kitSkillsAggregated(SPEC))
  const link = path.join(TENANT, SPEC, 'skills')
  const resolved = existsSync(link) ? realpathSync(link) : null
  check('租户链接重新可解析', Boolean(resolved) && existsSync(resolved), resolved)
  check('sync 报告了链接动作', Array.isArray(report.links) && report.links.length > 0, JSON.stringify(report.links.slice(0, 2)))
}

// ── 5. asset root discovery reports honestly when absent ──────────────────────
{
  const found = findAssetRoot(path.resolve('.'))
  // `found === null || existsSync(found)` could never fail: a null probe — the exact bug
  // this port is meant to avoid — sailed through it. Demand a real dir holding the owned skills.
  check('assetRoot 解析到插件自带 assets', Boolean(found) && existsSync(path.join(found, 'sharedev-init')), String(found))
  const report = await syncFull({
    workspaceRoot: WS, storeRoot: STORE, specDir: SPEC, profiles,
    assetRoot: null, syncKitImpl: fakeSync(['sharedev-field']),
  })
  check('无 assets 时明确标注而非假装适配', report.adapted?.assetRoot === null && Boolean(report.adapted?.note), JSON.stringify(report.adapted))
}

// ── 6. inspectEnvironment reads the truth ─────────────────────────────────────
{
  const env = inspectEnvironment({ workspaceRoot: WS, storeRoot: STORE, specDir: SPEC, profiles })
  check('env 报告库存在', env.storeExists === true, JSON.stringify({ s: env.storeExists, a: env.aggregateExists }))
  check('env 报告聚合在位', env.aggregateExists === true)
  check('env 逐租户列出链接', env.profiles?.[0]?.links?.length > 0, `${env.profiles?.[0]?.links?.length} 条`)
}

// ── 7. a failed sync does not run repair steps against a half state ───────────
{
  const report = await syncFull({
    workspaceRoot: WS, storeRoot: STORE, specDir: SPEC, profiles, assetRoot: null,
    syncKitImpl: async () => ({ ok: false, error: 'CLI 不可用' }),
  })
  check('同步失败时短路并说明', report.kit?.ok === false && report.warnings.length > 0, JSON.stringify(report.warnings))
  check('同步失败时未写版本', readKitVersion(STORE)?.version === '9.9.9', JSON.stringify(readKitVersion(STORE)))
}

for (const c of checks) console.log(`  ${c.ok ? 'ok  ' : 'FAIL'} ${c.name}${c.detail ? ` — ${String(c.detail).slice(0, 120)}` : ''}`)
rmSync(ROOT, { recursive: true, force: true })
console.log(`\n${checks.length - failures}/${checks.length} passed`)
process.exitCode = failures ? 1 : 0

function lstatSafe(p) { try { lstatSync(p); return true } catch { return false } }
