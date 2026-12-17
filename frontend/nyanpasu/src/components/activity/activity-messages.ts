import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import type { MessageRef, Notice, Source } from './types'

export function translate(ref: MessageRef) {
  if ('text' in ref) return ref.text
  if (ref.key === 'activity_risk')
    return m.activity_risk({
      mode:
        ref.params?.mode === 'tun'
          ? 'TUN'
          : m.settings_system_proxy_system_proxy_label(),
    })
  const message = m[ref.key] as (
    params: Record<string, string | number>,
  ) => string
  return message(ref.params ?? {})
}

const sources = {
  core: m.activity_core,
  service: m.activity_service,
  profile: m.activity_profile,
  provider: m.activity_provider,
  update: m.activity_update,
  sync: m.activity_sync,
  import: m.activity_import,
  effect: m.activity_effect,
  config: m.activity_config,
} satisfies Record<Source, () => string>

export function activityTime(time: number) {
  return new Date(time).toLocaleTimeString(getLocale(), {
    hour: '2-digit',
    minute: '2-digit',
  })
}
export function sourceName(source: Source) {
  return sources[source]()
}
export function groupNames(group: Notice[]) {
  return new Intl.ListFormat(getLocale(), { style: 'short' }).format(
    group.map((n) => n.subscription?.name ?? translate(n.title)),
  )
}
