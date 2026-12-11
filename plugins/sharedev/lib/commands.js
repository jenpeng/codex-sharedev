/**
 * The `/sd` command plane.
 *
 * Command output is rendered in the UI and is **not** submitted to the model, so these
 * handlers are the zero-token way for a human to check or steer the environment. They
 * share one implementation with the `sharedev_*` tools — one operation, two callers.
 *
 * Grammar is command-owned (per the registry contract): `/sd [help|status|use|add|login|
 * logout|sync|doctor|jobs] [args]`. A bare `/sd` prints help.
 *
 * @module dsh-sharedev/commands
 */

import path from 'node:path'
import { statusLine } from './audit.js'
import { syncLoginFlows } from './login-flow.js'
import { startJob, JOB_KIND } from './jobs.js'

/**
 * @param {{ctx: object, actions: object, facts: object, verb: string, args: string[],
 *   invocation: object}} input
 * @returns {Promise<{kind: 'success'|'error', text: string}>}
 */
export async function runCommand(input) {
  const { ctx, actions, facts, verb, args, invocation } = input
  const ws = facts.workspaceRoot
  const ok = (text) => ({ kind: 'success', text })
  const fail = (text) => ({ kind: 'error', text })

  if (facts.registryError) return fail(`租户注册表异常：${facts.registryError}\n文件：${path.join(ws, '.codex', 'sharedev', 'profiles.json')}`)

  switch (verb) {
    case 'help':
      return ok(helpText(actions))

    case 'status': {
      const status = await actions.status(ws)
      return ok([statusLine(status), ...detailLines(status)].join('\n'))
    }

    case 'use': {
      if (!args[0]) return fail('用法: /sd use <profile>', )
      const result = actions.switch(ws, args[0])
      if (!result.ok) return fail(`${result.error}\n已注册：${(result.known || []).join(', ') || '无'}`)
      return ok([
        `活跃租户 → ${result.activeProfile}（原 ${result.previous || '无'}）`,
        `$DSH_ENTERPRISE_ROOT = ${result.profile.rootPath}`,
        `EA = ${result.profile.enterpriseEA || '未记录'} · spec 目录 ${result.profile.specDir || actions.specDir}`,
        '插件未重启；技能清单不变（技能与租户无关）。',
        ...(result.warnings.length ? ['', '提示：', ...result.warnings.map((w) => ` · ${w}`)] : []),
      ].join('\n'))
    }

    case 'add': {
      if (!args[0]) return fail('用法: /sd add <项目目录> [profile名]')
      const target = path.resolve(ws, args[0])
      const adopted = actions.adopt(ws, target, args[1])
      if (!adopted.ok) return fail(`${adopted.error}${adopted.hint ? `\n${adopted.hint}` : ''}`)
      syncLoginFlows(ctx, actions, { ...facts, profiles: actions.context(ws).profiles, workspaceRoot: ws })
      return ok([
        `已纳管 ${adopted.profile.name}（EA ${adopted.profile.enterpriseEA}，域名 ${adopted.profile.domain || '未记录'}）`,
        `活跃租户: ${adopted.activeProfile}`,
        `软链: 新建 ${adopted.links.created.join(', ') || '无'} · 已就位 ${adopted.links.already.join(', ') || '无'}`,
        adopted.links.conflicts.length ? `冲突（未动）: ${adopted.links.conflicts.map((c) => `${c.target} ${c.note}`).join('; ')}` : '',
        adopted.links.skipped.length ? `待同步: ${adopted.links.skipped.map((s) => s.target).join(', ')}` : '',
        '下一步: /sd login 完成该租户授权，或 /sd sync 刷新公共库。',
      ].filter(Boolean).join('\n'))
    }

    case 'new': {
      // Mirrors `sharedev init`'s interactive domain picker: the CLI lists
      // DOMAIN_HOST_TO_LOGIN_ENV keys with www.fxiaoke.com marked default, plus a custom
      // entry. A non-interactive call must show that same list rather than guess.
      const ea = args[0]
      if (!ea) return fail('用法: /sd new <EA> [域名host]  例如 /sd new 40230099 na.sharecrm.com')
      const rawDomain = args[1]
      const known = actions.domainChoices ? actions.domainChoices(facts.profile?.domain) : []
      if (!rawDomain) {
        return ok([
          `要初始化租户 ${ea}，请选择企业域名（与 sharedev init 交互清单一致）：`,
          ...known.map((d) => `  ${d.url}${d.default ? '  ← CLI 默认' : ''}${d.preferred ? '  ← 当前其他租户在用' : ''}`),
          '  自定义域名：需同时是 CLI 登录环境映射表里的 host，否则登录会失败',
          '',
          `再发一次即可创建：/sd new ${ea} <上面某个host>`,
        ].join('\n'))
      }
      const match = known.find((d) => d.host === rawDomain.replace(/^https?:\/\//, '').replace(/\/$/, ''))
      if (!match) {
        const domain = /^https?:\/\//.test(rawDomain) ? rawDomain : `https://${rawDomain}`
        return fail(`${rawDomain} 不在 CLI 的登录环境映射表里，init 后无法登录。\n可选：${known.map((d) => d.host).join(', ')}`)
      }
      const created = await actions.add(ws, { ea, domain: match.url, projectName: args[2] })
      if (!created.ok) return fail([created.error, ...(created.choices || []).slice(0, 3).map((c) => c.url)].filter(Boolean).join('\n'))
      syncLoginFlows(ctx, actions, { ...facts, profiles: actions.context(ws).profiles, workspaceRoot: ws })
      return ok([
        `已初始化 ${created.created}（EA ${ea}，域名 ${match.url}）`,
        `活跃租户: ${created.activeProfile}`,
        `目录骨架: ${created.scaffold ? (created.scaffold.created.join(', ') || '已就位') : '未创建'}`,
        `软链: 新建 ${created.links.created.join(', ') || '无'} · 跳过 ${created.links.skipped.map((x) => x.target).join(', ') || '无'}`,
        `登录态: ${created.auth?.state || '未知'} → 下一步 /sd login ${created.profile.name}`,
        '注意：init 不校验 EA 是否真实存在，登录后跑一条远程命令才能确认。',
      ].join('\n'))
    }

    case 'login': {
      const wanted = args[0] && !args[0].startsWith('--') ? args[0] : facts.activeProfile
      const profile = actions.pick(facts.profiles, wanted, facts.activeProfile)
      if (!profile || profile.ok === false) return fail(profile?.error || '没有可登录的 profile，先 /sd add <目录>')
      // The login runs as a background job and the code is printed immediately: waiting on
      // the flow would only reveal the link after it had expired in the browser. The job
      // settles when the human finishes authorizing, and its completion notice resumes this
      // session — that is the wait, not a poll and not a "tell me when you're done".
      const started = await actions.beginLogin(ctx, { agent: invocation.agent }, profile)
      if (!started.ok) return fail(started.error || '无法启动授权')
      const login = started.login
      if (!login?.url) return fail(`授权已启动（${started.jobId}）但未抓到链接，用 /sd jobs 看输出。`)
      const state = started.browser?.state || 'pending'
      const tab = state === 'opened'
        ? '  授权页已在本会话右侧 Sidebar 的浏览器 tab 打开（授权结束后自动关闭，无论成败）；页面上的授权按钮仍需你亲自点击。'
        : state === 'pending'
          ? '  正在等待页面确认侧边栏浏览器 tab 是否打开；无论是否打开，上面的链接与验证码都可用。'
          : `  未能自动打开侧边栏浏览器 tab（${state}），请手动打开上面的链接。`
      return ok([
        `租户 ${profile.name} · 请在浏览器完成授权（验证码有效期很短，请尽快）`,
        `  ${login.url}`,
        `  设备验证码：${login.code}`,
        `  核对地址栏域名为 ${login.domain}；不要把链接或验证码转发给他人。`,
        tab,
        '',
        `后台作业 ${started.jobId} 正在等待授权结果；你完成授权后作业结束，本会话会自动收到通知，届时用 /sd status 复核即可。`,
      ].join('\n'))
    }

    case 'logout': {
      // Logout is tenant-scoped on purpose: tokens live in each project's own
      // .sharedev/session.json, so clearing one never touches another tenant.
      const wanted = args[0] && !args[0].startsWith('--') ? args[0] : facts.activeProfile
      const profile = actions.pick(facts.profiles, wanted, facts.activeProfile)
      if (!profile || profile.ok === false) return fail(profile?.error || '没有可登出的 profile，先 /sd add <目录>')
      const result = await actions.logout(ws, profile.name)
      if (!result.ok) {
        return fail(`登出未完成（exit ${result.exitCode ?? '?'}，复核态 ${result.state || '未知'}）\n${result.raw || result.error || ''}`)
      }
      return ok([
        `已清除 ${result.profile} 的本工作区登录态`,
        `复核: sharedev auth status → ${result.state}`,
        '说明: 只清本工作区令牌，sharecrm 账号本身仍在线；重新授权: /sd login。',
      ].join('\n'))
    }

    case 'sync': {
      const named = args.filter((a) => ['kit', 'docs', 'metadata', 'links', 'sources'].includes(a))
      const targets = named.length ? named : ['kit', 'docs', 'metadata', 'links']
      const profile = actions.pick(facts.profiles, facts.activeProfile, facts.activeProfile)
      const job = startJob(ctx, { agent: invocation.agent }, {
        label: `sharedev store sync ${targets.join('+')}${profile?.name ? ` (${profile.name})` : ''}`,
        run: async (handle, signal) => {
          const steps = []
          for (const target of targets) {
            if (signal?.aborted) break
            steps.push(await actions.syncOne(target, profile, ws, signal, handle))
          }
          const failed = steps.filter((s) => s.ok === false)
          return { result: JSON.stringify({ steps }, null, 2), failed: failed.length > 0,
            detail: failed.length ? `${failed.length} 个目标失败` : undefined }
        },
      })
      if (job.error) return fail(job.error)
      return ok(`公共库同步已在后台启动：${job.jobId}\n目标: ${targets.join(', ')}${profile ? ` · profile ${profile.name}` : ''}\n用 /sd jobs 看进度；kit 同步后新技能在下个对话进入 / 菜单。`)
    }

    case 'doctor': {
      const wanted = args[0] && !args[0].startsWith('--') ? args[0] : facts.activeProfile
      const profile = actions.pick(facts.profiles, wanted, facts.activeProfile)
      if (!profile || profile.ok === false) return fail(profile?.error || '没有可体检的 profile')
      const report = actions.doctor(ws, profile)
      const acceptance = report.acceptance || { blocked: [], incomplete: [] }
      const refs = report.docsReferences
      return ok([
        report.ok ? '一致性检查通过 ✅' : '需要处理：',
        ...report.dangling.map((d) => `  ⚠ ${d.target}: ${d.state}（${d.note}）→ link`),
        ...report.realDirectories.map((d) => `  ⚠ ${d.target} 是${d.state === 'real-dir' ? '真实目录' : '真实文件'}（${d.note}），与公共库双份 → 确认后 link force`),
        ...acceptance.blocked.map((b) => `  ✖ ${b.check}: ${b.state}（${b.note || ''}）`),
        ...(acceptance.blocked.length === 0 ? [] : ['  ↑ 阻断项修好前，初始化不能对外宣称完成']),
        ...acceptance.incomplete.map((b) => `  … ${b.check}: ${b.state}（${b.note || ''}）`),
        `  元数据: ${report.metadata.objects} 个对象文件 · ${report.metadata.bytes}（${report.metadata.keyDir}）`,
        `  文档: ${report.docs.groups.join(', ') || '无'} · 抽读 ${report.docs.readable}/${report.docs.checked} 可读`,
        ...(refs && refs.total > 0
          ? [`  docs 引用: 可解析 ${refs.resolvable} · 仅差 pages 一层 ${refs.pagesOnly} · 解析不到 ${refs.unresolved}（扫 ${refs.scannedFiles} 个 md）`]
          : []),
        `  公共库已有租户键: ${report.storeKeys.join(', ') || '无'}`,
      ].join('\n'))
    }

    case 'jobs': {
      const owner = invocation.agent?.session?.id ?? invocation.agent?.id
      const jobs = (ctx.jobs?.list(owner) || []).filter((job) => String(job.kind || '') === JOB_KIND)
      if (!jobs.length) return ok('没有本插件的后台作业。')
      return ok(jobs.map((job) => `${job.id}  ${job.status}  ${job.progress || ''}  ${job.label}`).join('\n'))
    }

    default:
      return fail(`未知子命令 /sd ${verb}\n试试 /sd help`)
  }
}

/** Verbose status rendering for the UI: no token cost, so detail is free. */
function detailLines(status) {
  const lines = [
    `工作区: ${status.workspaceRoot}`,
    status.preflightRoot && status.preflightRoot !== status.workspaceRoot ? `检查目录: ${status.preflightRoot}` : '',
    `公共库: ${status.store.root}`,
    `  kit ${status.store.kitVersion || '未同步'} · ${status.store.skills.count} 技能 · ${status.store.skills.bytes}${status.store.syncedAt ? ` · 上次同步 ${status.store.syncedAt}` : ''}`,
    `  specs ${status.store.specs.count} 项 · 文档 ${status.store.docs.kind === 'link' ? `链至 ${status.store.docs.target}` : status.store.docs.path}（${status.store.docs.entries} 项）`,
    `  元数据键: ${status.store.metadataKeys.join(', ') || '无'} · CLI: ${status.cli.installed || '未安装'}`,
  ]
  for (const profile of status.profiles) {
    lines.push(`${profile.active ? '▶' : ' '} ${profile.name} · EA ${profile.ea || '?'} · ${profile.auth || '?'}${profile.spec?.behind ? ' · spec 落后' : ''}`)
    const bad = (profile.links || []).filter((l) => l.state !== 'ok')
    for (const link of bad) lines.push(`      ⚠ ${link.target}: ${link.state}（${link.note}）`)
    if (!bad.length) lines.push('      链接与目录: 齐备')
  }
  if (status.preflight.available) {
    lines.push(`preflight: 退出码 ${status.preflight.exitCode} · 阻断 ${status.preflight.blocking.length}`)
    for (const block of status.preflight.blocking) lines.push(`    ❌ ${block}`)
    for (const next of status.preflight.nextActions) lines.push(`    → ${next}`)
  } else {
    lines.push(`preflight: 不可用（${status.preflight.summary}）`)
  }
  return lines
}

function helpText(actions) {
  return [
    'ShareDev 插件 · 多租户环境与公共库（以下操作零 token，不会进入模型上下文）',
    '',
    '/sd status              环境体检：租户/登录态/kit/软链/preflight 阻断项',
    '/sd use <profile>       切换活跃租户（只改工作区注册表，不重启插件）',
    '/sd add <目录> [名]     纳管一个已 sharedev init 的项目并建好软链',
    '/sd new <EA> [域名host]  初始化新租户（域名清单与 sharedev init 一致）',
    '/sd login [profile]     浏览器设备码授权（设置页里也有同一入口）',
    '/sd logout [profile]    清除本工作区登录态（不影响 sharecrm 账号本身；可 /sd login 重登）',
    '/sd sync [kit docs metadata links]   刷新公共库（后台作业）',
    '/sd doctor [profile]    软链与元数据一致性检查',
    '/sd jobs                本插件的后台作业列表',
    '',
    `公共库: ${actions.storeRoot} · spec 目录: ${actions.specDir}`,
    '日常开发不需要命令：直接说需求，模型会加载对应 sharedev-* 技能，',
    '并把 CLI 落在 $DSH_ENTERPRISE_ROOT 内执行；写操作仍受技能 HARD-GATE 约束。',
  ].join('\n')
}
