import ShieldRounded from '~icons/material-symbols/shield-rounded'
import { useTransparentProxy } from '@/hooks/use-proxy-settings'
import { m } from '@/paraglide/messages'
import { ActionButton } from './action-button'
import { ToggleLabel } from './toggle-label'

export const TransparentProxyButton = () => {
  const proxy = useTransparentProxy()
  const handleClick = proxy.execute
  if (!proxy.visible) return null
  return (
    <ActionButton
      className="col-span-2 h-18 flex-col items-start gap-0.5"
      checked={proxy.isActive}
      disabled={proxy.disabled || proxy.isPending}
      title={proxy.reason}
      onClick={handleClick}
    >
      <ShieldRounded />
      <ToggleLabel
        name={m.settings_clash_transparent_proxy_label()}
        active={proxy.isActive}
      />
    </ActionButton>
  )
}
