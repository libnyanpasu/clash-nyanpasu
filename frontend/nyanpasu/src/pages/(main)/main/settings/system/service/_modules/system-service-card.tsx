import CancelRounded from '~icons/material-symbols/cancel-rounded'
import CheckCircleRounded from '~icons/material-symbols/check-circle-rounded'
import DnsRounded from '~icons/material-symbols/dns-rounded'
import ErrorRounded from '~icons/material-symbols/error-rounded'
import HelpRounded from '~icons/material-symbols/help-rounded'
import PauseCircleRounded from '~icons/material-symbols/pause-circle-rounded'
import UpgradeRounded from '~icons/material-symbols/upgrade-rounded'
import WarningRounded from '~icons/material-symbols/warning-rounded'
import { cva } from 'class-variance-authority'
import type { ReactNode } from 'react'
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertTitle,
} from '@nyanpasu/ui/alert'
import { Badge, type BadgeVariant } from '@nyanpasu/ui/badge'
import { Button } from '@nyanpasu/ui/button'
import { Dialog, DialogTrigger } from '@nyanpasu/ui/dialog'
import { CircularProgress } from '@nyanpasu/ui/progress'
import { Skeleton } from '@nyanpasu/ui/skeleton'
import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import {
  useServiceManagement,
  type ServiceManagement,
} from '@/hooks/use-service-management'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import {
  useServiceView,
  type ServiceBusyPhase,
  type ServiceView,
} from '@nyanpasu/query'
import { cn } from '@nyanpasu/utils'
import {
  SettingsCard,
  SettingsCardContent,
  SettingsCardFooter,
} from '../../../../_modules/settings-card'
import { ServiceActionsMenu } from './service-actions-menu'
import { ServiceManualCommandDialog } from './service-manual-command-dialog'
import {
  useServiceOperation,
  type ServiceOperation,
} from './service-operation-context'

type ServiceTone = Extract<
  BadgeVariant,
  'neutral' | 'primary' | 'tertiary' | 'error'
>

const serviceLeadingVariants = cva(
  'grid size-10 shrink-0 place-items-center rounded-full [&_svg]:size-5',
  {
    variants: {
      tone: {
        neutral: 'bg-surface-container-highest text-on-surface-variant',
        primary: 'bg-primary-container text-on-primary-container',
        tertiary: 'bg-tertiary-container text-on-tertiary-container',
        error: 'bg-error-container text-on-error-container',
      },
    },
    defaultVariants: {
      tone: 'neutral',
    },
  },
)

const formatVersionTag = (version: string) =>
  version.startsWith('v') ? version : `v${version}`

const stripLeadingV = (version: string) =>
  version.startsWith('v') ? version.slice(1) : version

const resolveBadgeTone = (view: ServiceView): ServiceTone => {
  switch (view.kind) {
    case 'loading':
    case 'busy':
      return 'neutral'
    case 'not_installed':
    case 'stopped':
      return view.modeEnabled ? 'tertiary' : 'neutral'
    case 'ready':
      return view.fallback ? 'tertiary' : 'primary'
    case 'incompatible':
    case 'exhausted':
    case 'unknown':
      return 'error'
  }
}

const getBusyStatusLabel = (busy: ServiceBusyPhase | null) => {
  switch (busy) {
    case 'installing':
      return m.settings_system_proxy_system_service_ctrl_status_installing()
    case 'starting_daemon':
      return m.settings_system_proxy_system_service_ctrl_status_starting()
    case 'restarting':
      return m.settings_system_proxy_system_service_ctrl_status_restarting()
    case 'uninstalling':
      return m.settings_system_proxy_system_service_ctrl_status_uninstalling()
    default:
      return m.settings_system_proxy_system_service_ctrl_status_checking()
  }
}

const getBusyActionLabel = (busy: ServiceBusyPhase | null) => {
  switch (busy) {
    case 'installing':
      return m.settings_system_proxy_system_service_ctrl_action_install()
    case 'starting_daemon':
      return m.settings_system_proxy_system_service_ctrl_action_start()
    case 'restarting':
      return m.settings_system_proxy_system_service_ctrl_action_restart()
    case 'uninstalling':
      return m.settings_system_proxy_system_service_ctrl_action_uninstall()
    default:
      return m.settings_system_proxy_system_service_ctrl_status_checking()
  }
}

