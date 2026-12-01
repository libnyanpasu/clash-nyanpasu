import { expect, test, vi } from 'vitest'
import { createDomainRouteScript } from '../src/pages/(main)/main/profiles/_modules/domain-route-script'
import {
  applyDomainRoute,
  domainRouteAlias,
} from '../src/pages/(main)/main/profiles/_modules/domain-route-template.js'

const entry = { name: 'Entry', type: 'socks5' }
const exit = { name: 'Exit', type: 'http' }
const host = 'exact.example'
const guard = `DOMAIN,${host},REJECT`
const defaultRule = 'MATCH,Entry'
const selection = `AND,((NETWORK,TCP),(DOMAIN,${host})),${domainRouteAlias}`

function route(config: Record<string, unknown>) {
  return applyDomainRoute(config, entry.name, exit.name, [host])
}

test('keeps preceding policies and reads both nodes from the refreshed profile', () => {
  const preceding = ['DOMAIN,direct.example,DIRECT', 'RULE-SET,blocked,REJECT']
  const config = {
    rules: [...preceding, defaultRule],
    proxies: [entry, { ...exit, password: 'synthetic-only' }],
    'proxy-groups': [
      {
        name: 'Fixed',
        type: 'select',
        proxies: ['Entry'],
        'include-all': false,
      },
    ],
  }
  const before = structuredClone(config)
  const routed = route(config)
  expect(routed.rules).toEqual([...preceding, selection, guard, defaultRule])
  expect(routed.proxies).toEqual([
    ...config.proxies,
    {
      ...config.proxies[1],
      name: domainRouteAlias,
      'dialer-proxy': entry.name,
      udp: false,
    },
  ])
  expect(config).toEqual(before)
  expect(routed['proxy-groups']).toEqual(config['proxy-groups'])
  expect(
    route({ ...config, proxies: [entry, { ...exit, port: 9100 }] }).proxies.at(
      -1,
    ).port,
  ).toBe(9100)
})

test.each([
  { proxies: [entry] },
  { proxies: [entry, exit, exit] },
  { proxies: [{ ...entry, type: 'direct' }, exit] },
  { proxies: [entry, { ...exit, type: 'reject' }] },
  { proxies: [entry, { ...exit, 'dialer-proxy': 'Nested' }] },
  { proxies: [{ ...entry, DIALER_PROXY: 'Nested' }, exit] },
  { proxies: [{ ...entry, 'connect-via': 'Nested' }, exit] },
  { proxies: [entry, exit, { Name: domainRouteAlias }] },
  { proxies: [entry, exit, { name: domainRouteAlias }] },
  { 'proxy-groups': [{ name: exit.name }] },
  { 'proxy-groups': [{ name: domainRouteAlias }] },
  { 'proxy-groups': [{ name: 'Dynamic', INCLUDE_all: 'true' }] },
  { 'proxy-groups': [{ name: 'Dynamic', 'include-all-proxies': 1 }] },
  { 'proxy-groups': [{ name: 'Global', proxies: ['GLOBAL'] }] },
  { 'proxy-groups': [{ name: 'Default', use: ['default'] }] },
  { 'proxy-groups': [null] },
])(
  'rejects selected fallback hosts when proxy resolution is unsafe (%#)',
  (change) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const config = { proxies: [entry, exit], rules: [defaultRule], ...change }
      const routed = route(config)
      expect(routed.rules).toEqual([guard, defaultRule])
      expect(routed.proxies).toEqual(config.proxies)
      expect(warn).toHaveBeenCalledTimes(1)
    } finally {
      warn.mockRestore()
    }
  },
)

test.each([
  ['MATCH,DIRECT'],
  ['MATCH,REJECT'],
  ['MATCH,Another'],
  [' MATCH,Entry,extra '],
  ['MATCH,Entry,\tno-resolve'],
  ['MATCH,Entry', 'DOMAIN,later.example,DIRECT'],
  ['FINAL,Entry'],
  [],
])(
  'places a rejection before a changed or implicit default (%#)',
  (...rules) => {
    const before = 'DOMAIN,except.example,DIRECT'
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      expect(
        route({ proxies: [entry, exit], rules: [before, ...rules] }).rules,
      ).toEqual([before, guard, ...rules])
    } finally {
      warn.mockRestore()
    }
  },
)

test.each(['mAtCh,Entry', 'match, Entry, no-resolve'])(
  'honors a supported fallback spelling %s',
  (rule) => {
    expect(route({ proxies: [entry, exit], rules: [rule] }).rules).toEqual([
      selection,
      guard,
      rule,
    ])
  },
)

