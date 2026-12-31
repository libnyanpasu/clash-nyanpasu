import { useState } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  useAlertDialog,
} from '@nyanpasu/ui/alert-dialog'
import { Button } from '@nyanpasu/ui/button'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { describeSyncError } from '@/utils/sync-error'
import { useLockFn } from '@nyanpasu/hooks'
import { useSync } from '@nyanpasu/query'
import type { JoinStrategy, SyncError } from '@nyanpasu/rpc/types'
import { SyncJoinField } from './sync-policy-field'

type Review = Extract<
  SyncError,
  { kind: 'vault_cleared' | 'vault_mismatch' | 'mass_deletion' }
>

export function requiresReview(
  error: SyncError | null | undefined,
): error is Review {
  return (
    error?.kind === 'mass_deletion' ||
    error?.kind === 'vault_mismatch' ||
    error?.kind === 'vault_cleared'
  )
}

type ReviewProps = {
  error: Review
  revision: number
  strategy: JoinStrategy
}

const ACTIONS = {
  vault_cleared: m.settings_sync_rebuild,
  vault_mismatch: m.settings_sync_rejoin,
  mass_deletion: m.settings_sync_delete_files,
} satisfies Record<Review['kind'], () => string>

function sameTarget(frozen: Review, current: Review) {
  switch (frozen.kind) {
    case 'mass_deletion':
      return current.kind === frozen.kind && current.plan_id === frozen.plan_id
    case 'vault_mismatch':
      return current.kind === frozen.kind && current.found === frozen.found
    case 'vault_cleared':
      return (
        current.kind === frozen.kind &&
        current.head === frozen.head &&
        current.shared === frozen.shared
      )
  }
}

function ReviewDialog({
  error,
  revision,
  strategy,
  onStrategyChange,
  stale,
}: ReviewProps & {
  onStrategyChange: (strategy: JoinStrategy) => void
  stale: boolean
}) {
  const chooseStrategy =
    error.kind === 'vault_mismatch' ||
    (error.kind === 'vault_cleared' && !error.shared)
  const history =
    error.kind === 'vault_cleared' && error.head
      ? m.settings_sync_remaining_head({ head: error.head })
      : m.settings_sync_empty_history()
  const { syncNow } = useSync()
  const { setOpen } = useAlertDialog()
  const saving = syncNow.isPending
  const confirm = useLockFn(async () => {
    try {
      await syncNow.mutateAsync({
        confirmRevision: revision,
        strategy: chooseStrategy ? strategy : null,
      })
      setOpen(false)
    } catch (failure) {
      message(formatError(failure), { kind: 'error', error: failure })
    }
  })

  return (
    <AlertDialogContent
      tone="destructive"
      dismissible={!saving}
      data-slot="sync-review-dialog"
    >
      <AlertDialogHeader>
        <AlertDialogTitle>{ACTIONS[error.kind]()}</AlertDialogTitle>
        <AlertDialogDescription>
          {describeSyncError(error)}
        </AlertDialogDescription>
      </AlertDialogHeader>
      {error.kind === 'mass_deletion' ? (
        <ScrollArea
          className="bg-surface-container dark:bg-surface-container-highest text-on-surface rounded-medium mx-4 max-h-48 min-h-0"
          viewportClassName="max-h-48"
          fade="vertical"
          fadeSize={20}
        >
          <ul
            className="p-3 font-mono text-sm [overflow-wrap:anywhere]"
            data-slot="sync-deletion-list"
          >
            {error.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </ScrollArea>
      ) : (
        <ScrollArea className="min-h-0">
          <div className="text-on-surface-variant flex flex-col gap-3 px-4 text-sm [overflow-wrap:anywhere]">
            {error.kind === 'vault_mismatch' && (
              <p>{m.settings_sync_vault_id({ id: error.found })}</p>
            )}
            {error.kind === 'vault_cleared' && (
              <>
                <p>{history}</p>
                {error.shared && <p>{m.settings_sync_shared_history()}</p>}
              </>
            )}
            <p>{m.settings_sync_rejoin_notice()}</p>
            {chooseStrategy && (
              <SyncJoinField
                className="bg-surface-container dark:bg-surface-container-highest"
                title={m.settings_sync_rejoin_strategy()}
                value={strategy}
                onChange={onStrategyChange}
                disabled={saving || stale}
              />
            )}
          </div>
        </ScrollArea>
      )}
      {stale && (
        <p role="alert" className="text-error px-4 pt-2 text-sm">
          {m.settings_sync_stale_review()}
        </p>
      )}
      <AlertDialogFooter>
        <AlertDialogCancel disabled={saving}>
          {m.common_cancel()}
        </AlertDialogCancel>
        <AlertDialogAction
          loading={saving}
          disabled={saving || stale}
          onClick={(event) => {
            event.preventDefault()
            return confirm()
          }}
        >
          {ACTIONS[error.kind]()}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  )
}

export default function SyncReview(props: ReviewProps) {
  const [frozen, setFrozen] = useState(props.error)
  const [strategy, setStrategy] = useState(props.strategy)

  return (
    <AlertDialog
      onOpenChange={(open) => {
        if (open) {
          setFrozen(props.error)
          setStrategy(props.strategy)
        }
      }}
    >
      <AlertDialogTrigger asChild>
        <Button variant="tonal" data-slot="sync-review">
          {m.settings_sync_review()}
        </Button>
      </AlertDialogTrigger>
      <ReviewDialog
        error={frozen}
        revision={props.revision}
        strategy={strategy}
        onStrategyChange={setStrategy}
        stale={!sameTarget(frozen, props.error)}
      />
    </AlertDialog>
  )
}
