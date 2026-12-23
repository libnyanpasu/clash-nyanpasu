import ArrowDownwardRounded from '~icons/material-symbols/arrow-downward-rounded'
import ArrowUpwardRounded from '~icons/material-symbols/arrow-upward-rounded'
import MemoryOutlineRounded from '~icons/material-symbols/memory-outline-rounded'
import SettingsEthernetRounded from '~icons/material-symbols/settings-ethernet-rounded'
import SwapVertRounded from '~icons/material-symbols/swap-vert-rounded'
import type { ReactNode } from 'react'
import { Sparkline } from '@nyanpasu/ui/sparkline'
import { m } from '@/paraglide/messages'
import { formatBytes } from '@/utils/format-bytes'
import {
  MAX_TRAFFIC_HISTORY,
  useClashConnections,
  useClashMemory,
  useClashTraffic,
} from '@nyanpasu/query'
import { cn } from '@nyanpasu/utils'
import {
  defineWidget,
  useWidgetConfig,
  useWidgetConfigActions,
  useWidgetSize,
  Widget,
  WidgetContent,
  WidgetHeader,
  WidgetMeta,
  WidgetMetric,
  WidgetTitle,
} from './core'
import {
  DEFAULT_WIDGET_CONFIGS,
  WidgetId,
  type TrafficLayout,
  type TrafficMode,
  type TrafficUnit,
} from './widget-config'
import {
  ConfigChoice,
  ConfigStepper,
  ConfigToggle,
} from './widget-config-fields'
import { ConfigGroup } from './widget-config-row'

const padData = (data: (number | undefined)[] = [], max: number) =>
  Array(Math.max(0, max - data.length))
    .fill(0)
    .concat(data.slice(-max))

// Samples arrive several times a second. Only these leaves read them, so a
// sample re-renders the chart and the figures, not the widget around them.

const chartClass = 'absolute inset-0 z-0'

const PREVIEW_DOWN_TRAFFIC = [
  180_000, 240_000, 210_000, 420_000, 360_000, 510_000, 460_000, 720_000,
]
const PREVIEW_UP_TRAFFIC = [
  45_000, 60_000, 52_000, 90_000, 78_000, 120_000, 135_000, 180_000,
]
const PREVIEW_CONNECTIONS = [4, 6, 5, 8, 7, 10, 9, 12]
const PREVIEW_MEMORY = [420, 448, 462, 456, 492, 510, 536, 560].map(
  (mebibytes) => mebibytes * 1024 * 1024,
)

function SparklineView({
  chart,
  title,
  children,
}: {
  chart?: ReactNode
  title?: ReactNode
  children: ReactNode
}) {
  return (
    <Widget
      scaling="proportional"
      data-widget-kind="sparkline"
      data-slot="widget-sparkline-card"
    >
      {chart}

      <WidgetHeader>{title ?? <WidgetTitle />}</WidgetHeader>

      <WidgetContent layout="spread">{children}</WidgetContent>
    </Widget>
  )
}

function formatTrafficRate(bytes: number, unit: TrafficUnit) {
  return `${formatBytes(bytes, {
    standard: unit === 'bits' ? 'si' : 'iec',
    bits: unit === 'bits',
  })}/s`
}

function TrafficHeaderTitle({ mode }: { mode: TrafficMode }) {
  if (mode === 'down') {
    return (
      <WidgetTitle icon={ArrowDownwardRounded}>
        {m.dashboard_widget_traffic_download()}
      </WidgetTitle>
    )
  }

  if (mode === 'up') {
    return (
      <WidgetTitle icon={ArrowUpwardRounded}>
        {m.dashboard_widget_traffic_upload()}
      </WidgetTitle>
    )
  }

  return (
    <WidgetTitle icon={SwapVertRounded}>
      {m.dashboard_widget_traffic()}
    </WidgetTitle>
  )
}

function TrafficChart({ mode }: { mode: TrafficMode }) {
  const { data: clashTraffic } = useClashTraffic()

  if (mode === 'both') {
    return (
      <Sparkline
        data={padData(
          clashTraffic?.map((item) => item.down),
          MAX_TRAFFIC_HISTORY,
        )}
        secondaryData={padData(
          clashTraffic?.map((item) => item.up),
          MAX_TRAFFIC_HISTORY,
        )}
        tone="primary"
        secondaryTone="tertiary"
        className={chartClass}
      />
    )
  }

  return (
    <Sparkline
      data={padData(
        clashTraffic?.map((item) => item[mode]),
        MAX_TRAFFIC_HISTORY,
      )}
      className={chartClass}
    />
  )
}

function TrafficRate({
  direction,
  unit,
}: {
  direction: 'up' | 'down'
  unit: TrafficUnit
}) {
  const { data: clashTraffic } = useClashTraffic()

  return formatTrafficRate(clashTraffic?.at(-1)?.[direction] ?? 0, unit)
}