const getBadgeDescriptor = (
  view: ServiceView,
): { tone: ServiceTone; icon: ReactNode; label: string } => {
  const tone = resolveBadgeTone(view)

  switch (view.kind) {
    case 'not_installed':
      return {
        tone,
        icon: <CancelRounded aria-hidden />,
        label:
          m.settings_system_proxy_system_service_ctrl_status_not_installed(),
      }
    case 'stopped':
      return {
        tone,
        icon: <PauseCircleRounded aria-hidden />,
        label: m.settings_system_proxy_system_service_ctrl_status_stopped(),
      }
    case 'ready':
      return {
        tone,
        icon: <CheckCircleRounded aria-hidden />,
        label: m.settings_system_proxy_system_service_ctrl_status_running(),
      }
    case 'incompatible':
      return {
        tone,
        icon: <UpgradeRounded aria-hidden />,
        label:
          m.settings_system_proxy_system_service_ctrl_status_needs_update(),
      }
    case 'busy':
      return {
        tone,
        icon: <CircularProgress indeterminate className="size-3.5" />,
        label: getBusyStatusLabel(view.busy),
      }
    case 'exhausted':
      return {
        tone,
        icon: <ErrorRounded aria-hidden />,
        label: m.settings_system_proxy_system_service_ctrl_status_exhausted(),
      }
    case 'unknown':
    case 'loading':
      return {
        tone,
        icon: <HelpRounded aria-hidden />,
        label: m.settings_system_proxy_system_service_ctrl_status_unknown(),
      }
  }
}

const getAppSummaryText = (view: ServiceView) => {
  switch (view.kind) {
    case 'not_installed':
      return m.settings_system_proxy_system_service_ctrl_summary_not_installed()
    case 'stopped':
      return m.settings_system_proxy_system_service_ctrl_summary_stopped()
    case 'ready':
      if (view.modeEnabled && view.coreHost === 'service') {
        return m.settings_system_proxy_system_service_ctrl_summary_ready_hosting()
      }

      return m.settings_system_proxy_system_service_ctrl_summary_ready_idle()
    case 'incompatible':
      if (view.serviceVersion && view.requiredVersion) {
        return m.settings_system_proxy_system_service_ctrl_summary_incompatible(
          {
            version: stripLeadingV(view.serviceVersion),
            required: stripLeadingV(view.requiredVersion),
          },
        )
      }

      return m.settings_system_proxy_system_service_ctrl_summary_unparsable()
    case 'busy':
      return m.settings_system_proxy_system_service_ctrl_summary_busy()
    case 'exhausted':
      return m.settings_system_proxy_system_service_ctrl_summary_exhausted({
        count: view.restartAttempts,
      })
    case 'unknown':
      return m.settings_system_proxy_system_service_ctrl_summary_unknown()
    case 'loading':
      return ''
  }
}

/** What differs where the app manages the service through root. */
const getMobileSummaryText = (view: ServiceView): string | null => {
  switch (view.kind) {
    case 'not_installed':
      return m.settings_system_proxy_system_service_ctrl_summary_not_installed_mobile()
    case 'incompatible':
      return m.service_module_state_with_hint({
        state: getAppSummaryText(view),
        hint: m.service_module_hint_update(),
      })
    case 'busy':
      return m.settings_system_proxy_system_service_ctrl_summary_busy_mobile()
    default:
      return null
  }
}

const getSummaryText = (
  view: ServiceView,
  management: ServiceManagement,
  isMobileApp: boolean,
) => {
  if (management === 'none') {
    return m.settings_system_proxy_system_service_ctrl_summary_desktop_only()
  }

  const mobile = isMobileApp ? getMobileSummaryText(view) : null

  return mobile ?? getAppSummaryText(view)
}

const getFallbackText = (view: ServiceView): string | null => {
  if (!view.fallback) {
    return null
  }

  switch (view.kind) {
    case 'not_installed':
      return m.settings_system_proxy_system_service_ctrl_fallback_not_installed()
    case 'stopped':
    case 'exhausted':
      return m.settings_system_proxy_system_service_ctrl_fallback_stopped()
    case 'incompatible':
      return m.settings_system_proxy_system_service_ctrl_fallback_incompatible()
    case 'ready':
      return m.settings_system_proxy_system_service_ctrl_fallback_unavailable()
    default:
      return null
  }
}

