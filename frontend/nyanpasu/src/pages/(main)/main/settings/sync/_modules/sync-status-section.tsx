import CloudDoneRounded from '~icons/material-symbols/cloud-done-rounded'
import CloudOffRounded from '~icons/material-symbols/cloud-off-rounded'
import CloudSyncRounded from '~icons/material-symbols/cloud-sync-rounded'
import MergeRounded from '~icons/material-symbols/merge-rounded'
import SyncProblemRounded from '~icons/material-symbols/sync-problem-rounded'
import { cva } from 'class-variance-authority'
import { useState, type ComponentType } from 'react'
import { Alert } from '@nyanpasu/ui/alert'
import { Button } from '@nyanpasu/ui/button'
import { ItemAction, ItemGroup } from '@nyanpasu/ui/item-group'
import { MaterialShape } from '@nyanpasu/ui/material-shape'
import { CircularProgress } from '@nyanpasu/ui/progress'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import { formatError } from '@/utils'
import { formatRelativeTime } from '@/utils/date'
import { message } from '@/utils/notification'
import { describeSyncError } from '@/utils/sync-error'
import { useLockFn } from '@nyanpasu/hooks'
import { useSync } from '@nyanpasu/query'
import type { SyncStatus } from '@nyanpasu/rpc/types'
import { Link } from '@tanstack/react-router'
import {
  ItemContainer,
  ItemLabel,
  ItemLabelDescription,
  ItemLabelText,
  SettingsCard,
  SettingsCardContent,
} from '../../../_modules/settings-card'
import SyncReview, { requiresReview } from './sync-review'

type SyncState =
  | 'review'
  | 'off'
  | 'running'
  | 'failed'
  | 'conflicts'
  | 'degraded'
  | 'pending'
  | 'synced'

const syncShapeVariants = cva(['size-14 shrink-0 [&>svg]:size-7'], {
  variants: {
    state: {
      review: 'bg-tertiary-container text-on-tertiary-container',
      off: 'bg-surface-container-highest text-on-surface-variant',
      running: 'bg-primary-container text-on-primary-container',
      failed: 'bg-error-container text-on-error-container',
      conflicts: 'bg-tertiary-container text-on-tertiary-container',
      degraded: 'bg-tertiary-container text-on-tertiary-container',
      pending: 'bg-secondary-container text-on-secondary-container',
      synced: 'bg-primary-container text-on-primary-container',
    },
  },
})

const STATE_TITLES = {
  review: m.settings_sync_status_review,
  off: m.settings_sync_status_off,
  running: m.settings_sync_status_running,
  failed: m.settings_sync_status_failed,
  conflicts: m.settings_sync_status_conflicts,
  degraded: m.settings_sync_status_degraded,
  pending: m.settings_sync_status_pending,
  synced: m.settings_sync_status_up_to_date,
} satisfies Record<SyncState, () => string>

const STATE_ICONS = {
  review: SyncProblemRounded,
  off: CloudOffRounded,
  running: CloudSyncRounded,
  failed: SyncProblemRounded,
  conflicts: MergeRounded,
  degraded: SyncProblemRounded,
  pending: CloudSyncRounded,
  synced: CloudDoneRounded,
} satisfies Record<SyncState, ComponentType>

const syncState = (status: SyncStatus, enabled: boolean): SyncState => {
  if (!enabled) {
    return 'off'
  }

  if (status.phase !== 'idle') {
    return 'running'
  }

  if (requiresReview(status.last_error)) return 'review'

  if (status.last_result === 'failed') {
    return 'failed'
  }

  if (status.open_conflicts > 0) {
    return 'conflicts'
  }

  if (status.last_result === 'degraded') {
    return 'degraded'
  }

  return status.last_result == null ? 'pending' : 'synced'
}

const describeStatus = (status: SyncStatus, state: SyncState, now: number) => {
  if (state === 'off') {
    return m.settings_sync_status_off_description()
  }

  if (state === 'running') {
    return status.progress
      ? m.settings_sync_progress({
          done: status.progress.done,
          total: status.progress.total,
        })
      : undefined
  }

  if ((state === 'failed' || state === 'review') && status.last_error) {
    return describeSyncError(status.last_error)
  }

  const parts = [
    status.last_success_at != null
      ? m.settings_sync_last_synced({
          time: formatRelativeTime(
            status.last_success_at * 1000,
            now,
            getLocale(),
          ),
        })
      : null,
    status.last_changes
      ? m.settings_sync_changes({
          pushed: status.last_changes.pushed,
          pulled: status.last_changes.pulled,
          merged: status.last_changes.merged,
        })
      : null,
  ]

  return parts.filter((part) => part != null).join(' · ') || undefined
}

