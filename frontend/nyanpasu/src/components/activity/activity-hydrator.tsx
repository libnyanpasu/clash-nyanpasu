import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react'
import { useToast } from '@nyanpasu/ui/toast'
import { useCapabilities } from '@/components/auth/capabilities'
import { useProfileLookup } from '@/components/profile-label'
import { m } from '@/paraglide/messages'
import { usePlatform } from '@nyanpasu/platform/react'
import { useActivityFeed } from '@nyanpasu/query'
import type { ClearReceipt_Serialize, NoticeVersion } from '@nyanpasu/rpc/types'
import { Controls, type ActivityControls } from './activity-controls'
import { Dispatch, State, useActivity, usePublish } from './activity-provider'
import { localSelection } from './activity-reducer'
import { localView, projectActivity } from './server-projection'
import type { ActivityState, Change } from './types'

function projectionFor(surface: string, canCall: (command: string) => boolean) {
  if (surface === 'desktop' && canCall('get_activity')) return 'desktop'
  if (surface === 'browser' && canCall('get_activity_summary')) return 'summary'
  return 'none'
}

export function ActivityHydrator({ children }: PropsWithChildren) {
  const local = useActivity()
  const dispatch = usePublish()
  const { surface } = usePlatform()
  const { principal, canCall } = useCapabilities()
  const projection = projectionFor(surface, canCall)
  const feed = useActivityFeed(principal, projection)
  const { report, commands, refresh, reconcile, active } = feed
  const snapshot = report?.snapshot
  const profiles = useProfileLookup({
    enabled: projection === 'desktop' && canCall('get_profiles_listing'),
  })
  const { snackbar } = useToast()
  const [read, setRead] = useState<{
    principal: typeof principal
    epoch: string
    through: string
  }>()
  const writable = useRef(false)
  const latest = useRef(local)
  const undo = useRef<symbol | null>(null)
  const clearing = useRef(false)
  const readOnly = surface !== 'desktop'
  let state: ActivityControls['state'] = 'ready'
  if (projection !== 'none' && !snapshot) state = 'loading'
  if (report?.stale) state = 'stale'
  const saved =
    snapshot && 'read_through' in snapshot ? snapshot.read_through : '0'
  const through =
    read &&
    read.principal === principal &&
    read.epoch === snapshot?.epoch &&
    BigInt(read.through) > BigInt(saved)
      ? read.through
      : saved
  const remote = snapshot
    ? projectActivity(snapshot, profiles, through, report?.live)
    : { tasks: [], notices: [] }
  const view = localView(local)
  const combined = {
    ...view,
    notices: [...remote.notices, ...view.notices],
    tasks: [...remote.tasks, ...view.tasks],
  }

  useLayoutEffect(() => {
    latest.current = local
    writable.current = Boolean(commands)
  }, [local, commands])

  function failed() {
    if (!active()) return
    refresh()
    snackbar({ tone: 'error', message: m.activity_action_failed() })
  }

  function markRead() {
    if (!snapshot || report?.stale) return
    const { epoch, revision } = snapshot
    if (BigInt(revision) <= BigInt(through)) return
    setRead({ principal, epoch, through: revision })
    if (commands && canCall('mark_activity_read')) {
      commands
        .markActivityRead({ epoch, through: revision })
        .then(reconcile)
        .catch(() => {
          if (active()) setRead(undefined)
          failed()
        })
    }
  }

  function dismiss(version: NoticeVersion) {
    if (!commands || !canCall('dismiss_notice')) return
    commands.dismissNotice(version).then(reconcile).catch(failed)
  }

  // Keep the publisher stable for the local task and feedback bridges.
  const handle = useRef<(change: Change) => void>(dispatch)
  useLayoutEffect(() => {
    handle.current = (change) => {
      if (change.type === 'panel' && change.open) {
        refresh()
        markRead()
      }
      if (change.type === 'read') markRead()
      if (change.type === 'dismiss') {
        const version = remote.notices.find(
          (n) => n.key === change.key,
        )?.version
        if (version) {
          dismiss(version)
          return
        }
      }
      dispatch(change)
    }
  })
  const publish = useCallback((change: Change) => handle.current(change), [])

  async function clear(selection: ActivityState) {
    if (readOnly || clearing.current || state !== 'ready') return
    const items = [
      ...selection.notices,
      ...selection.tasks.filter((t) => !t.parentId),
    ].flatMap((row) => (row.history ? [row.history] : []))
    if (
      items.length &&
      (!commands ||
        !canCall('clear_activity_history') ||
        !canCall('restore_activity_history'))
    )
      return
    const localRows = localSelection(local, selection, 'local/webview/')
    clearing.current = true
    try {
      let receipt: ClearReceipt_Serialize | undefined
      if (items.length && commands && snapshot) {
        if (!active() || !writable.current) return
        receipt = await commands.clearActivityHistory({
          epoch: snapshot.epoch,
          items,
        })
        if (!active()) return
        reconcile(receipt)
      }
      const removed = localSelection(latest.current, localRows)
      const count =
        (receipt?.removed_ids.length ?? 0) +
        removed.notices.length +
        removed.tasks.filter((t) => !t.parentId).length
      if (!count) return
      dispatch({ type: 'clear', selection: removed })
      const token = Symbol('clear activity')
      undo.current = token
      const expires = Date.now() + 60_000
      snackbar({
        message: m.activity_cleared({ count }),
        actionLabel: m.activity_undo(),
        onAction: async () => {
          if (undo.current !== token || Date.now() >= expires) return
          undo.current = null
          try {
            if (receipt?.undo_id && commands) {
              if (!active() || !writable.current) return
              const result = await commands.restoreActivityHistory({
                epoch: receipt.epoch,
                undo_id: receipt.undo_id,
              })
              if (!active()) return
              reconcile(result)
            }
            dispatch({ type: 'restore', snapshot: removed })
          } catch {
            failed()
          }
        },
      })
    } catch {
      failed()
    } finally {
      clearing.current = false
    }
  }

  const run: ActivityControls['run'] = async (kind, request) => {
    if (
      !active() ||
      !writable.current ||
      !commands ||
      !canCall(kind === 'cancel' ? 'cancel_task' : 'retry_task')
    )
      return
    try {
      if (kind === 'cancel') await commands.cancelTask(request)
      else await commands.retryTask(request)
    } catch {
      failed()
    }
  }

  return (
    <Controls
      value={{
        state,
        readOnly,
        refresh,
        clear,
        run,
        report,
        snackbar,
        canDismiss: Boolean(commands) && canCall('dismiss_notice'),
        canClear:
          !snapshot ||
          (Boolean(commands) &&
            canCall('clear_activity_history') &&
            canCall('restore_activity_history')),
      }}
    >
      <Dispatch value={publish}>
        <State value={combined}>{children}</State>
      </Dispatch>
    </Controls>
  )
}
