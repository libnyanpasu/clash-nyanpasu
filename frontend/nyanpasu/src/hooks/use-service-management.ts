import { m } from '@/paraglide/messages'
import { useMatchesPlatform } from '@nyanpasu/platform/react'

/**
 * Who installs, starts and updates the system service daemon: the desktop or
 * mobile app, or nobody reachable from this surface.
 */
export type ServiceManagement = 'app' | 'none'

export const useServiceManagement = (): ServiceManagement => {
  const desktop = useMatchesPlatform('desktop')
  const mobile = useMatchesPlatform('mobile')

  return desktop || mobile ? 'app' : 'none'
}

/** Android's page has no startup settings, so it is named after the service. */
export const getServiceSettingsTitle = (isMobileApp: boolean) =>
  isMobileApp ? m.settings_label_service_mobile() : m.settings_label_service()
