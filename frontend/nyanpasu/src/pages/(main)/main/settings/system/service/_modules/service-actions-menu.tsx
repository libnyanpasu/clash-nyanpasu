import DeleteOutlineRounded from '~icons/material-symbols/delete-outline-rounded'
import InfoOutlineRounded from '~icons/material-symbols/info-outline-rounded'
import MoreVertRounded from '~icons/material-symbols/more-vert-rounded'
import RestartAltRounded from '~icons/material-symbols/restart-alt-rounded'
import StopCircleRounded from '~icons/material-symbols/stop-circle-rounded'
import TerminalRounded from '~icons/material-symbols/terminal-rounded'
import { useState } from 'react'
import { AlertDialog, AlertDialogAnchor } from '@nyanpasu/ui/alert-dialog'
import { Button } from '@nyanpasu/ui/button'
import { Dialog, DialogAnchor, useDialog } from '@nyanpasu/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@nyanpasu/ui/dropdown-menu'
import { useCapabilities } from '@/components/auth/capabilities'
import { useServiceManagement } from '@/hooks/use-service-management'
import { m } from '@/paraglide/messages'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import { type ServiceView } from '@nyanpasu/query'
import { ServiceDetailDialog } from './service-detail-dialog'
import { useServiceOperation } from './service-operation-context'
import { ServiceUninstallDialog } from './service-uninstall-dialog'

const isInstalledKind = (kind: ServiceView['kind']) =>
  kind === 'stopped' ||
  kind === 'ready' ||
  kind === 'incompatible' ||
  kind === 'exhausted'

const getUninstallBlockedReason = (
  view: ServiceView,
  pending: boolean,
): string | null => {
  if (view.coreHost === 'service') {
    return m.settings_system_proxy_system_service_ctrl_uninstall_blocked_hosting()
  }

  if (view.kind === 'busy' || pending) {
    return m.settings_system_proxy_system_service_ctrl_uninstall_blocked_busy()
  }

  return null
}

/**
 * The card's overflow menu. Must be rendered inside the `Dialog` that holds
 * the manual commands, which the card's error notice opens as well.
 */
export function ServiceActionsMenu({ view }: { view: ServiceView }) {
  const managedByApp = useServiceManagement() === 'app'
  // A phone has no terminal to run the commands in.
  const showManualCommands = !useMatchesPlatform('mobile') && managedByApp
  const canWrite = useCapabilities().hasPermission('system:write')
  const { pending, run } = useServiceOperation()
  const manualCommands = useDialog()

  // A menu item can only reach the nearest dialog root, so the menu keeps the
  // open state of the two roots it nests. Each root keeps a persistent anchor
  // around the menu button, because the selected item unmounts.
  const [detailOpen, setDetailOpen] = useState(false)
  const [uninstallOpen, setUninstallOpen] = useState(false)

  if (view.kind === 'loading') {
    return null
  }

  const busy = view.kind === 'busy' || pending !== null
  const showRestart = managedByApp && view.kind === 'ready' && !view.fallback
  const showStop = managedByApp && view.kind === 'ready'
  const showUninstall = managedByApp && isInstalledKind(view.kind)
  const hasWriteItems = showRestart || showStop || showUninstall

  const writeDisabled = !canWrite || busy
  const uninstallDisabled = !canWrite || !view.canUninstall || busy
  const uninstallBlockedReason = getUninstallBlockedReason(view, busy)

  return (
    <DropdownMenu>
      <DialogAnchor className="ml-auto w-fit">
        <Dialog open={detailOpen} onOpenChange={setDetailOpen}>
          <DialogAnchor className="w-fit">
            <AlertDialog open={uninstallOpen} onOpenChange={setUninstallOpen}>
              <AlertDialogAnchor className="w-fit">
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="basic"
                    icon
                    disabled={busy}
                    aria-label={m.settings_system_proxy_system_service_ctrl_more_actions()}
                    data-slot="system-service-actions-menu"
                  >
                    <MoreVertRounded className="size-5" aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
              </AlertDialogAnchor>

              <ServiceUninstallDialog
                onConfirm={() => {
                  run('uninstall')
                }}
              />
            </AlertDialog>
          </DialogAnchor>

          <ServiceDetailDialog />
        </Dialog>
      </DialogAnchor>

      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => setDetailOpen(true)}>
          <InfoOutlineRounded className="size-5 shrink-0" aria-hidden />
          <span>{m.settings_system_proxy_system_service_ctrl_detail()}</span>
        </DropdownMenuItem>

        {showManualCommands && (
          <DropdownMenuItem onSelect={() => manualCommands.setOpen(true)}>
            <TerminalRounded className="size-5 shrink-0" aria-hidden />
            <span>
              {m.settings_system_proxy_system_service_ctrl_manual_command()}
            </span>
          </DropdownMenuItem>
        )}

        {hasWriteItems && <DropdownMenuSeparator />}

        {showRestart && (
          <DropdownMenuItem
            disabled={writeDisabled}
            onSelect={() => {
              run('restart')
            }}
          >
            <RestartAltRounded className="size-5 shrink-0" aria-hidden />
            <span>
              {m.settings_system_proxy_system_service_ctrl_action_restart()}
            </span>
          </DropdownMenuItem>
        )}

        {showStop && (
          <DropdownMenuItem
            disabled={writeDisabled}
            onSelect={() => {
              run('stop')
            }}
          >
            <StopCircleRounded className="size-5 shrink-0" aria-hidden />
            <span>
              {m.settings_system_proxy_system_service_ctrl_action_stop()}
            </span>
          </DropdownMenuItem>
        )}

        {showUninstall && (
          <DropdownMenuItem
            disabled={uninstallDisabled}
            className="items-start"
            onSelect={() => setUninstallOpen(true)}
          >
            <DeleteOutlineRounded
              className="mt-0.5 size-5 shrink-0"
              aria-hidden
            />

            <div className="flex min-w-0 flex-col">
              <span>
                {m.settings_system_proxy_system_service_ctrl_action_uninstall()}
              </span>

              {uninstallBlockedReason && (
                <span className="text-on-surface-variant text-xs leading-4">
                  {uninstallBlockedReason}
                </span>
              )}
            </div>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
