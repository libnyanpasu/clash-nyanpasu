import type {
  DelayHistory,
  Proxies_Serialize,
  Proxy_Serialize,
} from '@nyanpasu/rpc/types'

/** The delay source of a group that tests with the app's default URL. */
export const DEFAULT_DELAY_KEY = ''

/** Mihomo's `*` means no expected status; the RPC validator accepts concrete codes and ranges. */
export function normalizeExpectedStatus(
  expected: string | null | undefined,
): string | null {
  return expected === '*' ? null : (expected ?? null)
}

/** Anything that names the delay source its members are shown with. */
export type DelayKeySource = { delayKey: string }

/**
 * A snapshot with its groups' delay keys. `delayKeys` is complete where
 * `groups` is not: the proxies query drops hidden groups from `groups`, yet a
 * hidden group can still sit between a member and its leaf.
 */
export type DelayKeyedProxies = Proxies_Serialize & {
  delayKeys?: Readonly<Record<string, string>>
}

/** Every group's delay key by name. */
export function collectDelayKeys(
  proxies: Proxies_Serialize,
): Record<string, string> {
  return Object.fromEntries(
    [...(proxies.global ? [proxies.global] : []), ...proxies.groups].map(
      (group) => [group.name, group.delayKey],
    ),
  )
}

const delayKeysBySnapshot = new WeakMap<
  Proxies_Serialize,
  Readonly<Record<string, string>>
>()

/** The delay key of the group named `group`, else the default's. */
export function groupDelayKey(
  proxies: DelayKeyedProxies | undefined,
  group: string | undefined,
): string {
  if (!proxies || group === undefined) {
    return DEFAULT_DELAY_KEY
  }

  let keys = proxies.delayKeys

  if (!keys) {
    keys = delayKeysBySnapshot.get(proxies)

    if (!keys) {
      keys = collectDelayKeys(proxies)
      delayKeysBySnapshot.set(proxies, keys)
    }
  }

  return Object.hasOwn(keys, group) ? keys[group] : DEFAULT_DELAY_KEY
}

/**
 * A node's samples for one delay source. The backend sends them per source in
 * `extra`, keyed by {@link DelayKeySource.delayKey} and never by a test URL,
 * and already picks the newest of the raw and normalized records of a URL.
 * Clash-rs (`extra: {}`) and Meow (no `extra`) only have `history`.
 */
export function nodeDelayHistory(
  node: Proxy_Serialize,
  delayKey: string,
): DelayHistory[] {
  return node.extra?.[delayKey]?.history ?? node.history
}

/** The latest sample's delay; `0` is a failed test, `undefined` untested. */
export function latestDelay(
  node: Proxy_Serialize | undefined,
  delayKey: string,
): number | undefined {
  return node ? nodeDelayHistory(node, delayKey).at(-1)?.delay : undefined
}

export type Chain = {
  /** Every name after `start`, down to and including the leaf. */
  path: string[]
  /** Absent when the chain is unselected, cycles, or names a missing node. */
  leaf?: Proxy_Serialize
  /** The group that directly holds the last name in `path`. */
  parent: string
}

/** Follows `start`'s selection through nested groups to a leaf node. */
export function resolveChain(start: string, proxies: Proxies_Serialize): Chain {
  const visited = new Set([start])
  const path: string[] = []
  let parent = start
  let name = proxies.nodes[start]?.now

  while (name && !visited.has(name)) {
    const node: Proxy_Serialize | undefined = proxies.nodes[name]
    path.push(name)
    if (!node) {
      return { path, parent }
    }
    if (!node.all) {
      return { path, leaf: node, parent }
    }
    visited.add(name)
    parent = name
    name = node.now
  }

  return { path, parent }
}

export type MemberState = {
  /** The delay the group sees; see {@link memberState} for a nested group. */
  delay: number | undefined
  /** The node a nested group member currently resolves to. */
  leaf?: string
  /** The samples `delay` is the latest of. */
  history: DelayHistory[]
}

const NO_HISTORY: DelayHistory[] = []

function lastSampleTime(history: DelayHistory[]): number {
  const time = Date.parse(history.at(-1)?.time ?? '')
  return Number.isNaN(time) ? -Infinity : time
}

/** Whether a user, not the core, chose the group's current member. */
function isManualSelection(group: Proxy_Serialize | undefined): boolean {
  return group?.type === 'Selector' || Boolean(group?.fixed)
}

/**
 * A member as its group sees it. A nested group reports the newest sample along
 * its chain: the core records a health check on the leaf, but a test of a
 * nested group on that group alone. A sample does not name the leaf it
 * measured, so those of a group a user switches, and of the groups above it,
 * are not used: they could belong to the previous selection. Each node is read
 * the way the group that directly holds it tests. The history keeps the
 * identity of the snapshot's own arrays, so a memoized card can rely on it.
 */
export function memberState(
  member: string,
  group: DelayKeySource,
  proxies: DelayKeyedProxies,
): MemberState {
  const node = proxies.nodes[member]
  if (!node?.all) {
    const history = node ? nodeDelayHistory(node, group.delayKey) : NO_HISTORY
    return { delay: history.at(-1)?.delay, history }
  }

  const { path, leaf } = resolveChain(member, proxies)
  const names = [member, ...path]
  let history = NO_HISTORY

  for (let index = names.length - 1; index >= 0; index -= 1) {
    const current: Proxy_Serialize | undefined = proxies.nodes[names[index]]

    if (isManualSelection(current)) {
      break
    }

    if (current) {
      const samples = nodeDelayHistory(
        current,
        index === 0 ? group.delayKey : groupDelayKey(proxies, names[index - 1]),
      )

      if (
        history.length === 0 ||
        lastSampleTime(samples) > lastSampleTime(history)
      ) {
        history = samples
      }
    }
  }

  return { delay: history.at(-1)?.delay, leaf: leaf?.name, history }
}

/** A member's delay as its group sees it; see {@link memberState}. */
export function memberDelay(
  member: string,
  group: DelayKeySource,
  proxies: DelayKeyedProxies,
): number | undefined {
  return memberState(member, group, proxies).delay
}
