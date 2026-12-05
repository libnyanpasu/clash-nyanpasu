import {
  Item,
  ItemContent,
  ItemDescription,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import { Switch } from '@nyanpasu/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nyanpasu/ui/tooltip'
import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import ServiceFallbackWarning from '@/components/settings/service-fallback-warning'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import { usePlatform } from '@nyanpasu/platform/react'
import { useServiceMode, useServiceView } from '@nyanpasu/query'

const getDisabledHint = (
  browser: boolean,
  disabled: boolean,
  compatBlocked: boolean,
) => {
  if (browser) {
    return m.settings_system_proxy_service_mode_desktop_only_tooltip()
  }

  if (!disabled) {
    return null
  }

  if (compatBlocked) {
    return m.settings_system_proxy_service_mode_incompatible_tooltip()
  }

  return m.settings_system_proxy_service_mode_disabled_tooltip()
}

export default function SystemServiceSwitch() {
  const serviceMode = useServiceMode()
  const view = useServiceView()
  const browser = usePlatform().surface === 'browser'

  const notInstalled = view.kind === 'not_installed'
  const compatBlocked = view.kind === 'incompatible'

  // 未安装或不兼容时只拦「打开」，已开启的仍可关闭；开启期间内核回退到本地运行，
  // 原因由开关旁的警告图标说明。
  const disabled =
    browser || (!serviceMode.value && (notInstalled || compatBlocked))

  const hint = getDisabledHint(browser, disabled, compatBlocked)

  const handleServiceMode = useLockFn(async () => {
    try {
      await serviceMode.mutate(!serviceMode.value)
    } catch (error) {
      message(
        `Activation Service Mode failed!\n Error: ${formatError(error)}`,
        {
          title: 'Error',
          kind: 'error',
          error,
        },
      )
    }
  })

  return (
    <Item data-slot="system-service-switch-container">
      <ItemContent>
        <ItemTitle>{m.settings_system_proxy_service_mode_label()}</ItemTitle>

        <ItemDescription>
          {m.settings_system_proxy_service_mode_description()}
        </ItemDescription>
      </ItemContent>

      <ItemTrailing data-slot="system-service-switch-control">
        <ServiceFallbackWarning />

        <Tooltip>
          <TooltipTrigger asChild>
            <div data-slot="system-service-switch-trigger-wrapper">
              <ReadOnlyScope permissions={['system:write']} banner={false}>
                <Switch
                  checked={Boolean(serviceMode.value)}
                  onCheckedChange={handleServiceMode}
                  loading={serviceMode.isPending}
                  disabled={disabled}
                />
              </ReadOnlyScope>
            </div>
          </TooltipTrigger>

          {hint && (
            <TooltipContent>
              <span>{hint}</span>
            </TooltipContent>
          )}
        </Tooltip>
      </ItemTrailing>
    </Item>
  )
}
