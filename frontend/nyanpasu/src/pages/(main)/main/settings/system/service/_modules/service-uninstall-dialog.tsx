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

/** Confirms uninstalling. Must be rendered inside the `AlertDialog` that opens it. */
export function ServiceUninstallDialog({
  onConfirm,
}: {
  onConfirm: () => void
}) {
  const isMobileApp = useMatchesPlatform('mobile')

  return (
    <AlertDialogContent tone="destructive">
      <AlertDialogHeader>
        <AlertDialogTitle>
          {m.settings_system_proxy_system_service_ctrl_uninstall_dialog_title()}
        </AlertDialogTitle>

        <AlertDialogDescription>
          {isMobileApp
            ? m.settings_system_proxy_system_service_ctrl_uninstall_dialog_body_mobile()
            : m.settings_system_proxy_system_service_ctrl_uninstall_dialog_body()}
        </AlertDialogDescription>
      </AlertDialogHeader>

      <AlertDialogFooter>
        <AlertDialogCancel>{m.common_cancel()}</AlertDialogCancel>

        <AlertDialogAction destructive onClick={onConfirm}>
          {m.settings_system_proxy_system_service_ctrl_action_uninstall()}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  )
}
