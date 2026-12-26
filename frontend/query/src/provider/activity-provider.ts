import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRuntime } from '@nyanpasu/platform/react'
import type {
  ActivityDelta_Serialize,
  ActivitySnapshot_Serialize,
  ActivitySummary,
  ActivitySummaryDelta,
  Principal,
} from '@nyanpasu/rpc/types'
import {
  applyDesktop,
  applySummary,
  openActivityStream,
} from './activity-stream'
import { useQueryApi } from './rpc-provider'

type Projection = 'desktop' | 'summary' | 'none'
type Cursor = { epoch: string; revision: string }
type Report = {
  snapshot: ActivitySnapshot_Serialize | ActivitySummary | null
  live?: ActivityDelta_Serialize | ActivitySummaryDelta
  stale: boolean
  receivedAt: number
}
type Session = {
  api: ReturnType<typeof useQueryApi>
  principal: Principal
  projection: Projection
}
type Control = {
  session: Session
  refresh: () => void
  reconcile: (receipt: Cursor) => void
}

const RECONCILE_MS = 60_000
const DOWNLOAD_POLL_MS = 1_000

/** The projection belongs to one authenticated RPC session. Discard the old
 * view at render time, before the previous effect and its listeners retire. */
export function useActivityFeed(principal: Principal, projection: Projection) {
  const api = useQueryApi()
  const session = useMemo(
    () => ({ api, principal, projection }),
    [api, principal, projection],
  )
  const control = useRef<Control | null>(null)
  const [view, setView] = useState<Report & { session: Session }>()

  useEffect(() => {
    if (projection === 'none') return
    const publish = (
      snapshot: Report['snapshot'],
      stale: boolean,
      live?: Report['live'],
    ) => {
      setView({ session, snapshot, stale, live, receivedAt: Date.now() })
    }
    const stream =
      projection === 'desktop'
        ? openActivityStream<
            ActivitySnapshot_Serialize,
            ActivityDelta_Serialize
          >({
            listenResync: api.listenResync,
            listen: (receive) =>
              api.events.activityChanged.listen(({ payload }) =>
                receive(payload),
              ),
            read: () => api.getActivity(),
            apply: applyDesktop,
            publish,
          })
        : openActivityStream<ActivitySummary, ActivitySummaryDelta>({
            listenResync: api.listenResync,
            listen: (receive) =>
              api.events.activitySummaryChanged.listen(({ payload }) =>
                receive(payload),
              ),
            read: () => api.getActivitySummary(),
            apply: applySummary,
            publish,
          })
    control.current = { session, ...stream }
    const resume = () => {
      if (!document.hidden) stream.refresh()
    }
    const timer = window.setInterval(resume, RECONCILE_MS)
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      control.current = null
      window.clearInterval(timer)
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', resume)
      stream.stop()
    }
  }, [api, projection, session])

  const refresh = useCallback(() => {
    if (control.current?.session === session) control.current.refresh()
  }, [session])
  const reconcile = useCallback(
    (receipt: Cursor) => {
      if (control.current?.session === session)
        control.current.reconcile(receipt)
    },
    [session],
  )
  const active = useCallback(
    () => control.current?.session === session,
    [session],
  )
  const report = view?.session === session ? view : undefined
  const { bridge } = useRuntime()

  // LuCI has no event push, so the progress of a core download is read instead.
  useEffect(() => {
    if (bridge !== 'luci' || !report || report.stale) return
    const { snapshot } = report
    if (
      !snapshot ||
      !('tasks' in snapshot) ||
      !snapshot.tasks.some((task) => task.run_ref.kind === 'core_download')
    )
      return
    const timer = setTimeout(() => {
      if (!document.hidden) refresh()
    }, DOWNLOAD_POLL_MS)
    return () => clearTimeout(timer)
  }, [bridge, report, refresh])

  const writable = projection === 'desktop' && report?.snapshot && !report.stale

  return {
    report,
    refresh,
    reconcile,
    active,
    commands: writable ? api.rpc : undefined,
  }
}