test.each(['\tEntry', 'Entry\u00a0'])(
  'rejects selected domains when the fallback changes to a distinct whitespace-bearing name (%#)',
  (name) => {
    const rule = `MATCH,${name}`
    const proxies = [entry, exit, { ...entry, name }]
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const routed = route({ proxies, rules: [rule] })
      expect(routed.rules).toEqual([guard, rule])
      expect(routed.proxies).toEqual(proxies)
    } finally {
      warn.mockRestore()
    }
  },
)

test('distinguishes GLOBAL in rule payloads and table names from outbound targets', () => {
  const rules = [
    'DOMAIN,GLOBAL,DIRECT',
    'DOMAIN,chosen.example,\tGLOBAL',
    'AND,((DOMAIN,GLOBAL),(NETWORK,TCP)),REJECT',
    'DOMAIN-REGEX,^first,GLOBAL,last$,DIRECT',
    'SUB-RULE,(DOMAIN,local.example),GLOBAL',
    defaultRule,
  ]
  const config = {
    proxies: [entry, exit, { ...entry, name: '\tGLOBAL' }],
    rules,
    'sub-rules': { GLOBAL: ['MATCH,DIRECT'] },
  }
  expect(route(config).rules).toEqual([
    ...rules.slice(0, -1),
    selection,
    guard,
    defaultRule,
  ])
})

test.each([
  'DOMAIN,chosen.example,GLOBAL,no-resolve',
  'and,((DOMAIN,chosen.example),(NETWORK,TCP)),GLOBAL',
  'DOMAIN-REGEX,^first,second$,GLOBAL',
  'SUB-RULE,(DOMAIN,chosen.example),Nested',
])('avoids expanding a referenced GLOBAL selector for %s', (priority) => {
  const config = {
    proxies: [entry, exit],
    rules: [priority, defaultRule],
    'sub-rules': priority.startsWith('SUB-RULE')
      ? { Nested: ['MATCH,GLOBAL'] }
      : {},
  }
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    expect(route(config).rules).toEqual([priority, guard, defaultRule])
  } finally {
    warn.mockRestore()
  }
})

test.each([
  '',
  '.',
  'one',
  '*.example.com',
  'name_.example',
  '192.0.2.1',
  '0x7f.0x1',
  'bad.example,REJECT',
  'two..example',
  'nonascii.K',
  'https://one.example',
  'a.example\nA.EXAMPLE.',
])('rejects invalid or duplicate domain input %s', (input) => {
  expect(createDomainRouteScript('Entry', 'Exit', input)).toEqual({
    error: 'domains',
  })
})

test.each([
  'DIRECT',
  'REJECT',
  'REJECT-DROP',
  'COMPATIBLE',
  'PASS',
  'PASS-RULE',
  'GLOBAL',
  domainRouteAlias,
  ' entry',
  'two,names',
  'x\nMATCH',
  'x\u202Ey',
  'Exit',
])('rejects a reserved, ambiguous or duplicate node %s', (name) => {
  expect(createDomainRouteScript(name, 'Exit', host)).toEqual({
    error: 'nodes',
  })
})

test.each([
  ['Entry (Tokyo)', 'Exit (ISP), LLC'],
  ['direct', 'REJECT-Lab'],
  ['DNS', 'global'],
])('allows distinct literal proxy names %s and %s', (first, last) => {
  expect(createDomainRouteScript(first, last, host)).toHaveProperty('source')
  const rule = `MATCH,${first}`
  const config = {
    proxies: [
      { ...entry, name: first },
      { ...exit, name: last },
    ],
    rules: [rule],
  }
  const routed = applyDomainRoute(config, first, last, [host])
  expect(routed.rules).toEqual([selection, guard, rule])
  expect(routed.proxies.at(-1)['dialer-proxy']).toBe(first)
})

test.each(['https://profile.test/feed', 'SoCkS5://proxy.test:1080'])(
  'refuses a pasted connection or subscription URI in either node field (%#)',
  (uri) => {
    expect(createDomainRouteScript(uri, 'Exit', host)).toEqual({
      error: 'nodes',
    })
    expect(createDomainRouteScript('Entry', uri, host)).toEqual({
      error: 'nodes',
    })
  },
)

test('executes the saved script with names encoded as data and no profile contents', async () => {
  const name = 'Entry "quoted" `literal`'
  const result = createDomainRouteScript(
    name,
    exit.name,
    ' EXACT.example. \r\n\r\nNext.Example',
  )
  if (!('source' in result)) throw new Error('Expected a JavaScript profile')
  const script = await import(
    /* @vite-ignore */ `data:text/javascript,${encodeURIComponent(result.source)}`
  )
  const config = {
    proxies: [
      { ...entry, name },
      { ...exit, password: 'synthetic-only' },
    ],
    rules: [`MATCH,${name}`],
  }
  expect(result.source).not.toContain('synthetic-only')
  expect(script.default(config).rules).toEqual([
    selection,
    guard,
    selection.replace(host, 'next.example'),
    guard.replace(host, 'next.example'),
    ...config.rules,
  ])
})
