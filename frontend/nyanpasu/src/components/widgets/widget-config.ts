import type { TrafficRange } from '@nyanpasu/rpc/types'

export enum WidgetId {
  Traffic = 'traffic',
  Connections = 'connections',
  Memory = 'memory',
  ProxyShortcuts = 'proxy-shortcuts',
  CoreShortcuts = 'core-shortcuts',
  SubscriptionQuota = 'subscription-quota',
  SubscriptionSchedule = 'subscription-schedule',
  ProxyMode = 'proxy-mode',
  RecentTraffic = 'recent-traffic',
  OriginTraffic = 'origin-traffic',
  ExitTraffic = 'exit-traffic',
  TargetTraffic = 'target-traffic',
  RuleTraffic = 'rule-traffic',
  ActiveConnections = 'active-connections',
  ProviderUpdates = 'provider-updates',
  NetworkInfo = 'network-info',
}

/** Preserved instance IDs so default presets keep separate download/upload cards. */
export const LEGACY_TRAFFIC_DOWN_ID = 'traffic-down'
export const LEGACY_TRAFFIC_UP_ID = 'traffic-up'

export type TrafficMode = 'both' | 'down' | 'up'
export type TrafficLayout = 'auto' | 'vertical' | 'horizontal'
export type TrafficUnit = 'bytes' | 'bits'

type TrafficConfig = {
  mode: TrafficMode
  layout: TrafficLayout
  showChart: boolean
  showTotal: boolean
  unit: TrafficUnit
}

type HistoryConfig = { showChart: boolean; samples: number }

export type SubscriptionTarget =
  { kind: 'current' } | { kind: 'fixed'; profileUid: string }

export type ReportWidgetConfig = {
  range: TrafficRange
  profileUid: string | null
  showDirections: boolean
}

type RankingConfig = ReportWidgetConfig & {
  topN: number
  hideNames: boolean
}

export type SubscriptionQuotaWaveStyle = 'filled' | 'outline'

export type SubscriptionQuotaDisplay = 'water' | 'progress' | 'tank'

export type ProviderReference = { kind: 'proxy' | 'rule'; name: string }

export type WidgetConfigs = {
  [WidgetId.SubscriptionQuota]: {
    type: WidgetId.SubscriptionQuota
    target: SubscriptionTarget
    showExpiry: boolean
    showProgress: boolean
    display: SubscriptionQuotaDisplay
    waveStyle: SubscriptionQuotaWaveStyle
    animateWave: boolean
    expiryWarningDays: number
    quotaWarningPercent: number
  }
  [WidgetId.SubscriptionSchedule]: {
    type: WidgetId.SubscriptionSchedule
    target: SubscriptionTarget
    showRecentRuns: boolean
  }
  [WidgetId.ProxyMode]: {
    type: WidgetId.ProxyMode
    layout: 'focus' | 'flex'
  }
  [WidgetId.RecentTraffic]: ReportWidgetConfig & {
    type: WidgetId.RecentTraffic
  }
  [WidgetId.OriginTraffic]: RankingConfig & { type: WidgetId.OriginTraffic }
  [WidgetId.ExitTraffic]: RankingConfig & { type: WidgetId.ExitTraffic }
  [WidgetId.TargetTraffic]: RankingConfig & { type: WidgetId.TargetTraffic }
  [WidgetId.RuleTraffic]: RankingConfig & { type: WidgetId.RuleTraffic }
  [WidgetId.ActiveConnections]: {
    type: WidgetId.ActiveConnections
    sort: 'download' | 'upload' | 'total'
    topN: number
    showProcess: boolean
    hideTargets: boolean
  }
  [WidgetId.ProviderUpdates]: {
    type: WidgetId.ProviderUpdates
    kinds: 'both' | 'proxy' | 'rule'
    resources: ProviderReference[]
    maxItems: number
  }
  [WidgetId.NetworkInfo]: {
    type: WidgetId.NetworkInfo
    hideAddresses: boolean
  }
  [WidgetId.Traffic]: TrafficConfig & { type: WidgetId.Traffic }
  [WidgetId.Memory]: HistoryConfig & { type: WidgetId.Memory }
  [WidgetId.Connections]: HistoryConfig & { type: WidgetId.Connections }
  [WidgetId.ProxyShortcuts]: {
    type: WidgetId.ProxyShortcuts
    layout: 'equal' | 'flex'
    buttons: ('system' | 'tun' | 'transparent')[]
    order: 'system-first' | 'tun-first'
  }
  [WidgetId.CoreShortcuts]: {
    type: WidgetId.CoreShortcuts
    showVersion: boolean
    showChannel: boolean
  }
}

export type WidgetConfig = WidgetConfigs[WidgetId]

const reportDefaults: ReportWidgetConfig = {
  range: 'last24_hours',
  profileUid: null,
  showDirections: true,
}
const rankingDefaults: RankingConfig = {
  ...reportDefaults,
  topN: 3,
  hideNames: false,
}

