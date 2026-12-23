import SettingsEthernetRounded from '~icons/material-symbols/settings-ethernet-rounded'
import { useCapabilities } from '@/components/auth/capabilities'
import { useTunMode } from '@/hooks/use-proxy-settings'
import { m } from '@/paraglide/messages'
import { TUN_STACK_LABELS } from '@/utils/tun-stack'
import { useClashSetting, useConfigFeatures } from '@nyanpasu/query'
import CaptureTile from './capture-tile'

export default function TunModeTile() {
  const { execute, isPending, isActive, disabled, reason } = useTunMode()
  const canReadStack = useCapabilities().canCall('get_clash_settings')
  const { value: stack } = useClashSetting('tun_stack', {
    enabled: canReadStack,
  })
  const features = useConfigFeatures()

  // A core that does not read the stack has none to show.
  const stackLabel =
    canReadStack && stack && features.data?.tun.stack.kind === 'values'
      ? TUN_STACK_LABELS[stack]
      : null

  return (
    <CaptureTile
      icon={<SettingsEthernetRounded />}
      label={m.settings_system_proxy_tun_mode_label()}
      description={
        reason ??
        ((isActive && stackLabel) ||
          m.settings_system_proxy_capture_tun_description())
      }
      active={isActive}
      pending={isPending}
      unavailable={Boolean(reason)}
      disabled={disabled}
      onClick={execute}
    />
  )
}
