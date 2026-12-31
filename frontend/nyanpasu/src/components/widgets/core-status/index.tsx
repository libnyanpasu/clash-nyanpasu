import MemoryOutlineRounded from '~icons/material-symbols/memory-outline-rounded'
import { useContext, useEffect, useState } from 'react'
import {
  canCallCommand,
  CapabilitiesContext,
  permits,
} from '@/components/auth/capabilities'
import { useBlockTask } from '@/components/providers/block-task-provider'
import { m } from '@/paraglide/messages'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import {
  ClashCores,
  useClashCores,
  useCoreView,
  useRestartCore,
  useSetting,
  type CoreView,
} from '@nyanpasu/query'
import {
  defineWidget,
  useWidgetConfig,
  useWidgetConfigActions,
  useWidgetInteractive,
} from '../core'
import { DEFAULT_WIDGET_CONFIGS, WidgetId } from '../widget-config'
import { ConfigToggle } from '../widget-config-fields'
import { ConfigGroup } from '../widget-config-row'
import { CoreStatusCard } from './core-status-card'

const PREVIEW_NOW = Date.UTC(2026, 11, 8, 12, 0, 0)

const PREVIEW_CORE_VIEW: CoreView = {
  kind: 'running',
  host: 'service',
  handingOffTo: null,
  controller: 'NamedPipe',
  restartAttempt: null,
  hasStopReason: false,
  runningSince: PREVIEW_NOW - 3 * 60 * 60 * 1000,
  service: {
    kind: 'ready',
    busy: null,
    modeEnabled: true,
    coreHost: 'service',
    fallback: false,
    bundledVersion: '2.0.3',
    serviceVersion: '2.0.3',
    requiredVersion: null,
    restartAttempts: 0,
    canUninstall: false,
  },
  networkAtRisk: null,
  tunInactive: false,
}

function useUptimeNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!active) {
      return
    }

    setNow(Date.now())

    const timer = window.setInterval(() => {
      setNow(Date.now())
    }, 30_000)

    return () => window.clearInterval(timer)
  }, [active])

  return now
}

function CoreShortcutsLive() {
  const config = useWidgetConfig(WidgetId.CoreShortcuts)
  const interactive = useWidgetInteractive()
  const capabilities = useContext(CapabilitiesContext)
  const canRestartCore = capabilities
    ? permits(capabilities.permissions, 'system:write')
    : true

  const { value: currentCoreKey } = useSetting('core')
  const { query } = useClashCores({
    details: false,
    enabled:
      Boolean(currentCoreKey) &&
      (!capabilities ||
        canCallCommand(capabilities, 'list_core_slots_summary')),
  })
  const slot = currentCoreKey ? query.data?.[currentCoreKey]?.slot : undefined
  const currentVersion = slot?.version ?? undefined
  const notInstalled =
    useMatchesPlatform('openwrt') && slot?.source === 'missing'
  const currentCoreName = currentCoreKey
    ? ClashCores[currentCoreKey]
    : undefined

  const { view, summaryError, refetch, isRefetching } = useCoreView()
  const restartCoreMutation = useRestartCore()
  const now = useUptimeNow(view.runningSince != null)

  const [restartFailed, setRestartFailed] = useState(false)

  useEffect(() => {
    if (
      view.kind === 'starting' ||
      view.kind === 'running' ||
      view.kind === 'fallback'
    ) {
      setRestartFailed(false)
    }
  }, [view.kind])

  const restartTask = useBlockTask('core-manager-restart-sidecar', async () => {
    setRestartFailed(false)

    try {
      await restartCoreMutation.mutateAsync()
    } catch {
      setRestartFailed(true)
    }
  })

  return (
    <CoreStatusCard
      view={view}
      config={config}
      coreName={currentCoreName}
      coreVersion={currentVersion}
      now={now}
      interactive={interactive}
      canRestartCore={canRestartCore}
      summaryError={summaryError}
      notInstalled={notInstalled}
      restartPending={restartTask.isPending}
      restartFailed={restartFailed}
      retryPending={isRefetching}
      onRestartCore={() => {
        restartTask.execute()
      }}
      onRetryStatus={() => {
        refetch()
      }}
    />
  )
}

function CoreShortcutsPreview() {
  const config = useWidgetConfig(WidgetId.CoreShortcuts)
  return (
    <CoreStatusCard
      view={PREVIEW_CORE_VIEW}
      config={config}
      coreName="Mihomo"
      coreVersion="v1.19.12"
      now={PREVIEW_NOW}
      interactive={false}
    />
  )
}

function CoreShortcutsConfigForm() {
  const { config, disabled, updateConfig } = useWidgetConfigActions(
    WidgetId.CoreShortcuts,
  )

  return (
    <ConfigGroup>
      <ConfigToggle
        label={m.dashboard_widget_core_shortcuts_config_version()}
        checked={config.showVersion}
        disabled={disabled}
        onChange={(showVersion) => updateConfig({ showVersion })}
      />
      <ConfigToggle
        label={m.dashboard_widget_core_shortcuts_config_channel()}
        checked={config.showChannel}
        disabled={disabled}
        onChange={(showChannel) => updateConfig({ showChannel })}
      />
    </ConfigGroup>
  )
}

export const coreShortcutsWidget = defineWidget({
  id: WidgetId.CoreShortcuts,
  category: 'controls',
  title: m.dashboard_widget_core_status,
  description: m.dashboard_widget_core_status_description,
  icon: MemoryOutlineRounded,
  size: { minW: 4, minH: 2, defaultW: 4, defaultH: 2 },
  defaultConfig: DEFAULT_WIDGET_CONFIGS[WidgetId.CoreShortcuts],
  Component: CoreShortcutsLive,
  Preview: CoreShortcutsPreview,
  ConfigForm: CoreShortcutsConfigForm,
})

export { CoreStatusCard, type CoreStatusCardProps } from './core-status-card'
