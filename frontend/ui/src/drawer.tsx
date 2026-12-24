import { cva } from 'class-variance-authority'
import {
  animate,
  AnimatePresence,
  motion,
  useMotionValue,
  usePresence,
  useReducedMotion,
  type MotionValue,
} from 'motion/react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import {
  ComponentProps,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type Ref,
} from 'react'
import { cn } from '@nyanpasu/utils'
import { useControllableState } from '@radix-ui/react-use-controllable-state'
import { useBackGestureLayer } from './back-gesture'

const DRAWER_SPRING = { type: 'spring', stiffness: 380, damping: 40 } as const
const OVERLAY_FADE_DURATION_S = 0.18
const DRAG_ACTIVATION_PX = 4
const DRAG_DISMISS_RATIO = 0.35
const DRAG_DISMISS_MAX_PX = 160
const DRAG_VELOCITY_THRESHOLD_PX_S = 500
const DRAG_VELOCITY_MIN_DISTANCE_PX = 16
const VELOCITY_WINDOW_MS = 120
const VELOCITY_STALE_MS = 80
/** How far the back gesture pulls the sheet down, as a share of its height. */
const BACK_PREVIEW_RATIO = 0.15

const drawerHandleVariants = cva([
  'group relative mx-auto flex h-7 w-14 shrink-0 items-center justify-center self-center rounded-full pt-1',
  'cursor-grab touch-none select-none data-[dragging=true]:cursor-grabbing',
  'focus-visible:outline-primary outline-none focus-visible:outline-2 focus-visible:outline-offset-2',
  "before:absolute before:-inset-x-2 before:-inset-y-3 before:content-['']",
])

const drawerHandleBarVariants = cva([
  'bg-outline-variant block h-1 w-8 rounded-full',
  'transition-[width,background-color] duration-150 motion-reduce:transition-none',
  'group-hover:bg-on-surface-variant/70 group-focus-visible:bg-on-surface-variant/70',
  'group-data-[dragging=true]:bg-on-surface-variant group-data-[dragging=true]:w-10',
])

const DrawerContext = createContext<{
  open: boolean
  setOpen: (open: boolean) => void
}>({
  open: false,
  setOpen: () => {},
})

const DrawerDragContext = createContext<{
  isDragging: boolean
  onHandlePointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void
  consumeSuppressedClick: () => boolean
} | null>(null)

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (typeof ref === 'function') {
    ref(value)
  } else if (ref != null) {
    ref.current = value
  }
}

export function DrawerProvider({
  open,
  setOpen,
  children,
}: {
  open: boolean
  setOpen: (open: boolean) => void
  children: ReactNode
}) {
  const value = useMemo(() => ({ open, setOpen }), [open, setOpen])

  return (
    <DrawerContext.Provider value={value}>{children}</DrawerContext.Provider>
  )
}

export function Drawer({
  open: controlledOpen,
  defaultOpen,
  onOpenChange,
  children,
  ...props
}: ComponentProps<typeof DialogPrimitive.Root>) {
  const [open, setOpen] = useControllableState({
    prop: controlledOpen,
    defaultProp: defaultOpen ?? false,
    onChange: onOpenChange,
  })

  return (
    <DrawerProvider open={open} setOpen={setOpen}>
      <DialogPrimitive.Root {...props} open={open} onOpenChange={setOpen}>
        {children}
      </DialogPrimitive.Root>
    </DrawerProvider>
  )
}

export const DrawerTitle = DialogPrimitive.Title

export const DrawerClose = DialogPrimitive.Close

export function DrawerHandle({
  className,
  type = 'button',
  'aria-label': ariaLabel = 'Drag to dismiss',
  onPointerDown,
  onClick,
  onKeyDown,
  ...props
}: ComponentProps<'button'>) {
  const { setOpen } = useContext(DrawerContext)
  const dragContext = useContext(DrawerDragContext)

  return (
    <button
      {...props}
      type={type}
      aria-label={ariaLabel}
      data-slot="drawer-handle"
      data-dragging={dragContext?.isDragging || undefined}
      className={cn(drawerHandleVariants(), className)}
      onPointerDown={(event) => {
        onPointerDown?.(event)
        if (!event.defaultPrevented) {
          dragContext?.onHandlePointerDown(event)
        }
      }}
      onClick={(event) => {
        onClick?.(event)
        if (event.defaultPrevented) return
        if (dragContext?.consumeSuppressedClick()) return
        setOpen(false)
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event)
        if (!event.defaultPrevented && event.key === 'ArrowDown') {
          event.preventDefault()
          setOpen(false)
        }
      }}
    >
      <span aria-hidden className={drawerHandleBarVariants()} />
    </button>
  )
}

