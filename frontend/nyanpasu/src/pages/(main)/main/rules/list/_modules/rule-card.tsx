import ArrowForwardRounded from '~icons/material-symbols/arrow-forward-rounded'
import { memo, type ReactNode } from 'react'
import { Badge } from '@nyanpasu/ui/badge'
import HighlightText from '@nyanpasu/ui/highlight-text'
import { CacheImage } from '@/components/ui/image'
import { m } from '@/paraglide/messages'
import { cn } from '@nyanpasu/utils'
import { focusHighlightStyle } from '../../../_modules/focus-highlight'
import { Traffic, ViewButton, type RuleItemProps } from './rule-row'

function Metric({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 text-left" data-slot="rules-card-metric">
      <div className="text-on-surface-variant text-[11px] leading-4 tracking-wide uppercase">
        {label}
      </div>

      {children}
    </div>
  )
}

function TrafficPair({
  download,
  upload,
  rate,
}: {
  download: number
  upload: number
  rate?: boolean
}) {
  return (
    <>
      <div className="truncate">
        <span className="text-outline mr-1">↓</span>
        <Traffic value={download} rate={rate} />
      </div>

      <div className="truncate">
        <span className="text-outline mr-1">↑</span>
        <Traffic value={upload} rate={rate} />
      </div>
    </>
  )
}

/** One rule of a narrow list: the rule row's cells, stacked into a card. */
export const RuleCard = memo(function RuleCard({
  index,
  rule,
  live,
  total,
  label,
  icon,
  search,
  focused,
  onViewConnections,
  onViewUsage,
}: RuleItemProps) {
  const active = !!live && live.connections > 0

  const hasTotal = !!total && total.download + total.upload > 0

  const badge = active && (
    <Badge variant="primary" size="md" className="min-w-6 tabular-nums">
      {live.connections.toLocaleString()}
    </Badge>
  )

  const totalMetric = hasTotal && (
    <Metric label={m.rules_column_total()}>
      <TrafficPair download={total.download} upload={total.upload} />
    </Metric>
  )

  return (
    <article
      className={cn(
        'flex gap-2.5 px-4 py-3',
        'rounded-large-increased bg-surface-container-lowest dark:bg-surface-container',
      )}
      style={focused ? focusHighlightStyle : undefined}
      data-slot="rules-card"
      data-active={active}
      data-focused={focused}
    >
      <span
        className={cn(
          'min-w-7 pt-0.5 text-right text-xs tabular-nums',
          active ? 'text-primary font-medium' : 'text-on-surface-variant',
        )}
      >
        {index}
      </span>

      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex items-center gap-2">
          <div className="text-on-surface min-w-0 flex-1 truncate text-[15px] leading-5 font-medium">
            <HighlightText searchText={search}>
              {rule.payload || rule.type}
            </HighlightText>
          </div>

          {active &&
            (onViewConnections ? (
              <ViewButton
                label={m.rules_view_connections()}
                slot="rules-card-view-connections"
                onClick={() => onViewConnections(label)}
              >
                {badge}
              </ViewButton>
            ) : (
              badge
            ))}
        </div>

        <div className="text-on-surface-variant flex min-w-0 items-center gap-1.5 text-xs">
          {rule.payload && (
            <Badge variant="secondary" size="md" shape="rounded">
              <HighlightText searchText={search}>{rule.type}</HighlightText>
            </Badge>
          )}

          <ArrowForwardRounded className="text-outline size-3.5 shrink-0" />

          {icon && (
            <CacheImage
              className="size-4 shrink-0"
              loadingClassName="rounded-full"
              icon={icon}
            />
          )}

          <span className="truncate">
            <HighlightText searchText={search}>{rule.proxy}</HighlightText>
          </span>
        </div>

        {(active || hasTotal) && (
          <div
            className={cn(
              'grid grid-cols-2 gap-3 px-3 py-2',
              'rounded-small bg-surface-container dark:bg-surface-container-high',
              'text-[13px] leading-5 tabular-nums',
            )}
            data-slot="rules-card-traffic"
          >
            {active && (
              <Metric label={m.rules_column_speed()}>
                <TrafficPair
                  download={live.downloadSpeed}
                  upload={live.uploadSpeed}
                  rate
                />
              </Metric>
            )}

            {hasTotal &&
              (onViewUsage ? (
                <ViewButton
                  label={m.rules_view_usage()}
                  slot="rules-card-view-usage"
                  onClick={() => onViewUsage(label)}
                >
                  {totalMetric}
                </ViewButton>
              ) : (
                totalMetric
              ))}
          </div>
        )}
      </div>
    </article>
  )
})
