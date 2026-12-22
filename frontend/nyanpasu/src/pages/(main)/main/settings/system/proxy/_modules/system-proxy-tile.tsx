import NetworkPingRounded from '~icons/material-symbols/network-ping-rounded'
import { useCapabilities } from '@/components/auth/capabilities'
import { useSystemProxy } from '@/hooks/use-proxy-settings'
import { m } from '@/paraglide/messages'
import { useSystemProxy as useSystemProxyStatus } from '@nyanpasu/query'
import CaptureTile from './capture-tile'
import { formatSystemProxyServer } from './current-system-proxy'

export default function SystemProxyTile() {
  const { visible, execute, isPending, isActive, disabled } = useSystemProxy()
  const canReadStatus = useCapabilities().canCall('get_sys_proxy')
  const status = useSystemProxyStatus({ enabled: canReadStatus })

  const server = canReadStatus ? formatSystemProxyServer(status.data) : null

  if (!visible) return null

  return (
    <CaptureTile
      icon={<NetworkPingRounded />}
      label={m.settings_system_proxy_system_proxy_label()}
      description={
        (isActive && server) ||
        m.settings_system_proxy_capture_system_proxy_description()
      }
      active={isActive}
      pending={isPending}
      disabled={disabled}
      onClick={execute}
    />
  )
}