function DrawerOverlay({
  opacity,
  reducedMotion,
  style,
  ...props
}: ComponentProps<typeof motion.div> & {
  opacity: MotionValue<number>
  reducedMotion: boolean
}) {
  const [isPresent, safeToRemove] = usePresence()
  const safeToRemoveRef = useRef(safeToRemove)
  safeToRemoveRef.current = safeToRemove
  const mountedRef = useRef(false)

  useLayoutEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true
      opacity.jump(0)
    }
  }, [opacity])

  useEffect(() => {
    if (reducedMotion) {
      if (isPresent) {
        opacity.jump(1)
        return
      }

      opacity.jump(0)
      safeToRemoveRef.current?.()
      return
    }

    if (isPresent) {
      const controls = animate(opacity, 1, {
        duration: OVERLAY_FADE_DURATION_S,
      })
      return () => controls.stop()
    }

    let cancelled = false
    const controls = animate(opacity, 0, { duration: OVERLAY_FADE_DURATION_S })
    controls.then(() => {
      if (!cancelled) {
        safeToRemoveRef.current?.()
      }
    })

    return () => {
      cancelled = true
      controls.stop()
    }
  }, [isPresent, opacity, reducedMotion])

  return (
    <motion.div
      {...props}
      data-slot="drawer-overlay"
      className="bg-scrim/32 fixed inset-0 z-50"
      style={{ ...style, opacity }}
    />
  )
}