function TrafficTotal({ field }: { field: 'downloadTotal' | 'uploadTotal' }) {
  const { data: clashConnections } = useClashConnections()

  const total = clashConnections?.at(-1)?.[field]

  return (
    total !== undefined &&
    m.dashboard_widget_traffic_total({
      value: formatBytes(total),
    })
  )
}

function DualTrafficEntry({
  direction,
  layout,
  rate,
  total,
  showTotal,
  className,
}: {
  direction: 'down' | 'up'
  layout: 'vertical' | 'horizontal'
  rate: ReactNode
  total: ReactNode
  showTotal: boolean
  className?: string
}) {
  const Icon = direction === 'down' ? ArrowDownwardRounded : ArrowUpwardRounded
  const label =
    direction === 'down'
      ? m.dashboard_widget_traffic_download()
      : m.dashboard_widget_traffic_upload()
  const toneClass = direction === 'down' ? 'text-primary' : 'text-tertiary'

  if (layout === 'horizontal') {
    return (
      <div
        data-slot="widget-traffic-entry"
        data-direction={direction}
        className={cn('flex min-w-0 flex-col gap-[var(--w-gap-xs)]', className)}
      >
        <div className="flex min-w-0 items-center gap-[var(--w-gap-xs)]">
          <Icon
            aria-hidden="true"
            className={cn('size-[var(--w-icon-sm)] shrink-0', toneClass)}
          />
          <span className="text-on-surface-variant truncate text-[length:var(--w-text-meta)] font-medium">
            {label}
          </span>
        </div>

        <div
          data-slot="widget-traffic-rate"
          className="text-[length:clamp(1.125rem,13cqmin,3rem)] leading-none font-bold text-nowrap tabular-nums text-shadow-md"
        >
          {rate}
        </div>

        {showTotal && (
          <WidgetMeta data-slot="widget-traffic-total" className="truncate">
            {total}
          </WidgetMeta>
        )}
      </div>
    )
  }

  return (
    <div
      data-slot="widget-traffic-entry"
      data-direction={direction}
      className={cn('flex min-w-0 flex-col gap-[var(--w-gap-xs)]', className)}
    >
      <div className="flex min-w-0 items-center gap-[var(--w-gap-xs)]">
        <Icon
          aria-hidden="true"
          className={cn('size-[var(--w-icon-sm)] shrink-0', toneClass)}
        />
        <span className="sr-only">{label}</span>
        <span
          data-slot="widget-traffic-rate"
          className="text-[length:clamp(1rem,11.5cqmin,2.5rem)] leading-none font-bold text-nowrap tabular-nums text-shadow-md"
        >
          {rate}
        </span>
      </div>

      {showTotal && (
        <WidgetMeta
          data-slot="widget-traffic-total"
          className="truncate pl-[calc(var(--w-icon-sm)+var(--w-gap-xs))]"
        >
          {total}
        </WidgetMeta>
      )}
    </div>
  )
}

function DualTrafficGrid({
  layout,
  showTotal,
  downRate,
  upRate,
  downTotal,
  upTotal,
}: {
  layout: 'vertical' | 'horizontal'
  showTotal: boolean
  downRate: ReactNode
  upRate: ReactNode
  downTotal: ReactNode
  upTotal: ReactNode
}) {
  return (
    <div
      data-slot="widget-traffic-dual"
      data-layout={layout}
      className={
        layout === 'horizontal'
          ? 'grid min-h-0 flex-1 grid-cols-2 items-center gap-[var(--w-gap)]'
          : 'flex min-h-0 flex-1 flex-col justify-center gap-[var(--w-gap-sm)]'
      }
    >
      <DualTrafficEntry
        direction="down"
        layout={layout}
        rate={downRate}
        total={downTotal}
        showTotal={showTotal}
      />

      <DualTrafficEntry
        direction="up"
        layout={layout}
        rate={upRate}
        total={upTotal}
        showTotal={showTotal}
        className={
          layout === 'horizontal'
            ? 'border-outline-variant/40 border-l pl-[var(--w-gap)]'
            : undefined
        }
      />
    </div>
  )
}

function DualTrafficAutoGrid(
  props: Omit<Parameters<typeof DualTrafficGrid>[0], 'layout'>,
) {
  const { aspect } = useWidgetSize()
  const layout = aspect === 'wide' ? 'horizontal' : 'vertical'

  return <DualTrafficGrid {...props} layout={layout} />
}

function DualTrafficBody({
  layout,
  ...rest
}: Omit<Parameters<typeof DualTrafficGrid>[0], 'layout'> & {
  layout: TrafficLayout
}) {
  if (layout === 'auto') {
    return <DualTrafficAutoGrid {...rest} />
  }

  return <DualTrafficGrid {...rest} layout={layout} />
}

