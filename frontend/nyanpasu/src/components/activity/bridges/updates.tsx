import { createContext, useEffect, useRef, type PropsWithChildren } from 'react'
import { useSync } from '@nyanpasu/query'
import { useCapabilities } from '../../auth/capabilities'
import { useNyanpasuUpdate } from '../../providers/nyanpasu-update-provider'
import { usePublish } from '../activity-provider'
import { syncChanges, updates } from '../derive/updates'

export const ManualSync = createContext<{ current: boolean } | null>(null)
export function UpdatesBridge({ children }: PropsWithChildren) {
  const publish = usePublish()
  const { canCall } = useCapabilities()
  const { snapshot } = useNyanpasuUpdate()
  const {
    status: { data },
  } = useSync({ enabled: canCall('get_sync_status') })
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
    previous.current = snapshot
  }, [snapshot, publish])
  useEffect(() => {
    if (!data || (sync.current && data.revision <= sync.current.revision))
      return
    syncChanges(sync.current, data, manual.current).forEach(publish)
    sync.current = data
  }, [data, publish])
  return <ManualSync value={manual}>{children}</ManualSync>
}
