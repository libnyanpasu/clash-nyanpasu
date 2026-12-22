import { useEffect, useRef } from 'react'
import { useCoreView, type CoreView } from '@nyanpasu/query'
import { usePublish } from '../activity-provider'
import {
  coreNotices,
  delayedCore,
  serviceNotices,
  tunNotices,
} from '../derive/runtime'

export function RuntimeBridge() {
  const { view } = useCoreView()
  const previous = useRef<CoreView | undefined>(undefined)
  const publish = usePublish()
  useEffect(() => {
    if (view.kind === 'loading') return
    coreNotices(previous.current, view).forEach(publish)
    previous.current = view
  }, [publish, view])
  const { kind, controller, service: s, tunInactive } = view
  useEffect(() => {
    if (kind === 'loading') return
    tunNotices(tunInactive).forEach(publish)
  }, [kind, tunInactive, publish])
  useEffect(() => {
    const notice = delayedCore({
      kind,
      controller,
      restartAttempt: null,
      networkAtRisk: null,
    })
    if (!notice) return
    const timer = setTimeout(
      () => publish({ type: 'upsert', notice }),
      kind === 'unresponsive' ? 15000 : 5000,
    )
    return () => clearTimeout(timer)
  }, [kind, controller, publish])
  const {
    kind: phase,
    busy,
    modeEnabled,
    fallback,
    hostSwitching,
    serviceVersion,
    requiredVersion,
  } = s
  useEffect(() => {
    const changes = serviceNotices({
      kind: phase,
      busy,
      modeEnabled,
      fallback,
      hostSwitching,
      serviceVersion,
      requiredVersion,
    })
    if (phase === 'busy' && busy === 'restarting' && !fallback) {
      const timer = setTimeout(() => changes.forEach(publish), 5000)
      return () => clearTimeout(timer)
    }
    changes.forEach(publish)
  }, [
    phase,
    busy,
    modeEnabled,
    fallback,
    hostSwitching,
    serviceVersion,
    requiredVersion,
    publish,
  ])
  return null
}
