type Json = Record<string, unknown>

const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Fields that a patch replaces whole instead of merging into. */
const REPLACED = new Set([
  'ipv6',
  'unified-delay',
  'tcp-concurrent',
  'auto-route',
  'dns',
  'hosts',
  'nameserver-policy',
  'extra',
  'network_automation',
  'network_statistic_widget',
  'network_statistic_widget_logo',
])

/** Fields a patch clears when it sends `null`; any other `null` changes nothing. */
const CLEARABLE = new Set([
  'theme_color',
  'release_channel',
  'nightly_exit_channel',
  'pac_url',
  'socks_port',
  'http_port',
  'redir_port',
  'tproxy_port',
])

/**
 * Applies a settings patch: an omitted field stays, `null` is a no-op except
 * for a clearable field, and a nested patch changes only the fields it names.
 */
export function applyPatch<T extends object>(target: T, patch: object): T {
  const record = target as Json
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    if (value === null) {
      if (CLEARABLE.has(key)) record[key] = null
      continue
    }
    const current = record[key]
    record[key] =
      isRecord(value) && isRecord(current) && !REPLACED.has(key)
        ? applyPatch(current, value)
        : value
  }
  return target
}
