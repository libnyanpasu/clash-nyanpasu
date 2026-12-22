import WarningRounded from '~icons/material-symbols/warning-rounded'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nyanpasu/ui/tooltip'
import {
  getServiceModuleHint,
  useServiceManagement,
} from '@/hooks/use-service-management'
import { m } from '@/paraglide/messages'
import { useServiceView, type ServiceViewKind } from '@nyanpasu/query'
import { cn } from '@nyanpasu/utils'

const getAppReason = (kind: ServiceViewKind) => {
  switch (kind) {
    case 'not_installed':
      return m.service_mode_fallback_not_installed()
    case 'incompatible':
      return m.service_mode_fallback_incompatible()
    case 'stopped':
    case 'exhausted':
      return m.service_mode_fallback_stopped()
    default:
      return m.service_mode_fallback_unavailable()
  }
}

const getExternalReason = (kind: ServiceViewKind) => {
  const hint = getServiceModuleHint(kind)

  const getState = () => {
    switch (kind) {
      case 'not_installed':
        return m.settings_system_proxy_system_service_ctrl_fallback_not_installed()
      case 'incompatible':
        return m.settings_system_proxy_system_service_ctrl_fallback_incompatible()
      case 'stopped':
      case 'exhausted':
        return m.settings_system_proxy_system_service_ctrl_fallback_stopped()
      default:
        return m.settings_system_proxy_system_service_ctrl_fallback_unavailable()
    }
  }

  return hint
    ? m.service_module_state_with_hint({ state: getState(), hint })
    : getState()
}

/**
 * Why service mode, although switched on, is not what runs the core. The
 * backend runs the core locally whenever the service is not usable (#5443),
 * so the host the core actually runs on is the fact; the service status only
 * explains it. `null` while that is unknown or service mode is honoured.
 */
export const useServiceFallbackReason = () => {
  const view = useServiceView()
  const management = useServiceManagement()

  if (!view.fallback || view.kind === 'loading') {
    return null
  }

  return management === 'external'
    ? getExternalReason(view.kind)
    : getAppReason(view.kind)
}

export default function ServiceFallbackWarning({
  className,
}: {
  className?: string
}) {
  const reason = useServiceFallbackReason()

  if (!reason) {
    return null
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className={cn(
            'inline-flex shrink-0 cursor-help rounded-full text-amber-600 outline-none dark:text-yellow-400',
            'focus-visible:ring-primary focus-visible:ring-2',
            className,
          )}
          aria-label={reason}
          data-slot="service-fallback-warning"
        >
          <WarningRounded className="size-5" aria-hidden="true" />
        </button>
      </TooltipTrigger>

      <TooltipContent>
        <span>{reason}</span>
      </TooltipContent>
    </Tooltip>
  )
}
