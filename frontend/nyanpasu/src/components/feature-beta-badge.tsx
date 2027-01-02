import { Badge } from '@nyanpasu/ui/badge'
import { m } from '@/paraglide/messages'
import { cn } from '@nyanpasu/utils'

export function FeatureBetaBadge({ className }: { className?: string }) {
  return (
    <Badge
      variant="tertiary"
      size="sm"
      shape="rounded"
      data-slot="feature-beta-badge"
      className={cn('font-semibold tracking-[0.04em]', className)}
    >
      {m.common_feature_beta()}
    </Badge>
  )
}
