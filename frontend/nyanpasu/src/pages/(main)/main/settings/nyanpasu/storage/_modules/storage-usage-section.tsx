import RefreshRounded from '~icons/material-symbols/refresh-rounded'
import WarningRounded from '~icons/material-symbols/warning-rounded'
import { Card, CardContent } from '@nyanpasu/ui/card'
import {
  Item,
  ItemAction,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemLeading,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
  ItemTitle,
} from '@nyanpasu/ui/item-group'
import {
  StorageBar,
  StorageBarLegend,
  StorageBarLegendItem,
  StorageBarLegendLabel,
  StorageBarLegendValue,
  StorageBarSegment,
  StorageBarTrack,
} from '@nyanpasu/ui/storage-bar'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nyanpasu/ui/tooltip'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import { formatDate } from '@/utils/date'
import { formatBytes } from '@/utils/format-bytes'
import { useAppDirs } from '@nyanpasu/query'
import type { RootUsage, StorageUsage } from '@nyanpasu/rpc/types'
import { STORAGE_USAGE_CATEGORIES } from './storage-usage-categories'
import { StorageValuePlaceholder } from './storage-value-placeholder'

const totalBytes = (usage: StorageUsage) =>
  usage.categories.reduce((sum, { bytes }) => sum + bytes, 0)

const totalFiles = (usage: StorageUsage) =>
  usage.categories.reduce((sum, { files }) => sum + files, 0)

/** A root that could not be read, or read only in part, makes the total a floor. */
const isIncomplete = (usage: StorageUsage) =>
  usage.roots.some(
    ({ status, unreadable }) => status !== 'measured' || unreadable > 0,
  )

const formatShare = (bytes: number, total: number) =>
  new Intl.NumberFormat(getLocale(), {
    style: 'percent',
    maximumFractionDigits: 1,
  }).format(total > 0 ? bytes / total : 0)

const describeUsage = (usage: StorageUsage) =>
  new Intl.ListFormat(getLocale(), { type: 'unit' }).format(
    usage.categories.map(({ category, bytes }) =>
      m.settings_storage_usage_segment({
        name: STORAGE_USAGE_CATEGORIES[category].label(),
        size: formatBytes(bytes),
      }),
    ),
  )

const rootSize = (root: RootUsage | undefined) => {
  if (root?.status !== 'measured') {
    return m.settings_storage_location_unavailable()
  }

  return formatBytes(root.bytes)
}

/** The running total while the walk goes on. */
function StorageUsageRunningTotal({ usage }: { usage: StorageUsage }) {
  return (
    <div className="flex flex-col gap-1" data-slot="storage-usage-total">
      <p className="text-on-surface text-3xl leading-10 tabular-nums">
        {formatBytes(totalBytes(usage))}
      </p>

      <p className="text-on-surface-variant text-sm tabular-nums">
        {m.settings_storage_usage_progress({ count: totalFiles(usage) })}
      </p>
    </div>
  )
}

