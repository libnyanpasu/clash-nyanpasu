import { useEffect, useRef } from 'react'
import { useProfileLookup } from '@/components/profile-label'
import { useConfigurationStatus } from '@nyanpasu/query'
import { useActivity, usePublish } from '../activity-provider'
import { configuration } from '../derive/config'

export function ConfigurationBridge() {
  const { status } = useConfigurationStatus()
  const profiles = useProfileLookup()
  const { notices } = useActivity()
  const publish = usePublish()
  const previous = useRef<typeof status>(undefined)
  useEffect(() => {
    if (
      !status ||
      (previous.current && previous.current.event_seq >= status.event_seq)
    )
      return
    configuration(previous.current, status, notices, profiles).forEach(publish)
    previous.current = status
  }, [status, notices, publish, profiles])
  return null
}
