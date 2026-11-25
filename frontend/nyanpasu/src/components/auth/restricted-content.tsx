import LockRounded from '~icons/material-symbols/lock-rounded'
import { EmptyState } from '@nyanpasu/ui/empty-state'
import { useCapabilities } from '@/components/auth/capabilities'
import { m } from '@/paraglide/messages'

/**
 * Stands in for a view whose data the caller may not read. The view is never
 * mounted, so its queries are not sent and cannot come back rejected.
 */
export function RestrictedContent() {
  const { isHeadless } = useCapabilities()

  return (
    <EmptyState
      className="flex-1"
      tone="normal"
      icon={LockRounded}
      message={m.auth_restricted_title()}
      description={
        isHeadless
          ? m.auth_restricted_description_remote()
          : m.auth_restricted_description()
      }
    />
  )
}
