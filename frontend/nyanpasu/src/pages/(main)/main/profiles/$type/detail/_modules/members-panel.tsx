import DeleteOutlineRounded from '~icons/material-symbols/delete-outline-rounded'
import EditSquareOutlineRounded from '~icons/material-symbols/edit-square-outline-rounded'
import PlaylistAddRounded from '~icons/material-symbols/playlist-add-rounded'
import { AnimatePresence } from 'motion/react'
import { AnimatedItem } from '@nyanpasu/ui/animated-item'
import { Button } from '@nyanpasu/ui/button'
import { cardVariants } from '@nyanpasu/ui/card'
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nyanpasu/ui/select'
import { useUnsavedDraft } from '@/components/providers/unsaved-draft-provider'
import { m } from '@/paraglide/messages'
import { WHOLE_ITEM_DRAG_SENSORS } from '@/utils/dnd-sensors'
import { move } from '@dnd-kit/helpers'
import { DragDropProvider } from '@dnd-kit/react'
import { useSortable } from '@dnd-kit/react/sortable'
import { useProfile } from '@nyanpasu/query'
import { type DuplicateNamePolicy } from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import { useBlocker } from '@tanstack/react-router'
import { RowAction } from '../../../_modules/compact-controls'
import LeaveDialog from '../../../_modules/leave-dialog'
import {
  StageLabel,
  StepGroup,
  StepRowIcon,
  StepRowText,
  stepRowVariants,
} from '../../../_modules/step-list'
import {
  compositionOf,
  isProxyProfile,
  type CompositionConfig,
  type ConfigProfile,
} from '../../../_modules/utils'
import {
  sortableItemVariants,
  SortableOrder,
  useSortableTransition,
} from '../../../../_modules/sortable-item'
import { DetailPanel, type DetailPanelLayout } from './detail-panel'
import MemberPrefixEditor from './member-prefix-editor'
import {
  useCompositionMembersDraft,
  type CompositionMembersDraft,
  type DraftMember,
} from './use-composition-members-draft'

const DUPLICATE_NAME_POLICIES = ['rename', 'drop'] as const

const policyLabels = {
  rename: () => m.profile_members_policy_rename(),
  drop: () => m.profile_members_policy_drop(),
} satisfies Record<DuplicateNamePolicy, () => string>

const policyDescriptions = {
  rename: () => m.profile_members_policy_rename_description(),
  drop: () => m.profile_members_policy_drop_description(),
} satisfies Record<DuplicateNamePolicy, () => string>

function MemberRow({
  member,
  index,
  name,
  members,
}: {
  member: DraftMember
  index: number
  /** The member profile's name; its id while the profile is unknown. */
  name: string
  members: CompositionMembersDraft
}) {
  const { ref, isDragging } = useSortable({
    id: member.profile,
    index,
    disabled: members.saving,
    transition: useSortableTransition(),
  })

  return (
    <div
      ref={ref}
      data-slot="profile-members-item"
      data-uid={member.profile}
      data-dragging={isDragging || undefined}
      aria-label={m.profile_members_drag_item({ name })}
      className={cn(
        cardVariants(),
        sortableItemVariants({
          draggable: !members.saving,
          dragging: isDragging,
          disabled: members.saving,
        }),
        'flex min-h-14 min-w-0 items-center gap-3 py-1.5 pr-2 pl-3',
      )}
    >
      <SortableOrder active data-slot="profile-members-order">
        {index + 1}
      </SortableOrder>

      <StepRowText
        title={name}
        sub={
          member.prefix
            ? m.profile_members_prefix_value({ prefix: member.prefix })
            : undefined
        }
      />

      <div
        data-slot="profile-members-row-actions"
        className="flex shrink-0 items-center"
      >
        <MemberPrefixEditor
          asChild
          name={name}
          prefix={member.prefix}
          onSave={(prefix) => members.handlePrefix(member.profile, prefix)}
        >
          <RowAction
            label={m.profile_members_edit_prefix()}
            disabled={members.saving}
            data-slot="profile-members-edit-prefix"
          >
            <EditSquareOutlineRounded className="size-5" aria-hidden />
          </RowAction>
        </MemberPrefixEditor>

        <RowAction
          label={m.profile_members_remove()}
          disabled={members.saving}
          data-slot="profile-members-remove"
          onClick={() => members.handleRemove(member.profile)}
        >
          <DeleteOutlineRounded className="size-5" aria-hidden />
        </RowAction>
      </div>
    </div>
  )
}

/** Appears once the draft differs from the persisted composition. */
function MembersBar({ members }: { members: CompositionMembersDraft }) {
  return (
    <AnimatePresence>
      {members.isChanged && (
        <AnimatedItem
          data-slot="profile-members-bar"
          className="bg-surface sticky bottom-0 z-10 rounded-full"
        >
          <div className="flex items-center justify-end gap-1 p-2">
            {members.isEmpty && (
              <p
                role="alert"
                className="text-error min-w-0 flex-1 truncate pl-3 text-xs"
              >
                {m.profile_members_empty_error()}
              </p>
            )}

            <Button onClick={members.handleReset} disabled={members.saving}>
              {m.common_reset()}
            </Button>

            <Button
              variant="flat"
              onClick={members.handleApply}
              disabled={!members.canApply}
            >
              {m.common_apply()}
            </Button>
          </div>
        </AnimatedItem>
      )}
    </AnimatePresence>
  )
}

/**
 * The base, contributors and duplicate-name policy of a composition, edited in
 * the detail page's panel. The draft lives here, so leaving the panel with
 * unapplied changes asks first. Render it keyed by the profile.
 */
