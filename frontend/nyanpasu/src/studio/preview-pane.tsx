import { useEffect, useRef, useState, type RefObject } from 'react'
import {
  EMBED_PARAM,
  SIMULATED_PLATFORM_PARAM,
  type SimulatedPlatform,
} from '@/demo/runtime'
import { versionEntryUrl, type DemoVersionEntry } from '@/demo/versions'
import { m } from '@/paraglide/messages'
import { cn } from '@nyanpasu/utils'
import { PREVIEW_SIZES, type PreviewSize } from './constants'

/**
 * Resolves the URL for a specific deployed version (`nightly` at `.` or a
 * release snapshot at `v/<tag>`) at `platform` and `route`.
 */
export function buildPreviewFrameUrl(
  rootUrl: URL,
  entry: Pick<DemoVersionEntry, 'path'>,
  platform: SimulatedPlatform,
  route: string,
  studioEmbed = true,
): string {
  const url = versionEntryUrl(rootUrl, entry)
  url.searchParams.set(SIMULATED_PLATFORM_PARAM, platform)
  if (studioEmbed) {
    url.searchParams.set(EMBED_PARAM, 'studio')
  }
  url.hash = `#${route.startsWith('/') ? route : `/${route}`}`
  return url.href
}

/** Resolves the initial or requested `?version=` against the loaded catalog. */
export function selectActiveVersionId(
  requestedId: string | null | undefined,
  versions: readonly Pick<DemoVersionEntry, 'id'>[],
  defaultVersion: string,
): string {
  if (requestedId && versions.some((entry) => entry.id === requestedId)) {
    return requestedId
  }
  if (versions.some((entry) => entry.id === defaultVersion)) {
    return defaultVersion
  }
  return versions[0]?.id ?? 'nightly'
}

function useElementSize(ref: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) =>
      setSize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      }),
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return size
}

const FRAME_GUTTER = 24

export function PreviewPane({
  frameRef,
  src,
  size,
}: {
  frameRef: RefObject<HTMLIFrameElement | null>
  /** Changing `src` reloads the iframe (on version or platform switch). */
  src: string
  size: PreviewSize
}) {
  const areaRef = useRef<HTMLDivElement>(null)
  const area = useElementSize(areaRef)
  const fixed = PREVIEW_SIZES[size]

  // A fixed device frame shrinks proportionally to fit the preview canvas, never grows.
  const scale = fixed
    ? Math.max(
        0.1,
        Math.min(
          1,
          (area.width - FRAME_GUTTER * 2) / fixed.width,
          (area.height - FRAME_GUTTER * 2) / fixed.height,
        ),
      )
    : 1

  return (
    <div
      ref={areaRef}
      className="bg-surface-container-low relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden"
      data-slot="studio-preview"
    >
      <div
        className={cn(
          'bg-surface overflow-hidden',
          fixed && 'border-outline-variant/50 shrink-0 border shadow-sm',
          fixed &&
            (size === 'mobile'
              ? 'rounded-extra-extra-large'
              : 'rounded-medium'),
          !fixed && 'size-full',
        )}
        style={
          fixed && area.width > 0 && area.height > 0
            ? { width: fixed.width * scale, height: fixed.height * scale }
            : undefined
        }
        data-slot="studio-preview-window"
      >
        <iframe
          ref={frameRef}
          src={src}
          title={m.studio_preview_title()}
          className="block border-0"
          style={
            fixed
              ? {
                  width: fixed.width,
                  height: fixed.height,
                  transform: `scale(${scale})`,
                  transformOrigin: 'top left',
                }
              : { width: '100%', height: '100%' }
          }
          data-slot="studio-preview-frame"
        />
      </div>
    </div>
  )
}
