import type {
  ClosedConnection,
  Dimensions,
  TrafficFilter,
  TrafficRange,
} from '@nyanpasu/rpc/types'
import type { MockHandlers } from '../../backend'
import {
  groupKey,
  mockActiveConnections,
  mockActiveDimensions,
  mockClosedConnections,
  mockTrafficGroups,
  mockTrafficReport,
} from '../../generators'
import type { DemoWorld } from '../world'

const HOUR = 60 * 60 * 1000

const RANGE_MS: Record<TrafficRange, number> = {
  last_hour: HOUR,
  last6_hours: 6 * HOUR,
  last24_hours: 24 * HOUR,
  last7_days: 168 * HOUR,
  last30_days: 720 * HOUR,
  all: Number.POSITIVE_INFINITY,
}

const matches = (dimensions: Dimensions, filters: TrafficFilter[]) =>
  filters.every(
    ({ dimension, value }) => groupKey(dimensions, dimension) === value,
  )

const emptyUsage = { bytes: { upload: 0, download: 0 }, connections: 0 }

/** Recorded traffic, generated from the clock so every page agrees on it. */
export const trafficHandlers: MockHandlers<DemoWorld> = {
  getClashConnectionDetails: ({ world, now }) => ({
    sequence: world.clash.ws.sequence,
    connections:
      world.clash.core.run === 'running' ? mockActiveConnections(now()) : [],
  }),
  getTrafficSummary: ({ now, world }) => {
    const active =
      world.clash.core.run === 'running' ? mockActiveConnections(now()) : []
    return {
      last_sample_at: now(),
      active_connections: active.length,
      closed_connections: mockClosedConnections(now()).length,
      current_rate: {
        upload: active.reduce((sum, item) => sum + item.uploadSpeed, 0),
        download: active.reduce((sum, item) => sum + item.downloadSpeed, 0),
      },
    }
  },
  queryTrafficReport: ({ now }, request) => mockTrafficReport(request, now()),
  queryTrafficUsage: ({ now }, query, groupBy, metric, after, limit) => {
    const all = mockTrafficGroups(query, groupBy, metric, now())
    const start = after ? all.findIndex(({ key }) => key === after.key) + 1 : 0
    const groups = all.slice(start, start + limit)
    const rest = all.slice(start + limit)
    const total = structuredClone(emptyUsage)
    const other = structuredClone(emptyUsage)
    for (const [target, items] of [
      [total, all],
      [other, rest],
    ] as const) {
      for (const { usage } of items) {
        target.bytes.upload += usage.bytes.upload
        target.bytes.download += usage.bytes.download
        target.connections += usage.connections
      }
    }
    const last = groups.at(-1)
    return {
      total,
      groups,
      other,
      next: rest.length && last ? { usage: last.usage, key: last.key } : null,
    }
  },
  queryTrafficUsageByKeys: ({ now }, query, groupBy, keys) =>
    mockTrafficGroups(query, groupBy, 'bytes', now()).filter(({ key }) =>
      keys.includes(key),
    ),
  queryTrafficClosedConnections: ({ now }, range, filters, before, limit) => {
    const since = now() - RANGE_MS[range]
    const ordered: ClosedConnection[] = mockClosedConnections(now())
    const start = before ? before.seq + 1 : 0
    const rows = ordered
      .map((connection, seq) => ({ connection, seq }))
      .slice(start)
      .filter(
        ({ connection }) =>
          connection.closed_at >= since &&
          matches(connection.dimensions, filters),
      )
    const page = rows.slice(0, limit)
    const last = page.at(-1)
    return {
      connections: page.map(({ connection }) => ({
        ...connection,
        dimensions: {
          ...connection.dimensions,
          inbound: connection.dimensions.inbound ?? '',
          profile: connection.dimensions.profile ?? null,
          source_region: connection.dimensions.source_region ?? 'unknown',
          destination_region:
            connection.dimensions.destination_region ?? 'unknown',
          destination_basis: connection.dimensions.destination_basis ?? null,
        },
      })),
      next:
        rows.length > page.length && last
          ? {
              closed_at: last.connection.closed_at,
              incarnation: 0,
              seq: last.seq,
            }
          : null,
    }
  },
  queryTrafficActiveConnectionIds: ({ now }, filters) =>
    mockActiveConnections(now())
      .filter((connection) =>
        matches(mockActiveDimensions(connection), filters),
      )
      .map(({ id }) => id),
}
