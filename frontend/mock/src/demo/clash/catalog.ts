import type { ClashRule, ProfileId } from '@nyanpasu/rpc/types'

/** A proxy node in a profile. */
export interface NodeSpec {
  name: string
  type: string
  udp: boolean
}

/** A proxy group in a profile: `all` names nodes, groups or `DIRECT`. */
export interface GroupSpec {
  name: string
  type: 'Selector' | 'URLTest' | 'Fallback'
  all: string[]
  now: string
}

export interface SubscriptionQuota {
  upload: number
  download: number
  total: number
  /** Unix seconds. */
  expire: number
}

export interface ProfileSpec {
  uid: ProfileId
  name: string
  /** A remote subscription, or a file the user keeps. */
  source: 'remote' | 'local'
  quota?: SubscriptionQuota
  /** Minutes between automatic updates. */
  updateInterval?: number
  nodes: NodeSpec[]
  groups: GroupSpec[]
}

const GIB = 1024 ** 3

const node = (name: string, type: string, udp = true): NodeSpec => ({
  name,
  type,
  udp,
})

const AURORA_NODES = [
  node('Tokyo 01', 'Shadowsocks'),
  node('Tokyo 02', 'Vmess'),
  node('Tokyo 03', 'Trojan', false),
  node('Osaka 01', 'Vless'),
  node('Osaka 02', 'Hysteria2'),
  node('Hong Kong 01', 'Shadowsocks'),
  node('Hong Kong 02', 'Trojan', false),
  node('Hong Kong 03', 'Vmess'),
  node('Hong Kong 04', 'Hysteria2'),
  node('Singapore 01', 'Vless'),
  node('Singapore 02', 'Shadowsocks'),
  node('Singapore 03', 'Tuic'),
  node('Seoul 01', 'Trojan', false),
  node('Seoul 02', 'Vmess'),
  node('Taipei 01', 'Shadowsocks'),
  node('Taipei 02', 'Hysteria2'),
  node('Los Angeles 01', 'Vless'),
  node('Los Angeles 02', 'Trojan', false),
  node('Los Angeles 03', 'Shadowsocks'),
  node('San Jose 01', 'Vmess'),
  node('San Jose 02', 'Tuic'),
  node('Seattle 01', 'Vless'),
  node('New York 01', 'Shadowsocks'),
  node('New York 02', 'Trojan', false),
  node('Frankfurt 01', 'Vmess'),
  node('Frankfurt 02', 'Hysteria2'),
  node('London 01', 'Vless'),
  node('London 02', 'Shadowsocks'),
  node('Amsterdam 01', 'Trojan', false),
  node('Sydney 01', 'WireGuard'),
]

const names = (nodes: NodeSpec[], prefixes: string[]) =>
  nodes
    .filter(({ name }) => prefixes.some((prefix) => name.startsWith(prefix)))
    .map(({ name }) => name)

const asia = names(AURORA_NODES, [
  'Tokyo',
  'Osaka',
  'Hong Kong',
  'Singapore',
  'Seoul',
  'Taipei',
])
const west = names(AURORA_NODES, [
  'Los Angeles',
  'San Jose',
  'Seattle',
  'New York',
  'Frankfurt',
  'London',
  'Amsterdam',
])

const aurora: ProfileSpec = {
  uid: 'demo-aurora',
  name: 'Aurora Cloud',
  source: 'remote',
  quota: {
    upload: 18.4 * GIB,
    download: 162.7 * GIB,
    total: 500 * GIB,
    expire: Math.floor(Date.UTC(2027, 0, 8) / 1000),
  },
  updateInterval: 1440,
  nodes: AURORA_NODES,
  groups: [
    {
      name: 'Proxy',
      type: 'Selector',
      all: [
        'Auto',
        'Fallback',
        'Streaming',
        ...AURORA_NODES.map((n) => n.name),
        'DIRECT',
      ],
      now: 'Auto',
    },
    { name: 'Auto', type: 'URLTest', all: asia, now: asia[0] },
    {
      name: 'Fallback',
      type: 'Fallback',
      all: [
        'Tokyo 01',
        'Singapore 01',
        'Hong Kong 01',
        'Los Angeles 01',
        'Frankfurt 01',
      ],
      now: 'Tokyo 01',
    },
    {
      name: 'Streaming',
      type: 'Selector',
      all: [
        ...west.slice(0, 6),
        'Singapore 01',
        'Singapore 02',
        'Taipei 01',
        'Proxy',
      ],
      now: 'Singapore 01',
    },
  ],
}

const HOME_NODES = [
  node('Home Gateway', 'Trojan', false),
  node('Office Relay', 'Shadowsocks'),
  node('Lab Tunnel 01', 'WireGuard'),
  node('Lab Tunnel 02', 'WireGuard'),
  node('VPS Frankfurt', 'Vless'),
  node('VPS Singapore', 'Vless'),
]

const home: ProfileSpec = {
  uid: 'demo-home',
  name: 'Home Lab',
  source: 'local',
  nodes: HOME_NODES,
  groups: [
    {
      name: 'Proxy',
      type: 'Selector',
      all: ['Auto', ...HOME_NODES.map((n) => n.name), 'DIRECT'],
      now: 'Auto',
    },
    {
      name: 'Auto',
      type: 'URLTest',
      all: HOME_NODES.map((n) => n.name),
      now: 'Home Gateway',
    },
  ],
}

