import EditSquareOutlineRounded from '~icons/material-symbols/edit-square-outline-rounded'
import FolderOpenOutlineRounded from '~icons/material-symbols/folder-open-outline-rounded'
import FolderRounded from '~icons/material-symbols/folder-rounded'
import MoreVertRounded from '~icons/material-symbols/more-vert-rounded'
import PowerSettingsNewRounded from '~icons/material-symbols/power-settings-new-rounded'
import RefreshRounded from '~icons/material-symbols/refresh-rounded'
import { ActionSwapText } from '@nyanpasu/ui/action-swap-text'
import { Button } from '@nyanpasu/ui/button'
import { Card } from '@nyanpasu/ui/card'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@nyanpasu/ui/dropdown-menu'
import { ModalAnchor } from '@nyanpasu/ui/modal'
import { m } from '@/paraglide/messages'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import { getRemoteSource, isConfigItem, type CoreView } from '@nyanpasu/query'
import { type ProfileItem_Serialize } from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import ProfileCardContentSummary from '../../../_modules/profile-card-content-summary'
import ProfileCardFeatures, {
  ProfileCardChip,
} from '../../../_modules/profile-card-features'
import {
  ProfileCardStatusShape,
  ProfileCoreViewBridge,
  ProfileStatusBadge,
  resolveProfileCardStatus,
  useProfileCoreRestart,
} from '../../../_modules/profile-card-status'
import { ProfileCardUsage } from '../../../_modules/profile-card-subscription'
import {
  ProfileMoveDropdownMenu,
  useProfileMove,
} from '../../../_modules/profile-move-menu'
import { useActiveProfile } from '../../../_modules/use-active-profile'
import { useProfileUpdate } from '../../../_modules/use-profile-update'
import {
  externalBindingOf,
  hasMaterializedFile,
  isProxyProfile,
} from '../../../_modules/utils'
import ViewContent from '../../../_modules/view-content'
import { useShowInFileManager } from './use-show-in-file-manager'

