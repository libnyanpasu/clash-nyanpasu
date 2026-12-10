import { expect, test } from 'vitest'
import { m } from '@/paraglide/messages'
import type { DnsDraft } from '../src/hooks/use-dns-settings'
import { dirtyDnsPages } from '../src/pages/(main)/main/settings/clash/dns/_modules/dns-pages'
import { dnsDraftFromYaml, dnsDraftToYaml } from '../src/utils/dns-yaml'

const SAVED: DnsDraft = {
  dns: {
    enable: true,
    listen: null,
    ipv6: false,
    'enhanced-mode': 'fake-ip',
    'fake-ip-range': '198.18.0.1/16',
    'fake-ip-range6': null,
    'fake-ip-filter-mode': 'blacklist',
    'fake-ip-filter': ['+.lan'],
    'use-hosts': false,
    'use-system-hosts': false,
    'respect-rules': false,
    'prefer-h3': false,
    'default-nameserver': ['tls://223.5.5.5'],
    nameserver: ['https://doh.pub/dns-query'],
    fallback: [],
    'proxy-server-nameserver': [],
    'direct-nameserver': [],
    'direct-nameserver-follow-policy': false,
    'nameserver-policy': {},
    'fallback-filter': {
      geoip: true,
      'geoip-code': 'CN',
      ipcidr: [],
      domain: [],
      geosite: [],
    },
    extra: {},
  },
  hosts: {},
}

test('a YAML edit fills the draft, keys without a field included', () => {
  const next = dnsDraftFromYaml(
    'dns:\n  enable: false\n  cache-algorithm: arc\nhosts:\n  router.lan: 192.168.1.1\n',
    SAVED,
  )

  expect(next).toEqual({
    dns: { ...SAVED.dns, enable: false, extra: { 'cache-algorithm': 'arc' } },
    hosts: { 'router.lan': '192.168.1.1' },
  })
})

test('the draft survives a round trip through YAML', () => {
  const draft: DnsDraft = {
    dns: { ...SAVED.dns, extra: { 'cache-algorithm': 'arc' } },
    hosts: { 'router.lan': '192.168.1.1' },
  }

  expect(dnsDraftFromYaml(dnsDraftToYaml(draft), SAVED)).toEqual(draft)
})

test('a YAML value of the wrong shape is refused', () => {
  expect(() =>
    dnsDraftFromYaml('dns:\n  nameserver: 1.1.1.1\n', SAVED),
  ).toThrow(
    m.settings_clash_dns_yaml_wrong_shape({ key: 'nameserver', shape: 'list' }),
  )
})

test('a YAML document that is not a mapping is refused', () => {
  expect(() => dnsDraftFromYaml('dns: 1\n', SAVED)).toThrow(
    m.settings_clash_dns_yaml_not_mapping({ key: 'dns' }),
  )
})

test('finds the pages whose settings differ from the saved ones', () => {
  expect(dirtyDnsPages(SAVED, SAVED)).toEqual([])

  expect(
    dirtyDnsPages(
      {
        dns: { ...SAVED.dns, nameserver: [], ipv6: true },
        hosts: { 'router.lan': '192.168.1.1' },
      },
      SAVED,
    ),
  ).toEqual(['basic', 'upstream', 'hosts'])
})
