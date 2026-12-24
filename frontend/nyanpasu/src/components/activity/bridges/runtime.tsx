import { useEffect } from 'react'
import { useCoreView } from '@nyanpasu/query'
import { usePublish } from '../activity-provider'
import { tunNotices } from '../derive/runtime'

export function TunNoticeBridge() {
  const {
    view: { kind, tunInactive },
  } = useCoreView()
  const publish = usePublish()
  useEffect(() => {
    if (kind === 'loading') return
    tunNotices(tunInactive).forEach(publish)
  }, [kind, tunInactive, publish])
  return null
}
