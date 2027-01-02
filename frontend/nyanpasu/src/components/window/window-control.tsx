import CloseRounded from '~icons/material-symbols/close-rounded'
import Crop54Outline from '~icons/material-symbols/crop-5-4-outline'
import FilterNoneRounded from '~icons/material-symbols/filter-none-outline-rounded'
import HorizontalRuleRounded from '~icons/material-symbols/horizontal-rule-rounded'
import PushPin from '~icons/material-symbols/push-pin'
import PushPinOutline from '~icons/material-symbols/push-pin-outline'
import { cva } from 'class-variance-authority'
import { AnimatePresence, motion } from 'motion/react'
import { ComponentProps, useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button, ButtonProps } from '@nyanpasu/ui/button'
import useWindowMaximized from '@/hooks/use-window-maximized'
import { useLockFn } from '@nyanpasu/hooks'
import { createEmbedHostAdapter } from '@nyanpasu/platform'
import { PlatformDesktop, useWindowAdapter } from '@nyanpasu/platform/react'
import { cn } from '@nyanpasu/utils'

export const ctrlButtonVariants = cva([
  'text-on-primary-container/80 size-8',
  'hover:bg-on-primary-container/10 hover:text-on-primary-container',
])

const CtrlButton = ({ className, ...props }: ButtonProps) => {
  return (
    <Button className={cn(ctrlButtonVariants(), className)} icon {...props} />
  )
}

const AlwaysOnTopButton = () => {
  const appWindow = useWindowAdapter()
  const [pinned, setPinned] = useState(false)
  const toggledRef = useRef(false)

  useEffect(() => {
    if (!appWindow) return
    let active = true
    toggledRef.current = false
    appWindow
      .isAlwaysOnTop()
      .then((value) => {
        if (active && !toggledRef.current) setPinned(value)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [appWindow])

  const handleToggleAlwaysOnTop = useLockFn(async () => {
    if (!appWindow) return
    const next = !pinned
    try {
      await appWindow.setAlwaysOnTop(next)
      toggledRef.current = true
      setPinned(next)
    } catch {
      // Keep the icon matching the window's confirmed state.
    }
  })

  return (
    <CtrlButton
      onClick={handleToggleAlwaysOnTop}
      aria-pressed={pinned}
      data-slot="window-control-always-on-top-button"
    >
      <AnimatePresence mode="wait">
        <motion.span
          key={pinned ? 'pinned' : 'unpinned'}
          className="flex items-center justify-center"
          initial={{ opacity: 0, scale: 0.7 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, rotate: 35, scale: 0.8 }}
          transition={{ duration: 0.2 }}
        >
          {pinned ? (
            <PushPin className="size-5 rotate-15" />
          ) : (
            <PushPinOutline className="size-5 rotate-15" />
          )}
        </motion.span>
      </AnimatePresence>
    </CtrlButton>
  )
}

const MinimizeButton = () => {
  const appWindow = useWindowAdapter()

  const handleMinimize = useCallback(async () => {
    await appWindow?.minimize()
  }, [appWindow])

  return (
    <CtrlButton
      onClick={handleMinimize}
      data-slot="window-control-minimize-button"
    >
      <HorizontalRuleRounded className="size-5" />
    </CtrlButton>
  )
}

const MaximizeButton = () => {
  const { isMaximized, toggleMaximize } = useWindowMaximized()

  return (
    <CtrlButton
      onClick={toggleMaximize}
      data-slot="window-control-maximize-button"
    >
      {isMaximized ? (
        <FilterNoneRounded className="size-4.5 rotate-180" />
      ) : (
        <Crop54Outline className="size-4.5" />
      )}
    </CtrlButton>
  )
}

const CloseButton = ({
  beforeClose,
  onClose,
}: {
  beforeClose?: () => Promise<boolean>
  /** Replaces closing the native window, e.g. closing the LuCI dialog. */
  onClose?: () => void | Promise<void>
}) => {
  const appWindow = useWindowAdapter()

  const handleClose = useCallback(async () => {
    if (beforeClose) {
      const result = await beforeClose()

      if (!result) {
        return
      }
    }

    await (onClose ? onClose() : appWindow?.close())
  }, [appWindow, beforeClose, onClose])

  return (
    <CtrlButton onClick={handleClose} data-slot="window-control-close-button">
      <CloseRounded className="size-5.5" />
    </CtrlButton>
  )
}

type WindowControlProps = ComponentProps<'div'> & {
  hiddenAlwaysOnTop?: boolean
  beforeClose?: ComponentProps<typeof CloseButton>['beforeClose']
  onClose?: ComponentProps<typeof CloseButton>['onClose']
}

export default function WindowControl({
  className,
  hiddenAlwaysOnTop,
  beforeClose,
  onClose,
}: WindowControlProps) {
  const [embedHost] = useState(createEmbedHostAdapter)

  // A dialog framed by the LuCI host has only the host's close; the native
  // window controls below are for the Tauri webview.
  if (embedHost) {
    return (
      <EmbeddedWindowControl
        className={className}
        beforeClose={beforeClose}
        onClose={onClose ?? embedHost.close}
      />
    )
  }

  return (
    <PlatformDesktop>
      <DesktopWindowControl
        className={className}
        hiddenAlwaysOnTop={hiddenAlwaysOnTop}
        beforeClose={beforeClose}
        onClose={onClose}
      />
    </PlatformDesktop>
  )
}

/** The controls float above the page and stay usable over a modal. */
function FloatingControls({
  className,
  dragRegion,
  children,
}: ComponentProps<'div'> & { dragRegion?: boolean }) {
  return createPortal(
    <div
      className={cn(
        'z-top pointer-events-auto fixed top-1 right-3 flex gap-1',
        className,
      )}
      data-slot="window-control"
      data-tauri-drag-region={dragRegion || undefined}
      // Window chrome remains usable without dismissing a modal or moving
      // focus away from its editor. Escape ancestor stacking contexts too.
      onPointerDown={(event) => {
        event.stopPropagation()
        event.preventDefault()
      }}
      onClick={(event) => event.stopPropagation()}
    >
      {children}
    </div>,
    document.body,
  )
}

function EmbeddedWindowControl({
  className,
  beforeClose,
  onClose,
}: Pick<WindowControlProps, 'className' | 'beforeClose' | 'onClose'>) {
  return (
    <>
      <div className="h-8 w-9 shrink-0" aria-hidden />

      <FloatingControls className={className}>
        <CloseButton beforeClose={beforeClose} onClose={onClose} />
      </FloatingControls>
    </>
  )
}

function DesktopWindowControl({
  className,
  hiddenAlwaysOnTop,
  beforeClose,
  onClose,
}: WindowControlProps) {
  const appWindow = useWindowAdapter()

  return (
    <>
      <div
        className={
          hiddenAlwaysOnTop ? 'h-8 w-26 shrink-0' : 'h-8 w-35 shrink-0'
        }
        aria-hidden
      />

      <FloatingControls className={className} dragRegion>
        {!hiddenAlwaysOnTop && <AlwaysOnTopButton />}

        <MinimizeButton />

        <MaximizeButton />

        <CloseButton
          beforeClose={beforeClose}
          onClose={appWindow ? undefined : onClose}
        />
      </FloatingControls>
    </>
  )
}
