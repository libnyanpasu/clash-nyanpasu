import {
  animate,
  AnimatePresence,
  motion,
  useMotionValue,
  useReducedMotion,
} from 'motion/react'
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { m } from '@/paraglide/messages'
import type { LogFileInfo, ProcessLogInfo } from '@nyanpasu/rpc/types'
import { M3E_MOTION } from '@nyanpasu/ui'
import { cn } from '@nyanpasu/utils'
import type { LogsTab } from '../../_modules/log-sources'
import type { LogFileFilter, LogStreamChannel } from './log-filter-fields'
import type { LogSearchError } from './log-viewer'

export interface LogsFileToolsData {
  kind: 'file'
  file: string | null
  files: readonly LogFileInfo[]
  processInfo?: ProcessLogInfo
  isProcess: boolean
  stream?: LogStreamChannel
  appliedFilter: LogFileFilter
  partial?: boolean
  malformed?: string
  truncated?: string
  onSelectFile: (file: string | null) => void
  onRefresh: () => void
  onStreamChange: (stream: LogStreamChannel | undefined) => void
  onApplyFilter: (filter: LogFileFilter) => void
}

export interface LogsLogbookToolsData {
  kind: 'logbook'
  eventKind: string
  categories: readonly string[]
  canNewer: boolean
  canOlder: boolean
  onEventKindChange: (kind: string) => void
  onNewer: () => void
  onOlder: () => void
}

export type LogsToolsData = LogsFileToolsData | LogsLogbookToolsData

export interface LogsChromeData {
  searchPlaceholder: string
  loading: boolean
  loadingMessage?: string
  searchError: LogSearchError | null
  tools: LogsToolsData | null
  follow: { unseen: number; onFollow: () => void } | null
  clear: { disabled: boolean; label: string; onClick: () => void }
  filtered: boolean
  detail?: string
}

const EMPTY_CHROME: LogsChromeData = {
  searchPlaceholder: '',
  loading: false,
  searchError: null,
  tools: null,
  follow: null,
  clear: {
    disabled: true,
    label: '',
    onClick: () => {},
  },
  filtered: false,
}

interface LogsChromeStore {
  getChrome: () => LogsChromeData
  setChrome: (next: LogsChromeData) => void
  subscribeChrome: (listener: () => void) => () => void
  getSearch: () => string
  setSearch: (value: string) => void
  subscribeSearch: (listener: () => void) => () => void
}

function createLogsChromeStore(): LogsChromeStore {
  let chrome: LogsChromeData = EMPTY_CHROME
  let search = ''
  const chromeListeners = new Set<() => void>()
  const searchListeners = new Set<() => void>()

  return {
    getChrome: () => chrome,
    setChrome: (next) => {
      chrome = next
      chromeListeners.forEach((listener) => listener())
    },
    subscribeChrome: (listener) => {
      chromeListeners.add(listener)
      return () => chromeListeners.delete(listener)
    },
    getSearch: () => search,
    setSearch: (value) => {
      if (search === value) return
      search = value
      searchListeners.forEach((listener) => listener())
    },
    subscribeSearch: (listener) => {
      searchListeners.add(listener)
      return () => searchListeners.delete(listener)
    },
  }
}

const LogsChromeContext = createContext<LogsChromeStore | null>(null)

export function LogsChromeProvider({
  tab,
  children,
}: {
  tab: LogsTab
  children: ReactNode
}) {
  const [store] = useState(createLogsChromeStore)
  const previousTab = useRef(tab)

  useEffect(() => {
    if (previousTab.current !== tab) {
      previousTab.current = tab
      store.setSearch('')
    }
  }, [store, tab])

  return <LogsChromeContext value={store}>{children}</LogsChromeContext>
}

function useLogsChromeStore() {
  const store = use(LogsChromeContext)
  if (!store) {
    throw new Error('The logs dock must be used inside LogsChromeProvider')
  }
  return store
}

export function useLogsChrome(): LogsChromeData {
  const store = useLogsChromeStore()
  const chrome = useSyncExternalStore(store.subscribeChrome, store.getChrome)

  return {
    ...chrome,
    searchPlaceholder: chrome.searchPlaceholder || m.logs_search_placeholder(),
    clear: {
      ...chrome.clear,
      label: chrome.clear.label || m.logs_clear_display(),
    },
  }
}

export function useLogsSearch(): [string, (value: string) => void] {
  const store = useLogsChromeStore()
  const value = useSyncExternalStore(store.subscribeSearch, store.getSearch)

  return [value, store.setSearch]
}

export function useRegisterLogsChrome(data: LogsChromeData) {
  const store = useLogsChromeStore()

  useLayoutEffect(() => {
    store.setChrome(data)
  })
}

/**
 * Animated horizontal slot in the single-row dock; it adds the 8px gap before
 * its content. A new `slotKey` slides the old content out as the new one slides
 * in. The clip box reaches over the gaps on both sides, which keeps the soft
 * shadow of the content.
 */
export function LogsDockSlot({
  slotKey,
  visible,
  children,
}: {
  slotKey: string
  visible: boolean
  children: ReactNode
}) {
  const reducedMotion = Boolean(useReducedMotion())
  const shown = { opacity: 1, width: 'auto', marginLeft: 0 }
  // The 16px of side padding minus both margins take up no space in the row.
  const hidden = { opacity: 0, width: 16, marginLeft: -8 }

  return (
    <AnimatePresence initial={false}>
      {visible && (
        <motion.div
          key={slotKey}
          className="-mr-2 flex shrink-0 items-center overflow-x-clip overflow-y-visible px-2"
          initial={reducedMotion ? { ...shown, opacity: 0 } : hidden}
          animate={shown}
          exit={reducedMotion ? { opacity: 0 } : hidden}
          transition={
            reducedMotion
              ? { opacity: M3E_MOTION.expressive.fastEffects }
              : {
                  width: M3E_MOTION.expressive.defaultSpatial,
                  marginLeft: M3E_MOTION.expressive.defaultSpatial,
                  opacity: M3E_MOTION.expressive.defaultEffects,
                }
          }
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/**
 * Text inside a dock control whose width follows its content. A new `labelKey`
 * crossfades the text, and `null` folds the label away.
 */
export function LogsDockLabel({
  labelKey,
  className,
  children,
  ...props
}: {
  labelKey: string | null
  className?: string
  children: ReactNode
  'data-slot'?: string
}) {
  const reducedMotion = Boolean(useReducedMotion())
  const width = useMotionValue<number | string>('auto')

  const measure = useCallback(
    (node: HTMLSpanElement | null) => {
      if (!node) return
      // Springs need a number to start from, so the first width is set at once.
      width.jump(node.offsetWidth)
      const observer = new ResizeObserver(([entry]) => {
        const next = entry?.borderBoxSize[0]?.inlineSize
        if (next === undefined) return
        if (reducedMotion) width.jump(next)
        else animate(width, next, M3E_MOTION.expressive.defaultSpatial)
      })
      observer.observe(node)
      return () => observer.disconnect()
    },
    [reducedMotion, width],
  )

  return (
    <motion.span
      className={cn('inline-flex overflow-hidden', className)}
      style={{ width }}
      {...props}
    >
      <span ref={measure} className="relative flex w-max shrink-0">
        <AnimatePresence initial={false} mode="popLayout">
          {labelKey !== null && (
            <motion.span
              key={labelKey}
              className="block whitespace-nowrap"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={M3E_MOTION.expressive.defaultEffects}
            >
              {children}
            </motion.span>
          )}
        </AnimatePresence>
      </span>
    </motion.span>
  )
}
