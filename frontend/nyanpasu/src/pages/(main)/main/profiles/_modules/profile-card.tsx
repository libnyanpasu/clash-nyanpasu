import ChevronRightRounded from '~icons/material-symbols/chevron-right-rounded'
import DeleteForeverOutlineRounded from '~icons/material-symbols/delete-forever-outline-rounded'
import DragClickRounded from '~icons/material-symbols/drag-click-rounded'
import EditSquareOutlineRounded from '~icons/material-symbols/edit-square-outline-rounded'
import InfoOutlineRounded from '~icons/material-symbols/info-outline-rounded'
import PowerSettingsNewRounded from '~icons/material-symbols/power-settings-new-rounded'
import RefreshRounded from '~icons/material-symbols/refresh-rounded'
import StopCircleRounded from '~icons/material-symbols/stop-circle-rounded'
import StorageRounded from '~icons/material-symbols/storage-rounded'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { memo, useRef, useState } from 'react'
import { ActionSwapText } from '@nyanpasu/ui/action-swap-text'
import { Button } from '@nyanpasu/ui/button'
import { Card, CardContent, CardFooter, CardHeader } from '@nyanpasu/ui/card'
import { ContextMenuItem } from '@nyanpasu/ui/context-menu'
import { DialogTrigger } from '@nyanpasu/ui/dialog'
import { ModalAnchor } from '@nyanpasu/ui/modal'
import { LinearProgress } from '@nyanpasu/ui/progress'
import {
  RegisterContextMenu,
  RegisterContextMenuContent,
  RegisterContextMenuTrigger,
} from '@/components/providers/context-menu-provider'
import { m } from '@/paraglide/messages'
import { WHOLE_ITEM_DRAG_SENSORS } from '@/utils/dnd-sensors'
import { pointerIntersection } from '@dnd-kit/collision'
import { useSortable } from '@dnd-kit/react/sortable'
import { getRemoteSource, isConfigItem, type CoreView } from '@nyanpasu/query'
import { type ProfileItem_Serialize } from '@nyanpasu/rpc/types'
import { M3E_MOTION } from '@nyanpasu/ui'
import { cn } from '@nyanpasu/utils'
import { Link } from '@tanstack/react-router'
import ProfileCardAction from './profile-card-action'
import ProfileCardFeatures, {
  ProfileCardSourceLine,
} from './profile-card-features'
import {
  ProfileCardStatusShape,
  ProfileCoreViewBridge,
  ProfileStatusBadge,
  resolveProfileCardStatus,
  useProfileCoreRestart,
} from './profile-card-status'
import {
  ProfileCardUpdate,
  ProfileCardUsage,
} from './profile-card-subscription'
import { ProfileMoveContextMenu, useProfileMove } from './profile-move-menu'
import { PROFILE_DRAG_TYPE } from './resolve-profile-drop'
import {
  ScriptOptionsCardAction,
  ScriptOptionsContextMenuItem,
} from './script-options-dialog'
import {
  ScriptStorageCardRoot,
  ScriptStorageContextMenuItem,
} from './script-storage-dialog'
import { useActiveProfile } from './use-active-profile'
import { useDeleteProfile } from './use-delete-profile'
import { useProfileUpdate } from './use-profile-update'
import {
  externalBindingOf,
  hasMaterializedFile,
  isJavaScriptProfile,
  isProxyProfile,
  isScriptTransformProfile,
  profileTypeOf,
} from './utils'
import ViewContent from './view-content'

function ProfileCardNameLink({
  profile,
  featured,
}: {
  profile: ProfileItem_Serialize
  featured: boolean
}) {
  return (
    <Link
      to="/main/profiles/$type/detail/$uid"
      params={{
        type: profileTypeOf(profile),
        uid: profile.uid,
      }}
      data-slot="profile-card-name-link"
      className={cn(
        'text-on-surface inline-flex h-9 max-w-full min-w-0 items-center gap-0.5',
        '-ml-2 rounded-full pr-1 pl-2 font-medium',
        'hover:bg-on-surface/8 focus-visible:outline-primary transition-colors',
        'focus-visible:outline-2 focus-visible:outline-offset-2',
        featured ? 'text-xl @md:text-2xl' : 'text-lg',
      )}
    >
      <span className="truncate">{profile.name}</span>
      <ChevronRightRounded
        className="text-on-surface-variant size-5 shrink-0"
        aria-hidden
      />
    </Link>
  )
}

