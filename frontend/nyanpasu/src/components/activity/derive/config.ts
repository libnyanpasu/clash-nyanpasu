import type {
  ConfigurationStatusSummary,
  EffectFailureCode,
} from '@nyanpasu/rpc/types'
import type { Change, Notice } from '../types'

type Summary = Pick<
  ConfigurationStatusSummary,
  'sources' | 'effects' | 'event_seq'
>
/**
 * The host has no such feature at all, as on a phone or a headless server.
 * Its settings are not offered there, so nothing the user asked for failed.
 */
const HOST_UNSUPPORTED_CODES: readonly EffectFailureCode[] = [
  'auto_launch_unsupported',
  'presentation_unsupported',
  'system_proxy_unsupported',
]

export function configuration(
  prev: Summary | undefined,
  next: Summary,
  history: Notice[],
  profiles: ReadonlyMap<string, { name: string }>,
): Change[] {
  const result: Change[] = []
  const sources = next.sources.filter((s) => s.origin === 'scheduled_refresh')
  const failures = sources.filter(
    (s) => s.outcome.kind === 'failed' || s.outcome.kind === 'rejected',
  )
  for (const s of sources) {
    const key = 'profile.refresh:' + s.profile
    const old = history.find((n) => n.key === key)
    const same = prev?.sources.some(
      (p) => p.profile === s.profile && p.at === s.at,
    )
    if (s.outcome.kind === 'committed' && !same) {
      result.push(
        { type: 'remove', key },
        {
          type: 'upsert',
          increment: true,
          notice: {
            key: 'refresh:' + new Date(s.at).toDateString(),
            title: { key: 'activity_refresh' },
            source: 'profile',
            severity: 'success',
            silent: true,
          },
        },
      )
    } else if (failures.includes(s)) {
      const count =
        (old?.state === 'history' && !old.silent ? 0 : (old?.count ?? 0)) +
        (same ? 0 : 1)
      const silent = count < 2 && failures.length < 2
      if (same && (!old || !old.silent || silent)) continue
      result.push({
        type: 'upsert',
        notice: {
          key,
          groupKey: 'profile.refresh',
          subscription: {
            uid: s.profile,
            name: profiles.get(s.profile)?.name ?? s.profile,
          },
          count,
          silent,
          title: {
            key: 'activity_subscription',
            params: { name: profiles.get(s.profile)?.name ?? s.profile },
          },
          severity: 'warning',
          source: 'profile',
          actions: [{ kind: 'profile', id: s.profile }],
        },
      })
    }
  }
  for (const effect of next.effects) {
    const { kind, health, automatic_remaining, code } = effect
    const old = prev?.effects.find((e) => e.kind === kind)
    if (
      old &&
      old.health === health &&
      old.automatic_remaining === automatic_remaining &&
      old.desired_revision === effect.desired_revision
    )
      continue
    const key = 'effect.' + kind
    if (health === 'healthy')
      result.push({ type: 'resolve', key, title: { key: 'activity_applied' } })
    if (code != null && HOST_UNSUPPORTED_CODES.includes(code)) continue
    if (
      health !== 'blocked' &&
      !(health === 'retry_scheduled' && automatic_remaining === 0)
    )
      continue
    const silent = ![
      'system_proxy',
      'proxy_guard',
      'transparent_proxy',
    ].includes(kind)
    const title =
      kind === 'transparent_proxy' ? 'activity_tun' : 'activity_proxy'
    result.push({
      type: 'upsert',
      notice: {
        key,
        source: 'effect',
        severity: 'warning',
        silent,
        title: { key: silent ? 'activity_failed' : title },
        detail: code ?? kind,
        actions: [{ kind: 'details' }, { kind: 'settings' }],
      },
    })
  }
  return result
}
