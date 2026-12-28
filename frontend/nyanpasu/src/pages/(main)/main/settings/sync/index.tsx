import CloudOffRounded from '~icons/material-symbols/cloud-off-rounded'
import { useState } from 'react'
import { Button } from '@nyanpasu/ui/button'
import { EmptyState } from '@nyanpasu/ui/empty-state'
import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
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
  // Keep the load-failed view mounted across the refetch triggered when
  // SyncSnapshotsSection attaches its own useSync() observer.
  const [lastSettingsError, setLastSettingsError] = useState<unknown>(null)

  const view = sync.settings.data
  const status = sync.status.data

  if (sync.settings.isError && sync.settings.error !== lastSettingsError) {
    setLastSettingsError(sync.settings.error)
  } else if (sync.settings.isSuccess && lastSettingsError !== null) {
    setLastSettingsError(null)
  }

  const settingsError = sync.settings.isError
    ? sync.settings.error
    : lastSettingsError

  const handleDisable = useLockFn(async () => {
    try {
      await sync.disable.mutateAsync()
    } catch (error) {
      message(formatError(error), { kind: 'error', error })
    }
  })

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

  // A failed refetch can retain a stale credentials flag in the query cache.
  if (settingsError !== null) {
    const hasSnapshots = (sync.snapshots.data?.length ?? 0) > 0
    const emptyState = (
      <EmptyState
        className="flex-1"
        tone="normal"
        icon={CloudOffRounded}
        message={m.settings_sync_load_failed()}
        description={formatError(settingsError)}
        data-slot="sync-load-failed"
      >
        <Button
          loading={sync.settings.isFetching}
          disabled={sync.settings.isFetching}
          onClick={() => sync.settings.refetch()}
        >
          {m.settings_sync_retry()}
        </Button>

        {status?.availability === 'enabled' && (
          <Button
            variant="stroked"
            loading={sync.disable.isPending}
            disabled={sync.disable.isPending}
            onClick={handleDisable}
            data-slot="sync-disable"
          >
            {m.settings_sync_disable()}
          </Button>
        )}
      </EmptyState>
    )

    if (!hasSnapshots) {
      return emptyState
    }

    return (
      <div className="flex flex-1 flex-col gap-4">
        {emptyState}

        <SyncSnapshotsSection />
      </div>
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
