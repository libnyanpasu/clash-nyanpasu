import { Button } from '@nyanpasu/ui/button'
import { Card, CardContent, CardFooter, CardHeader } from '@nyanpasu/ui/card'
import { ItemGroup } from '@nyanpasu/ui/item-group'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import { formatRelativeTime } from '@/utils/date'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import { ClashProxiesProviderQueryItem } from '@nyanpasu/query'
import { InfoItem } from '../../_modules/info-item'
import { useProxiesProviderHealthcheck } from '../../_modules/use-proxies-provider-healthcheck'
import { useProxiesProviderUpdate } from '../../_modules/use-proxies-provider-update'

export const InfoCard = ({ data }: { data: ClashProxiesProviderQueryItem }) => {
  const blockTask = useProxiesProviderUpdate(data)

  const healthcheck = useProxiesProviderHealthcheck(data)

  const handleRefreshClick = useLockFn(async () => {
    await blockTask.execute()
  })

  const handleHealthcheckClick = useLockFn(async () => {
    try {
      await healthcheck.execute()
    } catch (error) {
      await message(
        m.providers_healthcheck_failed_message({ name: data.name }),
        { kind: 'error', error },
      )
    }
  })

  return (
    <Card variant="raised" data-slot="providers-info-card">
      <CardHeader>{m.providers_info_title()}</CardHeader>

      <CardContent>
        <div className="text-4xl font-bold tracking-tight">
          {m.providers_proxies_proxy_count_label({
            count: data.proxyCount.toLocaleString(getLocale()),
          })}
        </div>

        <ItemGroup>
          <InfoItem label={m.providers_info_type_label()}>
            {data.vehicleType}/{data.type}
          </InfoItem>

          <InfoItem label={m.providers_info_updated_label()}>
            {formatRelativeTime(data.updatedAt, Date.now(), getLocale())}
          </InfoItem>
        </ItemGroup>
        {healthcheck.isError && (
          <p data-slot="provider-health-error" className="text-error text-sm">
            {m.providers_healthcheck_failed_message({ name: data.name })}
          </p>
        )}
      </CardContent>

      {/* The footer lays its children out in reverse, so the main action is first. */}
      <CardFooter>
        <Button
          variant="flat"
          onClick={handleRefreshClick}
          loading={blockTask.isPending}
        >
          {m.providers_update_provider()}
        </Button>

        <Button
          variant="tonal"
          data-slot="providers-healthcheck-button"
          onClick={handleHealthcheckClick}
          loading={healthcheck.isPending}
        >
          {m.providers_healthcheck_provider()}
        </Button>
      </CardFooter>
    </Card>
  )
}
