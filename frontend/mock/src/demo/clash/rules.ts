import type {
  ProvidersRulesRes_Serialize,
  ProxyProviderSummary_Serialize,
  RuleProviderContentPage_Serialize,
} from '@nyanpasu/rpc/types'
import type { MockHandlers } from '../../backend'
import type { DemoWorld } from '../world'
import { RULE_PROVIDERS, RULES } from './catalog'
import { currentProfile } from './state'

const GIB = 1024 ** 3

export const ruleHandlers: MockHandlers<DemoWorld> = {
  clashApiGetRules: ({ world }) => ({
    rules: world.clash.core.run === 'running' ? [...RULES] : [],
  }),
  clashApiGetProvidersRules: ({ world }): ProvidersRulesRes_Serialize => ({
    providers: Object.fromEntries(
      world.clash.core.run === 'running'
        ? RULE_PROVIDERS.map(({ name, behavior, ruleCount }) => [
            name,
            {
              name,
              behavior,
              format: 'YamlRule',
              ruleCount,
              type: 'Rule',
              updatedAt: new Date(
                world.clash.providerUpdatedAt[name],
              ).toISOString(),
              vehicleType: 'HTTP',
            },
          ])
        : [],
    ),
  }),
  clashApiGetRuleProviderContent: (
    _context,
    query,
  ): RuleProviderContentPage_Serialize => {
    const provider = RULE_PROVIDERS.find((p) => p.name === query.name)
    const offset = Math.max(0, query.offset ?? 0)
    const limit = Math.max(1, Math.min(500, query.limit ?? 100))
    if (!provider) {
      return {
        status: 'not_found',
        source: 'file',
        behavior: 'domain',
        format: 'YamlRule',
        totalRules: 0,
        matchedRules: 0,
        offset,
        limit,
        entries: [],
      }
    }
    const sample = RULES.map((r, i) => ({
      index: i + 1,
      ruleType: r.type,
      payload: r.payload || '*',
      truncated: false,
    }))
    const needle = (query.search ?? '').toLowerCase()
    const matched = needle
      ? sample.filter(
          (e) =>
            e.payload.toLowerCase().includes(needle) ||
            (e.ruleType?.toLowerCase().includes(needle) ?? false),
        )
      : sample
    return {
      status: 'ready',
      source: 'file',
      behavior: provider.behavior,
      format: 'YamlRule',
      totalRules: sample.length,
      matchedRules: matched.length,
      offset,
      limit,
      entries: matched.slice(offset, offset + limit),
    }
  },
  clashApiUpdateProvidersRules: ({ world, now }, name) => {
    world.clash.providerUpdatedAt[name] = now()
    return null
  },
  clashApiGetProvidersProxies: ({ world }) => {
    const profile = currentProfile(world.clash)
    const providers: Record<string, ProxyProviderSummary_Serialize> = {}
    // The remote subscription is the provider of its own nodes.
    if (
      profile?.spec.source === 'remote' &&
      world.clash.core.run === 'running'
    ) {
      const { quota } = profile.spec
      providers[profile.spec.name] = {
        name: profile.spec.name,
        type: 'Proxy',
        vehicleType: 'HTTP',
        updatedAt: new Date((profile.updatedAt ?? 0) * 1000).toISOString(),
        subscriptionInfo: quota
          ? {
              Upload: Math.round(quota.upload),
              Download: Math.round(quota.download),
              Total: Math.round(quota.total ?? 500 * GIB),
              Expire: quota.expire,
            }
          : null,
        proxyCount: profile.spec.nodes.length,
      }
    }
    return providers
  },
  updateProxyProvider: ({ world, events, now }) => {
    const profile = currentProfile(world.clash)
    if (profile?.spec.source === 'remote') {
      profile.updatedAt = Math.floor(now() / 1000)
    }
    events.stateChangedEvent.emit({ kind: 'proxies' })
    return null
  },
  clashApiHealthcheckProxyProvider: () => null,
  clashApiQueryDns: (_context, name, recordType) => ({
    Status: 0,
    Question: [
      { Name: `${name}.`, Qtype: recordType === 'AAAA' ? 28 : 1, Qclass: 1 },
    ],
    TC: false,
    RD: true,
    RA: true,
    AD: false,
    CD: false,
    Answer: [
      {
        name: `${name}.`,
        TTL: 300,
        data: recordType === 'AAAA' ? '2001:db8::42' : '198.51.100.42',
        type: recordType === 'AAAA' ? 28 : 1,
      },
    ],
    Authority: null,
    Additional: null,
  }),
}
