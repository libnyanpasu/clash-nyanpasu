import { Button } from '@nyanpasu/ui/button'
import { Card, CardContent, CardFooter, CardHeader } from '@nyanpasu/ui/card'
import { ItemGroup } from '@nyanpasu/ui/item-group'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import { formatRelativeTime } from '@/utils/date'
import { useLockFn } from '@nyanpasu/hooks'
import { ClashRulesProviderQueryItem } from '@nyanpasu/query'
import { InfoItem } from '../../_modules/info-item'
import { useRulesProviderUpdate } from '../../_modules/use-rules-provider-update'

export const InfoCard = ({ data }: { data: ClashRulesProviderQueryItem }) => {
  const blockTask = useRulesProviderUpdate(data)

  const handleRefreshClick = useLockFn(async () => {
    await blockTask.execute()
  })

  return (
    <Card variant="raised" data-slot="providers-info-card">
      <CardHeader>{m.providers_info_title()}</CardHeader>

      <CardContent>
        <div className="text-4xl font-bold tracking-tight">
          {m.providers_rules_rule_count_label({
            count: data.ruleCount ?? 0,
          })}
        </div>

        <ItemGroup>
          <InfoItem label={m.providers_info_type_label()}>
            {data.vehicleType}/{data.type}
          </InfoItem>

          {data.behavior && (
            <InfoItem label={m.providers_info_behavior_label()}>
              {data.behavior}
            </InfoItem>
          )}

          {data.format && (
            <InfoItem label={m.providers_info_format_label()}>
              {data.format}
            </InfoItem>
          )}

          <InfoItem label={m.providers_info_updated_label()}>
            {formatRelativeTime(data.updatedAt, Date.now(), getLocale())}
          </InfoItem>
        </ItemGroup>
      </CardContent>

      <CardFooter>
        <Button
          variant="flat"
          onClick={handleRefreshClick}
          loading={blockTask.isPending}
        >
          {m.providers_update_provider()}
        </Button>
      </CardFooter>
    </Card>
  )
}
