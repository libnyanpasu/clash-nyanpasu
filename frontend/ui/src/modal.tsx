import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import {
  AlertDialog as AlertDialogPrimitive,
  Dialog as DialogPrimitive,
  Slot,
} from 'radix-ui'
import {
  ComponentProps,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react'
import { cn } from '@nyanpasu/utils'
import { useControllableState } from '@radix-ui/react-use-controllable-state'
import { useBackGestureLayer } from './back-gesture'
import { Button, type ButtonProps } from './button'

export const ModalPortal = DialogPrimitive.Portal

export const ModalTitle = DialogPrimitive.Title

export const ModalDescription = DialogPrimitive.Description

export type ModalPrimitiveKind = 'dialog' | 'alert'

const ModalContext = createContext<
  | {
      open: boolean
      setOpen: (open: boolean) => void
      layoutId: string | undefined
      setLayoutId: (id: string) => void
      registerTrigger: (id: string) => void
      originRef: RefObject<HTMLElement | null>
      primitive: ModalPrimitiveKind
    }
  | undefined
>(undefined)

const useModalContext = () => {
  const context = useContext(ModalContext)

  if (context === undefined) {
    throw new Error(
      'Modal compound components cannot be rendered outside the Modal component',
    )
  }

  return context
}

/** Read the nearest Modal state, for example to close after a successful save. */
export const useModal = () => {
  const { open, setOpen } = useModalContext()

  return { open, setOpen }
}

type PointerOrigin = {
  x: number
  y: number
  size: number
}

export type ModalOriginMode = 'auto' | 'element' | 'pointer'

// Triggers wider than a compact button (such as list rows) morph from the
// pointer click position in `auto` mode instead of jumping from row center.
const WIDE_TRIGGER_THRESHOLD_PX = 160
const POINTER_ANCHOR_MAX_SIZE_PX = 48

function resolvePointerOrigin(
  element: HTMLElement,
  clientX: number,
  clientY: number,
  origin: ModalOriginMode,
): PointerOrigin | null {
  if (origin === 'element') {
    return null
  }

  const rect = element.getBoundingClientRect()
  if (origin === 'auto' && rect.width <= WIDE_TRIGGER_THRESHOLD_PX) {
    return null
  }

  const size = Math.min(
    POINTER_ANCHOR_MAX_SIZE_PX,
    rect.height || POINTER_ANCHOR_MAX_SIZE_PX,
    rect.width || POINTER_ANCHOR_MAX_SIZE_PX,
  )
  const half = size / 2
  const x = Math.min(
    Math.max(clientX - rect.left, half),
    Math.max(half, rect.width - half),
  )
  const y = Math.min(
    Math.max(clientY - rect.top, half),
    Math.max(half, rect.height - half),
  )

  return { x, y, size }
}

function ModalPlaceholder({
  layoutId,
  pointerOrigin,
}: {
  layoutId: string
  pointerOrigin?: PointerOrigin | null
}) {
  const { open } = useModalContext()

  if (pointerOrigin) {
    return (
      <div
        className="pointer-events-none absolute inset-0 -z-10"
        data-slot="modal-trigger-placeholder-container"
      >
        <motion.div
          style={{
            position: 'absolute',
            left: pointerOrigin.x - pointerOrigin.size / 2,
            top: pointerOrigin.y - pointerOrigin.size / 2,
            width: pointerOrigin.size,
            height: pointerOrigin.size,
          }}
          data-slot="modal-trigger-placeholder"
          layoutDependency={open}
          layout
          layoutId={layoutId}
        />
      </div>
    )
  }

  return (
    <div
      className="@container-[size] pointer-events-none absolute inset-0 -z-10 flex items-center justify-center"
      data-slot="modal-trigger-placeholder-container"
    >
      <motion.div
        className="size-full"
        style={{
          maxWidth: 'min(100%, calc(4 * 100cqh))',
          maxHeight: 'min(100%, calc(4 * 100cqw))',
        }}
        data-slot="modal-trigger-placeholder"
        // Measure only when the shared layout changes hands; without a
        // dependency, motion measures layout on every owner re-render.
        layoutDependency={open}
        layout
        layoutId={layoutId}
      />
    </div>
  )
}

export function ModalTrigger({
  className,
  children,
  asChild,
  origin = 'auto',
  onPointerDown,
  onClick,
  ...props
}: ComponentProps<typeof DialogPrimitive.Trigger> & {
  /** Animation origin: `auto` uses the click point on wide rows and element center on compact buttons. */
  origin?: ModalOriginMode
}) {
  const { setLayoutId, registerTrigger, originRef, primitive } =
    useModalContext()
  const layoutId = useId()
  const [pointerOrigin, setPointerOrigin] = useState<PointerOrigin | null>(null)

  useEffect(() => registerTrigger(layoutId), [layoutId, registerTrigger])

  const TriggerPrimitive =
    primitive === 'alert'
      ? AlertDialogPrimitive.Trigger
      : DialogPrimitive.Trigger
  const Comp = asChild ? Slot.Root : 'button'
  const childClassName =
    asChild && isValidElement<{ className?: string }>(children)
      ? children.props.className
      : undefined

  return (
    <TriggerPrimitive
      data-slot="modal-trigger"
      {...props}
      asChild
      onPointerDown={(event) => {
        onPointerDown?.(event)
        if (!event.defaultPrevented) {
          setPointerOrigin(
            resolvePointerOrigin(
              event.currentTarget,
              event.clientX,
              event.clientY,
              origin,
            ),
          )
        }
      }}
      onClick={(event) => {
        onClick?.(event)
        if (!event.defaultPrevented) {
          if (event.detail === 0) {
            setPointerOrigin(null)
          }
          originRef.current = event.currentTarget
          setLayoutId(layoutId)
        }
      }}
      data-layout-id={layoutId}
    >
      <Comp className={cn('relative', childClassName, className)}>
        <Slot.Slottable>{children}</Slot.Slottable>

        <ModalPlaceholder layoutId={layoutId} pointerOrigin={pointerOrigin} />
      </Comp>
    </TriggerPrimitive>
  )
}

/** A persistent animation origin for menu, tray, or other programmatic opens.
 * Keep it mounted while the content exits. Pointer/focus selects this origin
 * when one Modal serves several menu anchors.
 */
export function ModalAnchor({
  asChild,
  className,
  children,
  onPointerDown,
  onFocus,
  ...props
}: ComponentProps<'div'> & { asChild?: boolean }) {
  const { setLayoutId, registerTrigger, originRef } = useModalContext()
  const layoutId = useId()
  const Comp = asChild ? Slot.Root : 'div'
  const childClassName =
    asChild && isValidElement<{ className?: string }>(children)
      ? children.props.className
      : undefined

  useEffect(() => registerTrigger(layoutId), [layoutId, registerTrigger])

  return (
    <Comp
      data-slot="modal-anchor"
      {...props}
      className={cn('relative', childClassName, className)}
      onPointerDown={(event) => {
        onPointerDown?.(event)
        if (!event.defaultPrevented) {
          const target =
            event.target instanceof Element
              ? event.target.closest<HTMLElement>('button, a, [tabindex]')
              : null
          originRef.current =
            target && event.currentTarget.contains(target)
              ? target
              : event.currentTarget
          setLayoutId(layoutId)
        }
      }}
      onFocus={(event) => {
        onFocus?.(event)
        if (!event.defaultPrevented) {
          originRef.current = event.target
          setLayoutId(layoutId)
        }
      }}
    >
      <Slot.Slottable>{children}</Slot.Slottable>
      <ModalPlaceholder layoutId={layoutId} />
    </Comp>
  )
}

export function ModalClose({
  children,
  asChild,
  ...props
}: ComponentProps<typeof DialogPrimitive.Close> & ButtonProps) {
  return (
    <DialogPrimitive.Close asChild>
      {asChild ? (
        <Slot.Root {...props}>{children}</Slot.Root>
      ) : (
        <Button {...props}>{children}</Button>
      )}
    </DialogPrimitive.Close>
  )
}

export function ModalOverlay({
  className,
  ...props
}: ComponentProps<typeof DialogPrimitive.Overlay>) {
  const modal = useContext(ModalContext)
  const reducedMotion = Boolean(useReducedMotion())
  const OverlayPrimitive =
    modal?.primitive === 'alert'
      ? AlertDialogPrimitive.Overlay
      : DialogPrimitive.Overlay

  return (
    <OverlayPrimitive {...props} asChild>
      <motion.div
        data-slot={
          modal?.primitive === 'alert'
            ? 'alert-dialog-overlay'
            : 'modal-overlay'
        }
        className={cn('fixed inset-0 z-50', 'bg-scrim/32', className)}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={reducedMotion ? { duration: 0 } : undefined}
      />
    </OverlayPrimitive>
  )
}

const BACK_PREVIEW_SHRINK = 0.1
const BACK_REST_DURATION_MS = 200

/**
 * Shrinks the dialog under the back gesture. It drives the individual `scale`
 * property, which composes with the `transform` Motion animates.
 */
function useBackScalePreview(open: boolean, reducedMotion: boolean) {
  const surfaceRef = useRef<HTMLDivElement>(null)
  const openRef = useRef(open)
  const restRef = useRef<Animation | null>(null)
  const frameRef = useRef<number | null>(null)

  const stop = useCallback(() => {
    restRef.current?.cancel()
    restRef.current = null
    if (frameRef.current != null) {
      cancelAnimationFrame(frameRef.current)
      frameRef.current = null
    }
  }, [])

  const rest = () => {
    const surface = surfaceRef.current
    const scale = surface?.style.scale
    if (!surface || !scale) return

    stop()
    surface.style.scale = ''
    restRef.current = surface.animate([{ scale }, { scale: '1' }], {
      duration: BACK_REST_DURATION_MS,
      easing: 'cubic-bezier(0.2, 0, 0, 1)',
    })
  }

  // A dialog reopened while it was exiting starts at rest again.
  useLayoutEffect(() => {
    openRef.current = open
    if (!open) return

    stop()
    if (surfaceRef.current) surfaceRef.current.style.scale = ''
  }, [open, stop])

  useEffect(() => stop, [stop])

  useBackGestureLayer(open, {
    progress: (progress) => {
      const surface = surfaceRef.current
      if (!surface || !openRef.current || reducedMotion) return

      stop()
      const eased = 1 - (1 - progress) ** 2
      surface.style.scale = String(1 - BACK_PREVIEW_SHRINK * eased)
    },
    cancel: rest,
    commit: () => {
      // The exit keeps the previewed scale. An overlay which refused to close
      // is still open a frame later and returns to rest.
      frameRef.current = requestAnimationFrame(() => {
        frameRef.current = null
        if (openRef.current) rest()
      })
    },
  })

  return surfaceRef
}

export function ModalContent({
  className,
  surfaceClassName,
  overlayClassName,
  overlayDataSlot,
  children,
  onExitComplete,
  dismissible = true,
  onEscapeKeyDown,
  onInteractOutside,
  onOpenAutoFocus,
  onCloseAutoFocus,
  ...props
}: ComponentProps<typeof DialogPrimitive.Content> & {
  /** Clean up selection only after the closing animation has finished. */
  onExitComplete?: () => void
  /** Block Escape and outside dismissal while an operation is pending. */
  dismissible?: boolean
  /** Class name applied directly to the animated modal surface container. */
  surfaceClassName?: string
  /** Class name applied to the scrim backdrop overlay. */
  overlayClassName?: string
  /** Override the default data-slot attribute on the backdrop overlay. */
  overlayDataSlot?: string
}) {
  const { open, layoutId, originRef, primitive } = useModalContext()
  const reducedMotion = Boolean(useReducedMotion())
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const surfaceRef = useBackScalePreview(open, reducedMotion)
  const isAlert = primitive === 'alert'
  const PortalPrimitive = isAlert
    ? AlertDialogPrimitive.Portal
    : DialogPrimitive.Portal

  const sharedContentProps = {
    onOpenAutoFocus: (event: Event) => {
      const active = document.activeElement
      returnFocusRef.current =
        active instanceof HTMLElement && active !== document.body
          ? active
          : null
      onOpenAutoFocus?.(event)
    },
    onCloseAutoFocus: (event: Event) => {
      onCloseAutoFocus?.(event)
      const target = originRef.current?.isConnected
        ? originRef.current
        : returnFocusRef.current
      if (!event.defaultPrevented && target?.isConnected) {
        event.preventDefault()
        target.focus()
      }
    },
    onEscapeKeyDown: (event: KeyboardEvent) => {
      onEscapeKeyDown?.(event)
      if (!dismissible) event.preventDefault()
    },
    'data-slot': 'modal-content',
    ...props,
    'data-layout-id': layoutId,
    asChild: true as const,
  }

  const surfaceMotionNode = (
    <motion.div
      ref={surfaceRef}
      // A constant keeps the open dialog from being re-measured each
      // time its content re-renders. It must differ from the
      // placeholder's dependency: motion hands a shared layout over
      // only between members whose dependencies differ.
      layoutDependency={isAlert ? 'alert-dialog-content' : 'modal-content'}
      layout
      layoutId={layoutId}
      className={surfaceClassName}
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95 }}
      animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95 }}
      transition={reducedMotion ? { duration: 0 } : undefined}
    >
      {children}
    </motion.div>
  )

  return (
    <AnimatePresence initial={false} onExitComplete={onExitComplete}>
      {open && (
        <PortalPrimitive forceMount>
          <ModalOverlay
            className={overlayClassName}
            {...(overlayDataSlot ? { 'data-slot': overlayDataSlot } : {})}
          />

          <div
            data-slot={isAlert ? 'alert-dialog-positioner' : undefined}
            className={cn(
              'fixed inset-0 z-50 grid place-items-center',
              'pt-(--safe-area-top,0px) pb-(--safe-area-bottom,0px)',
              className,
            )}
          >
            {isAlert ? (
              <AlertDialogPrimitive.Content
                {...(sharedContentProps as ComponentProps<
                  typeof AlertDialogPrimitive.Content
                >)}
              >
                {surfaceMotionNode}
              </AlertDialogPrimitive.Content>
            ) : (
              <DialogPrimitive.Content
                aria-describedby={undefined}
                onInteractOutside={(event) => {
                  onInteractOutside?.(event)
                  if (!dismissible) event.preventDefault()
                }}
                {...sharedContentProps}
              >
                {surfaceMotionNode}
              </DialogPrimitive.Content>
            )}
          </div>
        </PortalPrimitive>
      )}
    </AnimatePresence>
  )
}

export function Modal({
  open: inputOpen,
  defaultOpen,
  onOpenChange,
  primitive = 'dialog',
  ...props
}: ComponentProps<typeof DialogPrimitive.Root> & {
  /** Underlying Radix root primitive; `'alert'` enforces `alertdialog` semantics. */
  primitive?: ModalPrimitiveKind
}) {
  const originRef = useRef<HTMLElement | null>(null)
  const [layoutId, setLayoutId] = useState<string>()
  const registerTrigger = useCallback((id: string) => {
    setLayoutId((current) => current ?? id)
  }, [])

  const [open, setOpen] = useControllableState({
    prop: inputOpen,
    defaultProp: defaultOpen ?? false,
    onChange: onOpenChange,
  })

  const RootPrimitive =
    primitive === 'alert' ? AlertDialogPrimitive.Root : DialogPrimitive.Root

  return (
    <ModalContext.Provider
      value={{
        open,
        setOpen,
        layoutId,
        setLayoutId,
        registerTrigger,
        originRef,
        primitive,
      }}
    >
      <RootPrimitive open={open} onOpenChange={setOpen} {...props} />
    </ModalContext.Provider>
  )
}
