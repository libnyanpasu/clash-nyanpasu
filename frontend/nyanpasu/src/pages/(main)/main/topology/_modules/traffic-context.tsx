import AppsRounded from '~icons/material-symbols/apps-rounded'
import BarChartRounded from '~icons/material-symbols/bar-chart-rounded'
import CallSplitRounded from '~icons/material-symbols/call-split-rounded'
import DashboardRounded from '~icons/material-symbols/dashboard-rounded'
import DevicesRounded from '~icons/material-symbols/devices-rounded'
import DnsRounded from '~icons/material-symbols/dns-rounded'
import LanOutlineRounded from '~icons/material-symbols/lan-outline-rounded'
import LoginRounded from '~icons/material-symbols/login-rounded'
import PublicRounded from '~icons/material-symbols/public-rounded'
import { createContext, useContext } from 'react'
import { useCapabilities } from '@/components/auth/capabilities'
import { m } from '@/paraglide/messages'
import { dimensionName, type UsageLabel } from '@/utils/traffic-usage'
import { isMeowCore, useSetting, type MeowCore } from '@nyanpasu/query'
import type {
  Dimension,
  TrafficQuery,
  TrafficReport_Serialize,
  TrafficRetention,
} from '@nyanpasu/rpc/types'
import type { TrafficSearch } from './search'

// By how often a dimension answers "what uses the traffic" on a desktop.
export const RANKINGS = [
  {
    dimension: 'process',
    icon: AppsRounded,
    title: m.traffic_rank_process,
  },
  {
    dimension: 'target',
    icon: DnsRounded,
    title: m.traffic_rank_target,
  },
  {
    dimension: 'exit',
    icon: CallSplitRounded,
    title: m.traffic_rank_exit,
  },
  {
    dimension: 'source',
    icon: DevicesRounded,
    title: m.traffic_rank_source,
  },
  {
    dimension: 'inbound',
    icon: LoginRounded,
    title: m.traffic_rank_inbound,
  },
] as const

export const ANALYSIS_VIEWS = [
  {
    view: 'flow',
    to: '/main/topology/flow',
    icon: LanOutlineRounded,
    title: m.topology_flow,
  },
  {
    view: 'map',
    to: '/main/topology/map',
    icon: PublicRounded,
    title: m.topology_geo_map,
  },
] as const

export const TRAFFIC_PAGES = [
  {
    view: 'overview',
    to: '/main/topology/overview',
    icon: DashboardRounded,
    title: m.traffic_overview,
    group: 'primary',
  },
  {
    view: 'meow',
    to: '/main/topology/meow',
    icon: BarChartRounded,
    title: m.meow_traffic_title,
    group: 'primary',
  },
  ...ANALYSIS_VIEWS.map((page) => ({
    ...page,
    group: 'analysis',
  })),
  // Each dimension's full listing has its own entry.
  ...RANKINGS.map(({ dimension, icon }) => ({
    view: dimension,
    to: '/main/topology/$dimension' as const,
    params: { dimension },
    icon,
    title: () => dimensionName(dimension),
    group: 'rankings',
  })),
] as const

export type TrafficPageGroup = (typeof TRAFFIC_PAGES)[number]['group']

export const TRAFFIC_PAGE_GROUPS = [
  {
    group: 'primary',
    title: m.traffic_group_primary,
  },
  {
    group: 'analysis',
    title: m.traffic_group_analysis,
  },
  {
    group: 'rankings',
    title: m.traffic_group_rankings,
  },
] as const

export type RankingDimension = (typeof RANKINGS)[number]['dimension']

export type TrafficView = (typeof TRAFFIC_PAGES)[number]['view']

/** The Meow core whose traffic pages this caller may see, if any. */
export function useMeowTrafficCore() {
  const { canCall } = useCapabilities()
  const canReadMeow =
    canCall('get_app_settings') &&
    canCall('get_meow_statistics') &&
    canCall('query_meow_traffic_ledger')
  const { value: core } = useSetting('core', { enabled: canReadMeow })

  return canReadMeow && isMeowCore(core) ? core : undefined
}

export const withoutTrafficView = (search: Partial<TrafficSearch>) => ({
  ...search,
  view: undefined,
})

export const TrafficPageContext = createContext<{
  search: TrafficSearch
  report?: TrafficReport_Serialize
  query: TrafficQuery
  labelOf: (dimension: Dimension, key: string) => UsageLabel
  onSearchChange: (update: Partial<TrafficSearch>) => void
  empty: boolean
  retention?: TrafficRetention
  paused: boolean
  onPausedChange: (paused: boolean) => void
  onViewConnections?: () => void
  meowCore?: MeowCore
} | null>(null)

export function useTrafficPage() {
  const context = useContext(TrafficPageContext)

  if (!context)
    throw new Error('Traffic pages must render inside the traffic layout')

  return context
}