function FeaturedConfigCardContent({
  profile,
  profiles,
  isGlobal,
  inactive,
  isDeleting,
  activeProfile,
  coreView,
}: {
  profile: ProfileItem_Serialize
  profiles: ProfileItem_Serialize[]
  isGlobal: boolean
  inactive: boolean
  isDeleting: boolean
  activeProfile: ReturnType<typeof useActiveProfile>
  coreView: CoreView | null
}) {
  const update = useProfileUpdate(profile, { observeSyncStatus: true })
  const coreRestart = useProfileCoreRestart()
  const reducedMotion = useReducedMotion()

  const status = resolveProfileCardStatus({
    isActive: activeProfile.isActive,
    isActivating: activeProfile.isActivating,
    isDeactivating: activeProfile.isDeactivating,
    isUpdating: update.isUpdating,
    isRestartingCore: coreRestart.isRestartingCore,
    updateFailed: update.updateFailed,
    updateErrorText: update.updateErrorText,
    coreView,
  })

  const busy =
    activeProfile.isPending ||
    isDeleting ||
    update.isUpdating ||
    coreRestart.isRestartingCore

  const isCoreError = status.kind === 'core_error'
  const showSubscriptionPrimary = !isCoreError && update.isRemote
  const primaryLabel = isCoreError
    ? m.settings_clash_core_manager_card_restart_sidecar()
    : status.kind === 'update_error'
      ? m.common_retry()
      : m.profile_subscription_update()

  return (
    <>
      <ProfileCardStatusShape state={status.shapeState} />

      <div className="relative flex flex-col p-4 @md:px-6 @md:py-5">
        <div
          className="flex items-center pr-20 @md:pr-40"
          data-slot="profile-card-title"
        >
          <ProfileCardNameLink profile={profile} featured />
        </div>

        <div className="pt-1">
          <ProfileCardFeatures
            profile={profile}
            profiles={profiles}
            isGlobal={isGlobal}
            leading={<ProfileStatusBadge status={status} />}
          />
        </div>

        <div className="min-h-0 overflow-hidden pt-6">
          <ProfileCardUsage
            profile={profile}
            profiles={profiles}
            inactive={inactive}
            featured
            errorText={status.errorText}
            showLiveRate={status.showLiveTraffic}
          />
        </div>

        <div
          className="flex items-center gap-1 pt-4"
          data-slot="profile-card-actions"
        >
          {isCoreError || showSubscriptionPrimary ? (
            <>
              <Button
                variant="tonal"
                size="sm"
                className="min-w-26 pr-5 pl-4"
                disabled={busy || (isCoreError && !coreRestart.canRestartCore)}
                loading={
                  isCoreError ? coreRestart.isRestartingCore : update.isUpdating
                }
                onClick={
                  isCoreError
                    ? coreRestart.handleRestartCore
                    : update.handleRefresh
                }
              >
                <RefreshRounded className="size-4.5" aria-hidden />
                <ActionSwapText value={primaryLabel} />
              </Button>

              <Button variant="basic" size="sm" asChild>
                <Link
                  to="/main/profiles/$type/detail/$uid"
                  params={{
                    type: profileTypeOf(profile),
                    uid: profile.uid,
                  }}
                >
                  {m.common_details()}
                </Link>
              </Button>
            </>
          ) : (
            <Button variant="tonal" size="sm" className="pr-5 pl-4" asChild>
              <Link
                to="/main/profiles/$type/detail/$uid"
                params={{
                  type: profileTypeOf(profile),
                  uid: profile.uid,
                }}
              >
                <InfoOutlineRounded className="size-4.5" aria-hidden />
                {m.common_details()}
              </Link>
            </Button>
          )}

          <motion.div
            className="ml-auto"
            initial={false}
            animate={{ opacity: busy ? 0.5 : 1 }}
            transition={
              reducedMotion
                ? M3E_MOTION.instant
                : M3E_MOTION.expressive.defaultEffects
            }
          >
            <Button
              variant="basic"
              size="sm"
              className="text-on-surface-variant -mr-2"
              disabled={busy}
              loading={activeProfile.isDeactivating}
              onClick={activeProfile.handleDeactivate}
            >
              {m.profile_card_deactivate()}
            </Button>
          </motion.div>
        </div>
      </div>
    </>
  )
}