const getFailureTitle = (operation: ServiceOperation) => {
  switch (operation) {
    case 'install':
      return m.settings_system_proxy_system_service_ctrl_failed_install()
    case 'start':
      return m.settings_system_proxy_system_service_ctrl_failed_start()
    case 'restart':
      return m.settings_system_proxy_system_service_ctrl_failed_restart()
    case 'stop':
      return m.settings_system_proxy_system_service_ctrl_failed_stop()
    case 'update':
      return m.settings_system_proxy_system_service_ctrl_failed_update()
    case 'uninstall':
      return m.settings_system_proxy_system_service_ctrl_failed_uninstall()
    case 'enable_mode':
      return m.settings_system_proxy_system_service_ctrl_failed_enable_mode()
    case 'disable_mode':
      return m.settings_system_proxy_system_service_ctrl_failed_disable_mode()
  }
}

const getPrimaryAction = (
  view: ServiceView,
): { label: string; operation: ServiceOperation } | null => {
  switch (view.kind) {
    case 'not_installed':
      return {
        label: m.settings_system_proxy_system_service_ctrl_action_install(),
        operation: 'install',
      }
    case 'stopped':
      return {
        label: m.settings_system_proxy_system_service_ctrl_action_start(),
        operation: 'start',
      }
    case 'ready':
      if (!view.fallback) {
        return null
      }

      return {
        label: m.settings_system_proxy_system_service_ctrl_action_restart(),
        operation: 'restart',
      }
    case 'incompatible':
      return {
        label: m.settings_system_proxy_system_service_ctrl_action_update(),
        operation: 'update',
      }
    case 'exhausted':
      return {
        label:
          m.settings_system_proxy_system_service_ctrl_action_restart_exhausted(),
        operation: 'start',
      }
    default:
      return null
  }
}

const ServiceStatusBadge = ({ view }: { view: ServiceView }) => {
  if (view.kind === 'loading') {
    return (
      <Skeleton
        variant="rounded"
        className="h-6 w-16 rounded-full"
        data-slot="system-service-status-badge"
      />
    )
  }

  const descriptor = getBadgeDescriptor(view)

  return (
    <Badge
      variant={descriptor.tone}
      size="md"
      data-slot="system-service-status-badge"
    >
      {descriptor.icon}
      <span>{descriptor.label}</span>
    </Badge>
  )
}

const getVersionFactLabel = (view: ServiceView): string | null => {
  if (view.serviceVersion) {
    return m.settings_system_proxy_system_service_ctrl_fact_service_version({
      version: formatVersionTag(view.serviceVersion),
    })
  }

  if (view.bundledVersion) {
    return m.settings_system_proxy_system_service_ctrl_fact_bundled_version({
      version: formatVersionTag(view.bundledVersion),
    })
  }

  return null
}

const getHostFactLabel = (view: ServiceView): string | null => {
  if (view.coreHost === 'service') {
    return m.settings_system_proxy_system_service_ctrl_fact_core_host_service()
  }

  if (view.coreHost === 'local') {
    return m.settings_system_proxy_system_service_ctrl_fact_core_host_local()
  }

  return null
}

const ServiceFacts = ({ view }: { view: ServiceView }) => {
  if (view.kind === 'loading') {
    return null
  }

  const versionLabel = getVersionFactLabel(view)
  const hostLabel = getHostFactLabel(view)

  if (!versionLabel && !hostLabel) {
    return null
  }

  return (
    <div
      className="flex flex-wrap items-center gap-2"
      data-slot="system-service-facts"
    >
      {versionLabel && (
        <Badge variant="outline" size="md">
          {versionLabel}
        </Badge>
      )}

      {hostLabel && (
        <Badge variant="outline" size="md">
          {hostLabel}
        </Badge>
      )}
    </div>
  )
}

