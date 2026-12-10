import { Card, CardContent, CardHeader } from '@nyanpasu/ui/card'
import { ItemGroup } from '@nyanpasu/ui/item-group'
import { LinearProgress } from '@nyanpasu/ui/progress'
import { subscriptionExpiryTimestamp } from '@/components/widgets/dashboard-daily-utils'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import { formatDate, formatRelativeTime } from '@/utils/date'
import { formatBytes } from '@/utils/format-bytes'
import { ClashProxiesProviderQueryItem } from '@nyanpasu/query'
import { InfoItem } from '../../_modules/info-item'
import { useProxiesSubscription } from '../../_modules/use-proxies-subscription'

export const SubscriptionCard = ({
  data,
}: {
  data: ClashProxiesProviderQueryItem
}) => {
  const {
    progress,
    total,
    used,
    upload,
    download,
    expire,
    hasSubscriptionInfo,
  } = useProxiesSubscription(data)

  if (!hasSubscriptionInfo) {
    return null
  }

  const expiry = subscriptionExpiryTimestamp(expire)

  return (
    <Card variant="raised" data-slot="providers-subscription-card">
      <CardHeader>{m.providers_subscription_title()}</CardHeader>

      <CardContent>
        <div className="text-4xl font-bold tracking-tight">
          {progress.toFixed(2)}%
        </div>

        <div className="flex flex-col gap-2">
          <LinearProgress value={progress} />

          <div className="flex items-center justify-between text-sm font-semibold">
            <div>{formatBytes(used)}</div>

            <div className="text-on-surface-variant">{formatBytes(total)}</div>
          </div>
        </div>

        <ItemGroup>
          <InfoItem label={m.providers_subscription_upload_label()}>
            {formatBytes(upload)}
          </InfoItem>

          <InfoItem label={m.providers_subscription_download_label()}>
            {formatBytes(download)}
          </InfoItem>

          <InfoItem label={m.providers_subscription_expire_label()}>
            {expiry
              ? `${formatDate(expiry, 'yyyy-MM-dd')} · ${formatRelativeTime(
                  expiry,
                  Date.now(),
                  getLocale(),
                )}`
              : m.dashboard_widget_subscription_quota_expiry_unknown()}
          </InfoItem>
        </ItemGroup>
      </CardContent>
    </Card>
  )
}