function TrafficLive() {
  const config = useWidgetConfig(WidgetId.Traffic)

  return (
    <SparklineView
      title={<TrafficHeaderTitle mode={config.mode} />}
      chart={config.showChart && <TrafficChart mode={config.mode} />}
    >
      {config.mode === 'both' ? (
        <DualTrafficBody
          layout={config.layout}
          showTotal={config.showTotal}
          downRate={<TrafficRate direction="down" unit={config.unit} />}
          upRate={<TrafficRate direction="up" unit={config.unit} />}
          downTotal={<TrafficTotal field="downloadTotal" />}
          upTotal={<TrafficTotal field="uploadTotal" />}
        />
      ) : (
        <>
          <div className="flex min-h-0 flex-1 items-center">
            <WidgetMetric>
              <TrafficRate direction={config.mode} unit={config.unit} />
            </WidgetMetric>
          </div>

          {config.showTotal && (
            <WidgetMeta>
              <TrafficTotal
                field={config.mode === 'down' ? 'downloadTotal' : 'uploadTotal'}
              />
            </WidgetMeta>
          )}
        </>
      )}
    </SparklineView>
  )
}

function TrafficPreview() {
  const config = useWidgetConfig(WidgetId.Traffic)
  const downLatest = 720_000
  const upLatest = 180_000
  const downTotal = 86_400_000
  const upTotal = 12_800_000

  return (
    <SparklineView
      title={<TrafficHeaderTitle mode={config.mode} />}
      chart={
        config.showChart &&
        (config.mode === 'both' ? (
          <Sparkline
            data={PREVIEW_DOWN_TRAFFIC}
            secondaryData={PREVIEW_UP_TRAFFIC}
            tone="primary"
            secondaryTone="tertiary"
            className={chartClass}
          />
        ) : (
          <Sparkline
            data={
              config.mode === 'down' ? PREVIEW_DOWN_TRAFFIC : PREVIEW_UP_TRAFFIC
            }
            className={chartClass}
          />
        ))
      }
    >
      {config.mode === 'both' ? (
        <DualTrafficBody
          layout={config.layout}
          showTotal={config.showTotal}
          downRate={formatTrafficRate(downLatest, config.unit)}
          upRate={formatTrafficRate(upLatest, config.unit)}
          downTotal={m.dashboard_widget_traffic_total({
            value: formatBytes(downTotal),
          })}
          upTotal={m.dashboard_widget_traffic_total({
            value: formatBytes(upTotal),
          })}
        />
      ) : (
        <>
          <div className="flex min-h-0 flex-1 items-center">
            <WidgetMetric>
              {formatTrafficRate(
                config.mode === 'down' ? downLatest : upLatest,
                config.unit,
              )}
            </WidgetMetric>
          </div>

          {config.showTotal && (
            <WidgetMeta>
              {m.dashboard_widget_traffic_total({
                value: formatBytes(
                  config.mode === 'down' ? downTotal : upTotal,
                ),
              })}
            </WidgetMeta>
          )}
        </>
      )}
    </SparklineView>
  )
}

function ConnectionsLive() {
  const config = useWidgetConfig(WidgetId.Connections)
  const { data: clashConnections } = useClashConnections()

  return (
    <SparklineView
      chart={
        config.showChart && (
          <Sparkline
            data={padData(
              clashConnections?.map((item) => item.connectionCount),
              config.samples,
            )}
            className={chartClass}
          />
        )
      }
    >
      <div className="flex min-h-0 flex-1 items-center">
        <WidgetMetric>
          {clashConnections?.at(-1)?.connectionCount ?? 0}
        </WidgetMetric>
      </div>
    </SparklineView>
  )
}

function ConnectionsPreview() {
  const config = useWidgetConfig(WidgetId.Connections)

  return (
    <SparklineView
      chart={
        config.showChart && (
          <Sparkline data={PREVIEW_CONNECTIONS} className={chartClass} />
        )
      }
    >
      <div className="flex min-h-0 flex-1 items-center">
        <WidgetMetric>12</WidgetMetric>
      </div>
    </SparklineView>
  )
}

function MemoryLive() {
  const config = useWidgetConfig(WidgetId.Memory)
  const { data: clashMemory } = useClashMemory()

  return (
    <SparklineView
      chart={
        config.showChart && (
          <Sparkline
            data={padData(
              clashMemory?.map((item) => item.inuse),
              config.samples,
            )}
            className={chartClass}
          />
        )
      }
    >
      <div className="flex min-h-0 flex-1 items-center">
        <WidgetMetric>
          {formatBytes(clashMemory?.at(-1)?.inuse ?? 0)}
        </WidgetMetric>
      </div>
    </SparklineView>
  )
}

