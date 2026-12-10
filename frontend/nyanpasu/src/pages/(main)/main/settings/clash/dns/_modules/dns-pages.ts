import type { DnsDraft, DnsValues } from '@/hooks/use-dns-settings'

/** The subpages that edit the draft, and the `dns` keys each one owns. */
export const DNS_PAGE_KEYS = {
  basic: [
    'enable',
    'enhanced-mode',
    'listen',
    'ipv6',
    'respect-rules',
    'prefer-h3',
  ],
  'fake-ip': [
    'fake-ip-range',
    'fake-ip-range6',
    'fake-ip-filter-mode',
    'fake-ip-filter',
  ],
  upstream: [
    'default-nameserver',
    'nameserver',
    'proxy-server-nameserver',
    'direct-nameserver',
    'direct-nameserver-follow-policy',
    'fallback',
  ],
  policy: ['nameserver-policy', 'fallback-filter'],
  hosts: ['use-hosts', 'use-system-hosts'],
} as const satisfies Record<string, readonly (keyof DnsValues)[]>

export type DnsPage = keyof typeof DNS_PAGE_KEYS

const differs = (a: unknown, b: unknown) =>
  JSON.stringify(a) !== JSON.stringify(b)

/** The subpages whose settings differ between `draft` and `saved`. */
export const dirtyDnsPages = (draft: DnsDraft, saved: DnsDraft): DnsPage[] =>
  (Object.keys(DNS_PAGE_KEYS) as DnsPage[]).filter((page) => {
    const keys: readonly (keyof DnsValues)[] = DNS_PAGE_KEYS[page]

    return (
      keys.some((key) => differs(draft.dns[key], saved.dns[key])) ||
      (page === 'hosts' && differs(draft.hosts, saved.hosts))
    )
  })
