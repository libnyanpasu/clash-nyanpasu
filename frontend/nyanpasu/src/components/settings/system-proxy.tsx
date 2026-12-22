import NetworkPing from '~icons/material-symbols/network-ping-rounded'
import SettingsEthernet from '~icons/material-symbols/settings-ethernet-rounded'
import ShieldRounded from '~icons/material-symbols/shield-rounded'
import { ButtonProps } from '@nyanpasu/ui/button'
import { ShapeToggle } from '@nyanpasu/ui/shape-toggle'
import {
  useSystemProxy,
  useTransparentProxy,
  useTunMode,
} from '@/hooks/use-proxy-settings'
import { m } from '@/paraglide/messages'

export const SystemProxyButton = ({
  compact,
  elastic,
  ...props
}: Omit<ButtonProps, 'children' | 'loading'> & {
  compact?: boolean
  elastic?: boolean
}) => {
  const { visible, execute, isPending, isActive, disabled } = useSystemProxy()

  if (!visible) return null

  return (
    <ShapeToggle
      compact={compact}
      elastic={elastic}
      {...props}
      active={Boolean(isActive)}
      loading={isPending}
      disabled={disabled || props.disabled}
      onClick={execute}
      icon={<NetworkPing />}
      label={m.settings_system_proxy_system_proxy_label()}
    />
  )
}

export const TunModeButton = ({
  compact,
  elastic,
  ...props
}: Omit<ButtonProps, 'children' | 'loading'> & {
  compact?: boolean
  elastic?: boolean
}) => {
  const { execute, isPending, isActive, disabled, reason } = useTunMode()

  return (
    <ShapeToggle
      compact={compact}
      elastic={elastic}
      {...props}
      active={Boolean(isActive)}
      loading={isPending}
      onClick={execute}
      icon={<SettingsEthernet />}
      label={m.settings_system_proxy_tun_mode_label()}
      disabled={disabled || props.disabled}
      title={reason ?? props.title}
    />
  )
}

export const TransparentProxyButton = ({
  compact,
  elastic,
  ...props
}: Omit<ButtonProps, 'children' | 'loading'> & {
  compact?: boolean
  elastic?: boolean
}) => {
  const proxy = useTransparentProxy()
  const handleClick = proxy.execute
  if (!proxy.visible) return null
  return (
    <ShapeToggle
      compact={compact}
      elastic={elastic}
      {...props}
      active={proxy.isActive}
      loading={proxy.isPending}
      disabled={proxy.disabled || props.disabled}
      title={proxy.reason}
      onClick={handleClick}
      icon={<ShieldRounded />}
      label={m.settings_clash_transparent_proxy_label()}
    />
  )
}
