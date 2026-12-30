import { RpcFailure } from '@nyanpasu/rpc'
import type {
  Proxies_Serialize,
  Proxy_Serialize,
  ProxyGroup_Serialize,
  ProxyNodeInspection_Serialize,
} from '@nyanpasu/rpc/types'
import type { MockContext, MockHandlers } from '../../backend'
import type { DemoWorld } from '../world'
import { committed } from './outcome'
import { currentProfile, type ClashState, type GroupState } from './state'

const GLOBAL = 'GLOBAL'
const BUILT_IN = ['DIRECT', 'REJECT']

const lastDelay = (state: ClashState, name: string) =>
  state.delays[name]?.at(-1)?.delay ?? 0

/** A URLTest group follows its fastest member, a Fallback its first alive one. */
function refreshAutomatic(state: ClashState, group: GroupState) {
  if (group.type === 'Selector') return
  if (group.fixed) {
    group.now = group.fixed
    return
  }
  const alive = group.all.filter((name) => lastDelay(state, name) > 0)
  if (group.type === 'Fallback') {
    group.now = alive[0] ?? group.all[0]
  } else {
    group.now =
      alive.sort((a, b) => lastDelay(state, a) - lastDelay(state, b))[0] ??
      group.all[0]
  }
}

const refreshAll = (state: ClashState) => {
  for (const group of currentProfile(state)?.groups ?? [])
    refreshAutomatic(state, group)
}

const toGroup = (group: GroupState): ProxyGroup_Serialize => ({
  name: group.name,
  type: group.type,
  all: group.all,
  now: group.now,
  fixed: group.fixed,
  delayKey: '',
  expectedStatus: null,
  hidden: false,
  iconConfigured: false,
  capabilities: {
    select: true,
    clearFixed: group.type !== 'Selector',
  },
})

const toNode = (
  name: string,
  type: string,
  udp: boolean,
  state: ClashState,
  group?: GroupState,
): Proxy_Serialize => {
  const history = state.delays[name] ?? []
  return {
    name,
    type,
    history,
    extra: group
      ? undefined
      : { '': { alive: lastDelay(state, name) > 0, history } },
    alive: group ? undefined : lastDelay(state, name) > 0,
    udp,
    id: null,
    now: group?.now ?? null,
    all: group?.all ?? null,
    testUrl: null,
    expectedStatus: null,
    fixed: group?.fixed ?? null,
    hidden: false,
    icon: null,
    emptyFallback: null,
    provider: null,
  }
}

/** What `/proxies` reports for the current profile; nothing while the core is down. */
export function buildProxies(state: ClashState): Proxies_Serialize {
  const profile = currentProfile(state)
  if (!profile || state.core.run !== 'running') {
    return { global: null, groups: [], nodes: {} }
  }
  refreshAll(state)
  const nodes: Proxies_Serialize['nodes'] = {}
  for (const { name, type, udp } of profile.spec.nodes) {
    nodes[name] = toNode(name, type, udp, state)
  }
  for (const name of BUILT_IN) nodes[name] = toNode(name, name, true, state)
  const global: GroupState = {
    name: GLOBAL,
    type: 'Selector',
    all: [
      ...profile.groups.map(({ name }) => name),
      ...profile.spec.nodes.map(({ name }) => name),
      ...BUILT_IN,
    ],
    now: profile.groups[0]?.name ?? 'DIRECT',
    fixed: null,
  }
  for (const group of [...profile.groups, global]) {
    nodes[group.name] = toNode(group.name, group.type, true, state, group)
  }
  return {
    global: toGroup(global),
    groups: profile.groups.map(toGroup),
    nodes,
  }
}

const findGroup = (state: ClashState, name: string) => {
  const group = currentProfile(state)?.groups.find((item) => item.name === name)
  if (!group)
    throw new RpcFailure('select_proxy', {
      kind: 'unsupported',
      message: `unknown group ${name}`,
    })
  return group
}

/** A sample the core records for one node; a dead node answers 0. */
function testNode(
  { world, random, now }: MockContext<DemoWorld>,
  name: string,
) {
  const previous = lastDelay(world.clash, name)
  const delay =
    random.next() < 0.04
      ? 0
      : Math.max(18, (previous || 120) + random.int(-25, 35))
  const history = (world.clash.delays[name] ??= [])
  history.push({ time: new Date(now()).toISOString(), delay })
  if (history.length > 10) history.shift()
  return delay
}