function CompositionMembersPanel({
  profile,
  composition,
  layout,
  onClose,
}: {
  profile: ConfigProfile
  composition: CompositionConfig
  layout: DetailPanelLayout
  onClose: () => void
}) {
  const {
    query: { data },
  } = useProfile()

  const members = useCompositionMembersDraft({ profile, composition })

  useUnsavedDraft(members.isChanged)

  const blocker = useBlocker({
    shouldBlockFn: () => true,
    disabled: !members.isChanged,
    enableBeforeUnload: members.isChanged,
    withResolver: true,
  })

  const names = new Map(
    (data?.items ?? []).map((item) => [item.uid, item.name]),
  )

  const nameOf = (uid: string) => names.get(uid) ?? uid

  const taken = new Set([
    ...members.draft.members.map((member) => member.profile),
    ...(composition.base ? [composition.base] : []),
  ])

  // Contributors must be direct file configs that are not already used.
  const candidates = (data?.items ?? []).filter(
    (item) =>
      isProxyProfile(item) &&
      item.config.type === 'file' &&
      !taken.has(item.uid),
  )

  return (
    <>
      <DetailPanel
        title={m.profile_members_title()}
        profileName={profile.name}
        layout={layout}
        onClose={onClose}
      >
        <section
          data-slot="profile-members"
          aria-busy={members.saving}
          className="flex min-w-0 flex-col gap-4"
        >
          {composition.base && (
            <div className="flex flex-col">
              <StageLabel>{m.profile_members_base_label()}</StageLabel>

              <StepGroup data-slot="profile-members-base">
                <div className={stepRowVariants()}>
                  <StepRowText
                    title={nameOf(composition.base)}
                    sub={m.profile_members_base_hint()}
                  />
                </div>
              </StepGroup>
            </div>
          )}

          <div className="flex flex-col gap-3">
            <StageLabel>{m.profile_members_contributors_label()}</StageLabel>

            <DragDropProvider
              sensors={WHOLE_ITEM_DRAG_SENSORS}
              onBeforeDragStart={(event) => {
                if (members.saving) event.preventDefault()
              }}
              onDragStart={() => members.beginDrag()}
              onDragOver={(event) => {
                // Synchronous and unconditional: the optimistic sorting plugin
                // only reads defaultPrevented in a microtask, so this reliably
                // stops it from relocating React-owned nodes.
                event.preventDefault()

                members.reorder((current) => move(current, event))
              }}
              onDragEnd={(event) => members.endDrag(event.canceled)}
            >
              {members.draft.members.length === 0 ? (
                <StepGroup>
                  <div
                    data-slot="profile-members-empty"
                    className={stepRowVariants()}
                  >
                    <StepRowIcon>
                      <PlaylistAddRounded />
                    </StepRowIcon>

                    <StepRowText
                      dim
                      title={m.profile_members_empty()}
                      sub={m.profile_members_empty_hint()}
                    />
                  </div>
                </StepGroup>
              ) : (
                <StepGroup data-slot="profile-members-items">
                  {members.draft.members.map((member, index) => (
                    <MemberRow
                      key={member.profile}
                      member={member}
                      index={index}
                      name={nameOf(member.profile)}
                      members={members}
                    />
                  ))}
                </StepGroup>
              )}
            </DragDropProvider>

            <Select
              variant="outlined"
              value=""
              disabled={members.saving || candidates.length === 0}
              onValueChange={members.handleAdd}
            >
              <SelectTrigger aria-label={m.profile_members_add()}>
                <SelectValue placeholder={m.profile_members_add()} />
              </SelectTrigger>

              <SelectContent>
                {candidates.map((item) => (
                  <SelectItem key={item.uid} value={item.uid}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <ItemGroup>
            <Item data-slot="profile-members-policy">
              <ItemContent>
                <ItemTitle>{m.profile_members_policy_title()}</ItemTitle>

                <ItemDescription>
                  {policyDescriptions[members.draft.duplicateNames]()}
                </ItemDescription>
              </ItemContent>

              <ItemTrailing>
                <Select
                  variant="chip"
                  value={members.draft.duplicateNames}
                  disabled={members.saving}
                  onValueChange={(policy) =>
                    members.handlePolicy(policy as DuplicateNamePolicy)
                  }
                >
                  <SelectTrigger aria-label={m.profile_members_policy_title()}>
                    <SelectValue>
                      {policyLabels[members.draft.duplicateNames]()}
                    </SelectValue>
                  </SelectTrigger>

                  <SelectContent>
                    {DUPLICATE_NAME_POLICIES.map((policy) => (
                      <SelectItem key={policy} value={policy}>
                        <span className="flex flex-col gap-0.5">
                          <span>{policyLabels[policy]()}</span>

                          <span className="text-on-surface-variant text-xs">
                            {policyDescriptions[policy]()}
                          </span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </ItemTrailing>
            </Item>
          </ItemGroup>

          <MembersBar members={members} />
        </section>
      </DetailPanel>

      <LeaveDialog
        open={blocker.status === 'blocked'}
        description={m.profile_members_leave_description()}
        onStay={() => blocker.reset?.()}
        onLeave={() => blocker.proceed?.()}
      />
    </>
  )
}

/** The members panel of a composition; a file config has none. */
export default function MembersPanel({
  profile,
  layout,
  onClose,
}: {
  profile: ConfigProfile
  layout: DetailPanelLayout
  onClose: () => void
}) {
  const composition = compositionOf(profile)

  if (!composition) return null

  return (
    <CompositionMembersPanel
      profile={profile}
      composition={composition}
      layout={layout}
      onClose={onClose}
    />
  )
}
