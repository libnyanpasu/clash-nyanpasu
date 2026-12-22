import { createContext, use, useState, type MouseEvent } from 'react'
import { flushSync } from 'react-dom'
import { PROXY_GROUPS } from './sample-data'

export type ScreenId =
  'dashboard' | 'proxies' | 'connections' | 'settings' | 'more'

/** Screens that pair a list with a detail pane. */
export type ListScreenId = 'proxies' | 'connections' | 'settings'

export type LayoutTier = 'compact' | 'medium' | 'expanded'

export const TIER_LABELS: Record<LayoutTier, string> = {
  compact: 'Compact (< 600)',
  medium: 'Medium (600–899)',
  expanded: 'Expanded (≥ 900)',
}

export function getLayoutTier(width: number): LayoutTier {
  if (width < 600) return 'compact'
  if (width < 900) return 'medium'
  return 'expanded'
}

export interface PresetMeta {
  id: string
  label: string
  width: number
  height: number
  /** A touch device draws no window controls in its titlebar. */
  touch?: boolean
}

export const PRESETS: readonly PresetMeta[] = [
  { id: 'phone', label: 'Phone', width: 390, height: 844, touch: true },
  { id: 'small', label: 'Small medium', width: 640, height: 800 },
  { id: 'window', label: 'Window', width: 822, height: 899 },
  {
    id: 'foldable',
    label: 'Foldable',
    width: 852,
    height: 883,
    touch: true,
  },
  {
    id: 'tablet-portrait',
    label: 'Tablet portrait',
    width: 820,
    height: 1180,
    touch: true,
  },
  {
    id: 'tablet-landscape',
    label: 'Tablet landscape',
    width: 1180,
    height: 820,
    touch: true,
  },
]

export const MIN_WIDTH = 360
export const MAX_WIDTH = 1180

interface ListState {
  selected: string
  /** Whether a compact window shows the detail subpage instead of the list. */
  open: boolean
}

export function useSpecimenState() {
  const [presetId, setPresetId] = useState('window')
  const [width, setWidth] = useState(822)
  const [height, setHeight] = useState(899)
  const [screen, setScreen] = useState<ScreenId>('settings')
  const [showHinge, setShowHinge] = useState(true)

  const [lists, setLists] = useState<Record<ListScreenId, ListState>>({
    proxies: { selected: 'Proxies', open: false },
    connections: { selected: 'github.com', open: false },
    settings: { selected: 'proxy', open: false },
  })

  const [nodes, setNodes] = useState<Record<string, string>>(() =>
    Object.fromEntries(PROXY_GROUPS.map((group) => [group.id, group.node])),
  )

  const [systemProxy, setSystemProxy] = useState(true)
  const [tunMode, setTunMode] = useState(false)
  const [routingMode, setRoutingMode] = useState('rule')
  const [proxyGuard, setProxyGuard] = useState(true)
  const [networkRules, setNetworkRules] = useState(false)

  const preset = PRESETS.find((item) => item.id === presetId)
  const tier = getLayoutTier(width)

  const applyPreset = (next: PresetMeta) => {
    setPresetId(next.id)
    setWidth(next.width)
    setHeight(next.height)
  }

  const resize = (next: number) => {
    setPresetId('custom')
    setWidth(next)
  }

  // A compact window swaps the list for the detail (and back), so focus has to
  // follow. It moves only on these actions, never because the width changed.
  const setListState = (
    id: ListScreenId,
    state: ListState,
    event: MouseEvent<Element>,
    focusSelector: string,
  ) => {
    const frame = event.currentTarget.closest(
      '[data-slot=adaptive-layout-window]',
    )

    flushSync(() => setLists((current) => ({ ...current, [id]: state })))

    if (tier === 'compact') {
      frame
        ?.querySelector<HTMLElement>(focusSelector)
        ?.focus({ preventScroll: true })
    }
  }

  const openDetail = (
    id: ListScreenId,
    selected: string,
    event: MouseEvent<Element>,
  ) =>
    setListState(
      id,
      { selected, open: true },
      event,
      '[data-slot=adaptive-layout-back]',
    )

  const closeDetail = (id: ListScreenId, event: MouseEvent<Element>) =>
    setListState(
      id,
      { selected: lists[id].selected, open: false },
      event,
      `[data-item-id="${CSS.escape(lists[id].selected)}"]`,
    )

  const isSubpage =
    tier === 'compact' &&
    screen !== 'dashboard' &&
    screen !== 'more' &&
    lists[screen].open

  return {
    presetId,
    preset,
    width,
    height,
    tier,
    applyPreset,
    resize,
    screen,
    setScreen,
    showHinge,
    setShowHinge,
    lists,
    openDetail,
    closeDetail,
    isSubpage,
    /** The floating bar leaves on wide windows and on compact subpages. */
    barVisible: tier !== 'expanded' && !isSubpage,
    nodes,
    setNodes,
    systemProxy,
    setSystemProxy,
    tunMode,
    setTunMode,
    routingMode,
    setRoutingMode,
    proxyGuard,
    setProxyGuard,
    networkRules,
    setNetworkRules,
  }
}

export const SpecimenContext = createContext<ReturnType<
  typeof useSpecimenState
> | null>(null)

export function useSpecimen() {
  const context = use(SpecimenContext)

  if (!context) {
    throw new Error('useSpecimen must be used within SpecimenContext')
  }

  return context
}
