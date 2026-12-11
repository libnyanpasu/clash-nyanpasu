import CloudOffRounded from '~icons/material-symbols/cloud-off-rounded'
import { EmptyState } from '@nyanpasu/ui/empty-state'
import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { PlatformDesktop } from '@nyanpasu/platform/react'
import { useSync } from '@nyanpasu/query'
import { createFileRoute } from '@tanstack/react-router'
import SyncDevicesSection from './_modules/sync-devices-section'
import SyncOptionsSection from './_modules/sync-options-section'
import SyncSetupSection from './_modules/sync-setup-section'
import SyncSnapshotsSection from './_modules/sync-snapshots-section'
import SyncStatusSection from './_modules/sync-status-section'
import SyncStorageSection from './_modules/sync-storage-section'

export const Route = createFileRoute('/(main)/main/settings/sync/')({
  component: RouteComponent,
})

/** The status, then either the first-run setup or the running sync's settings. */
function SyncSettings() {
  const sync = useSync()

  const view = sync.settings.data
  const status = sync.status.data

  if (status?.availability === 'unsupported') {
    return (
      <EmptyState
        className="flex-1"
        tone="normal"
        icon={CloudOffRounded}
        message={m.settings_sync_unavailable()}
        data-slot="sync-unsupported"
      />
    )
  }

  if (!view) {
    return null
  }

  return (
    <div className="flex flex-col gap-4" data-slot="sync-settings">
      <SyncStatusSection />

      {view.settings.enabled ? (
        <>
          <SyncOptionsSection settings={view.settings} />

          <SyncDevicesSection />

          <SyncStorageSection view={view} />

          <SyncSnapshotsSection />
        </>
      ) : (
        <SyncSetupSection view={view} />
      )}
    </div>
  )
}

function RouteComponent() {
  return (
    <>
      <PageTitle />

      <div
        className="flex flex-1 flex-col px-4 pb-4"
        data-slot="sync-container"
      >
        <PlatformDesktop
          fallback={
            <EmptyState
              className="flex-1"
              tone="normal"
              icon={CloudOffRounded}
              message={m.settings_sync_desktop_only()}
              data-slot="sync-desktop-only"
            />
          }
        >
          <ReadOnlyScope permissions={['settings:write']}>
            <SyncSettings />
          </ReadOnlyScope>
        </PlatformDesktop>
      </div>
    </>
  )
}
