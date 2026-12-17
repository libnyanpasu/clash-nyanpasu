import { isEqual, omit } from 'es-toolkit'
import { useMemo, useRef, useState } from 'react'
import { useBlockTask } from '@/components/providers/block-task-provider'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { compositionMembersOf, useProfileMutations } from '@nyanpasu/query'
import {
  type DuplicateNamePolicy,
  type ProfileDefinition_Deserialize,
  type ProfileId,
} from '@nyanpasu/rpc/types'
import {
  type CompositionConfig,
  type ConfigProfile,
} from '../../../_modules/utils'

/** The longest member prefix, in characters; the backend refuses a longer one. */
export const MAX_PREFIX_CHARS = 32

/** A contributor of the draft; an empty prefix means none. */
export type DraftMember = { profile: ProfileId; prefix: string }

export type MembersDraftValue = {
  members: DraftMember[]
  duplicateNames: DuplicateNamePolicy
}

/** The message for a prefix the backend would refuse, if there is one. */
export function prefixErrorOf(prefix: string) {
  if (Array.from(prefix).length > MAX_PREFIX_CHARS) {
    return m.profile_members_prefix_too_long({ max: MAX_PREFIX_CHARS })
  }

  if (/\p{Cc}/u.test(prefix)) {
    return m.profile_members_prefix_control_character()
  }

  return undefined
}

/**
 * The composition with the draft's contributors and policy, keeping its base
 * and transforms. A member is a bare id unless it has a prefix, and the
 * default policy is left out, like the backend writes them.
 */
function definitionOf(
  composition: CompositionConfig,
  { members, duplicateNames }: MembersDraftValue,
): ProfileDefinition_Deserialize {
  return {
    type: 'config',
    config: {
      ...omit(composition, ['extend_proxies_from', 'duplicate_names']),
      extend_proxies_from: members.map(({ profile, prefix }) =>
        prefix ? { profile, prefix } : profile,
      ),
      ...(duplicateNames === 'drop' && { duplicate_names: duplicateNames }),
    },
  }
}

/**
 * Draft of a composition's contributors and duplicate-name policy. The
 * persisted values show until the user edits them, and the draft is dropped
 * once it equals them again.
 */
export function useCompositionMembersDraft({
  profile,
  composition,
}: {
  profile: ConfigProfile
  composition: CompositionConfig
}) {
  const { replaceDefinition } = useProfileMutations()

  const persisted = useMemo<MembersDraftValue>(
    () => ({
      members: compositionMembersOf(profile).map(({ profile, prefix }) => ({
        profile,
        prefix: prefix ?? '',
      })),
      duplicateNames: composition.duplicate_names ?? 'rename',
    }),
    [profile, composition],
  )

  const [edited, setEdited] = useState<MembersDraftValue | null>(null)

  const draft = edited ?? persisted

  const isChanged = edited !== null

  // The members as a drag began, to restore when it is cancelled.
  const dragStartRef = useRef<MembersDraftValue | null>(null)

  const edit = (update: (current: MembersDraftValue) => MembersDraftValue) =>
    setEdited((current) => {
      const next = update(current ?? persisted)

      return isEqual(next, persisted) ? null : next
    })

  // A composition with nothing to compose is refused by the backend.
  const isEmpty =
    !composition.base &&
    draft.members.length === 0 &&
    !(composition.transforms ?? []).length

  const blockTask = useBlockTask(
    `update-members-${profile.uid}`,
    async (next: MembersDraftValue) => {
      try {
        await replaceDefinition.mutateAsync({
          uid: profile.uid,
          definition: definitionOf(composition, next),
        })

        setEdited(null)
      } catch (error) {
        message(
          m.profile_members_update_failed({ error: formatError(error) }),
          {
            title: m.profile_members_update_failed_title(),
            kind: 'error',
            error,
          },
        )
      }
    },
  )

  const saving = blockTask.isPending

  const canApply = isChanged && !isEmpty && !saving

  const handleAdd = (uid: ProfileId) =>
    edit((current) =>
      current.members.some((member) => member.profile === uid)
        ? current
        : {
            ...current,
            members: [...current.members, { profile: uid, prefix: '' }],
          },
    )

  const handleRemove = (uid: ProfileId) =>
    edit((current) => ({
      ...current,
      members: current.members.filter((member) => member.profile !== uid),
    }))

  const handlePrefix = (uid: ProfileId, prefix: string) =>
    edit((current) => ({
      ...current,
      members: current.members.map((member) =>
        member.profile === uid ? { ...member, prefix } : member,
      ),
    }))

  const handlePolicy = (duplicateNames: DuplicateNamePolicy) =>
    edit((current) => ({ ...current, duplicateNames }))

  const beginDrag = () => {
    dragStartRef.current = draft
  }

  /** Moves the members to the order `update` makes of their ids. */
  const reorder = (update: (uids: ProfileId[]) => ProfileId[]) =>
    edit((current) => {
      const byUid = new Map(
        current.members.map((member) => [member.profile, member]),
      )

      return {
        ...current,
        members: update(
          current.members.map((member) => member.profile),
        ).flatMap((uid) => byUid.get(uid) ?? []),
      }
    })

  const endDrag = (canceled: boolean) => {
    const start = dragStartRef.current
    dragStartRef.current = null

    if (canceled && start) edit(() => start)
  }

  const handleApply = async () => {
    if (canApply) await blockTask.execute(draft)
  }

  const handleReset = () => {
    if (!saving) setEdited(null)
  }

  return {
    draft,
    persisted,
    isChanged,
    isEmpty,
    saving,
    canApply,
    handleAdd,
    handleRemove,
    handlePrefix,
    handlePolicy,
    beginDrag,
    reorder,
    endDrag,
    handleApply,
    handleReset,
  }
}

export type CompositionMembersDraft = ReturnType<
  typeof useCompositionMembersDraft
>
