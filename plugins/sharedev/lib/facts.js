/**
 * Workspace facts: which workspace a call belongs to and what its registry says.
 *
 * The workspace is resolved from the exact session carrying the call — `workingDirectory`
 * owns the effective directory per Session — and degrades to the process cwd only when
 * no session is attached (a command plane call always has one).
 *
 * @module dsh-sharedev/facts
 */

import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { storePaths } from './store.js'

/** @param {object} ctx @param {object} actions @param {{agent?: object, session?: object}} carrier */
export function workspaceFacts(ctx, actions, carrier) {
  const workspaceRoot = workspaceRootOf(ctx, carrier)
  const { profiles, activeProfile, error } = actions.context(workspaceRoot)
  return {
    workspaceRoot,
    profiles,
    activeProfile,
    registryError: error,
    profile: profiles.find((entry) => entry.name === activeProfile) || null,
  }
}

/** @param {object} ctx @param {{agent?: object, session?: object}} carrier @returns {string} */
export function workspaceRootOf(ctx, carrier) {
  const session = carrier?.agent?.session ?? carrier?.session
  try {
    const value = session ? ctx.workingDirectory?.get(session) : undefined
    if (typeof value === 'string' && value) return path.resolve(value)
  } catch { /* service absent */ }
  const direct = carrier?.agent?.workingDirectory ?? carrier?.workingDirectory
  if (typeof direct === 'string' && direct) return path.resolve(direct)
  return path.resolve(process.cwd())
}

/** Skill directories under the store's kit region for one spec dir. */
export function kitSkillCount(storeRoot, specDir) {
  try {
    return readdirSync(storePaths(storeRoot).kitSkills(specDir)).length
  } catch {
    return 0
  }
}

/** Whether a path exists at all (file, link or directory). */
export const pathExists = existsSync
