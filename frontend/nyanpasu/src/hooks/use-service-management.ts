import { m } from '@/paraglide/messages'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import type { ServiceViewKind } from '@nyanpasu/query'

/**
 * Who installs, starts and updates the system service daemon: the desktop app,
 * a KernelSU module on Android, or nobody reachable from this surface.
 */
export type ServiceManagement = 'app' | 'external' | 'none'

export const useServiceManagement = (): ServiceManagement => {
  const desktop = useMatchesPlatform('desktop')
  const mobile = useMatchesPlatform('mobile')

  if (desktop) {
    return 'app'
  }

  return mobile ? 'external' : 'none'
}

/** Android's page has no startup settings, so it is named after the service. */
export const getServiceSettingsTitle = (isMobileApp: boolean) =>
  isMobileApp ? m.settings_label_service_mobile() : m.settings_label_service()

/** What to do about an externally managed service, where the app cannot act. */
export const getServiceModuleHint = (kind: ServiceViewKind): string | null => {
  switch (kind) {
    case 'not_installed':
      return m.service_module_hint_install()
    case 'stopped':
    case 'exhausted':
    case 'ready':
      return m.service_module_hint_start()
    case 'incompatible':
      return m.service_module_hint_update()
    default:
      return null
  }
}
