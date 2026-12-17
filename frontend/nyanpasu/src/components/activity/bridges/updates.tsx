import { createContext, useEffect, useRef, type PropsWithChildren } from 'react'
import { useSnackbar } from '@nyanpasu/ui/snackbar'
import { m } from '@/paraglide/messages'
import { useSync } from '@nyanpasu/query'
import { useCapabilities } from '../../auth/capabilities'
import { useNyanpasuUpdate } from '../../providers/nyanpasu-update-provider'
import { usePublish } from '../activity-provider'
import { syncChanges, updates } from '../derive/updates'

export const ActivityCancellation = createContext<{ current: boolean } | null>(
  null,
)
export const ManualSync = createContext<{ current: boolean } | null>(null)
export function UpdatesBridge({ children }: PropsWithChildren) {
  const publish = usePublish()
  const { canCall } = useCapabilities()
  const { snapshot } = useNyanpasuUpdate()
  const {
    status: { data },
  } = useSync({ enabled: canCall('get_sync_status') })
  const cancellation = useRef(false)
  const { enqueue } = useSnackbar()
  const manual = useRef(false)
  const previous = useRef<typeof snapshot>(undefined)
  const sync = useRef<typeof data>(undefined)
  useEffect(() => {
    if (
      !snapshot ||
      (previous.current && snapshot.revision <= previous.current.revision)
    )
      return
    updates(previous.current, snapshot).forEach(publish)
    if (
      cancellation.current &&
      snapshot.phase !== 'downloading' &&
      snapshot.phase !== 'verifying' &&
      snapshot.phase !== 'cancelling'
    ) {
      cancellation.current = false
      if (snapshot.phase === 'cancelled')
        enqueue({ message: m.settings_about_update_cancelled() })
    }
    previous.current = snapshot
  }, [snapshot, publish, enqueue])
  useEffect(() => {
    if (!data || (sync.current && data.revision <= sync.current.revision))
      return
    syncChanges(sync.current, data, manual.current).forEach(publish)
    sync.current = data
  }, [data, publish])
  return (
    <ActivityCancellation value={cancellation}>
      <ManualSync value={manual}>{children}</ManualSync>
    </ActivityCancellation>
  )
}
