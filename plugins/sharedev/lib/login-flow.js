/**
 * Login flows: one device-flow authorization per registered profile.
 *
 * Registering the flow (rather than only shelling out to `sharedev auth login`) means the
 * credential can be obtained from the settings surface without the model at all, and an
 * attempt is visible to `ctx.authorization.list()`. The CLI blocks until the browser
 * callback lands, so the flow reports the URL and code through `notify` while it waits.
 *
 * Flows are keyed by `<scope>/<id>` and a key admits one attempt at a time; re-running a
 * login therefore either joins the in-flight attempt or is refused, which matches the CLI
 * behaviour of invalidating a previously issued device code.
 *
 * @module dsh-sharedev/login-flow
 */

import { credentialKey } from './actions.js'
import { workspaceRootOf } from './facts.js'

/** Workspaces already seen, so a flow can be registered without an active call. */
const seenWorkspaces = new Set()

/**
 * The Session whose page should carry the tab. The plugin hands the `agents` registry over
 * through actions (it is not in this bundle's `inject`, and reading an undeclared service off
 * `ctx` yields undefined rather than the service), so this asks the operations layer.
 */
function sessionIdOf(actions) {
  try {
    return actions.initiatorSessionId?.()
  } catch {
    return undefined
  }
}

/**
 * Ensure every profile of every known workspace has a registered flow.
 * @param {object} ctx @param {object} actions @param {object} facts
 * @param {{loginTimeoutMs?: number, commandTimeoutMs?: number}} options
 */
export function syncLoginFlows(ctx, actions, facts, options = {}) {
  if (!ctx.authorization) return { registered: 0 }
  const ws = facts.workspaceRoot
  if (ws) seenWorkspaces.add(ws)
  let registered = 0
  for (const profile of facts.profiles) {
    const key = credentialKey(profile)
    if (ctx.authorization.describe?.(key)) continue
    if (registerFlow(ctx, actions, profile, ws, options)) registered += 1
  }
  return { registered }
}

/** Register one profile's flow; returns the disposer, or undefined on a key conflict. */
export function registerFlow(ctx, actions, profile, workspaceRoot, options = {}) {
  const key = credentialKey(profile)
  if (ctx.authorization.describe?.(key)) return undefined
  try {
    const dispose = ctx.authorization.registerFlow({
      key,
      label: `ShareDev ${profile.enterpriseEA || profile.name}（${profile.domain || '默认域名'}）`,
      methods: [{ id: 'web', label: '浏览器设备码授权' }],
      async run(session) {
        session.notify({
          message: `即将在 ${profile.rootPath} 内发起设备码授权。插件不会代你在授权页做任何操作。`,
        })
        const sessionId = sessionIdOf(actions)
        let tabPromise = null
        const result = await actions.login(profile, {
          timeoutMs: options.loginTimeoutMs,
          signal: session.signal,
          onReady: (info) => {
            session.notify({
              message: `在浏览器打开下方链接并输入设备验证码完成授权。请核对地址栏域名为 ${info.domain || '官方域名'}：不要把链接或验证码转发给他人，也不要在仿冒页面输入账号密码。`,
              url: info.url,
              code: info.code,
            })
            // The link is also handed to the page so the URL never has to be copied.
            // A tab is a convenience, never a precondition: any rejection here leaves the
            // chat link as the working path.
            tabPromise = actions.openAuthTab(sessionId, info, profile).then((opened) => {
              session.notify({
                message: opened?.ok
                  ? '已在右侧 Sidebar 的浏览器 tab 打开授权页。插件只负责打开与关闭，页面上的任何「允许/授权」按钮都由你亲自点击。'
                  : `未在侧边栏自动打开授权页（${opened?.via || 'none'}），请手动打开上方链接。`,
              })
              return opened
            }).catch(() => null)
          },
        })
        // Retire the tab on either outcome: a settled login has consumed the device code,
        // so a page left showing it serves nobody. Awaiting the request is bounded by the
        // channel's own ack budget, and the close is queued whenever an open was enqueued —
        // the page only ever closes a tab it actually opened, so an unconfirmed open is a
        // no-op rather than a leak, and a late confirmation still gets retired.
        if (tabPromise) {
          const tab = await tabPromise
          if (tab?.requestId) actions.closeAuthTab(sessionId, tab.requestId)
        }
        if (!result.ok) {
          throw new Error(`授权未完成（sharedev auth login 退出码 ${result.exitCode}）：${String(result.raw || '').slice(-200)}`)
        }
        await session.commit({
          kind: 'grant',
          payload: {
            profile: profile.name,
            enterpriseEA: profile.enterpriseEA,
            workspaceRoot,
            method: 'sharedev device flow',
            authorizedAt: new Date().toISOString(),
            note: '访问令牌仍由 <EA>/.sharedev/session.json 自行保存，此处只记录授权事实。',
          },
        })
      },
    })
    return dispose
  } catch {
    // A duplicate key or a refused registration is not fatal: the model-driven login
    // path still works through sharedev_profile.login.
    return undefined
  }
}

/** Every workspace whose profile registry exists, for flow discovery. */
export function knownWorkspaces(ctx, actions) {
  const found = new Set(seenWorkspaces)
  try {
    for (const agent of ctx.agents?.list?.() ?? []) {
      const ws = workspaceRootOf(ctx, { agent })
      if (ws) found.add(ws)
    }
  } catch { /* best effort */ }
  found.add(workspaceRootOf(ctx, {}))
  return [...found].filter((ws) => actions.context(ws).profiles.length > 0)
}
