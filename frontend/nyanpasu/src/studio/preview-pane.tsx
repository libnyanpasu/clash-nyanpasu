import { useEffect, useRef, useState, type RefObject } from 'react'
import {
  EMBED_PARAM,
  SIMULATED_PLATFORM_PARAM,
  type SimulatedPlatform,
} from '@/demo/runtime'
import { m } from '@/paraglide/messages'
import { cn } from '@nyanpasu/utils'
import { PREVIEW_SIZES, type PreviewSize } from './constants'

/** The demo page, framed for the studio, starting at `route`. */
export function demoUrl(platform: SimulatedPlatform, route: string) {
  const query = new URLSearchParams({
    [SIMULATED_PLATFORM_PARAM]: platform,
    [EMBED_PARAM]: 'studio',
  })
  // The directory URL: in development the HTML plugin renders the app only there.
  return `./?${query.toString()}#${route}`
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
  /** Changing it reloads the demo; routes change through the bridge instead. */
  src: string
  size: PreviewSize
}) {
  const areaRef = useRef<HTMLDivElement>(null)
  const area = useElementSize(areaRef)
  const fixed = PREVIEW_SIZES[size]

  // A fixed window shrinks to fit the area, never grows.
  const scale = fixed
    ? Math.min(
        1,
        (area.width - FRAME_GUTTER * 2) / fixed.width,
        (area.height - FRAME_GUTTER * 2) / fixed.height,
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
          fixed && 'border-outline-variant/50 shrink-0 border',
          fixed && (size === 'mobile' ? 'rounded-exl' : 'rounded-medium'),
          !fixed && 'size-full',
        )}
        style={
          fixed && scale > 0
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