const ServiceNotice = ({
  view,
  showManualCommands,
}: {
  view: ServiceView
  showManualCommands: boolean
}) => {
  const { failure } = useServiceOperation()
  const isMobileApp = useMatchesPlatform('mobile')

  if (failure) {
    return (
      <Alert
        variant="tonal"
        tone="error"
        icon={<ErrorRounded />}
        data-slot="system-service-notice"
      >
        <AlertContent>
          <AlertTitle>{getFailureTitle(failure.operation)}</AlertTitle>

          <AlertDescription className="flex flex-col items-start gap-2">
            <span className="break-words">{formatError(failure.error)}</span>

            {isMobileApp && (
              <span>
                {m.settings_system_proxy_system_service_ctrl_failure_hint_mobile()}
              </span>
            )}

            {showManualCommands && (
              <DialogTrigger asChild>
                <button
                  type="button"
                  className={cn(
                    'cursor-pointer font-medium underline underline-offset-4',
                    'rounded-extra-small focus-visible:outline-2',
                    'focus-visible:outline-on-error-container focus-visible:outline-offset-2',
                  )}
                >
                  {m.settings_system_proxy_system_service_ctrl_manual_command_link()}
                </button>
              </DialogTrigger>
            )}
          </AlertDescription>
        </AlertContent>
      </Alert>
    )
  }

  const fallbackText = getFallbackText(view)

  if (!fallbackText) {
    return null
  }

  return (
    <Alert
      variant="tonal"
      tone="warning"
      icon={<WarningRounded />}
      data-slot="system-service-notice"
    >
      <AlertContent>
        <AlertDescription>{fallbackText}</AlertDescription>
      </AlertContent>
    </Alert>
  )
}

const ServicePrimaryAction = ({
  view,
  managedByApp,
}: {
  view: ServiceView
  managedByApp: boolean
}) => {
  const { pending, failure, run } = useServiceOperation()

  if (!managedByApp || view.kind === 'loading') {
    return null
  }

  if (view.kind === 'busy') {
    return (
      <Button
        variant="flat"
        loading
        disabled
        data-slot="system-service-primary-action"
      >
        {getBusyActionLabel(view.busy)}
      </Button>
    )
  }

  if (failure) {
    return (
      <Button
        variant="flat"
        loading={pending !== null}
        disabled={pending !== null}
        onClick={() => {
          run(failure.operation)
        }}
        data-slot="system-service-primary-action"
      >
        {m.settings_system_proxy_system_service_ctrl_action_retry()}
      </Button>
    )
  }

  const action = getPrimaryAction(view)

  if (!action) {
    return null
  }

  return (
    <Button
      variant="flat"
      loading={pending !== null}
      disabled={pending !== null}
      onClick={() => {
        run(action.operation)
      }}
      data-slot="system-service-primary-action"
    >
      {action.label}
    </Button>
  )
}

export default function SystemServiceCard() {
  const view = useServiceView()
  const management = useServiceManagement()
  const managedByApp = management === 'app'
  // A phone has no terminal to run the commands in.
  const isMobileApp = useMatchesPlatform('mobile')
  const showManualCommands = managedByApp && !isMobileApp
  const tone = resolveBadgeTone(view)

  // The manual commands open from the error notice and from the menu.
  return (
    <Dialog>
      <SettingsCard data-slot="system-service-card">
        <SettingsCardContent className="gap-4">
          <div
            className="flex items-start gap-4"
            data-slot="system-service-card-header"
          >
            <div className={serviceLeadingVariants({ tone })} aria-hidden>
              <DnsRounded />
            </div>

            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-base leading-snug font-medium">
                  {m.settings_system_proxy_system_service_ctrl_title()}
                </p>

                <ServiceStatusBadge view={view} />
              </div>

              {view.kind === 'loading' ? (
                <Skeleton variant="text" className="h-4 w-48 max-w-full" />
              ) : (
                <p className="text-on-surface-variant text-sm leading-snug">
                  {getSummaryText(view, management, isMobileApp)}
                </p>
              )}
            </div>
          </div>

          <ServiceFacts view={view} />

          <ServiceNotice view={view} showManualCommands={showManualCommands} />
        </SettingsCardContent>

        {view.kind !== 'loading' && (
          <SettingsCardFooter className="flex-row flex-wrap items-center">
            <ReadOnlyScope permissions={['system:write']} banner={false}>
              <ServicePrimaryAction view={view} managedByApp={managedByApp} />
            </ReadOnlyScope>

            <ServiceActionsMenu view={view} />
          </SettingsCardFooter>
        )}
      </SettingsCard>

      {showManualCommands && <ServiceManualCommandDialog />}
    </Dialog>
  )
}
