import { useCallback, useEffect, useRef, useState } from 'react'
import { toSettingsVariant } from '@/utils/theme-variant'
import { createDemoBridgeClient } from '@nyanpasu/mock/protocol'
import { CssEditorPane, useDebouncedApply } from './css-editor-pane'
import { demoUrl, PreviewPane } from './preview-pane'
import { StudioToolbar } from './studio-toolbar'
import { useStudioState, type StudioState } from './use-studio-state'
import { useStudioTheme } from './use-studio-theme'

/** The palette and mode in the shape the demo's settings take. */
const toDemoPalette = (state: StudioState) => ({
  theme_color: state.color,
  theme_variant: toSettingsVariant(state.variant),
  theme_contrast_level: state.contrastLevel,
})

export function StudioApp() {
  const { state, update, reset } = useStudioState()
  const { palette, resolvedMode } = useStudioTheme(state)
  const frameRef = useRef<HTMLIFrameElement>(null)
  // The demo is served beside the studio.
  const [bridge] = useState(() =>
    createDemoBridgeClient(
      window,
      () => frameRef.current?.contentWindow ?? null,
      window.location.origin,
    ),
  )
  useEffect(() => () => bridge.dispose(), [bridge])

  // The frame reloads only for a new platform; the route it starts at is the
  // one current then, and later routes go through the bridge.
  const [frameSrc, setFrameSrc] = useState(() =>
    demoUrl(state.platform, state.route),
  )
  const latest = useRef(state)
  latest.current = state
  useEffect(() => {
    setFrameSrc(demoUrl(state.platform, latest.current.route))
  }, [state.platform])

  const [readyCount, setReadyCount] = useState(0)
  useEffect(
    () => bridge.onReady(() => setReadyCount((count) => count + 1)),
    [bridge],
  )

  const applyCss = useCallback(
    (css: string) =>
      readyCount > 0 ? bridge.call('theme.setCss', css) : Promise.resolve(),
    [bridge, readyCount],
  )
  const status = useDebouncedApply(state.css, applyCss)

  // Each (re)loaded demo starts from its own defaults, so every setting is
  // sent again after it is ready, and whenever it changes.
  const call = useCallback(
    (path: Parameters<typeof bridge.call>[0], ...args: unknown[]) => {
      if (readyCount === 0) return
      bridge
        .call(path, ...args)
        .catch((error: unknown) => console.error(`studio ${path}`, error))
    },
    [bridge, readyCount],
  )
  useEffect(
    () => call('theme.setPresets', state.presets),
    [call, state.presets],
  )
  useEffect(() => call('theme.setMode', state.mode), [call, state.mode])
  useEffect(
    () => call('theme.setPalette', toDemoPalette(latest.current)),
    [call, state.color, state.variant, state.contrastLevel],
  )
  useEffect(() => call('router.navigate', state.route), [call, state.route])

  return (
    <div
      className="bg-surface text-on-surface flex h-dvh flex-col"
      data-slot="studio-container"
    >
      <StudioToolbar
        state={state}
        update={update}
        onReset={reset}
        demoHref={demoUrl(state.platform, state.route).replace(
          /&embed=studio/,
          '',
        )}
      />

      <main
        className="flex min-h-0 flex-1 flex-col md:flex-row"
        data-slot="studio-content"
      >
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
      </main>
    </div>
  )
}