const leaves = (state: ClashState, group: GroupState) =>
  group.all.filter((name) => state.delays[name])

function inspectNode(
  state: ClashState,
  name: string,
): ProxyNodeInspection_Serialize {
  const profile = currentProfile(state)
  const group = profile?.groups.find((g) => g.name === name)
  if (group || BUILT_IN.includes(name) || name === GLOBAL) {
    return {
      name,
      proxyType: group?.type ?? name,
      alive: null,
      provider: null,
      udp: true,
      uot: null,
      xudp: null,
      tfo: null,
      mptcp: null,
      smux: null,
      dialerProxy: null,
      interface: null,
      routingMark: null,
      isGroup: Boolean(group) || name === GLOBAL,
      groupNow: group?.now ?? null,
      configSource: { kind: 'built_in_or_group' },
      protocolSpec: null,
      redactedYaml: null,
    }
  }
  const spec = profile?.spec.nodes.find((n) => n.name === name)
  const protocol = spec?.type.toLowerCase() ?? 'shadowsocks'
  const server = `${name.toLowerCase().replaceAll(' ', '-')}.example.com`
  return {
    name,
    proxyType: spec?.type ?? 'Shadowsocks',
    alive: lastDelay(state, name) > 0,
    provider: null,
    udp: spec?.udp ?? true,
    uot: null,
    xudp: null,
    tfo: null,
    mptcp: null,
    smux: null,
    dialerProxy: null,
    interface: null,
    routingMark: null,
    isGroup: false,
    groupNow: null,
    configSource: { kind: 'runtime_profile' },
    protocolSpec: {
      protocol,
      server,
      port: 443,
      ports: null,
      ipVersion: null,
      udp: spec?.udp ?? true,
      tfo: null,
      mptcp: null,
      dialerProxy: null,
      interfaceName: null,
      routingMark: null,
      up: null,
      down: null,
      transport: null,
      security: null,
      smux: null,
      extraFields: [],
    },
    redactedYaml: `name: ${name}\ntype: ${protocol}\nserver: ${server}\nport: 443\n`,
  }
}

export const proxyHandlers: MockHandlers<DemoWorld> = {
  getProxies: ({ world }) => buildProxies(world.clash),
  mutateProxies: ({ world }) => buildProxies(world.clash),
  getProxyGroupIcons: () => ({}),
  getProxyNodeProbes: () => ({ revision: '1', entries: [] }),
  inspectProxyNode: ({ world }, name) => inspectNode(world.clash, name),
  selectProxy: ({ world, events }, group, name) => {
    const target = findGroup(world.clash, group)
    if (!target.all.includes(name)) {
      throw new RpcFailure('select_proxy', {
        kind: 'unsupported',
        message: `${name} is not a member of ${group}`,
      })
    }
    if (target.type === 'Selector') target.now = name
    else target.fixed = name
    refreshAutomatic(world.clash, target)
    events.stateChangedEvent.emit({ kind: 'proxies' })
    return committed(null)
  },
  clearProxyFixed: ({ world, events }, group) => {
    const target = findGroup(world.clash, group)
    target.fixed = null
    refreshAutomatic(world.clash, target)
    events.stateChangedEvent.emit({ kind: 'proxies' })
    return committed(null)
  },
  clashApiGetProxyDelay: (context, name) => ({
    delay: testNode(context, name),
  }),
  clashApiGetGroupDelay: (context, group) => {
    const result: Record<string, number> = {}
    for (const name of leaves(
      context.world.clash,
      findGroup(context.world.clash, group),
    )) {
      result[name] = testNode(context, name)
    }
    refreshAll(context.world.clash)
    context.events.stateChangedEvent.emit({ kind: 'proxies' })
    return result
  },
  urlDelayTest: ({ random }) => random.int(40, 220),
  clashApiDeleteConnections: () => null,
  clashApiFlushFakeIpCache: () => null,
  clashApiFlushDnsCache: () => null,
}
