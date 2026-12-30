import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FloatingBoundaryProvider } from '@nyanpasu/ui/floating-boundary'
import {
  createFallbackVersionsManifest,
  loadDemoVersions,
  resolveDemoSiteRoot,
  type DemoVersionsManifest,
} from '@/demo/versions'
import {
  createDemoBridgeClient,
  type DemoBridgePath,
} from '@nyanpasu/mock/protocol'
import { CssEditorPane, useDebouncedApply } from './css-editor-pane'
import {
  buildPreviewFrameUrl,
  PreviewPane,
  selectActiveVersionId,
} from './preview-pane'
import { StudioToolbar } from './studio-toolbar'
import { useStudioState, type StudioState } from './use-studio-state'
import { useStudioTheme } from './use-studio-theme'

const VERSION_PARAM = 'version'

/** Converts Studio's palette settings into the application's config patch shape. */
const toDemoPalette = (state: StudioState) => ({
  theme_color: state.color,
  theme_variant: state.variant,
  theme_contrast_level: state.contrastLevel,
})

function syncVersionQueryParam(versionId: string, defaultVersion: string) {
  const next = new URL(window.location.href)
  if (versionId === defaultVersion) {
    next.searchParams.delete(VERSION_PARAM)
  } else {
    next.searchParams.set(VERSION_PARAM, versionId)
  }
  window.history.replaceState(window.history.state, '', next.href)
}

export function StudioApp() {
  const { state, update, reset } = useStudioState()
  const { palette, resolvedMode } = useStudioTheme(state)
  const [floatingBoundary, setFloatingBoundary] = useState<HTMLElement | null>(
    null,
  )
  const frameRef = useRef<HTMLIFrameElement>(null)

  const rootUrl = useMemo(() => resolveDemoSiteRoot(window.location.href), [])
  const [manifest, setManifest] = useState<DemoVersionsManifest>(() =>
    createFallbackVersionsManifest(),
  )
  const [requestedVersionId, setRequestedVersionId] = useState<string | null>(
    () => new URLSearchParams(window.location.search).get(VERSION_PARAM),
  )

  useEffect(() => {
    let cancelled = false
    loadDemoVersions().then((loaded) => {
      if (cancelled) return
      setManifest(loaded)
      const resolved = selectActiveVersionId(
        new URLSearchParams(window.location.search).get(VERSION_PARAM),
        loaded.versions,
        loaded.defaultVersion,
      )
      setRequestedVersionId(resolved)
      syncVersionQueryParam(resolved, loaded.defaultVersion)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const activeVersionId = selectActiveVersionId(
    requestedVersionId,
    manifest.versions,
    manifest.defaultVersion,
  )
  const activeEntry =
    manifest.versions.find((entry) => entry.id === activeVersionId) ??
    manifest.versions[0]

  const handleVersionChange = useCallback(
    (nextId: string) => {
      const resolved = selectActiveVersionId(
        nextId,
        manifest.versions,
        manifest.defaultVersion,
      )
      setRequestedVersionId(resolved)
      syncVersionQueryParam(resolved, manifest.defaultVersion)
    },
    [manifest.defaultVersion, manifest.versions],
  )

  const [bridge] = useState(() =>
    createDemoBridgeClient(
      window,
      () => frameRef.current?.contentWindow ?? null,
      window.location.origin,
    ),
  )
  useEffect(() => () => bridge.dispose(), [bridge])

  const latest = useRef(state)
  latest.current = state

  // Reload the preview iframe only when the previewed version path or simulated
  // platform changes; route transitions use the in-frame postMessage bridge.
  const [frameSrc, setFrameSrc] = useState(() =>
    buildPreviewFrameUrl(rootUrl, activeEntry, state.platform, state.route),
  )
  useEffect(() => {
    const nextSrc = buildPreviewFrameUrl(
      rootUrl,
      { path: activeEntry.path },
      state.platform,
      latest.current.route,
    )
    setFrameSrc((prev) => {
      if (prev === nextSrc) return prev
      bridge.resetPending('Switching preview frame')
      setReadyCount(0)
      return nextSrc
    })
  }, [activeEntry.path, bridge, rootUrl, state.platform])

  const [readyCount, setReadyCount] = useState(0)
  useEffect(
    () => bridge.onReady(() => setReadyCount((count) => count + 1)),
    [bridge],
  )

  const callIfSupported = useCallback(
    (path: DemoBridgePath, ...args: unknown[]): Promise<unknown> => {
      if (readyCount === 0) return Promise.resolve()
      if (!bridge.hasCapability(path)) {
        console.warn(`[studio] preview version does not support ${path}`)
        return Promise.resolve()
      }
      return bridge.call(path, ...args)
    },
    [bridge, readyCount],
  )

  const applyCss = useCallback(
    (css: string) => callIfSupported('theme.setCss', css),
    [callIfSupported],
  )
  const status = useDebouncedApply(state.css, applyCss)

  const fireAndLog = useCallback(
    (path: DemoBridgePath, ...args: unknown[]) => {
      callIfSupported(path, ...args).catch((error: unknown) =>
        console.warn(`studio ${path}`, error),
      )
    },
    [callIfSupported],
  )

  useEffect(
    () => fireAndLog('theme.setPresets', state.presets),
    [fireAndLog, state.presets],
  )
  useEffect(
    () => fireAndLog('theme.setMode', state.mode),
    [fireAndLog, state.mode],
  )
  useEffect(
    () => fireAndLog('theme.setPalette', toDemoPalette(latest.current)),
    [fireAndLog, state.color, state.variant, state.contrastLevel],
  )
  useEffect(
    () => fireAndLog('router.navigate', state.route),
    [fireAndLog, state.route],
  )

  const standaloneDemoHref = buildPreviewFrameUrl(
    rootUrl,
    activeEntry,
    state.platform,
    state.route,
    false,
  )

  return (
    <div
      className="bg-surface text-on-surface flex h-dvh flex-col"
      data-slot="studio-container"
    >
      <StudioToolbar
        state={state}
        versions={manifest.versions}
        activeVersionId={activeVersionId}
        onVersionChange={handleVersionChange}
        update={update}
        onReset={reset}
        demoHref={standaloneDemoHref}
      />

      <main
        ref={setFloatingBoundary}
        className="relative flex min-h-0 flex-1 flex-col md:flex-row"
        data-slot="studio-content"
      >
        <FloatingBoundaryProvider boundary={floatingBoundary}>
          <div
            className="flex h-1/2 min-h-0 flex-col md:h-auto md:w-[38%] md:max-w-xl"
            data-slot="studio-editor-column"
          >
            <CssEditorPane
              value={state.css}
              onChange={(css) => update({ css })}
              status={status}
              palette={palette}
              mode={resolvedMode}
            />
          </div>

          <PreviewPane frameRef={frameRef} src={frameSrc} size={state.size} />
        </FloatingBoundaryProvider>
      </main>
    </div>
  )
}
