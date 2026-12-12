import type {
  ProvidersRulesRes_Serialize,
  ProxyProviderSummary_Serialize,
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
}