export const DEFAULT_WIDGET_CONFIGS: WidgetConfigs = {
  [WidgetId.SubscriptionQuota]: {
    type: WidgetId.SubscriptionQuota,
    target: { kind: 'current' },
    showExpiry: true,
    showProgress: true,
    display: 'water',
    waveStyle: 'filled',
    animateWave: true,
    expiryWarningDays: 7,
    quotaWarningPercent: 20,
  },
  [WidgetId.SubscriptionSchedule]: {
    type: WidgetId.SubscriptionSchedule,
    target: { kind: 'current' },
    showRecentRuns: true,
  },
  [WidgetId.ProxyMode]: { type: WidgetId.ProxyMode, layout: 'flex' },
  [WidgetId.RecentTraffic]: { ...reportDefaults, type: WidgetId.RecentTraffic },
  [WidgetId.OriginTraffic]: {
    ...rankingDefaults,
    type: WidgetId.OriginTraffic,
  },
  [WidgetId.ExitTraffic]: { ...rankingDefaults, type: WidgetId.ExitTraffic },
  [WidgetId.TargetTraffic]: {
    ...rankingDefaults,
    type: WidgetId.TargetTraffic,
  },
  [WidgetId.RuleTraffic]: { ...rankingDefaults, type: WidgetId.RuleTraffic },
  [WidgetId.ActiveConnections]: {
    type: WidgetId.ActiveConnections,
    sort: 'download',
    topN: 3,
    showProcess: true,
    hideTargets: false,
  },
  [WidgetId.ProviderUpdates]: {
    type: WidgetId.ProviderUpdates,
    kinds: 'both',
    resources: [],
    maxItems: 3,
  },
  [WidgetId.NetworkInfo]: {
    type: WidgetId.NetworkInfo,
    hideAddresses: false,
  },
  [WidgetId.Traffic]: {
    type: WidgetId.Traffic,
    mode: 'both',
    layout: 'auto',
    showChart: true,
    showTotal: true,
    unit: 'bytes',
  },
  [WidgetId.Memory]: { type: WidgetId.Memory, showChart: true, samples: 32 },
  [WidgetId.Connections]: {
    type: WidgetId.Connections,
    showChart: true,
    samples: 32,
  },
  [WidgetId.ProxyShortcuts]: {
    type: WidgetId.ProxyShortcuts,
    layout: 'flex',
    buttons: ['system', 'tun', 'transparent'],
    order: 'system-first',
  },
  [WidgetId.CoreShortcuts]: {
    type: WidgetId.CoreShortcuts,
    showVersion: true,
    showChannel: true,
  },
}

export type WidgetConfigStorage = {
  version: 1
  byInstance: Record<string, WidgetConfig>
}

export const EMPTY_WIDGET_CONFIG_STORAGE: WidgetConfigStorage = {
  version: 1,
  byInstance: {},
}

export const WIDGET_CONFIG_NUMBER_RANGES = {
  expiryWarningDays: [1, 365],
  quotaWarningPercent: [1, 100],
  topN: [1, 20],
  maxItems: [1, 20],
  samples: [2, 32],
} as const

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Default config for an instance; preset traffic IDs keep their direction. */
export function getDefaultWidgetConfig<T extends WidgetId>(
  id: string,
  type: T,
): WidgetConfigs[T] {
  if (type === WidgetId.Traffic) {
    if (id === LEGACY_TRAFFIC_DOWN_ID) {
      return {
        ...DEFAULT_WIDGET_CONFIGS[WidgetId.Traffic],
        mode: 'down',
      } as WidgetConfigs[T]
    }
    if (id === LEGACY_TRAFFIC_UP_ID) {
      return {
        ...DEFAULT_WIDGET_CONFIGS[WidgetId.Traffic],
        mode: 'up',
      } as WidgetConfigs[T]
    }
  }

  return DEFAULT_WIDGET_CONFIGS[type]
}

const migrateTrafficType = (
  type: unknown,
): { type: unknown; mode?: TrafficMode } => {
  if (type === LEGACY_TRAFFIC_DOWN_ID) {
    return { type: WidgetId.Traffic, mode: 'down' }
  }
  if (type === LEGACY_TRAFFIC_UP_ID) {
    return { type: WidgetId.Traffic, mode: 'up' }
  }

  return { type }
}

