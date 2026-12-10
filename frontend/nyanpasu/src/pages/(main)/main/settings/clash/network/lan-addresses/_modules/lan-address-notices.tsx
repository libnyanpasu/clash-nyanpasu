import { Alert } from '@nyanpasu/ui/alert'
import { m } from '@/paraglide/messages'

export function AllowLanDisabledNotice() {
  return (
    <Alert
      data-slot="allow-lan-addresses-disabled-notice"
      role="note"
      tone="info"
    >
      {m.settings_clash_settings_allow_lan_addresses_disabled_notice()}
    </Alert>
  )
}

export function ControllerLoopbackNotice({ address }: { address: string }) {
  return (
    <Alert
      data-slot="allow-lan-addresses-controller-loopback-notice"
      role="note"
      className="text-on-surface-variant"
    >
      {m.settings_clash_settings_allow_lan_addresses_controller_loopback_notice(
        { address },
      )}
    </Alert>
  )
}
