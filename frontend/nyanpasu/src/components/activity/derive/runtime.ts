import type { Change } from '../types'

/**
 * TUN mode is on but the core could not start its TUN listener: the toggle
 * reads as on while TUN captures no traffic. The usual cause is missing
 * privileges, which service mode provides; the core log has the exact error.
 * An unsettled state changes nothing, so a short core interruption does not
 * bring back a dismissed notice.
 */
export function tunNotices(inactive: boolean | null): Change[] {
  if (inactive === null) return []
  if (!inactive) return [{ type: 'remove', key: 'core.tun' }]
  return [
    {
      type: 'upsert',
      notice: {
        key: 'core.tun',
        source: 'core',
        severity: 'error',
        persistent: true,
        title: { key: 'activity_tun_inactive' },
        body: { key: 'activity_tun_inactive_detail' },
        actions: [{ kind: 'service' }, { kind: 'logs' }],
      },
    },
  ]
}