/** Validate cached and persisted options without changing the layout schema. */
export function normalizeWidgetConfigStorage(
  raw: unknown,
): WidgetConfigStorage {
  if (!isRecord(raw) || raw.version !== 1 || !isRecord(raw.byInstance)) {
    return EMPTY_WIDGET_CONFIG_STORAGE
  }

  const byInstance: Record<string, WidgetConfig> = {}
  for (const [id, value] of Object.entries(raw.byInstance)) {
    if (!isRecord(value)) continue
    const migrated = migrateTrafficType(value.type)
    const defaults = Object.values(DEFAULT_WIDGET_CONFIGS).find(
      (config) => config.type === migrated.type,
    )
    if (!defaults) continue
    // Only accept known keys and values. Missing fields keep their defaults.
    const config = { ...defaults }
    for (const [key, defaultValue] of Object.entries(defaults)) {
      const candidate = value[key]
      if (typeof candidate === 'boolean' && typeof defaultValue === 'boolean') {
        Object.assign(config, { [key]: candidate })
      } else if (key === 'buttons' && config.type === WidgetId.ProxyShortcuts) {
        if (candidate === 'both') {
          Object.assign(config, { buttons: ['system', 'tun', 'transparent'] })
        } else if (
          candidate === 'system' ||
          candidate === 'tun' ||
          candidate === 'transparent'
        ) {
          Object.assign(config, { buttons: [candidate] })
        } else if (
          Array.isArray(candidate) &&
          candidate.length > 0 &&
          candidate.every(
            (entry) =>
              entry === 'system' || entry === 'tun' || entry === 'transparent',
          )
        ) {
          Object.assign(config, { buttons: [...new Set(candidate)] })
        }
      } else if (key === 'target' && isRecord(candidate)) {
        if (candidate.kind === 'current')
          Object.assign(config, { target: { kind: 'current' } })
        else if (
          candidate.kind === 'fixed' &&
          isReference(candidate.profileUid)
        ) {
          Object.assign(config, {
            target: { kind: 'fixed', profileUid: candidate.profileUid },
          })
        }
      } else if (
        key === 'profileUid' &&
        (candidate === null || isReference(candidate))
      ) {
        Object.assign(config, { profileUid: candidate })
      } else if (
        key === 'resources' &&
        Array.isArray(candidate) &&
        candidate.every(
          (entry) =>
            isRecord(entry) &&
            (entry.kind === 'proxy' || entry.kind === 'rule') &&
            isReference(entry.name),
        )
      ) {
        const unique = new Map(
          candidate.map((entry) => [
            JSON.stringify([entry.kind, entry.name]),
            { kind: entry.kind, name: entry.name },
          ]),
        )
        Object.assign(config, { resources: [...unique.values()] })
      } else if (
        key === 'range' &&
        typeof candidate === 'string' &&
        [
          'last_hour',
          'last6_hours',
          'last24_hours',
          'last7_days',
          'last30_days',
          'all',
        ].includes(candidate)
      ) {
        Object.assign(config, { [key]: candidate })
      } else if (
        (key === 'sort' &&
          typeof candidate === 'string' &&
          ['download', 'upload', 'total'].includes(candidate)) ||
        (key === 'kinds' &&
          typeof candidate === 'string' &&
          ['both', 'proxy', 'rule'].includes(candidate)) ||
        (key === 'unit' && (candidate === 'bytes' || candidate === 'bits')) ||
        (key === 'mode' &&
          (candidate === 'both' ||
            candidate === 'down' ||
            candidate === 'up')) ||
        (key === 'display' &&
          (candidate === 'water' ||
            candidate === 'progress' ||
            candidate === 'tank')) ||
        (key === 'waveStyle' &&
          (candidate === 'filled' || candidate === 'outline')) ||
        (key === 'order' &&
          (candidate === 'system-first' || candidate === 'tun-first')) ||
        (key === 'layout' &&
          (config.type === WidgetId.Traffic
            ? candidate === 'auto' ||
              candidate === 'vertical' ||
              candidate === 'horizontal'
            : candidate === 'flex' ||
              (config.type === WidgetId.ProxyShortcuts
                ? candidate === 'equal'
                : candidate === 'focus')))
      ) {
        Object.assign(config, { [key]: candidate })
      } else if (
        key in WIDGET_CONFIG_NUMBER_RANGES &&
        typeof candidate === 'number' &&
        Number.isInteger(candidate)
      ) {
        const [min, max] =
          WIDGET_CONFIG_NUMBER_RANGES[
            key as keyof typeof WIDGET_CONFIG_NUMBER_RANGES
          ]
        Object.assign(config, {
          [key]: Math.min(max, Math.max(min, candidate)),
        })
      }
    }
    if (migrated.mode && config.type === WidgetId.Traffic) {
      Object.assign(config, { mode: migrated.mode })
    }
    Object.defineProperty(byInstance, id, {
      value: config,
      enumerable: true,
      configurable: true,
      writable: true,
    })
  }
  return { version: 1, byInstance }
}

const isReference = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0

export function getWidgetConfig<T extends WidgetId>(
  storage: WidgetConfigStorage,
  id: string,
  type: T,
): WidgetConfigs[T] {
  const saved = storage.byInstance[id]
  return (
    saved?.type === type ? saved : getDefaultWidgetConfig(id, type)
  ) as WidgetConfigs[T]
}
