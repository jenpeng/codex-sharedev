/**
 * One directory-link implementation for the whole plugin.
 *
 * Why this exists: the plugin's single-source model is built on DIRECTORY LINKS (the kit
 * skills aggregate, `<spec-dir>/skills`, the docs link, the per-tenant dev-metadata key
 * dir). On POSIX `symlinkSync(target, path, 'dir')` is free and needs no privilege. On
 * Windows the same call creates a *privileged* symbolic link: without Developer Mode or
 * elevation it fails with `EPERM`, so every link step of `/sd sync`, `/sd link` and `adopt`
 * died there. Windows also supports reparse-point junctions for directories, which need no
 * special privilege when the target is absolute — and every link this plugin makes IS
 * absolute (`path.resolve`). So the correct order on Windows is: junction first, symbolic
 * dir link as the fallback (still right for a dev-mode box, where it tracks the POSIX
 * behaviour), then report the real error with its code instead of throwing.
 *
 * `platform` and `fs` are injectable so the Windows branch is testable on any host — the
 * suite otherwise passes on POSIX shapes only and would keep claiming coverage it does not
 * have.
 *
 * @module dsh-sharedev/fslink
 */

import { symlinkSync as fsSymlink } from 'node:fs'

/**
 * Create a directory link at `link`, pointing at the absolute `target`.
 *
 * @param {string} target absolute directory path
 * @param {string} link absolute link path (must not exist; callers clear it first)
 * @param {{platform?: string, symlink?: (target: string, path: string, kind: string) => void}} [options]
 * @returns {{ok: true, kind: 'junction'|'dir'} | {ok: false, error: string, code?: string, kinds: string[], hint?: string}}
 */
export function createDirLink(target, link, options = {}) {
  const platform = options.platform ?? process.platform
  const symlink = options.symlink ?? fsSymlink
  // Junction first on Windows: no privilege needed. 'dir' stays the POSIX answer.
  const kinds = platform === 'win32' ? ['junction', 'dir'] : ['dir']
  let last = null
  for (const kind of kinds) {
    try {
      symlink(target, link, kind)
      return { ok: true, kind }
    } catch (error) {
      last = { error: String(error?.message || error), code: error?.code }
    }
  }
  return {
    ok: false,
    ...last,
    kinds,
    ...(platform === 'win32'
      ? { hint: 'Windows 建目录链接失败：junction 与符号链接均未成功。开启「开发者模式」或以管理员运行后重试。' }
      : {}),
  }
}
