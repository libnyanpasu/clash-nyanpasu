import type {
  CoreLogLevel,
  CoreLogPage_Serialize,
  CoreLogPageSummary_Serialize,
  CoreLogQuery_Deserialize,
  CoreLogRow_Serialize,
  CoreLogStatus_Serialize,
  CoreLogStatusSummary_Serialize,
  CoreLogSummaryQuery_Deserialize,
  LogPage_Serialize,
  LogPageSummary_Serialize,
  LogRow_Serialize,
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

const toCoreLogLevel = (type: string): CoreLogLevel => {
  if (type === 'warning') return 'warn'
  if (
    type === 'trace' ||
    type === 'debug' ||
    type === 'info' ||
    type === 'warn' ||
    type === 'error' ||
    type === 'silent'
  ) {
    return type
  }
  return 'unknown'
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

function pageSummary(
  state: ClashState,
  query: CoreLogSummaryQuery_Deserialize,
): CoreLogPageSummary_Serialize {
  const full = page(state, {
    direction: query.direction,
    cursor: query.cursor,
    level: query.level,
    keyword: '',
    limit: query.limit,
  })
  return {
    rows: full.rows.map((row) => ({
      id: row.id,
      received_at: row.record.received_at,
      level: toCoreLogLevel(row.record.type),
      has_payload: row.record.payload.length > 0,
      truncated: row.truncated,
    })),
    cursor: full.cursor,
    more: full.more,
    status: statusSummary(state),
  }
}

function buildSampleFileRows(
  source: 'app' | 'service',
  now: number,
): LogRow_Serialize[] {
  const entries =
    source === 'app'
      ? [
          ['info', 'nyanpasu::boot', 'Initialized demo application runtime'],
          [
            'info',
            'nyanpasu::theme',
            'Compiled M3E dynamic color tokens via WASM',
          ],
          [
            'info',
            'nyanpasu::clash',
            'Connected to in-page mock core controller',
          ],
        ]
      : [
          ['info', 'nyanpasu_service::daemon', 'Service supervisor ready'],
          [
            'info',
            'nyanpasu_service::core',
            'Monitoring core process pid=41873',
          ],
        ]
  return entries.map(([level, target, message], index) => {
    const timestamp = new Date(
      now - (entries.length - index) * 5000,
    ).toISOString()
    const raw = `${timestamp} ${level.toUpperCase()} ${target}: ${message}`
    return {
      id: `${source}-${index + 1}`,
      timestamp,
      level: level as LogRow_Serialize['level'],
      target,
      message,
      raw,
      unparsed: false,
      truncated: false,
    }
  })
}

export const logHandlers: MockHandlers<DemoWorld> = {
  getCoreLogStatus: ({ world }) => logStatus(world.clash),
  getCoreLogStatusSummary: ({ world }) => statusSummary(world.clash),
  queryCoreLogs: ({ world }, query) => page(world.clash, query),
  queryCoreLogsSummary: ({ world }, query) => pageSummary(world.clash, query),
  clearCoreLogs: ({ world, events }) => {
    const { logs } = world.clash
    logs.generation = `demo-log-${Number(logs.generation.split('-').at(-1)) + 1}`
    logs.next = 1
    logs.rows = []
    logs.version += 1
    events.coreLogsChanged.emit({ status: logStatus(world.clash) })
    return null
  },

  listLogFiles: (_context, source) => [
    {
      id: `${source}-current.log`,
      name: `${source === 'app' ? 'clash-nyanpasu' : 'nyanpasu-service'}.2026-12-30.log`,
      bytes: '2048',
    },
  ],
  openLogSession: (_context, source) => ({
    id: `demo-session-${source}`,
    lease_ms: 60_000,
  }),
  queryLogs: ({ now }, source): LogPage_Serialize => {
    const rows = buildSampleFileRows(source, now())
    const cursor = { generation: '1', offset: String(rows.length) }
    return {
      rows,
      cursor,
      head: cursor,
      start: '0',
      file: `${source}-current.log`,
      building: false,
      more: false,
      partial: false,
      malformed: '0',
      truncated: '0',
      indexed_bytes: '2048',
      file_bytes: '2048',
    }
  },
  queryLogsSummary: ({ now }, source): LogPageSummary_Serialize => {
    const rows = buildSampleFileRows(source, now())
    const cursor = { generation: '1', offset: String(rows.length) }
    return {
      rows: rows.map(
        ({ id, timestamp, level, target, unparsed, truncated }) => ({
          id,
          timestamp,
          level,
          has_target: target.length > 0,
          unparsed,
          truncated,
        }),
      ),
      cursor,
      head: cursor,
      start: '0',
      file: `${source}-current.log`,
      building: false,
      more: false,
      partial: false,
      malformed: '0',
      truncated: '0',
      indexed_bytes: '2048',
      file_bytes: '2048',
    }
  },
  closeLogSession: () => null,
}
