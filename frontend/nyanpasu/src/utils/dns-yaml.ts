import { parse, stringify } from 'yaml'
import type { DnsDraft, DnsValues, Hosts } from '@/hooks/use-dns-settings'
import { m } from '@/paraglide/messages'

type Mapping = Record<string, unknown>

const isMapping = (value: unknown): value is Mapping =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const shapeOf = (value: unknown) =>
  Array.isArray(value) ? 'list' : value === null ? 'null' : typeof value

/** The draft as one YAML document, with `extra` keys inside `dns`. */
export const dnsDraftToYaml = ({ dns, hosts }: DnsDraft) => {
  const { extra, ...typed } = dns

  return stringify({ dns: { ...typed, ...extra }, hosts })
}

/**
 * Reads a YAML document back into the draft. Typed keys must keep the shape
 * they have; a key left out keeps its current value. Other `dns` keys become
 * `extra`.
 */
export const dnsDraftFromYaml = (text: string, current: DnsDraft): DnsDraft => {
  const document: unknown = parse(text) ?? {}

  if (!isMapping(document)) {
    throw new Error(m.settings_clash_dns_yaml_not_mapping({ key: 'root' }))
  }

  const dns = document.dns ?? {}
  const hosts = document.hosts ?? {}

  if (!isMapping(dns)) {
    throw new Error(m.settings_clash_dns_yaml_not_mapping({ key: 'dns' }))
  }

  if (!isMapping(hosts)) {
    throw new Error(m.settings_clash_dns_yaml_not_mapping({ key: 'hosts' }))
  }

  const next: Mapping = { ...current.dns, extra: {} }
  const extra: Mapping = {}

  for (const [key, value] of Object.entries(dns)) {
    if (key === 'extra' || !(key in current.dns)) {
      extra[key] = value
      continue
    }

    const expected = current.dns[key as keyof DnsValues]

    // `listen` and the fake-IP ranges may be unset.
    const nullable = expected === null || value === null

    if (!nullable && shapeOf(value) !== shapeOf(expected)) {
      throw new Error(
        m.settings_clash_dns_yaml_wrong_shape({
          key,
          shape: shapeOf(expected),
        }),
      )
    }

    next[key] = value
  }

  next.extra = extra

  return { dns: next as DnsValues, hosts: hosts as Hosts }
}