export const GridViewProfile = memo(function GridViewProfile({
  profile,
  profiles,
  group,
  index,
  isGlobal,
}: {
  profile: ProfileItem_Serialize
  profiles: ProfileItem_Serialize[]
  /** The sortable group the card moves in: its section, when it has one. */
  group?: string
  index: number
  isGlobal: boolean
}) {
  const activeProfile = useActiveProfile(profile)
  const deleteProfile = useDeleteProfile(profile)
  const move = useProfileMove(profile.uid)
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [storageOpen, setStorageOpen] = useState(false)

  const remote = getRemoteSource(profile)
  const binding = externalBindingOf(profile)
  const inactive = !!binding && !binding.target
  const isConfig = isProxyProfile(profile)
  const featured = activeProfile.isActive && isConfig
  const isScriptTransform = isScriptTransformProfile(profile)
  const isJavaScriptTransform =
    isJavaScriptProfile(profile) && hasMaterializedFile(profile)

  const isPending = activeProfile.isPending || deleteProfile.isPending
  const [showDeleteMask, setShowDeleteMask] = useState(deleteProfile.isPending)
  if (deleteProfile.isPending && !showDeleteMask) {
    setShowDeleteMask(true)
  }

  const cardRef = useRef<HTMLDivElement>(null)

  // The whole card is the drag source; the pointer sensor ignores its buttons.
  // The active card is listed apart from the sections and stays put; omit its
  // element so dnd-kit does not mark the card container `aria-disabled="true"`.
  const { isDragging } = useSortable({
    id: profile.uid,
    index,
    group,
    type: PROFILE_DRAG_TYPE,
    accept: [PROFILE_DRAG_TYPE],
    collisionDetector: pointerIntersection,
    element: activeProfile.isActive ? undefined : cardRef,
    sensors: WHOLE_ITEM_DRAG_SENSORS,
    disabled: activeProfile.isActive,
  })

  return (
    <ScriptStorageCardRoot
      profile={profile}
      profiles={profiles}
      open={storageOpen}
      onOpenChange={setStorageOpen}
    >
      <RegisterContextMenu>
        <RegisterContextMenuTrigger asChild>
          <Card
            data-slot="profile-card"
            data-profile-uid={profile.uid}
            data-active={featured || undefined}
            data-dragging={isDragging || undefined}
            className={cn(
              '@container relative isolate flex min-w-0 cursor-default flex-col justify-between select-none',
              !activeProfile.isActive && 'active:cursor-grabbing',
              isConfig
                ? featured
                  ? 'rounded-extra-large-increased order-first col-span-full'
                  : 'h-60'
                : 'min-h-40',
              isDragging && 'shadow-lg',
            )}
            asChild
          >
            <ModalAnchor asChild>
              <div ref={cardRef}>
                {showDeleteMask && (
                  <AnimatePresence
                    onExitComplete={() => setShowDeleteMask(false)}
                  >
                    {deleteProfile.isPending && (
                      <motion.div
                        data-slot="profile-card-mask"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className={cn(
                          'bg-primary/10 absolute inset-0 z-50 backdrop-blur-3xl',
                          'flex flex-col items-center justify-center gap-2',
                        )}
                      >
                        <LinearProgress
                          className="w-2/3 max-w-60"
                          indeterminate
                        />

                        <p className="text-on-surface-variant text-xs">
                          {m.profile_pending_mask_message()}
                        </p>
                      </motion.div>
                    )}
                  </AnimatePresence>
                )}

                {featured ? (
                  <ProfileCoreViewBridge enabled>
                    {(coreView) => (
                      <FeaturedConfigCardContent
                        profile={profile}
                        profiles={profiles}
                        isGlobal={isGlobal}
                        inactive={inactive}
                        isDeleting={deleteProfile.isPending}
                        activeProfile={activeProfile}
                        coreView={coreView}
                      />
                    )}
                  </ProfileCoreViewBridge>
                ) : isConfig ? (
                  <div className="relative flex h-full min-h-0 flex-col p-4">
                    <div
                      className="-mt-1 flex items-center"
                      data-slot="profile-card-title"
                    >
                      <ProfileCardNameLink profile={profile} featured={false} />
                    </div>

                    <ProfileCardSourceLine profile={profile} />

                    <div className="flex min-h-0 flex-1 flex-col overflow-hidden pt-2">
                      <ProfileCardUsage
                        profile={profile}
                        profiles={profiles}
                        inactive={inactive}
                        featured={false}
                      />
                    </div>

                    <div
                      className="flex shrink-0 items-center justify-between gap-2 pt-3.5"
                      data-slot="profile-card-actions"
                    >
                      <Button
                        variant="tonal"
                        size="sm"
                        className="shrink-0 pr-5 pl-4"
                        disabled={isPending || inactive}
                        loading={activeProfile.isActivating}
                        onClick={activeProfile.handleClick}
                      >
                        <PowerSettingsNewRounded
                          className="size-4.5"
                          aria-hidden
                        />
                        {m.profile_card_activate()}
                      </Button>

                      <div className="flex shrink-0 items-center gap-1">
                        {remote && (
                          <ProfileCardUpdate
                            profile={profile}
                            disabled={isPending}
                          />
                        )}

                        <ProfileCardAction
                          label={m.profile_view_details_title()}
                        >
                          <Button
                            icon
                            size="sm"
                            className="text-on-surface-variant size-10"
                            asChild
                          >
                            <Link
                              to="/main/profiles/$type/detail/$uid"
                              params={{
                                type: profileTypeOf(profile),
                                uid: profile.uid,
                              }}
                              aria-label={m.profile_view_details_title()}
                            >
                              <InfoOutlineRounded
                                className="size-5"
                                aria-hidden
                              />
                            </Link>
                          </Button>
                        </ProfileCardAction>
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                    <CardHeader
                      className="relative flex flex-row items-center justify-between gap-2"
                      data-slot="profile-card-title"
                    >
                      <ProfileCardNameLink profile={profile} featured={false} />
                    </CardHeader>

                    <CardContent className="relative min-h-0 flex-1 gap-2 overflow-hidden py-0">
                      <ProfileCardFeatures
                        profile={profile}
                        profiles={profiles}
                        isGlobal={isGlobal}
                      />
                    </CardContent>

                    <CardFooter className="relative shrink-0 flex-row items-center justify-end">
                      <div className="flex shrink-0 items-center gap-1">
                        {remote && (
                          <ProfileCardUpdate
                            profile={profile}
                            disabled={isPending}
                          />
                        )}

                        {isJavaScriptTransform && (
                          <ScriptOptionsCardAction
                            profile={profile}
                            open={optionsOpen}
                            onOpenChange={setOptionsOpen}
                            disabled={isPending}
                          />
                        )}

                        {isScriptTransform && (
                          <ProfileCardAction
                            label={m.profile_script_storage_title()}
                          >
                            <DialogTrigger asChild>
                              <Button
                                icon
                                size="sm"
                                className="size-10"
                                disabled={isPending}
                                aria-label={m.profile_script_storage_title()}
                                data-slot="profile-card-script-storage"
                              >
                                <StorageRounded
                                  className="size-5"
                                  aria-hidden
                                />
                              </Button>
                            </DialogTrigger>
                          </ProfileCardAction>
                        )}

                        {hasMaterializedFile(profile) && (
                          <ProfileCardAction
                            label={m.profile_view_content_title()}
                          >
                            <ViewContent
                              profile={profile}
                              icon
                              size="sm"
                              className="size-10"
                              disabled={isPending}
                              aria-label={m.profile_view_content_title()}
                            >
                              <EditSquareOutlineRounded
                                className="size-5"
                                aria-hidden
                              />
                            </ViewContent>
                          </ProfileCardAction>
                        )}

                        <ProfileCardAction
                          label={m.profile_view_details_title()}
                        >
                          <Button icon size="sm" className="size-10" asChild>
                            <Link
                              to="/main/profiles/$type/detail/$uid"
                              params={{
                                type: profileTypeOf(profile),
                                uid: profile.uid,
                              }}
                              aria-label={m.profile_view_details_title()}
                            >
                              <InfoOutlineRounded
                                className="size-5"
                                aria-hidden
                              />
                            </Link>
                          </Button>
                        </ProfileCardAction>
                      </div>
                    </CardFooter>
                  </>
                )}
              </div>
            </ModalAnchor>
          </Card>
        </RegisterContextMenuTrigger>

        <RegisterContextMenuContent>
          {() => (
            <>
              {isConfig && (
                <ContextMenuItem
                  disabled={isPending || (inactive && !activeProfile.isActive)}
                  onClick={
                    activeProfile.isActive
                      ? activeProfile.handleDeactivate
                      : activeProfile.handleClick
                  }
                >
                  {activeProfile.isActive ? (
                    <StopCircleRounded aria-hidden />
                  ) : (
                    <DragClickRounded aria-hidden />
                  )}
                  <span>
                    {activeProfile.isActive
                      ? m.profile_deactivate_title()
                      : m.profile_active_title()}
                  </span>
                </ContextMenuItem>
              )}

              {isConfigItem(profile) && (
                <ProfileMoveContextMenu move={move} disabled={isPending} />
              )}

              {isJavaScriptTransform && (
                <ScriptOptionsContextMenuItem
                  disabled={isPending}
                  onSelect={() => setOptionsOpen(true)}
                />
              )}

              {isScriptTransform && (
                <ScriptStorageContextMenuItem
                  disabled={isPending}
                  onSelect={() => setStorageOpen(true)}
                />
              )}

              <ContextMenuItem
                disabled={isPending}
                onClick={deleteProfile.handleClick}
              >
                <DeleteForeverOutlineRounded />
                <span>{m.profile_delete_title()}</span>
              </ContextMenuItem>
            </>
          )}
        </RegisterContextMenuContent>
      </RegisterContextMenu>
    </ScriptStorageCardRoot>
  )
})
