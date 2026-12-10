/**
 * Tool-output sanitizer: everything a tool returns crosses the Remote boundary, and the
 * gateway only carries lossless JSON (`isRemoteJsonValue`): nested `undefined`, NaN/±Infinity,
 * -0, non-plain objects (Error, Map, Date, class instances), symbol keys, sparse arrays and
 * cycles are all rejected — the whole tool result dies with "value is not lossless JSON"
 * while the action's real effects already happened, so the model sees an error instead of a
 * result and has to reconstruct the state from the filesystem.
 *
 * Rather than chase every `x: maybeUndefined` field across actions (each new action reintroduces
 * the bug), the boundary sanitizes once: strip `undefined` values, coerce the few exotics that
 * carry readable state (Error, Date, Map, Set) into plain shapes, and keep everything else
 * untouched. Plain data — the overwhelmingly common case — passes through by reference-free
 * rebuild only where needed.
 *
 * @module dsh-sharedev/json-safe
 */

const MAX_DEPTH = 12

/**
 * Make a value safe for the Remote boundary. Never throws; unknown exotics degrade to
 * strings instead of failing the whole tool result.
 * @param {unknown} value
 * @returns {unknown} a losslessly JSON-serializable value
 */
export function jsonSafe(value, depth = 0, ancestors = new Set()) {
  if (value === null) return null
  const type = typeof value
  if (type === 'string' || type === 'boolean') return value
  if (type === 'number') {
    if (Number.isNaN(value) || !Number.isFinite(value)) return String(value)
    return Object.is(value, -0) ? 0 : value
  }
  if (type === 'bigint') return `${value}n`
  if (type === 'undefined') return null
  if (type !== 'object') return String(value) // function, symbol: degrade, never fail
  if (depth >= MAX_DEPTH || ancestors.has(value)) return '[Circular]'

  if (value instanceof Error) {
    return { name: value.name, message: String(value.message || value) }
  }
  if (value instanceof Date) return value.toISOString()
  if (value instanceof Map) return jsonSafe([...value.entries()], depth, ancestors)
  if (value instanceof Set) return jsonSafe([...value.values()], depth, ancestors)

  ancestors.add(value)
  try {
    if (Array.isArray(value)) {
      // Dense rebuild: holes and trailing `undefined` entries become null, not losses.
      const out = []
      for (let index = 0; index < value.length; index++) {
        out.push(hasOwn(value, index) ? jsonSafe(value[index], depth + 1, ancestors) : null)
      }
      return out
    }
    const out = {}
    // Own enumerable string keys only — what JSON.stringify would have kept, minus the
    // values it would have dropped silently and the keys that would have failed the check.
    for (const key of Object.keys(value)) {
      const entry = value[key]
      if (entry === undefined) continue // drop: JSON transport would omit it anyway
      out[key] = jsonSafe(entry, depth + 1, ancestors)
    }
    return out
  } finally {
    ancestors.delete(value)
  }
}

function hasOwn(target, key) {
  return Object.prototype.hasOwnProperty.call(target, key)
}
