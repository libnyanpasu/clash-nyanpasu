import {
  createBrowserHistory,
  type HistoryLocation,
  type RouterHistory,
} from '@tanstack/react-router'

const STATE_INDEX_KEY = '__TSR_index'

function createRandomKey(): string {
  return (Math.random() + 1).toString(36).slice(7)
}

function normalizeHref(path: string): string {
  return path.startsWith('/') ? path : `/${path}`
}

/**
 * Parses only `window.location.hash` into a `HistoryLocation` without
 * concatenating `window.location.search` (avoiding `@tanstack/history`'s
 * built-in `createHashHistory()` double-`?` search corruption when the outer
 * page URL carries `?platform=` or `?embed=`).
 */
export function parseDemoHashHref(
  rawHash: string,
  rawState?: HistoryLocation['state'] | null,
): HistoryLocation {
  const withoutHash = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash
  const href = normalizeHref(withoutHash || '/')
  const hashIndex = href.indexOf('#')
  const searchIndex = href.indexOf('?')
  const endOfPathname =
    hashIndex > -1
      ? searchIndex > -1
        ? Math.min(hashIndex, searchIndex)
        : hashIndex
      : searchIndex > -1
        ? searchIndex
        : href.length
  const pathname = href.slice(0, endOfPathname)
  const search =
    searchIndex > -1 && (hashIndex === -1 || searchIndex < hashIndex)
      ? href.slice(searchIndex, hashIndex === -1 ? undefined : hashIndex)
      : ''
  const hash = hashIndex > -1 ? href.slice(hashIndex) : ''

  let state = rawState
  if (!state) {
    const key = createRandomKey()
    state = {
      [STATE_INDEX_KEY]: 0,
      key,
      __TSR_key: key,
    }
  }

  return { href, pathname, search, hash, state }
}

export function createDemoHashHistory(opts?: {
  window?: Window
}): RouterHistory {
  const win = opts?.window ?? window
  return createBrowserHistory({
    window: win,
    parseLocation: () =>
      parseDemoHashHref(win.location.hash, win.history.state),
    createHref: (href) =>
      `${win.location.pathname}${win.location.search}#${normalizeHref(href)}`,
  })
}
