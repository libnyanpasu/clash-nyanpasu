import CloudOffRounded from '~icons/material-symbols/cloud-off-rounded'
import { useEffect, useState } from 'react'
import { Button } from '@nyanpasu/ui/button'
import { EmptyState } from '@nyanpasu/ui/empty-state'
import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import { FeatureBetaBadge } from '@/components/feature-beta-badge'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { PlatformDesktop } from '@nyanpasu/platform/react'
import { useSync } from '@nyanpasu/query'
import { createFileRoute } from '@tanstack/react-router'
import { useKeptSyncSetupDraft } from '../_modules/sync-setup-draft'
import SyncDevicesSection from './_modules/sync-devices-section'
import SyncOptionsSection from './_modules/sync-options-section'
import SyncSetupSection from './_modules/sync-setup-section'
import SyncSnapshotsSection from './_modules/sync-snapshots-section'
import SyncStatusSection from './_modules/sync-status-section'
import SyncStorageSection, {
  useDisableSync,
} from './_modules/sync-storage-section'

export const Route = createFileRoute('/(main)/main/settings/sync/')({
  component: RouteComponent,
})

type SyncQueries = ReturnType<typeof useSync>

function useSettingsLoadError(settings: SyncQueries['settings']) {
  // Mounting the snapshots section can start another settings fetch.
  const [lastError, setLastError] = useState<unknown>(null)
  const error = settings.isSuccess ? null : (settings.error ?? lastError)
  if (error !== lastError) {
    setLastError(error)
  }
  return error
}

function SyncSettingsRecovery({
  error,
  sync: { settings, status, disable, snapshots },
}: {
  error: unknown
  sync: Pick<SyncQueries, 'settings' | 'status' | 'disable' | 'snapshots'>
}) {
  const handleDisable = useDisableSync(disable)
  const emptyState = (
    <EmptyState
      className="flex-1"
      tone="normal"
      icon={CloudOffRounded}
      message={m.settings_sync_load_failed()}
      description={formatError(error)}
      data-slot="sync-load-failed"
    >
      <Button
        loading={settings.isFetching}
        disabled={settings.isFetching}
        onClick={() => settings.refetch()}
      >
        {m.settings_sync_retry()}
      </Button>

      {status.data?.availability === 'enabled' && (
        <Button
          variant="stroked"
          loading={disable.isPending}
          disabled={disable.isPending}
          onClick={handleDisable}
          data-slot="sync-disable"
        >
          {m.settings_sync_disable()}
        </Button>
      )}
    </EmptyState>
  )

  if (!snapshots.data?.length) return emptyState

  return (
    <div className="flex flex-1 flex-col gap-4">
      {emptyState}

      <SyncSnapshotsSection />
    </div>
  )
}

/** The status, then either the first-run setup or the running sync's settings. */
function SyncSettings() {
  const sync = useSync()
  const settingsError = useSettingsLoadError(sync.settings)
  const view = sync.settings.data

  // A finished setup leaves nothing to come back to.
  const keptDraft = useKeptSyncSetupDraft()
  const enabled = view?.settings.enabled === true

  useEffect(() => {
    if (enabled && keptDraft) {
      keptDraft.current = null
    }
  }, [enabled, keptDraft])

  if (sync.status.data?.availability === 'unsupported') {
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
    return <SyncSettingsRecovery error={settingsError} sync={sync} />
  }

  if (!view) return null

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
        <>
          {!!view.settings.replicas?.length && (
            <SyncStorageSection view={view} />
          )}
          <SyncSetupSection key={view.settings.primary_id} view={view} />
        </>
      )}
    </div>
  )
}

function RouteComponent() {
  return (
    <>
      <PageTitle actions={<FeatureBetaBadge />} />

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
