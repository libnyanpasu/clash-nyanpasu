import { describe, expect, it, vi } from 'vitest'
import {
  formatDemoVersionLabel,
  loadDemoVersions,
  resolveDemoSiteRoot,
  studioEntryUrl,
  versionEntryUrl,
  type DemoVersionsManifest,
} from '@/demo/versions'

describe('demo multi-version URL resolution and catalog loading', () => {
  it('resolves the demo site root from root, studio, and v/<tag> URLs under subpaths or localhost', () => {
    const cases = [
      'https://nyanpasu.org/clash-nyanpasu/',
      'https://nyanpasu.org/clash-nyanpasu/index.html?platform=windows#/main/proxies',
      'https://nyanpasu.org/clash-nyanpasu/studio/',
      'https://nyanpasu.org/clash-nyanpasu/studio/index.html?version=v2.0.2',
      'https://nyanpasu.org/clash-nyanpasu/v/v2.0.2/',
      'https://nyanpasu.org/clash-nyanpasu/v/v2.0.2/index.html?platform=macos',
    ]
    for (const href of cases) {
      expect(resolveDemoSiteRoot(href).href).toBe(
        'https://nyanpasu.org/clash-nyanpasu/',
      )
    }

    expect(
      resolveDemoSiteRoot('http://localhost:3000/studio/index.html').href,
    ).toBe('http://localhost:3000/')
  })

  it('builds clean version and studio URLs without double slashes', () => {
    const root = new URL('https://nyanpasu.org/clash-nyanpasu/')
    expect(versionEntryUrl(root, { path: '.' }).href).toBe(
      'https://nyanpasu.org/clash-nyanpasu/',
    )
    expect(versionEntryUrl(root, { path: 'v/v2.0.2' }).href).toBe(
      'https://nyanpasu.org/clash-nyanpasu/v/v2.0.2/',
    )
    expect(studioEntryUrl(root).href).toBe(
      'https://nyanpasu.org/clash-nyanpasu/studio/',
    )
    expect(
      formatDemoVersionLabel({
        id: 'nightly',
        label: 'Nightly',
        channel: 'nightly',
        version: '2.0.1',
        commit: 'a70e63492',
        publishedAt: '',
        path: '.',
      }),
    ).toBe('Nightly (a70e634)')
  })

  it('loads versions.json and falls back gracefully on 404 or non-JSON dev responses', async () => {
    const manifest: DemoVersionsManifest = {
      schemaVersion: 1,
      defaultVersion: 'nightly',
      versions: [
        {
          id: 'nightly',
          label: 'Nightly',
          channel: 'nightly',
          version: '2.0.3',
          commit: 'a70e634',
          publishedAt: '2026-12-30T10:00:00Z',
          path: '.',
        },
        {
          id: 'v2.0.2',
          label: 'v2.0.2',
          channel: 'release',
          version: '2.0.2',
          commit: '1122334',
          publishedAt: '2026-12-20T00:00:00Z',
          path: 'v/v2.0.2',
        },
      ],
    }

    const okFetch = vi.fn(
      async () =>
        new Response(JSON.stringify(manifest), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    ) as unknown as typeof fetch

    const loaded = await loadDemoVersions(
      'https://nyanpasu.org/clash-nyanpasu/v/v2.0.2/',
      okFetch,
    )
    expect(okFetch).toHaveBeenCalledWith(
      'https://nyanpasu.org/clash-nyanpasu/versions.json',
      { cache: 'no-cache' },
    )
    expect(loaded).toEqual(manifest)

    const htmlFallbackFetch = vi.fn(
      async () =>
        new Response('<!doctype html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
    ) as unknown as typeof fetch

    const fallback = await loadDemoVersions(
      'http://localhost:3000/',
      htmlFallbackFetch,
    )
    expect(fallback.versions).toHaveLength(1)
    expect(fallback.versions[0].path).toBe('.')
  })
})