function MemoryPreview() {
  const config = useWidgetConfig(WidgetId.Memory)

  return (
    <SparklineView
      chart={
        config.showChart && (
          <Sparkline data={PREVIEW_MEMORY} className={chartClass} />
        )
      }
    >
      <div className="flex min-h-0 flex-1 items-center">
        <WidgetMetric>{formatBytes(PREVIEW_MEMORY.at(-1)!)}</WidgetMetric>
      </div>
    </SparklineView>
  )
}

function TrafficConfigForm() {
  const { config, disabled, updateConfig } = useWidgetConfigActions()

  if (config.type !== WidgetId.Traffic) {
    return null
  }

  return (
    <ConfigGroup>
      <ConfigChoice
        label={m.dashboard_widget_traffic_config_mode()}
        value={config.mode}
        disabled={disabled}
        options={[
          {
            value: 'both',
            label: m.dashboard_widget_traffic_config_mode_both(),
          },
          {
            value: 'down',
            label: m.dashboard_widget_traffic_download(),
          },
          {
            value: 'up',
            label: m.dashboard_widget_traffic_upload(),
          },
        ]}
        onChange={(mode) => updateConfig({ mode })}
      />
      <ConfigChoice
        label={m.dashboard_widget_traffic_config_layout()}
        value={config.layout}
        disabled={disabled || config.mode !== 'both'}
        options={[
          {
            value: 'auto',
            label: m.dashboard_widget_traffic_config_layout_auto(),
          },
          {
            value: 'vertical',
            label: m.dashboard_widget_traffic_config_layout_vertical(),
          },
          {
            value: 'horizontal',
            label: m.dashboard_widget_traffic_config_layout_horizontal(),
          },
        ]}
        onChange={(layout) => updateConfig({ layout })}
      />
      <ConfigToggle
        label={m.dashboard_widget_sparkline_config_chart()}
        checked={config.showChart}
        disabled={disabled}
        onChange={(showChart) => updateConfig({ showChart })}
      />
      <ConfigToggle
        label={m.dashboard_widget_traffic_config_total()}
        checked={config.showTotal}
        disabled={disabled}
        onChange={(showTotal) => updateConfig({ showTotal })}
      />
      <ConfigChoice
        label={m.dashboard_widget_traffic_config_speed_unit()}
        value={config.unit}
        disabled={disabled}
        options={[
          { value: 'bytes', label: 'B/s' },
          { value: 'bits', label: 'bit/s' },
        ]}
        onChange={(unit) => updateConfig({ unit })}
      />
    </ConfigGroup>
  )
}

function HistoryConfigForm() {
  const { config, disabled, updateConfig } = useWidgetConfigActions()

  if (config.type !== WidgetId.Memory && config.type !== WidgetId.Connections) {
    return null
  }

  return (
    <ConfigGroup>
      <ConfigToggle
        label={m.dashboard_widget_sparkline_config_chart()}
        checked={config.showChart}
        disabled={disabled}
        onChange={(showChart) => updateConfig({ showChart })}
      />
      <ConfigStepper
        label={m.dashboard_widget_sparkline_config_samples()}
        value={config.samples}
        range={[2, 32]}
        disabled={disabled || !config.showChart}
        onChange={(samples) => updateConfig({ samples })}
      />
    </ConfigGroup>
  )
}

export const trafficWidget = defineWidget({
  id: WidgetId.Traffic,
  category: 'realtime',
  title: m.dashboard_widget_traffic,
  description: m.dashboard_widget_traffic_description,
  icon: SwapVertRounded,
  size: { minW: 2, minH: 2, defaultW: 3, defaultH: 2 },
  defaultConfig: DEFAULT_WIDGET_CONFIGS[WidgetId.Traffic],
  Component: TrafficLive,
  Preview: TrafficPreview,
  ConfigForm: TrafficConfigForm,
})

export const connectionsWidget = defineWidget({
  id: WidgetId.Connections,
  category: 'realtime',
  title: m.dashboard_widget_connections,
  description: m.dashboard_widget_connections_description,
  icon: SettingsEthernetRounded,
  size: { minW: 2, minH: 2, defaultW: 2, defaultH: 2 },
  defaultConfig: DEFAULT_WIDGET_CONFIGS[WidgetId.Connections],
  Component: ConnectionsLive,
  Preview: ConnectionsPreview,
  ConfigForm: HistoryConfigForm,
})

export const memoryWidget = defineWidget({
  id: WidgetId.Memory,
  category: 'realtime',
  title: m.dashboard_widget_memory,
  description: m.dashboard_widget_memory_description,
  icon: MemoryOutlineRounded,
  size: { minW: 2, minH: 2, defaultW: 2, defaultH: 2 },
  defaultConfig: DEFAULT_WIDGET_CONFIGS[WidgetId.Memory],
  Component: MemoryLive,
  Preview: MemoryPreview,
  ConfigForm: HistoryConfigForm,
})