function StorageUsageTotal({
  usage,
  failed,
}: {
  usage: StorageUsage | undefined
  failed: boolean
}) {
  if (usage && !usage.done) {
    return <StorageUsageRunningTotal usage={usage} />
  }

  if (usage) {
    const total = formatBytes(totalBytes(usage))
    const config = usage.roots.find(({ root }) => root === 'config')
    const data = usage.roots.find(({ root }) => root === 'data')

    return (
      <div className="flex flex-col gap-1" data-slot="storage-usage-total">
        <p className="text-on-surface text-3xl leading-10 tabular-nums">
          {isIncomplete(usage)
            ? m.settings_storage_usage_total_at_least({ size: total })
            : total}
        </p>

        <p className="text-on-surface-variant text-sm">
          {m.settings_storage_usage_roots({
            config: rootSize(config),
            data: rootSize(data),
          })}
        </p>
      </div>
    )
  }

  if (failed) {
    return (
      <div className="flex flex-col gap-1" data-slot="storage-usage-total">
        <p className="text-on-surface text-3xl leading-10">—</p>

        <p className="text-error text-sm" role="alert">
          {m.settings_storage_usage_failed()}
        </p>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2" data-slot="storage-usage-total">
      <StorageValuePlaceholder size="total" />

      <StorageValuePlaceholder className="w-48" />
    </div>
  )
}

/** Before the first figures arrive: a pulsing track and every category's name. */
function StorageUsagePendingBar() {
  return (
    <StorageBar>
      <StorageBarTrack
        aria-busy
        aria-label={m.settings_storage_usage_measuring()}
      >
        <StorageBarSegment value={1} tone="neutral" />
      </StorageBarTrack>

      <StorageBarLegend>
        {Object.entries(STORAGE_USAGE_CATEGORIES).map(
          ([category, { tone, label }]) => (
            <StorageBarLegendItem key={category} tone={tone}>
              <StorageBarLegendLabel>{label()}</StorageBarLegendLabel>

              <StorageValuePlaceholder />
            </StorageBarLegendItem>
          ),
        )}
      </StorageBarLegend>
    </StorageBar>
  )
}

/**
 * The categories in the order the backend lists them. While the walk goes on, the
 * segments grow with the running totals and the track pulses.
 */
function StorageUsageBar({ usage }: { usage: StorageUsage | undefined }) {
  if (!usage) {
    return <StorageUsagePendingBar />
  }

  const total = totalBytes(usage)
  const trackLabel = usage.done
    ? describeUsage(usage)
    : m.settings_storage_usage_measuring()

  return (
    <StorageBar>
      <StorageBarTrack aria-busy={!usage.done} aria-label={trackLabel}>
        {total === 0 && !usage.done && (
          <StorageBarSegment value={1} tone="neutral" />
        )}

        {usage.categories.map(({ category, bytes }) => {
          const { tone, label } = STORAGE_USAGE_CATEGORIES[category]

          return (
            <Tooltip key={category}>
              <TooltipTrigger asChild>
                <StorageBarSegment value={bytes} tone={tone} />
              </TooltipTrigger>

              <TooltipContent>
                {m.settings_storage_usage_segment_tooltip({
                  name: label(),
                  size: formatBytes(bytes),
                  share: formatShare(bytes, total),
                })}
              </TooltipContent>
            </Tooltip>
          )
        })}
      </StorageBarTrack>

      <StorageBarLegend>
        {usage.categories.map(({ category, bytes }) => {
          const { tone, label } = STORAGE_USAGE_CATEGORIES[category]

          return (
            <StorageBarLegendItem key={category} tone={tone}>
              <StorageBarLegendLabel>{label()}</StorageBarLegendLabel>

              <StorageBarLegendValue>
                {formatBytes(bytes)}
              </StorageBarLegendValue>
            </StorageBarLegendItem>
          )
        })}
      </StorageBarLegend>
    </StorageBar>
  )
}

function StorageUsageUnreadable({ usage }: { usage: StorageUsage }) {
  const count = usage.roots.reduce((sum, { unreadable }) => sum + unreadable, 0)

  if (count === 0) {
    return null
  }

  const firstPath = usage.roots.find(
    ({ first_unreadable }) => first_unreadable != null,
  )?.first_unreadable

  return (
    <Item data-slot="storage-usage-unreadable">
      <ItemLeading
        variant="tonal"
        className="bg-error-container text-on-error-container"
      >
        <WarningRounded />
      </ItemLeading>

      <ItemContent>
        <ItemTitle>{m.settings_storage_usage_unreadable({ count })}</ItemTitle>

        {firstPath && (
          <ItemDescription className="truncate" title={firstPath}>
            {firstPath}
          </ItemDescription>
        )}
      </ItemContent>
    </Item>
  )
}

const refreshDescription = (measuring: boolean, measuredAt: number) => {
  if (measuring) {
    return m.settings_storage_usage_measuring()
  }

  if (measuredAt === 0) {
    return m.settings_storage_usage_failed()
  }

  return m.settings_storage_usage_measured_at({
    time: formatDate(measuredAt, 'HH:mm'),
  })
}

/** Measures again; the result is otherwise reused for a minute. */
function StorageUsageRefresh({
  measuring,
  measuredAt,
  onRefresh,
}: {
  measuring: boolean
  /** When the shown figures were measured; `0` before any succeeded. */
  measuredAt: number
  onRefresh: () => void
}) {
  const description = refreshDescription(measuring, measuredAt)

  return (
    <ItemAction
      leading={<RefreshRounded />}
      leadingVariant="tonal"
      title={m.settings_storage_usage_refresh()}
      description={description}
      showChevron={false}
      disabled={measuring}
      onClick={onRefresh}
      data-slot="storage-usage-refresh"
    />
  )
}

export default function StorageUsageSection() {
  const { usage } = useAppDirs()

  return (
    <ItemSection data-slot="storage-usage-section">
      <ItemSectionHeader>
        <ItemSectionTitle>{m.settings_storage_usage_title()}</ItemSectionTitle>
      </ItemSectionHeader>

      <ItemGroup>
        <Card data-slot="storage-usage-card">
          <CardContent className="gap-5 p-5">
            <StorageUsageTotal usage={usage.data} failed={usage.isError} />

            <StorageUsageBar usage={usage.data} />
          </CardContent>
        </Card>

        {usage.data && <StorageUsageUnreadable usage={usage.data} />}

        <StorageUsageRefresh
          measuring={usage.isFetching}
          measuredAt={usage.dataUpdatedAt}
          onRefresh={() => usage.refetch()}
        />
      </ItemGroup>
    </ItemSection>
  )
}
