import { Skeleton } from '@nyanpasu/ui/skeleton'
import { m } from '@/paraglide/messages'

/** Holds the layout of the page while the profile list loads. */
export default function ProfileDetailSkeleton() {
  return (
    <div
      role="status"
      aria-label={m.profile_detail_loading()}
      data-slot="profile-detail-skeleton"
      className="flex flex-col gap-4"
    >
      <div className="flex h-16 items-center gap-4">
        <Skeleton variant="circular" />

        <Skeleton variant="rounded" className="h-6 w-48 rounded-full" />
      </div>

      <Skeleton variant="rounded" className="rounded-extra-large h-52" />

      <div className="flex flex-col gap-1">
        <Skeleton
          variant="rounded"
          className="rounded-t-extra-large rounded-b-extra-small h-20"
        />

        <Skeleton variant="rounded" className="rounded-extra-small h-20" />

        <Skeleton
          variant="rounded"
          className="rounded-t-extra-small rounded-b-extra-large h-20"
        />
      </div>
    </div>
  )
}
