import { describe, expect, it, vi } from 'vitest'
import { createDemoHashHistory, parseDemoHashHref } from '@/demo/history'

describe('demo hash history', () => {
  it('parses hash route queries without concatenating outer window.location.search', () => {
    const parsed = parseDemoHashHref('#/editor/profile?uid=demo-aurora')
    expect(parsed.pathname).toBe('/editor/profile')
    expect(parsed.search).toBe('?uid=demo-aurora')
    expect(parsed.href).toBe('/editor/profile?uid=demo-aurora')

    const root = parseDemoHashHref('')
    expect(root.pathname).toBe('/')
    expect(root.search).toBe('')
  })

  it('preserves outer ?platform= and ?embed= query params across createHref and navigation', () => {
    const listeners = new Map<string, Set<EventListener>>()
    let currentHref =
      'https://nyanpasu.org/clash-nyanpasu/?platform=windows&embed=studio#/editor/profile?uid=p1'
    let currentState: Record<string, unknown> | null = null

    const updateUrl = (nextUrl: string) => {
      const resolved = new URL(nextUrl, currentHref)
      currentHref = resolved.href
    }

    const fakeWindow = {
      get location() {
        const u = new URL(currentHref)
        return {
          href: u.href,
          pathname: u.pathname,
          search: u.search,
          hash: u.hash,
        }
      },
      history: {
        get length() {
          return 1
        },
        get state() {
          return currentState
        },
        pushState(
          state: Record<string, unknown>,
          _unused: string,
          url?: string,
        ) {
          currentState = state
          if (url) updateUrl(url)
        },
        replaceState(
          state: Record<string, unknown>,
          _unused: string,
          url?: string,
        ) {
          currentState = state
          if (url) updateUrl(url)
        },
        go: vi.fn(),
        back: vi.fn(),
        forward: vi.fn(),
      },
      document: { baseURI: 'https://nyanpasu.org/clash-nyanpasu/' },
      addEventListener(type: string, fn: EventListener) {
        let set = listeners.get(type)
        if (!set) {
          set = new Set()
          listeners.set(type, set)
        }
        set.add(fn)
      },
      removeEventListener(type: string, fn: EventListener) {
        listeners.get(type)?.delete(fn)
      },
    } as unknown as Window

    const history = createDemoHashHistory({ window: fakeWindow })
    expect(history.location.pathname).toBe('/editor/profile')
    expect(history.location.search).toBe('?uid=p1')
    expect(history.createHref('/main/connections/list?q=api')).toBe(
      '/clash-nyanpasu/?platform=windows&embed=studio#/main/connections/list?q=api',
    )

    history.push('/main/logs/list?level=info')
    history.flush()
    expect(fakeWindow.location.search).toBe('?platform=windows&embed=studio')
    expect(fakeWindow.location.hash).toBe('#/main/logs/list?level=info')
    expect(history.location.pathname).toBe('/main/logs/list')
    expect(history.location.search).toBe('?level=info')
    history.destroy()
  })
})
