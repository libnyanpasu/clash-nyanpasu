import { useState } from 'react'
import { useToast } from '@nyanpasu/ui/toast'
import { useBlockTask } from '@/components/providers/block-task-provider'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import {
  useCurrentProfileUid,
  useDeleteClashConnections,
  useProfileMutations,
} from '@nyanpasu/query'
import { type ProfileItem_Serialize } from '@nyanpasu/rpc/types'

export const useActiveProfile = (profile: ProfileItem_Serialize) => {
  const { activate } = useProfileMutations()
  const toast = useToast()

  const isActive = useCurrentProfileUid() === profile.uid
  const [pendingAction, setPendingAction] = useState<
    'activate' | 'deactivate' | null
  >(null)

  const deleteConnections = useDeleteClashConnections()

  const blockTask = useBlockTask(
    `active-profile-${profile.uid}`,
    async (nextUid: string | null) => {
      setPendingAction(nextUid === null ? 'deactivate' : 'activate')

      try {
        try {
          await activate.mutateAsync(nextUid)
        } catch (err) {
          const errorMessage =
            nextUid === null
              ? m.profile_deactivate_title_error({ name: profile.name })
              : m.profile_active_title_error({ name: profile.name })

          message(`${errorMessage} \n ${formatError(err)}`, {
            title: m.profile_error_title(),
            kind: 'error',
            error: err,
          })

          return
        }

        // Legacy UX: unconditionally drop connections after activation or
        // deactivation. The backend also interrupts connections (opt-in, default
        // off); when that option is enabled the double interruption is
        // idempotent. A core with no usable API (e.g. in an error state) has
        // nothing to drop, so a failure here does not fail the change.
        try {
          await deleteConnections.mutateAsync(null)
        } catch (err) {
          console.warn('[active-profile] failed to delete connections:', err)
        }
      } finally {
        setPendingAction(null)
      }
    },
  )

  const handleClick = useLockFn(async () => {
    if (isActive) {
      toast.show({
        message: m.profile_is_active_description(),
        duration: 'long',
      })

      return
    }

    await blockTask.execute(profile.uid)
  })

  const handleDeactivate = useLockFn(async () => {
    if (!isActive) {
      return
    }

    await blockTask.execute(null)
  })

  const isActivating =
    blockTask.isPending &&
    (pendingAction ? pendingAction === 'activate' : !isActive)
  const isDeactivating =
    blockTask.isPending &&
    (pendingAction ? pendingAction === 'deactivate' : isActive)

  return {
    isActive,
    handleClick,
    handleDeactivate,
    isPending: blockTask.isPending,
    isActivating,
    isDeactivating,
  }
}
