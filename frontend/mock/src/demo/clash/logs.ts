import type {
  CoreLogPage_Serialize,
  CoreLogQuery_Deserialize,
  CoreLogRow_Serialize,
  CoreLogStatus_Serialize,
  CoreLogStatusSummary_Serialize,
} from '@nyanpasu/rpc/types'
import type { MockHandlers } from '../../backend'
import type { DemoWorld } from '../world'
import type { ClashState } from './state'

export function logStatus({ logs }: ClashState): CoreLogStatus_Serialize {
  return {
    generation: logs.generation,
    version: logs.version,
    first: logs.rows[0]?.id ?? null,
    head: logs.rows.at(-1)?.id ?? null,
    bytes: logs.rows.reduce(
      (sum, row) => sum + row.record.payload.length + 120,
      0,
    ),
    error: null,
    discarded: 0,
  }
}

const statusSummary = (state: ClashState): CoreLogStatusSummary_Serialize => {
  const { error, ...status } = logStatus(state)
  return { ...status, has_error: error !== null }
}

/** One page of rows, oldest first, as the core log store answers it. */
function page(
  state: ClashState,
  query: CoreLogQuery_Deserialize,
): CoreLogPage_Serialize {
  const keyword = query.keyword.toLowerCase()
  const matching = state.logs.rows.filter(
    (row) =>
      (!query.level || row.record.type === query.level) &&
      row.record.payload.toLowerCase().includes(keyword),
  )
  const cursor = query.cursor?.sequence
  let rows: CoreLogRow_Serialize[]
  let more: boolean
  if (query.direction === 'after' && cursor !== undefined) {
    const later = matching.filter((row) => row.id.sequence > cursor)
    rows = later.slice(0, query.limit)
    more = later.length > rows.length
  } else {
    const earlier =
      query.direction === 'before' && cursor !== undefined
        ? matching.filter((row) => row.id.sequence < cursor)
        : matching
    rows = earlier.slice(-query.limit)
    more = earlier.length > rows.length
  }
  const consumed = query.direction === 'after' ? rows.at(-1) : rows[0]
  return {
    rows,
    cursor: consumed?.id ?? query.cursor ?? null,
    more,
    status: logStatus(state),
  }
}

export const logHandlers: MockHandlers<DemoWorld> = {
  getCoreLogStatus: ({ world }) => logStatus(world.clash),
  getCoreLogStatusSummary: ({ world }) => statusSummary(world.clash),
  queryCoreLogs: ({ world }, query) => page(world.clash, query),
  clearCoreLogs: ({ world, events }) => {
    const { logs } = world.clash
    logs.generation = `demo-log-${Number(logs.generation.split('-').at(-1)) + 1}`
    logs.next = 1
    logs.rows = []
    logs.version += 1
    events.coreLogsChanged.emit({ status: logStatus(world.clash) })
    return null
  },
}
