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
import { executionHost } from './core'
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

const processFiles = (now: number) =>
  ['core-000004.jsonl', 'core-000003.jsonl'].map((name, index) => ({
    id: name,
    name,
    bytes: String(42018 - index * 12530),
    modified_ms: String(now - index * 3600000),
  }))

function processRows(now: number, failed: boolean): LogRow_Serialize[] {
  const entries: [LogRow_Serialize['level'], string][] = [
    ['info', 'Start initial configuration in progress'],
    ['info', 'Geodata Loader mode: memconservative'],
    ['info', 'Geosite Matcher implementation: succinct'],
    ['warn', 'Updating GEO database from local cache'],
    ['unknown', ''],
    ['info', 'Initial configuration complete, total time: 172ms'],
    [
      'error',
      'Failed to bind mixed-port 127.0.0.1:7890: address already in use',
    ],
    failed
      ? ['fatal', 'Cannot start listener: address already in use']
      : ['info', 'External controller listening on named pipe'],
  ]
  return entries.map(([level, message], index) => {
    const at = now - (entries.length - index) * 350
    const frame =
      level === 'unknown'
        ? { t: 'gap', at, dropped: 12 }
        : {
            t: 'log',
            at,
            kind: 'mihomo',
            epoch: 4,
            level,
            stream:
              level === 'error' || level === 'fatal' ? 'stderr' : 'stdout',
            message,
            truncated: false,
          }
    return {
      id: '1:' + index,
      timestamp: String(at),
      level,
      target: '',
      message,
      raw: JSON.stringify(frame),
      truncated: false,
      unparsed: false,
    }
  })
}

function buildSampleFileRows(
  source: 'app' | 'service' | 'core_process',
  now: number,
): LogRow_Serialize[] {
  if (source === 'core_process') return processRows(now, false)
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

  getCoreProcessLogInfo: ({ world, now }) => {
    const service = executionHost(world) === 'service'
    return {
      service,
      supported: true,
      directory: service ? '/var/lib/nyanpasu-service/core-runtime/logs' : null,
      files: processFiles(now()),
    }
  },
  listLogFiles: ({ now }, source) =>
    source === 'core_process'
      ? processFiles(now())
      : [
          {
            id: `${source}-current.log`,
            name: `${source === 'app' ? 'clash-nyanpasu' : 'nyanpasu-service'}.2026-12-30.log`,
            bytes: '2048',
            modified_ms: null,
          },
        ],
  openLogSession: (_context, source, request) => ({
    id: request.file ?? `demo-session-${source}`,
    lease_ms: 60_000,
  }),
  queryLogs: ({ now, world }, source, request): LogPage_Serialize => {
    const history = request.session.endsWith('.jsonl')
    const records =
      source === 'core_process'
        ? processRows(
            now() - (history ? 3600000 : 0),
            history || world.scenario === 'error',
          )
        : buildSampleFileRows(source, now())
    const rows = records.filter(
      (row) =>
        (!request.filter.levels.length ||
          request.filter.levels.includes(row.level)) &&
        (!request.filter.text ||
          row.raw.toLowerCase().includes(request.filter.text.toLowerCase())),
    )
    const cursor = { generation: '1', offset: String(rows.length) }
    return {
      rows: request.direction === 'after' ? [] : rows,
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
