import { type ReactNode } from 'react'
import { Card, CardContent, CardHeader } from '@nyanpasu/ui/card'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import { formatRelativeTime } from '@/utils/date'
import { type ClashRulesProviderQueryItem } from '@nyanpasu/query'

function FactRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2 first:pt-0 last:pb-0">
      <dt className="text-on-surface-variant shrink-0 text-xs">{label}</dt>
      <dd className="text-on-surface min-w-0 truncate text-right text-sm font-medium">
        {children}
      </dd>
    </div>
  )
}

export const InfoCard = ({ data }: { data: ClashRulesProviderQueryItem }) => {
  return (
    <Card variant="basic" data-slot="providers-info-card">
      <CardHeader className="text-on-surface-variant text-sm font-semibold">
        {m.providers_info_title()}
      </CardHeader>

      <CardContent className="gap-3 pt-2">
        <div className="text-3xl font-bold tracking-tight tabular-nums">
          {m.providers_rules_rule_count_label({
            count: data.ruleCount ?? 0,
          })}
        </div>

        <dl className="divide-outline-variant/20 divide-y">
          <FactRow label={m.providers_info_type_label()}>
            {data.vehicleType}/{data.type}
          </FactRow>

          {data.behavior && (
            <FactRow label={m.providers_info_behavior_label()}>
              {data.behavior}
            </FactRow>
          )}

          {data.format && (
            <FactRow label={m.providers_info_format_label()}>
              {data.format}
            </FactRow>
          )}

          <FactRow label={m.providers_info_updated_label()}>
            {formatRelativeTime(data.updatedAt, Date.now(), getLocale())}
          </FactRow>
        </dl>
      </CardContent>
    </Card>
  )
}