function OverviewCardInner({
  profile,
  profiles,
  isGlobal,
  activeProfile,
  coreView,
}: {
  profile: ProfileItem_Serialize
  profiles: ProfileItem_Serialize[]
  isGlobal: boolean
  activeProfile: ReturnType<typeof useActiveProfile>
  coreView: CoreView | null
}) {
  const isDesktop = useMatchesPlatform('desktop')
  const showInFileManager = useShowInFileManager(profile)
  const move = useProfileMove(profile.uid)

  const remote = getRemoteSource(profile)
  const hasFile = hasMaterializedFile(profile)
  const inactive = !!externalBindingOf(profile) && !hasFile
  const isConfig = isProxyProfile(profile)

  const update = useProfileUpdate(profile, { observeSyncStatus: isConfig })
  const coreRestart = useProfileCoreRestart()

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
    activeProfile.isPending || update.isUpdating || coreRestart.isRestartingCore
  const isCoreError = status.kind === 'core_error'
  const showStatusShape =
    isConfig &&
    (activeProfile.isActive ||
      activeProfile.isPending ||
      update.isUpdating ||
      update.updateFailed)

  const updateLabel =
    status.kind === 'update_error'
      ? m.common_retry()
      : m.profile_subscription_update()

  const showMoreMenu = (hasFile && isDesktop) || isConfigItem(profile)

  return (
    <Card
      data-slot="profile-detail-overview"
      data-profile-uid={profile.uid}
      data-active={activeProfile.isActive || undefined}
      className={cn(
        '@container relative isolate flex min-w-0 flex-col justify-between overflow-hidden',
        activeProfile.isActive && 'rounded-extra-large-increased',
      )}
    >
      {showStatusShape && (
        <ProfileCardStatusShape state={status.shapeState} compact />
      )}

      <div className="relative flex flex-col gap-4 p-4 @md:px-6 @md:py-5">
        <div className={cn(showStatusShape && 'pr-20')}>
          <ProfileCardFeatures
            profile={profile}
            profiles={profiles}
            isGlobal={isGlobal}
            leading={
              <>
                <ProfileStatusBadge status={status} />

                {move.folder && (
                  <ProfileCardChip data-slot="profile-folder-chip">
                    <FolderRounded className="size-3.5" aria-hidden />
                    {move.folder.name}
                  </ProfileCardChip>
                )}
              </>
            }
          />
        </div>

        <div className="flex flex-col gap-2">
          <ProfileCardUsage
            profile={profile}
            profiles={profiles}
            inactive={inactive}
            featured
            errorText={status.errorText}
            showLiveRate={
              activeProfile.isActive ? status.showLiveTraffic : undefined
            }
          />

          {remote && isConfigItem(profile) && (
            <ProfileCardContentSummary uid={profile.uid} />
          )}
        </div>

        <div
          className="flex flex-wrap items-center gap-1 pt-1"
          data-slot="profile-detail-overview-actions"
        >
          {isConfig && activeProfile.isActive ? (
            <>
              {isCoreError ? (
                <Button
                  variant="tonal"
                  size="sm"
                  className="min-w-26 pr-5 pl-4"
                  disabled={busy || !coreRestart.canRestartCore}
                  loading={coreRestart.isRestartingCore}
                  onClick={coreRestart.handleRestartCore}
                >
                  <RefreshRounded className="size-4.5" aria-hidden />
                  {m.settings_clash_core_manager_card_restart_sidecar()}
                </Button>
              ) : remote ? (
                <Button
                  variant="tonal"
                  size="sm"
                  className="min-w-26 pr-5 pl-4"
                  disabled={busy}
                  loading={update.isUpdating}
                  onClick={update.handleRefresh}
                >
                  <RefreshRounded className="size-4.5" aria-hidden />
                  <ActionSwapText value={updateLabel} />
                </Button>
              ) : null}

              {hasFile && (
                <ViewContent
                  profile={profile}
                  variant={isCoreError || remote ? 'basic' : 'tonal'}
                  size="sm"
                  className={cn(!(isCoreError || remote) && 'pr-5 pl-4')}
                  disabled={busy}
                >
                  <EditSquareOutlineRounded className="size-4.5" aria-hidden />
                  {m.profile_detail_edit_content()}
                </ViewContent>
              )}
            </>
          ) : isConfig ? (
            <>
              <Button
                variant="tonal"
                size="sm"
                className="pr-5 pl-4"
                disabled={busy || inactive}
                loading={activeProfile.isActivating}
                onClick={activeProfile.handleClick}
              >
                <PowerSettingsNewRounded className="size-4.5" aria-hidden />
                {m.profile_card_activate()}
              </Button>

              {remote && (
                <Button
                  variant="basic"
                  size="sm"
                  disabled={busy}
                  loading={update.isUpdating}
                  onClick={update.handleRefresh}
                >
                  <RefreshRounded className="size-4.5" aria-hidden />
                  <ActionSwapText value={updateLabel} />
                </Button>
              )}

              {hasFile && (
                <ViewContent
                  profile={profile}
                  variant="basic"
                  size="sm"
                  disabled={busy}
                >
                  <EditSquareOutlineRounded className="size-4.5" aria-hidden />
                  {m.profile_detail_edit_content()}
                </ViewContent>
              )}
            </>
          ) : (
            <>
              {remote && (
                <Button
                  variant="tonal"
                  size="sm"
                  className="pr-5 pl-4"
                  disabled={busy}
                  loading={update.isUpdating}
                  onClick={update.handleRefresh}
                >
                  <RefreshRounded className="size-4.5" aria-hidden />
                  <ActionSwapText value={updateLabel} />
                </Button>
              )}

              {hasFile && (
                <ViewContent
                  profile={profile}
                  variant={remote ? 'basic' : 'tonal'}
                  size="sm"
                  className={cn(!remote && 'pr-5 pl-4')}
                  disabled={busy}
                >
                  <EditSquareOutlineRounded className="size-4.5" aria-hidden />
                  {m.profile_detail_edit_content()}
                </ViewContent>
              )}
            </>
          )}

          <div className="ml-auto flex shrink-0 items-center gap-1">
            {isConfig && activeProfile.isActive && (
              <Button
                variant="basic"
                size="sm"
                className="text-on-surface-variant"
                disabled={busy}
                loading={activeProfile.isDeactivating}
                onClick={activeProfile.handleDeactivate}
              >
                {m.profile_card_deactivate()}
              </Button>
            )}

            {showMoreMenu && (
              <DropdownMenu>
                <ModalAnchor className="w-fit">
                  <DropdownMenuTrigger asChild>
                    <Button
                      icon
                      size="sm"
                      className="text-on-surface-variant size-10"
                      aria-label={m.profile_detail_more_actions()}
                    >
                      <MoreVertRounded className="size-5" aria-hidden />
                    </Button>
                  </DropdownMenuTrigger>
                </ModalAnchor>

                <DropdownMenuContent align="end">
                  {hasFile && isDesktop && (
                    <DropdownMenuItem onSelect={showInFileManager}>
                      <FolderOpenOutlineRounded
                        className="size-4"
                        aria-hidden
                      />
                      <span>{m.profile_detail_show_in_file_manager()}</span>
                    </DropdownMenuItem>
                  )}

                  {isConfigItem(profile) && (
                    <ProfileMoveDropdownMenu move={move} />
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
      </div>
    </Card>
  )
}

/** The profile card of the list, as the top of the detail page. */
export default function ProfileOverviewCard({
  profile,
  profiles,
  isGlobal,
}: {
  profile: ProfileItem_Serialize
  profiles: ProfileItem_Serialize[]
  isGlobal: boolean
}) {
  const activeProfile = useActiveProfile(profile)

  return (
    <ProfileCoreViewBridge
      enabled={isProxyProfile(profile) && activeProfile.isActive}
    >
      {(coreView) => (
        <OverviewCardInner
          profile={profile}
          profiles={profiles}
          isGlobal={isGlobal}
          activeProfile={activeProfile}
          coreView={coreView}
        />
      )}
    </ProfileCoreViewBridge>
  )
}
