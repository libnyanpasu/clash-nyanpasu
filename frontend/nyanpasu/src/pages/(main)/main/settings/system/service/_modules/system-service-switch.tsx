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
import {
  useServiceManagement,
  type ServiceManagement,
} from '@/hooks/use-service-management'
import { m } from '@/paraglide/messages'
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

const getModuleRequirement = (kind: ServiceViewKind): string | null => {
  switch (kind) {
    case 'not_installed':
      return m.settings_system_proxy_service_mode_needs_module()
    case 'stopped':
    case 'exhausted':
      return m.settings_system_proxy_service_mode_needs_start()
    case 'incompatible':
      return m.settings_system_proxy_service_mode_needs_module_update()
    default:
      return null
  }
}

const getSwitchDescription = (
  kind: ServiceViewKind,
  management: ServiceManagement,
) => {
  if (management === 'none') {
    return m.settings_system_proxy_service_mode_desktop_only_tooltip()
  }

  const requirement =
    management === 'external' ? getModuleRequirement(kind) : null

  if (requirement) {
    return requirement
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
  management: ServiceManagement,
  loading: boolean,
) => {
  if (management === 'none' || kind === 'loading' || loading) {
    return true
  }

  // The app cannot bring an externally managed service up, so only a ready one
  // can take the core.
  if (!checked && management === 'external' && kind !== 'ready') {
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
  const management = useServiceManagement()
  const { pending, run } = useServiceOperation()

  // The switch decides whether to confirm first, so it opens the dialog itself.
  // The action is kept from the opening so the text holds while it closes.
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [confirmAction, setConfirmAction] =
    useState<ServiceModeEnableAction>('install')

  const checked = Boolean(serviceMode.value)
  const loading =
    view.kind === 'busy' || pending !== null || serviceMode.isPending
  const disabled = isSwitchDisabled(view.kind, checked, management, loading)
  const description = getSwitchDescription(view.kind, management)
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
