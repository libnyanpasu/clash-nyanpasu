import type { ConnectionDetailsTransport } from '@nyanpasu/rpc'
import type { ClashConnectionDetails_Serialize } from '@nyanpasu/rpc/types'
import type { MockBackendOptions, MockContext } from '../../backend'
import { mockActiveConnections } from '../../generators'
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

/** Pushes active connections on demand while the connections page is open. */
export function createDemoConnectionDetailsTransport(
  context: MockContext<DemoWorld>,
): ConnectionDetailsTransport<ClashConnectionDetails_Serialize> {
  return {
    listen({ onOpen, onMessage }) {
      const emitFrame = () => {
        const { world, now } = context
        onMessage({
          sequence: world.clash.ws.sequence,
          connections:
            world.clash.core.run === 'running'
              ? mockActiveConnections(now())
              : [],
        })
      }

      onOpen()
      emitFrame()
      const timer = setInterval(emitFrame, SECOND)
      return () => clearInterval(timer)
    },
  }
}
