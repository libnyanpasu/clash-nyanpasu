import { useBlockTask } from '@/components/providers/block-task-provider'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { ask, message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import {
  useCurrentProfileUid,
  useDeleteClashConnections,
  useProfileMutations,
} from '@nyanpasu/query'
import { type ProfileItem_Serialize } from '@nyanpasu/rpc/types'

export const useDeleteProfile = (
  profile: ProfileItem_Serialize,
  options?: {
    /** Replaces the generic confirmation text. */
    description?: string
    onSuccess?: () => void | Promise<void>
  },
) => {
  const { drop } = useProfileMutations()
  const deleteConnections = useDeleteClashConnections()

  const isActive = useCurrentProfileUid() === profile.uid

  const blockTask = useBlockTask(
    `delete-profile-${profile.uid}`,
    async (wasActive: boolean) => {
      try {
        await drop.mutateAsync(profile.uid)
      } catch (error) {
        message(m.profile_delete_failed({ error: formatError(error) }), {
          title: m.profile_error_title(),
          kind: 'error',
          error,
        })

        return
      }

      if (wasActive) {
        try {
          await deleteConnections.mutateAsync(null)
        } catch (err) {
          console.warn('[delete-profile] failed to delete connections:', err)
        }
      }

      await options?.onSuccess?.()
    },
  )

  const handleClick = useLockFn(async () => {
    const description =
      options?.description ??
      (isActive
        ? m.profile_detail_delete_confirm_active({ name: profile.name })
        : m.profile_delete_description())

    const answer = await ask(description, {
      title: m.profile_delete_title(),
      kind: 'warning',
    })

    // user cancelled the deletion
    if (!answer) {
      return
    }

    await blockTask.execute(isActive)
  })

  return {
    handleClick,
    isPending: blockTask.isPending,
  }
}
