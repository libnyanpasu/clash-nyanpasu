import { m } from '@/paraglide/messages'
import type { MessageRef } from './types'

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
