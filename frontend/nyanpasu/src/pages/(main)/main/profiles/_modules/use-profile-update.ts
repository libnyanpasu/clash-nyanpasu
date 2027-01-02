import { useContext } from 'react'
import { usePublish } from '@/components/activity/activity-provider'
import {
  canCallCommand,
  CapabilitiesContext,
} from '@/components/auth/capabilities'
import { useBlockTask } from '@/components/providers/block-task-provider'
import { formatError } from '@/utils'
import { useLockFn } from '@nyanpasu/hooks'
import {
  getRemoteSource,
  useProfileMutations,
  useProfileSyncStatusSummary,
  useQueryApi,
} from '@nyanpasu/query'
import type { ProfileItem_Serialize } from '@nyanpasu/rpc/types'
import { useQueryClient } from '@tanstack/react-query'

export interface UseProfileUpdateOptions {
  /** Also report scheduled updates of this profile, for active/overview cards. */
  observeSyncStatus?: boolean
}

export function useProfileUpdate(
  profile: ProfileItem_Serialize,
  options: UseProfileUpdateOptions = {},
) {
  const { update } = useProfileMutations()
  const publish = usePublish()
  const api = useQueryApi()
  const queryClient = useQueryClient()
  const capabilities = useContext(CapabilitiesContext)

  const remote = getRemoteSource(profile)
  const isRemote = Boolean(remote)
  const canReadSyncSummary =
    !capabilities ||
    canCallCommand(capabilities, 'get_profile_sync_status_summary')

  const syncSummary = useProfileSyncStatusSummary(profile.uid, {
    enabled: Boolean(
      options.observeSyncStatus && isRemote && canReadSyncSummary,
    ),
  })

  const noticeKey = 'profile.manual:' + profile.uid

  const task = useBlockTask('update-remote-profile-' + profile.uid, () =>
    update.mutateAsync({ uid: profile.uid, option: null }),
  )

  const handleRefresh = useLockFn(async () => {
    try {
      await task.execute()
      publish({ type: 'remove', key: noticeKey })
    } catch (error) {
      publish({
        type: 'upsert',
        notice: {
          key: noticeKey,
          source: 'profile',
          severity: 'error',
          title: {
            key: 'activity_manual_refresh',
            params: { name: profile.name },
          },
          detail: formatError(error),
          actions: [{ kind: 'details' }, { kind: 'profile', id: profile.uid }],
        },
      })
    } finally {
      if (canReadSyncSummary) {
        queryClient.invalidateQueries({
          queryKey: api.queries.getProfileSyncStatusSummary(profile.uid)
            .queryKey,
        })
      }
    }
  })

  const isSyncRunning = (syncSummary.data?.active.length ?? 0) > 0
  const isUpdating = task.isPending || isSyncRunning
  // A scheduled update that succeeds after the failed manual one clears it.
  const updatedSinceFailure =
    (remote?.updated_at ?? 0) * 1000 > (task.endTime ?? 0)
  const updateFailed = !isUpdating && task.isError && !updatedSinceFailure
  const updateErrorText =
    updateFailed && task.error ? formatError(task.error) : null

  return {
    isRemote,
    handleRefresh,
    isUpdating,
    updateFailed,
    updateErrorText,
  }
}
