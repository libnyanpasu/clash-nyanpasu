import { useState } from 'react'
import { AlertDialog, AlertDialogAnchor } from '@nyanpasu/ui/alert-dialog'
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import { Switch } from '@nyanpasu/ui/switch'
import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import { m } from '@/paraglide/messages'
import { usePlatform } from '@nyanpasu/platform/react'
import {
  useServiceMode,
  useServiceView,
  type ServiceViewKind,
} from '@nyanpasu/query'
import {
  ServiceModeEnableDialog,
  type ServiceModeEnableAction,
} from './service-mode-enable-dialog'
import { useServiceOperation } from './service-operation-context'

const getSwitchDescription = (kind: ServiceViewKind, isDesktop: boolean) => {
  if (!isDesktop) {
    return m.settings_system_proxy_service_mode_desktop_only_tooltip()
  }

  if (kind === 'incompatible') {
    return m.settings_system_proxy_service_mode_requires_update()
  }

  if (kind === 'unknown') {
    return m.settings_system_proxy_service_mode_unknown()
  }

  return m.settings_system_proxy_service_mode_description()
}

const isSwitchDisabled = (
  kind: ServiceViewKind,
  checked: boolean,
  isDesktop: boolean,
  loading: boolean,
) => {
  if (!isDesktop || kind === 'loading' || loading) {
    return true
  }

  if (!checked && (kind === 'incompatible' || kind === 'unknown')) {
    return true
  }

  return false
}

const getEnableAction = (
  kind: ServiceViewKind,
): ServiceModeEnableAction | null => {
  if (kind === 'not_installed') {
    return 'install'
  }

  if (kind === 'stopped' || kind === 'exhausted') {
    return 'start'
  }

  return null
}

export default function SystemServiceSwitch() {
  const serviceMode = useServiceMode()
  const view = useServiceView()
  const isDesktop = usePlatform().surface === 'desktop'
  const { pending, run } = useServiceOperation()

  // The switch decides whether to confirm first, so it opens the dialog itself.
  // The action is kept from the opening so the text holds while it closes.
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [confirmAction, setConfirmAction] =
    useState<ServiceModeEnableAction>('install')

  const checked = Boolean(serviceMode.value)
  const loading =
    view.kind === 'busy' || pending !== null || serviceMode.isPending
  const disabled = isSwitchDisabled(view.kind, checked, isDesktop, loading)
  const description = getSwitchDescription(view.kind, isDesktop)
  const enableAction = getEnableAction(view.kind)

  const handleCheckedChange = (next: boolean) => {
    if (!next) {
      run('disable_mode')
      return
    }

    if (enableAction) {
      setConfirmAction(enableAction)
      setConfirmOpen(true)
      return
    }

    run('enable_mode')
  }

  return (
    <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
      <Item data-slot="system-service-switch-container">
        <ItemContent>
          <ItemTitle>{m.settings_system_proxy_service_mode_label()}</ItemTitle>

          <ItemDescription>{description}</ItemDescription>
        </ItemContent>

        <ItemTrailing data-slot="system-service-switch-control">
          <AlertDialogAnchor className="w-fit">
            <ReadOnlyScope permissions={['system:write']} banner={false}>
              <Switch
                checked={checked}
                onCheckedChange={handleCheckedChange}
                loading={loading}
                disabled={disabled}
              />
            </ReadOnlyScope>
          </AlertDialogAnchor>
        </ItemTrailing>
      </Item>

      <ServiceModeEnableDialog
        action={confirmAction}
        onConfirm={() => {
          run('enable_mode')
        }}
      />
    </AlertDialog>
  )
}
