import type {
  ClashConnectionsSummary_Serialize,
  ClashWsKind,
  ClashWsMemory,
  ClashWsRecording,
  ClashWsSnapshot_Serialize,
  ClashWsTraffic,
  TrafficRate,
} from '@nyanpasu/rpc/types'
import type { MockContext, MockHandlers } from '../../backend'
import { mockActiveConnections } from '../../generators'
import type { MockRandom } from '../../random'
import type { DemoWorld } from '../world'
import type { ClashState } from './state'

const HISTORY = 32

export interface WsState {
  sequence: number
  recording: ClashWsRecording
  connections: ClashConnectionsSummary_Serialize[]
  traffic: ClashWsTraffic[]
  memory: ClashWsMemory[]
}

interface Sample {
  connections: ClashConnectionsSummary_Serialize
  traffic: ClashWsTraffic
  memory: ClashWsMemory
}

/** What the core reports at `time`, summed over the connections open then. */
function sample(
  time: number,
  random: MockRandom,
  previous?: ClashWsMemory,
): Sample {
  const active = mockActiveConnections(time)
  const memberRates: Record<string, TrafficRate> = {}
  let uploadSpeed = 0
  let downloadSpeed = 0
  let uploadTotal = 0
  let downloadTotal = 0
  for (const connection of active) {
    uploadSpeed += connection.uploadSpeed
    downloadSpeed += connection.downloadSpeed
    uploadTotal += connection.upload
    downloadTotal += connection.download
    for (const member of connection.chains) {
      const rate = (memberRates[member] ??= { download: 0, upload: 0 })
      rate.download += connection.downloadSpeed
      rate.upload += connection.uploadSpeed
    }
  }
  const inuse = Math.round(
    Math.min(
      110_000_000,
      Math.max(
        60_000_000,
        (previous?.inuse ?? 74_000_000) + random.int(-900_000, 1_000_000),
      ),
    ),
  )
  return {
    connections: {
      downloadTotal,
      uploadTotal,
      downloadSpeed,
      uploadSpeed,
      memory: inuse,
      connectionCount: active.length,
      memberRates,
    },
    traffic: { up: uploadSpeed, down: downloadSpeed },
    memory: { inuse, oslimit: 0 },
  }
}

const push = <T>(items: T[], item: T) => {
  items.push(item)
  if (items.length > HISTORY) items.shift()
}

/** A history of the last seconds, so charts are filled on first paint. */
export function createWs(random: MockRandom, now: number): WsState {
  const ws: WsState = {
    sequence: 0,
    recording: { connections: true, logs: true, traffic: true, memory: true },
    connections: [],
    traffic: [],
    memory: [],
  }
  for (let index = HISTORY; index > 0; index--) {
    const next = sample(now - index * 1000, random, ws.memory.at(-1))
    push(ws.connections, next.connections)
    push(ws.traffic, next.traffic)
    push(ws.memory, next.memory)
  }
  return ws
}

const snapshot = ({ core, ws }: ClashState): ClashWsSnapshot_Serialize => ({
  sequence: ws.sequence,
  state: core.run === 'running' ? 'connected' : 'disconnected',
  recording: ws.recording,
  connections: core.run === 'running' ? ws.connections : [],
  traffic: core.run === 'running' ? ws.traffic : [],
  memory: core.run === 'running' ? ws.memory : [],
})

/** One second of core output, delivered as the three events the core sends. */
export function tickWs({ world, events, random, now }: MockContext<DemoWorld>) {
  const { ws, core } = world.clash
  if (core.run !== 'running') return
  const next = sample(now(), random, ws.memory.at(-1))
  if (ws.recording.connections) push(ws.connections, next.connections)
  if (ws.recording.traffic) push(ws.traffic, next.traffic)
  if (ws.recording.memory) push(ws.memory, next.memory)
  events.clashWsEvent.emit({
    sequence: ++ws.sequence,
    update: { kind: 'connections_updated', data: next.connections },
  })
  events.clashWsEvent.emit({
    sequence: ++ws.sequence,
    update: { kind: 'traffic_updated', data: next.traffic },
  })
  events.clashWsEvent.emit({
    sequence: ++ws.sequence,
    update: { kind: 'memory_updated', data: next.memory },
  })
}

export const wsHandlers: MockHandlers<DemoWorld> = {
  getClashWsSnapshot: ({ world }) => snapshot(world.clash),
  setClashWsRecording: ({ world, events }, kind, enabled) => {
    const { ws } = world.clash
    ws.recording = { ...ws.recording, [kind]: enabled }
    events.clashWsEvent.emit({
      sequence: ++ws.sequence,
      update: { kind: 'recording_changed', data: ws.recording },
    })
    return ws.recording
  },
  clearClashWsHistory: ({ world, events }, kind: ClashWsKind) => {
    const { ws } = world.clash
    if (kind !== 'logs') ws[kind] = []
    events.clashWsEvent.emit({
      sequence: ++ws.sequence,
      update: { kind: 'history_cleared', data: kind },
    })
    return null
  },
}
