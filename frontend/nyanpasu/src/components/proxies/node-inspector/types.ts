import Public from '~icons/material-symbols/public'
import SensorsRounded from '~icons/material-symbols/sensors-rounded'
import VerifiedUserRounded from '~icons/material-symbols/verified-user-rounded'
import type { ComponentProps, ComponentType } from 'react'
import { m } from '@/paraglide/messages'
import type { NodeProbeKind } from '@nyanpasu/rpc/types'

export type DiagnosticProbeSlot = {
  id: 'exit_address' | 'ip_purity' | 'service_connectivity'
  probeKind: NodeProbeKind['kind']
  title: () => string
  description: () => string
  icon: ComponentType<ComponentProps<'svg'>>
  status: 'planned'
}

/**
 * Reserved extensible probe slots rendered in the node inspector diagnostics
 * grid. New probe runners plug into this registry alongside `NodeProbeKind`.
 */
export const DIAGNOSTIC_PROBE_SLOTS: readonly DiagnosticProbeSlot[] = [
  {
    id: 'exit_address',
    probeKind: 'exit_address',
    title: m.proxies_node_inspector_probe_exit_ip_title,
    description: m.proxies_node_inspector_probe_exit_ip_desc,
    icon: Public,
    status: 'planned',
  },
  {
    id: 'ip_purity',
    probeKind: 'ip_purity',
    title: m.proxies_node_inspector_probe_ip_purity_title,
    description: m.proxies_node_inspector_probe_ip_purity_desc,
    icon: VerifiedUserRounded,
    status: 'planned',
  },
  {
    id: 'service_connectivity',
    probeKind: 'service_connectivity',
    title: m.proxies_node_inspector_probe_connectivity_title,
    description: m.proxies_node_inspector_probe_connectivity_desc,
    icon: SensorsRounded,
    status: 'planned',
  },
] as const

/**
 * Masks an IP address or hostname while preserving structural separators
 * (`.`, `:`, `-`) so network topology remains scannable without leaking values.
 */
export function maskAddressValue(value: string): string {
  if (!value) {
    return value
  }

  return value.replace(/[^.:-]/g, '•')
}
