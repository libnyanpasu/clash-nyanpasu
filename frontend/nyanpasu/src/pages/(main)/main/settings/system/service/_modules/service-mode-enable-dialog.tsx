import {
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@nyanpasu/ui/alert-dialog'
import { m } from '@/paraglide/messages'
import { useMatchesPlatform } from '@nyanpasu/platform/react'

export type ServiceModeEnableAction = 'install' | 'start'

/**
 * Confirms preparing the service before service mode turns on. Must be
 * rendered inside the `AlertDialog` that opens it.
 */
export function ServiceModeEnableDialog({
  action,
  onConfirm,
}: {
  action: ServiceModeEnableAction
  onConfirm: () => void
}) {
  const isMobileApp = useMatchesPlatform('mobile')

  const description = {
    install: isMobileApp
      ? m.settings_system_proxy_service_mode_enable_dialog_install_body_mobile
      : m.settings_system_proxy_service_mode_enable_dialog_install_body,
    start: isMobileApp
      ? m.settings_system_proxy_service_mode_enable_dialog_start_body_mobile
      : m.settings_system_proxy_service_mode_enable_dialog_start_body,
  }[action]()

  const confirmLabel =
    action === 'install'
      ? m.settings_system_proxy_service_mode_enable_dialog_confirm_install()
      : m.settings_system_proxy_service_mode_enable_dialog_confirm_start()

  return (
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>
          {m.settings_system_proxy_service_mode_enable_dialog_title()}
        </AlertDialogTitle>

        <AlertDialogDescription>{description}</AlertDialogDescription>
      </AlertDialogHeader>

      <AlertDialogFooter>
        <AlertDialogCancel>{m.common_cancel()}</AlertDialogCancel>

        <AlertDialogAction onClick={onConfirm}>
          {confirmLabel}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  )
}
