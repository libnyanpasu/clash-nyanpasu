import CloudRounded from '~icons/material-symbols/cloud-rounded'
import DescriptionRounded from '~icons/material-symbols/description-rounded'
import TuneRounded from '~icons/material-symbols/tune-rounded'
import { type ComponentType, type ReactNode } from 'react'
import { Card, CardContent } from '@nyanpasu/ui/card'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import { formatRelativeTime } from '@/utils/date'
import { type ClashRulesProviderQueryItem } from '@nyanpasu/query'
import { cn } from '@nyanpasu/utils'

function FactRow({
  icon: Icon,
  iconClassName,
  label,
  children,
}: {
  icon: ComponentType<{ className?: string }>
  iconClassName: string
  label: string
  children: ReactNode
}) {
  return (
    <div className="bg-surface-container dark:bg-surface-container-high rounded-large flex items-center gap-3.5 px-3 py-2.5">
      <span
        className={cn(
          'rounded-medium grid size-10 shrink-0 place-content-center',
          iconClassName,
        )}
      >
        <Icon aria-hidden className="size-5.5" />
      </span>

      <div className="min-w-0">
        <dt className="text-on-surface-variant text-xs leading-4">{label}</dt>

        <dd className="text-on-surface truncate text-[15px] leading-5.5 font-medium">
          {children}
        </dd>
      </div>
    </div>
  )
}

export const InfoCard = ({ data }: { data: ClashRulesProviderQueryItem }) => {
  return (
    <Card variant="basic" data-slot="providers-info-card">
      <CardContent className="gap-2 p-3">
        <div
          data-slot="providers-info-rule-count"
          className="bg-primary-container text-on-primary-container rounded-large-increased px-6 py-5"
        >
          <p className="text-sm font-medium">
            {m.providers_info_rule_count_label()}
          </p>

          <p className="text-5xl leading-14 font-bold tracking-tight tabular-nums">
            {(data.ruleCount ?? 0).toLocaleString(getLocale())}
          </p>

          <p className="mt-1.5 text-sm">
            {m.providers_info_updated_label()}{' '}
            {formatRelativeTime(data.updatedAt, Date.now(), getLocale())}
          </p>
        </div>

        <dl className="flex flex-col gap-1">
          <FactRow
            icon={CloudRounded}
            iconClassName="bg-blue-container text-on-blue-container"
            label={m.providers_info_type_label()}
          >
            {data.vehicleType}/{data.type}
          </FactRow>

          {data.behavior && (
            <FactRow
              icon={TuneRounded}
              iconClassName="bg-purple-container text-on-purple-container"
              label={m.providers_info_behavior_label()}
            >
              {data.behavior}
            </FactRow>
          )}

          {data.format && (
            <FactRow
              icon={DescriptionRounded}
              iconClassName="bg-green-container text-on-green-container"
              label={m.providers_info_format_label()}
            >
              {data.format}
            </FactRow>
          )}
        </dl>
      </CardContent>
    </Card>
  )
}
