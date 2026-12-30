import CloseRounded from '~icons/material-symbols/close-rounded'
import PaletteRounded from '~icons/material-symbols/palette-rounded'
import TuneRounded from '~icons/material-symbols/tune-rounded'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  useFloatingBottomInset,
  useFloatingObstacle,
} from '@nyanpasu/ui/floating-inset'
import {
  FloatingToolbar,
  FloatingToolbarButton,
  FloatingToolbarSeparator,
} from '@nyanpasu/ui/floating-toolbar'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nyanpasu/ui/select'
import { m } from '@/paraglide/messages'
import {
  EMBED_PARAM,
  parseSimulatedPlatform,
  SIMULATED_PLATFORM_PARAM,
  SIMULATED_PLATFORMS,
  type SimulatedPlatform,
} from './runtime'
import {
  createFallbackVersionsManifest,
  formatDemoVersionLabel,
  loadDemoVersions,
  resolveDemoSiteRoot,
  studioEntryUrl,
  versionEntryUrl,
  type DemoVersionsManifest,
} from './versions'

const COLLAPSED_STORAGE_KEY = 'nyanpasu-demo-toolbar-collapsed'

const PLATFORM_LABELS: Record<SimulatedPlatform, () => string> = {
  windows: () => 'Windows',
  macos: () => 'macOS',
  linux: () => 'Linux',
  browser: () => m.demo_platform_browser(),
  mobile: () => m.demo_platform_mobile(),
}

function isHiddenEmbed(): boolean {
  if (typeof window === 'undefined') return true
  const embed = new URLSearchParams(window.location.search).get(EMBED_PARAM)
  return embed === 'studio' || embed === 'clean'
}

export function DemoFloatingToolbar() {
  const hidden = isHiddenEmbed()
  const currentVersionId =
    typeof DEMO_VERSION_ID !== 'undefined' ? DEMO_VERSION_ID : 'nightly'

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(COLLAPSED_STORAGE_KEY) === '1'
    } catch {
      return false
    }
  })
  const [manifest, setManifest] = useState<DemoVersionsManifest>(() =>
    createFallbackVersionsManifest(currentVersionId),
  )
  const containerRef = useRef<HTMLDivElement>(null)
  const { insetPx } = useFloatingBottomInset('dock')

  useFloatingObstacle('demo-floating-toolbar', containerRef, {
    active: !hidden,
    tier: 'fab',
    gap: 12,
  })

  useEffect(() => {
    if (hidden) return
    let cancelled = false
    loadDemoVersions().then((loaded) => {
      if (!cancelled) setManifest(loaded)
    })
    return () => {
      cancelled = true
    }
  }, [hidden])

  if (hidden) return null

  const currentPlatform = parseSimulatedPlatform(window.location.search)
  const rootUrl = resolveDemoSiteRoot(window.location.href)
  const studioUrl = studioEntryUrl(rootUrl)
  studioUrl.searchParams.set('version', currentVersionId)

  const activeEntry = manifest.versions.find((v) => v.id === currentVersionId)
  const activeVersionId = activeEntry?.id ?? manifest.defaultVersion
  const activeLabel = activeEntry
    ? formatDemoVersionLabel(activeEntry)
    : currentVersionId

  const toggleCollapsed = (next: boolean) => {
    setCollapsed(next)
    try {
      sessionStorage.setItem(COLLAPSED_STORAGE_KEY, next ? '1' : '0')
    } catch {
      // Ignore storage errors in restricted browsing modes.
    }
  }

  const handleVersionChange = (nextVersionId: string) => {
    if (nextVersionId === currentVersionId) return
    const targetEntry = manifest.versions.find((v) => v.id === nextVersionId)
    if (!targetEntry) return
    const nextUrl = versionEntryUrl(rootUrl, targetEntry)
    nextUrl.search = window.location.search
    nextUrl.hash = window.location.hash
    window.location.assign(nextUrl.href)
  }

  const handlePlatformChange = (value: string) => {
    const nextPlatform = value as SimulatedPlatform
    if (nextPlatform === currentPlatform) return
    const nextUrl = new URL(window.location.href)
    nextUrl.searchParams.set(SIMULATED_PLATFORM_PARAM, nextPlatform)
    window.location.assign(nextUrl.href)
  }

  const bottomOffset = Math.max(16, insetPx)

  return createPortal(
    <div
      ref={containerRef}
      className="fixed right-4 z-40 max-w-[calc(100vw-2rem)]"
      style={{
        bottom: `calc(${bottomOffset}px + var(--safe-area-bottom, 0px))`,
      }}
      data-slot="demo-toolbar-host"
    >
      <FloatingToolbar
        surface="glass"
        aria-label={m.demo_toolbar_label()}
        className="max-w-full flex-wrap px-2 py-1"
        data-slot="demo-toolbar"
      >
        {collapsed ? (
          <FloatingToolbarButton
            onClick={() => toggleCollapsed(false)}
            aria-label={m.demo_toolbar_expand()}
            title={m.demo_toolbar_expand()}
            className="min-h-9 px-3 text-xs"
            data-slot="demo-toolbar-expand"
          >
            <TuneRounded className="size-4" aria-hidden="true" />
            <span>
              {m.demo_toolbar_badge()} · {activeLabel}
            </span>
          </FloatingToolbarButton>
        ) : (
          <>
            <span
              className="text-on-surface-variant px-2 text-xs font-semibold tracking-wide"
              data-slot="demo-toolbar-badge"
            >
              {m.demo_toolbar_badge()}
            </span>

            <Select
              variant="chip"
              value={activeVersionId}
              disabled={manifest.versions.length <= 1}
              onValueChange={handleVersionChange}
            >
              <SelectTrigger
                className="h-9 min-w-28 text-xs"
                aria-label={m.demo_toolbar_version()}
                data-slot="demo-toolbar-version"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {manifest.versions.map((entry) => (
                  <SelectItem key={entry.id} value={entry.id}>
                    {formatDemoVersionLabel(entry)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              variant="chip"
              value={currentPlatform}
              onValueChange={handlePlatformChange}
            >
              <SelectTrigger
                className="h-9 min-w-24 text-xs"
                aria-label={m.demo_toolbar_platform()}
                data-slot="demo-toolbar-platform"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SIMULATED_PLATFORMS.map((platform) => (
                  <SelectItem key={platform} value={platform}>
                    {PLATFORM_LABELS[platform]()}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <FloatingToolbarSeparator />

            <FloatingToolbarButton
              asChild
              className="min-h-9 px-3 text-xs"
              data-slot="demo-toolbar-studio"
            >
              <a
                href={studioUrl.href}
                aria-label={m.demo_toolbar_open_studio()}
                title={m.demo_toolbar_open_studio()}
              >
                <PaletteRounded className="size-4" aria-hidden="true" />
                <span className="hidden sm:inline">
                  {m.demo_toolbar_open_studio()}
                </span>
              </a>
            </FloatingToolbarButton>

            <FloatingToolbarButton
              icon
              onClick={() => toggleCollapsed(true)}
              aria-label={m.demo_toolbar_collapse()}
              title={m.demo_toolbar_collapse()}
              className="size-9 min-h-9 min-w-9"
              data-slot="demo-toolbar-collapse"
            >
              <CloseRounded className="size-4" aria-hidden="true" />
            </FloatingToolbarButton>
          </>
        )}
      </FloatingToolbar>
    </div>,
    document.body,
  )
}
