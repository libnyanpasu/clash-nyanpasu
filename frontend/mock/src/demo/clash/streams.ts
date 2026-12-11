import type { MockBackendOptions } from '../../backend'
import type { DemoWorld } from '../world'
import { logStatus } from './logs'
import { appendLog } from './state'
import { tickWs } from './ws'

const SECOND = 1000

/** Live updates that run while the page listens, such as traffic ticks. */
export const clashStreams: NonNullable<
  MockBackendOptions<DemoWorld>['streams']
> = (context, onDemand) => {
  onDemand('clash-ws-event', () => {
    const timer = setInterval(() => tickWs(context), SECOND)
    return () => clearInterval(timer)
  })
  onDemand('core-logs-changed', () => {
    const timer = setInterval(() => {
      const { world, random, now, events } = context
      if (world.clash.core.run !== 'running') return
      appendLog(world.clash, random, now())
      events.coreLogsChanged.emit({ status: logStatus(world.clash) })
    }, 2 * SECOND)
    return () => clearInterval(timer)
  })
}