/** Where sync stands, what the last cycle did, and a way to run one now. */
export default function SyncStatusSection() {
  const sync = useSync()
  const [now] = useState(() => Date.now())

  const status = sync.status.data
  const enabled = sync.settings.data?.settings.enabled ?? false

  const handleSyncNow = useLockFn(async () => {
    try {
      await sync.syncNow.mutateAsync(null)
    } catch (error) {
      message(formatError(error), { kind: 'error', error })
    }
  })

  if (!status) {
    return null
  }

  const state = syncState(status, enabled)
  const Icon = STATE_ICONS[state]
  const progress = status.progress
  const description = describeStatus(status, state, now)

  return (
    <ItemGroup data-slot="sync-status-section">
      <SettingsCard data-state={state}>
        <SettingsCardContent className="gap-4">
          <ItemContainer className="flex-wrap">
            <div className="flex min-w-0 grow basis-64 items-center gap-4">
              <div className="relative grid shrink-0 place-items-center">
                <MaterialShape
                  spinning={state === 'running'}
                  className={syncShapeVariants({ state })}
                >
                  <Icon aria-hidden />
                </MaterialShape>

                {state === 'running' && (
                  <CircularProgress
                    variant="wavy"
                    size="lg"
                    className="pointer-events-none absolute -inset-2 size-auto"
                    indeterminate={!progress}
                    value={
                      progress && progress.total > 0
                        ? (progress.done / progress.total) * 100
                        : undefined
                    }
                    showTrack={false}
                    aria-label={m.settings_sync_status_running()}
                  />
                )}
              </div>

              <ItemLabel className="min-w-0">
                <ItemLabelText className="text-lg">
                  {STATE_TITLES[state]()}
                </ItemLabelText>

                {description && (
                  <ItemLabelDescription className="[overflow-wrap:anywhere]">
                    {description}
                  </ItemLabelDescription>
                )}
              </ItemLabel>
            </div>

            {enabled && requiresReview(status.last_error) && (
              <SyncReview
                strategy={
                  sync.settings.data?.settings.join_strategy ?? 'prefer_remote'
                }
                error={status.last_error}
                revision={status.revision}
              />
            )}

            {enabled && !requiresReview(status.last_error) && (
              <Button
                variant="flat"
                className="shrink-0"
                disabled={state === 'running'}
                loading={sync.syncNow.isPending}
                onClick={handleSyncNow}
                data-slot="sync-now"
              >
                {m.settings_sync_now()}
              </Button>
            )}
          </ItemContainer>

          {enabled && status.blocked_items.length > 0 && (
            <Alert
              tone="warning"
              data-slot="sync-blocked-items"
              className="flex-col gap-1 [overflow-wrap:anywhere]"
            >
              {m.settings_sync_blocked({
                items: status.blocked_items.map(({ item }) => item).join(', '),
              })}
              {status.blocked_items.some(
                ({ reason }) => reason.kind === 'schema_too_new',
              ) && <p>{m.settings_sync_schema_too_new()}</p>}
              {status.blocked_items.some(
                ({ item, reason }) =>
                  item === 'app/profiles' &&
                  reason.kind === 'runtime_refused' &&
                  reason.reason.includes(
                    'switch profiles before changing the active external binding',
                  ),
              ) && <p>{m.settings_sync_switch_profile()}</p>}
            </Alert>
          )}

          {enabled && status.diverged && (
            <p className="text-on-surface-variant text-sm">
              {m.settings_sync_diverged()}
            </p>
          )}
        </SettingsCardContent>
      </SettingsCard>

      {enabled && status.open_conflicts > 0 && (
        <ItemAction
          asChild
          leading={<MergeRounded />}
          leadingVariant="tonal"
          title={m.settings_sync_conflicts_entry()}
          description={m.settings_sync_conflicts_entry_description({
            count: status.open_conflicts,
          })}
          data-slot="sync-conflicts-entry"
        >
          <Link to="/main/settings/sync/conflicts" />
        </ItemAction>
      )}
    </ItemGroup>
  )
}
