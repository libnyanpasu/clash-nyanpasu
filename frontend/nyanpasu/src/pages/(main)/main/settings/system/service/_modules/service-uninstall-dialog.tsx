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

/** Confirms uninstalling. Must be rendered inside the `AlertDialog` that opens it. */
export function ServiceUninstallDialog({
  onConfirm,
}: {
  onConfirm: () => void
}) {
  return (
    <AlertDialogContent tone="destructive">
      <AlertDialogHeader>
        <AlertDialogTitle>
          {m.settings_system_proxy_system_service_ctrl_uninstall_dialog_title()}
        </AlertDialogTitle>

        <AlertDialogDescription>
          {m.settings_system_proxy_system_service_ctrl_uninstall_dialog_body()}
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
