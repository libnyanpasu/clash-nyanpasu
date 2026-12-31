import EditSquareOutlineRounded from '~icons/material-symbols/edit-square-outline-rounded'
import { AnimatePresence } from 'motion/react'
import { use, useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { Button } from '@nyanpasu/ui/button'
import { EmptyState } from '@nyanpasu/ui/empty-state'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { PageTitle } from '@/components/page-title'
import { PageBackGestureContext } from '@/components/router/page-back-gesture'
import { m } from '@/paraglide/messages'
import { type Breakpoint } from '@nyanpasu/constants'
import { useContainerBreakpointValue } from '@nyanpasu/hooks'
import { isRemoteItem, useProfile } from '@nyanpasu/query'
import {
  createFileRoute,
  Link,
  useNavigate,
  useRouter,
} from '@tanstack/react-router'
import { PROFILE_TYPE_NAMES, ProfileType } from '../../_modules/consts'
import { ScriptOptionsDetailSection } from '../../_modules/script-options-dialog'
import { ScriptStorageDetailSection } from '../../_modules/script-storage-dialog'
import {
  compositionOf,
  hasMaterializedFile,
  isChainProfile,
  isJavaScriptProfile,
  isProxyProfile,
  isScriptTransformProfile,
} from '../../_modules/utils'
import DeleteSection from './_modules/delete-section'
import {
  DETAIL_PANELS,
  DetailPanel,
  DetailPanelSlot,
  type DetailPanelKind,
  type DetailPanelLayout,
} from './_modules/detail-panel'
import FileSection from './_modules/file-section'
import MembersPanel from './_modules/members-panel'
import PanelEntries from './_modules/panel-entries'
import ProfileDetailSkeleton from './_modules/profile-detail-skeleton'
import ProfileNameEditor from './_modules/profile-name-editor'
import ProfileOverviewCard from './_modules/profile-overview-card'
import SubscriptionSection from './_modules/subscription-section'
import SyncHistory from './_modules/sync-history'
import TransformsPanel from './_modules/transforms-panel'
import UsedBySection from './_modules/used-by-section'

export const Route = createFileRoute('/(main)/main/profiles/$type/detail/$uid')(
  {
    component: RouteComponent,
    // Which panel is open is part of the address, so history and reload keep it.
    validateSearch: z.object({
      panel: z.enum(DETAIL_PANELS).optional().catch(undefined),
    }),
    // The detail column and the panel scroll on their own.
    staticData: {
      layout: 'fill',
      crumb: {
        title: ({ params }) => params.uid,
        parent: ({ params }) => ({
          to: '/main/profiles/$type',
          params: { type: params.type },
        }),
      },
    },
  },
)

// The detail column and the panel fit side by side from this container width
// on (the shared `md` breakpoint); below it the panel takes the column's place.
const PANEL_LAYOUTS: Partial<Record<Breakpoint, DetailPanelLayout>> = {
  xs: 'narrow',
  md: 'wide',
}

function RouteComponent() {
  const { uid, type } = Route.useParams()

  const { panel } = Route.useSearch()

  const router = useRouter()

  const navigate = useNavigate({ from: Route.fullPath })

  const { query } = useProfile()

  const profiles = query.data?.items ?? []

  const currentProfile = profiles.find((item) => item.uid === uid)

  const workspaceRef = useRef<HTMLDivElement>(null)

  const layout = useContainerBreakpointValue(workspaceRef, PANEL_LAYOUTS)

  // A panel the profile has no use for, such as the sync history of a local
  // file, is the same as no panel.
  const openPanel: DetailPanelKind | undefined =
    (panel === 'transforms' &&
      currentProfile &&
      isProxyProfile(currentProfile)) ||
    (panel === 'members' &&
      currentProfile &&
      isProxyProfile(currentProfile) &&
      compositionOf(currentProfile)) ||
    (panel === 'sync' && currentProfile && isRemoteItem(currentProfile))
      ? panel
      : undefined

  // The row of a panel that has just closed takes the focus back. The ref
  // still holds the previous panel while the closing render runs.
  const shownPanelRef = useRef(openPanel)

  const closedPanel =
    openPanel === undefined ? shownPanelRef.current : undefined

  useEffect(() => {
    shownPanelRef.current = openPanel
  }, [openPanel])

  // Every opening is a panel of its own, so one that is still sliding out is
  // never brought back, draft included, by opening it again.
  const [opening, setOpening] = useState({ count: 0, open: !!openPanel })

  if (opening.open !== !!openPanel) {
    setOpening({
      count: openPanel ? opening.count + 1 : opening.count,
      open: !!openPanel,
    })
  }

  const openPanelOf = (next: DetailPanelKind) =>
    navigate({ search: { panel: next } })

  const closePanel = () => navigate({ search: {} })

  const backToList = () =>
    navigate({ to: '/main/profiles/$type', params: { type } })

  // Return to wherever the page was opened from; a page opened first in this
  // session has nothing to return to, so it goes to its list.
  // The page is gone, so the back gesture must not return to it.
  const pageBack = use(PageBackGestureContext)
  const leaveDeleted = () => {
    if (!pageBack?.leavePage()) backToList()
  }

  const goBack = () => {
    if (router.history.location.state.__TSR_index > 0) {
      router.history.back()
      return
    }

    backToList()
  }

  return (
    <div
      ref={workspaceRef}
      data-slot="profile-detail-workspace"
      className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden"
    >
      {/* The panel covers the column when there is no room for both. */}
      <ScrollArea
        data-app-content-scroll-area
        data-slot="profile-detail-scroll-area"
        // Isolated so the sticky page title stays below the panel; a container
        // so the title's backdrop can span it.
        className="@container isolate min-h-0 min-w-0 flex-1"
        inert={!!openPanel && layout === 'narrow'}
      >
        <div
          data-slot="profile-detail"
          className="mx-auto flex w-full max-w-3xl flex-col gap-4 pb-8"
        >
          {query.isPending ? (
            <div className="px-4 pt-4">
              <ProfileDetailSkeleton />
            </div>
          ) : !currentProfile ? (
            <EmptyState
              className="flex-1 px-4"
              message={m.profile_detail_not_found()}
            >
              <Button variant="stroked" asChild>
                <Link to="/main/profiles/$type" params={{ type }}>
                  {m.profile_detail_back({
                    destination: PROFILE_TYPE_NAMES[type as ProfileType](),
                  })}
                </Link>
              </Button>
            </EmptyState>
          ) : (
            <>
              <PageTitle
                title={currentProfile.name}
                backLabel={m.profile_detail_back({
                  destination: PROFILE_TYPE_NAMES[type as ProfileType](),
                })}
                onBack={goBack}
                // The column is narrower than the page, so the backdrop
                // reaches past it instead of ending in two hard edges.
                className="*:data-[slot=page-title-backdrop]:inset-x-[calc(50%-50cqw)]"
                actions={
                  <ProfileNameEditor profile={currentProfile} asChild>
                    <Button
                      icon
                      className="shrink-0"
                      aria-label={m.profile_name_editor_title()}
                    >
                      <EditSquareOutlineRounded
                        className="size-4"
                        aria-hidden
                      />
                    </Button>
                  </ProfileNameEditor>
                }
              />

              <div className="flex flex-col gap-4 px-4">
                <ProfileOverviewCard
                  profile={currentProfile}
                  profiles={profiles}
                  isGlobal={!!query.data?.global_transforms?.includes(uid)}
                />

                {isChainProfile(currentProfile) && (
                  <UsedBySection
                    uid={currentProfile.uid}
                    profiles={profiles}
                    globalTransforms={query.data?.global_transforms ?? []}
                  />
                )}

                {isJavaScriptProfile(currentProfile) &&
                  hasMaterializedFile(currentProfile) && (
                    <ScriptOptionsDetailSection profile={currentProfile} />
                  )}

                {isScriptTransformProfile(currentProfile) && (
                  <ScriptStorageDetailSection
                    profile={currentProfile}
                    profiles={profiles}
                  />
                )}

                {isRemoteItem(currentProfile) && (
                  <SubscriptionSection profile={currentProfile} />
                )}

                <PanelEntries
                  profile={currentProfile}
                  panel={openPanel}
                  restoreFocus={closedPanel}
                  onOpen={openPanelOf}
                />

                <FileSection
                  profile={currentProfile}
                  revision={query.data?.revision ?? 0}
                />

                <DeleteSection
                  profile={currentProfile}
                  onDeleted={leaveDeleted}
                />
              </div>
            </>
          )}
        </div>
      </ScrollArea>

      <AnimatePresence initial={false}>
        {currentProfile && openPanel && (
          <DetailPanelSlot key={opening.count} layout={layout}>
            {openPanel === 'transforms' && isProxyProfile(currentProfile) && (
              <TransformsPanel
                key={currentProfile.uid}
                profile={currentProfile}
                layout={layout}
                onClose={closePanel}
              />
            )}

            {openPanel === 'members' && isProxyProfile(currentProfile) && (
              <MembersPanel
                key={currentProfile.uid}
                profile={currentProfile}
                layout={layout}
                onClose={closePanel}
              />
            )}

            {openPanel === 'sync' && (
              <DetailPanel
                key={currentProfile.uid}
                title={m.profile_sync_history_title()}
                profileName={currentProfile.name}
                layout={layout}
                onClose={closePanel}
              >
                <SyncHistory uid={currentProfile.uid} />
              </DetailPanel>
            )}
          </DetailPanelSlot>
        )}
      </AnimatePresence>
    </div>
  )
}