const BACKUP_NODES = [
  node('Relay A1', 'Shadowsocks'),
  node('Relay A2', 'Shadowsocks'),
  node('Relay B1', 'Vmess'),
  node('Relay B2', 'Trojan', false),
  node('Relay C1', 'Vless'),
  node('Relay C2', 'Hysteria2'),
]

const backup: ProfileSpec = {
  uid: 'demo-backup',
  name: 'Backup Gateway',
  source: 'remote',
  quota: {
    upload: 2.1 * GIB,
    download: 41.3 * GIB,
    total: 100 * GIB,
    expire: Math.floor(Date.UTC(2027, 2, 1) / 1000),
  },
  updateInterval: 720,
  nodes: BACKUP_NODES,
  groups: [
    {
      name: 'Proxy',
      type: 'Selector',
      all: ['Auto', ...BACKUP_NODES.map((n) => n.name), 'DIRECT'],
      now: 'Auto',
    },
    {
      name: 'Auto',
      type: 'URLTest',
      all: BACKUP_NODES.map((n) => n.name),
      now: 'Relay A1',
    },
  ],
}

export const PROFILE_SPECS: readonly ProfileSpec[] = [aurora, home, backup]

export const RULE_PROVIDERS = [
  { name: 'ads', behavior: 'domain', ruleCount: 12840 },
  { name: 'streaming', behavior: 'classical', ruleCount: 436 },
  { name: 'direct-cn', behavior: 'domain', ruleCount: 58210 },
  { name: 'lan', behavior: 'ipcidr', ruleCount: 18 },
] as const

const rule = (type: string, payload: string, proxy: string): ClashRule => ({
  type,
  payload,
  proxy,
})

export const RULES: readonly ClashRule[] = [
  rule('RuleSet', 'ads', 'REJECT'),
  rule('Domain', 'tracker.example.com', 'REJECT'),
  rule('DomainSuffix', 'ads.example.net', 'REJECT'),
  rule('RuleSet', 'lan', 'DIRECT'),
  rule('IPCIDR', '10.0.0.0/8', 'DIRECT'),
  rule('IPCIDR', '192.168.0.0/16', 'DIRECT'),
  rule('IPCIDR', '127.0.0.0/8', 'DIRECT'),
  rule('DomainSuffix', 'local', 'DIRECT'),
  rule('DomainSuffix', 'example.cn', 'DIRECT'),
  rule('DomainKeyword', 'intranet', 'DIRECT'),
  rule('ProcessName', 'ssh', 'Proxy'),
  rule('ProcessName', 'git', 'Proxy'),
  rule('ProcessName', 'Telegram', 'Proxy'),
  rule('RuleSet', 'streaming', 'Streaming'),
  rule('DomainSuffix', 'video.example.org', 'Streaming'),
  rule('DomainSuffix', 'stream.example.com', 'Streaming'),
  rule('DomainSuffix', 'example.dev', 'Proxy'),
  rule('DomainSuffix', 'chat.example.org', 'Proxy'),
  rule('DomainKeyword', 'example', 'Proxy'),
  rule('DomainSuffix', 'cdn.example.net', 'Proxy'),
  rule('DomainSuffix', 'news.example.co.uk', 'Proxy'),
  rule('DomainSuffix', 'press.example.de', 'Proxy'),
  rule('DomainSuffix', 'portal.example.kr', 'Auto'),
  rule('RuleSet', 'direct-cn', 'DIRECT'),
  rule('GeoSite', 'cn', 'DIRECT'),
  rule('GeoIP', 'CN', 'DIRECT'),
  rule('GeoIP', 'LAN', 'DIRECT'),
  rule('DstPort', '22', 'Proxy'),
  rule('SrcIPCIDR', '192.168.1.50/32', 'DIRECT'),
  rule('Match', '', 'Proxy'),
]

/** Log lines a running core writes, as `[level, payload]`. */
export const LOG_LINES: ReadonlyArray<readonly [string, string]> = [
  [
    'info',
    '[TCP] 192.168.1.20:52144 --> api.example.com:443 match DomainSuffix(example.com) using Proxy[Tokyo 01]',
  ],
  [
    'info',
    '[TCP] 192.168.1.20:52145 --> cdn.example.net:443 match DomainSuffix(cdn.example.net) using Proxy[Auto]',
  ],
  [
    'info',
    '[TCP] 192.168.1.35:60312 --> video.example.org:443 match RuleSet(streaming) using Streaming[Singapore 01]',
  ],
  [
    'info',
    '[UDP] 192.168.1.20:41820 --> chat.example.org:3478 match DomainSuffix(chat.example.org) using Proxy[Auto]',
  ],
  [
    'info',
    '[TCP] 192.168.1.20:52201 --> search.example.cn:443 match GeoSite(cn) using DIRECT',
  ],
  [
    'info',
    '[TCP] 192.168.1.35:60340 --> static.example.com:443 match Match using Proxy[Hong Kong 01]',
  ],
  ['debug', 'Update proxy delay: Tokyo 01 = 42ms'],
  ['debug', 'Update proxy delay: Singapore 02 = 96ms'],
  ['warning', '[TCP] dial Proxy[Osaka 02] error: connect failed: i/o timeout'],
  ['warning', 'Provider ads update skipped: not modified'],
  [
    'error',
    '[TCP] dial Proxy[Seoul 01] 192.168.1.20:52390 --> docs.example.dev:443 error: context deadline exceeded',
  ],
  ['info', 'Start initial compatible provider Proxy'],
  ['info', 'DNS cache hit: api.example.com'],
]