function DrawerSurface({
  className,
  children,
  style,
  ref: forwardedRef,
  overlayOpacity,
  ...props
}: ComponentProps<typeof motion.div> & {
  overlayOpacity: MotionValue<number>
}) {
  const { open, setOpen } = useContext(DrawerContext)
  const reducedMotion = Boolean(useReducedMotion())
  const [isPresent, safeToRemove] = usePresence()
  const safeToRemoveRef = useRef(safeToRemove)
  safeToRemoveRef.current = safeToRemove
  const isPresentRef = useRef(isPresent)
  isPresentRef.current = isPresent

  const surfaceRef = useRef<HTMLDivElement | null>(null)
  const mountedRef = useRef(false)
  const y = useMotionValue(0)
  const opacity = useMotionValue(1)

  const [isDragging, setIsDragging] = useState(false)
  const activeYAnimRef = useRef<ReturnType<typeof animate> | null>(null)
  const activeOverlayAnimRef = useRef<ReturnType<typeof animate> | null>(null)
  const releaseVelocityRef = useRef(0)
  const suppressNextClickRef = useRef(false)
  const dragCleanupRef = useRef<(() => void) | null>(null)
  const snapBackRafRef = useRef<number | null>(null)

  const measureHeight = useCallback(() => {
    const height = surfaceRef.current?.getBoundingClientRect().height ?? 0
    return height > 0 ? height : window.innerHeight
  }, [])

  const stopMotion = useCallback(() => {
    activeYAnimRef.current?.stop()
    activeYAnimRef.current = null
    activeOverlayAnimRef.current?.stop()
    activeOverlayAnimRef.current = null
    if (snapBackRafRef.current != null) {
      cancelAnimationFrame(snapBackRafRef.current)
      snapBackRafRef.current = null
    }
  }, [])

  const snapBack = useCallback(() => {
    if (reducedMotion) {
      y.jump(0)
      overlayOpacity.jump(1)
      return
    }

    activeYAnimRef.current?.stop()
    activeYAnimRef.current = animate(y, 0, DRAWER_SPRING)

    activeOverlayAnimRef.current?.stop()
    activeOverlayAnimRef.current = animate(overlayOpacity, 1, {
      duration: OVERLAY_FADE_DURATION_S,
    })
  }, [overlayOpacity, reducedMotion, y])

  useLayoutEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true
      if (reducedMotion) {
        y.jump(0)
        opacity.jump(0)
      } else {
        y.jump(measureHeight())
        opacity.jump(1)
      }
    }
  }, [measureHeight, opacity, reducedMotion, y])

  useEffect(() => {
    if (isPresent) {
      if (snapBackRafRef.current != null) {
        cancelAnimationFrame(snapBackRafRef.current)
        snapBackRafRef.current = null
      }

      if (reducedMotion) {
        y.jump(0)
        opacity.jump(1)
        return
      }

      opacity.jump(1)
      const controls = animate(y, 0, DRAWER_SPRING)
      activeYAnimRef.current = controls

      return () => {
        controls.stop()
        if (activeYAnimRef.current === controls) {
          activeYAnimRef.current = null
        }
      }
    }

    dragCleanupRef.current?.()
    if (snapBackRafRef.current != null) {
      cancelAnimationFrame(snapBackRafRef.current)
      snapBackRafRef.current = null
    }

    if (reducedMotion) {
      opacity.jump(0)
      safeToRemoveRef.current?.()
      return
    }

    const targetY = measureHeight()
    const velocity = releaseVelocityRef.current
    releaseVelocityRef.current = 0

    let cancelled = false
    const controls = animate(y, targetY, {
      ...DRAWER_SPRING,
      velocity,
    })
    activeYAnimRef.current = controls
    controls.then(() => {
      if (!cancelled) {
        safeToRemoveRef.current?.()
      }
    })

    return () => {
      cancelled = true
      controls.stop()
      if (activeYAnimRef.current === controls) {
        activeYAnimRef.current = null
      }
    }
  }, [isPresent, measureHeight, opacity, reducedMotion, y])

  // A drag in progress owns the sheet, so the back gesture leaves it alone.
  useBackGestureLayer(open, {
    progress: (progress) => {
      if (!isPresentRef.current || dragCleanupRef.current || reducedMotion) {
        return
      }

      stopMotion()
      y.stop()
      overlayOpacity.stop()

      const offset = BACK_PREVIEW_RATIO * (1 - (1 - progress) ** 2)
      y.set(measureHeight() * offset)
      overlayOpacity.set(1 - offset)
    },
    cancel: () => {
      if (isPresentRef.current && !dragCleanupRef.current) snapBack()
    },
    commit: () => {
      // The exit continues from the current position. Snap back if the drawer
      // refused to close.
      snapBackRafRef.current = requestAnimationFrame(() => {
        snapBackRafRef.current = null
        if (isPresentRef.current && !dragCleanupRef.current) snapBack()
      })
    },
  })

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.()
      stopMotion()
    }
  }, [stopMotion])

  const onHandlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0 || !isPresentRef.current) return

      const handle = event.currentTarget
      const pointerId = event.pointerId

      dragCleanupRef.current?.()
      suppressNextClickRef.current = false
      releaseVelocityRef.current = 0
      stopMotion()
      y.stop()
      overlayOpacity.stop()

      const startClientY = event.clientY
      const startY = y.get()
      const samples: Array<{ y: number; time: number }> = [
        { y: startY, time: performance.now() },
      ]
      let hasMoved = false

      try {
        handle.setPointerCapture(pointerId)
      } catch {
        // Synthetic pointer events in tests may not map to an active browser pointer.
      }

      const cleanup = () => {
        window.removeEventListener('pointermove', onPointerMove)
        window.removeEventListener('pointerup', onPointerEnd)
        window.removeEventListener('pointercancel', onPointerEnd)
        handle.removeEventListener('lostpointercapture', onLostPointerCapture)
        dragCleanupRef.current = null

        try {
          if (handle.hasPointerCapture(pointerId)) {
            handle.releasePointerCapture(pointerId)
          }
        } catch {
          // Ignore if capture was already released.
        }

        setIsDragging(false)
      }

      const onPointerMove = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== pointerId) return

        const deltaY = moveEvent.clientY - startClientY
        if (!hasMoved) {
          if (Math.abs(deltaY) < DRAG_ACTIVATION_PX) return
          hasMoved = true
          setIsDragging(true)
        }

        const nextY = Math.max(0, startY + deltaY)
        const height = measureHeight()
        const progress = Math.min(1, Math.max(0, nextY / height))

        y.set(nextY)
        overlayOpacity.set(1 - progress)

        const now = performance.now()
        samples.push({ y: nextY, time: now })
        while (
          samples.length > 2 &&
          now - samples[0].time > VELOCITY_WINDOW_MS
        ) {
          samples.shift()
        }
      }

      const finishDrag = (cancelled: boolean) => {
        cleanup()

        if (!hasMoved) return

        // Suppress the button click event that browsers emit after pointerup.
        suppressNextClickRef.current = true
        window.setTimeout(() => {
          suppressNextClickRef.current = false
        }, 0)

        if (cancelled) {
          snapBack()
          return
        }

        const currentY = y.get()
        const height = measureHeight()
        const now = performance.now()
        const latest = samples[samples.length - 1]
        const oldest = samples[0]

        let velocityY = 0
        if (
          samples.length >= 2 &&
          latest &&
          oldest &&
          now - latest.time <= VELOCITY_STALE_MS
        ) {
          const dt = latest.time - oldest.time
          if (dt > 0) {
            velocityY = ((latest.y - oldest.y) / dt) * 1000
          }
        }

        const distanceThreshold = Math.min(
          height * DRAG_DISMISS_RATIO,
          DRAG_DISMISS_MAX_PX,
        )
        const shouldDismiss =
          velocityY >= -DRAG_VELOCITY_THRESHOLD_PX_S &&
          (currentY >= distanceThreshold ||
            (velocityY >= DRAG_VELOCITY_THRESHOLD_PX_S &&
              currentY >= DRAG_VELOCITY_MIN_DISTANCE_PX))

        if (shouldDismiss) {
          releaseVelocityRef.current = Math.max(0, velocityY)
          setOpen(false)
          // Snap back if a controlled parent keeps the drawer open.
          snapBackRafRef.current = requestAnimationFrame(() => {
            snapBackRafRef.current = null
            if (isPresentRef.current) {
              releaseVelocityRef.current = 0
              snapBack()
            }
          })
        } else {
          snapBack()
        }
      }

      const onPointerEnd = (endEvent: PointerEvent) => {
        if (endEvent.pointerId !== pointerId) return
        finishDrag(endEvent.type === 'pointercancel')
      }

      const onLostPointerCapture = (captureEvent: PointerEvent) => {
        if (captureEvent.pointerId !== pointerId) return
        finishDrag(true)
      }

      dragCleanupRef.current = cleanup
      window.addEventListener('pointermove', onPointerMove)
      window.addEventListener('pointerup', onPointerEnd)
      window.addEventListener('pointercancel', onPointerEnd)
      handle.addEventListener('lostpointercapture', onLostPointerCapture)
    },
    [measureHeight, overlayOpacity, setOpen, snapBack, stopMotion, y],
  )

  const consumeSuppressedClick = useCallback(() => {
    if (!suppressNextClickRef.current) return false
    suppressNextClickRef.current = false
    return true
  }, [])

  const dragContextValue = useMemo(
    () => ({
      isDragging,
      onHandlePointerDown,
      consumeSuppressedClick,
    }),
    [consumeSuppressedClick, isDragging, onHandlePointerDown],
  )

  return (
    <DrawerDragContext.Provider value={dragContextValue}>
      <motion.div
        {...props}
        ref={(node) => {
          surfaceRef.current = node
          assignRef(forwardedRef, node)
        }}
        data-slot="drawer-content"
        inert={!open}
        aria-hidden={!open || undefined}
        className={cn(
          'rounded-t-extra-large fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[calc(100dvh-var(--app-top-inset,0px))] w-full flex-col',
          'pb-(--safe-area-bottom,0px)',
          'bg-surface-container-low text-on-surface',
          className,
        )}
        style={{ ...style, y, opacity }}
      >
        {children}
      </motion.div>
    </DrawerDragContext.Provider>
  )
}

export function DrawerContent({
  className,
  children,
  ...props
}: Omit<
  ComponentProps<typeof DialogPrimitive.Content>,
  'asChild' | 'forceMount'
>) {
  const { open } = useContext(DrawerContext)
  const reducedMotion = Boolean(useReducedMotion())
  const overlayOpacity = useMotionValue(0)

  return (
    <AnimatePresence>
      {open && (
        <DialogPrimitive.Portal forceMount>
          <DialogPrimitive.Overlay forceMount asChild>
            <DrawerOverlay
              opacity={overlayOpacity}
              reducedMotion={reducedMotion}
            />
          </DialogPrimitive.Overlay>

          <DialogPrimitive.Content {...props} forceMount asChild>
            <DrawerSurface
              className={className}
              overlayOpacity={overlayOpacity}
            >
              {children}
            </DrawerSurface>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      )}
    </AnimatePresence>
  )
}
