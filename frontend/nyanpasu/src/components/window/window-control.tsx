import CloseRounded from '~icons/material-symbols/close-rounded'
import Crop54Outline from '~icons/material-symbols/crop-5-4-outline'
import FilterNoneRounded from '~icons/material-symbols/filter-none-outline-rounded'
import HorizontalRuleRounded from '~icons/material-symbols/horizontal-rule-rounded'
import PushPin from '~icons/material-symbols/push-pin'
import PushPinOutline from '~icons/material-symbols/push-pin-outline'
import { AnimatePresence, motion } from 'motion/react'
import { ComponentProps, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { Button, ButtonProps } from '@nyanpasu/ui/button'
import useWindowMaximized from '@/hooks/use-window-maximized'
import { PlatformDesktop, useWindowAdapter } from '@nyanpasu/platform/react'
import { useSetting } from '@nyanpasu/query'
import { cn } from '@nyanpasu/utils'

const CtrlButton = ({ className, ...props }: ButtonProps) => {
  return (
    <Button
      className={cn(
        'text-on-primary-container/80 hover:bg-on-primary-container/10 hover:text-on-primary-container size-8',
        className,
      )}
      icon
      {...props}
    />
  )
}

const AlwaysOnTopButton = () => {
  const { value: alwaysOnTop, upsert: upsertAlwaysOnTop } =
    useSetting('always_on_top')
  const appWindow = useWindowAdapter()

  const handleToggleAlwaysOnTop = useCallback(async () => {
    await upsertAlwaysOnTop(!alwaysOnTop)
    await appWindow?.setAlwaysOnTop(!alwaysOnTop)
  }, [alwaysOnTop, appWindow, upsertAlwaysOnTop])

  return (
    <CtrlButton
      onClick={handleToggleAlwaysOnTop}
      data-slot="window-control-always-on-top-button"
    >
      <AnimatePresence mode="wait">
        <motion.span
          key={alwaysOnTop ? 'pinned' : 'unpinned'}
          className="flex items-center justify-center"
          initial={{ opacity: 0, scale: 0.7 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, rotate: 35, scale: 0.8 }}
          transition={{ duration: 0.2 }}
        >
          {alwaysOnTop ? (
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
}: {
  beforeClose?: () => Promise<boolean>
}) => {
  const appWindow = useWindowAdapter()

  const handleClose = useCallback(async () => {
    if (beforeClose) {
      const result = await beforeClose()

      if (!result) {
        return
      }
    }

    await appWindow?.close()
  }, [appWindow, beforeClose])

  return (
    <CtrlButton onClick={handleClose} data-slot="window-control-close-button">
      <CloseRounded className="size-5.5" />
    </CtrlButton>
  )
}

export default function WindowControl({
  className,
  hiddenAlwaysOnTop,
  beforeClose,
}: ComponentProps<'div'> & {
  hiddenAlwaysOnTop?: boolean
  beforeClose?: ComponentProps<typeof CloseButton>['beforeClose']
}) {
  return (
    <PlatformDesktop>
      <DesktopWindowControl
        className={className}
        hiddenAlwaysOnTop={hiddenAlwaysOnTop}
        beforeClose={beforeClose}
      />
    </PlatformDesktop>
  )
}

function DesktopWindowControl({
  className,
  hiddenAlwaysOnTop,
  beforeClose,
}: ComponentProps<'div'> & {
  hiddenAlwaysOnTop?: boolean
  beforeClose?: ComponentProps<typeof CloseButton>['beforeClose']
}) {
  return (
    <>
      <div
        className={
          hiddenAlwaysOnTop ? 'h-8 w-26 shrink-0' : 'h-8 w-35 shrink-0'
        }
        aria-hidden
      />

      {createPortal(
        <div
          className={cn(
            'z-top pointer-events-auto fixed top-1 right-3 flex gap-1',
            className,
          )}
          data-slot="window-control"
          data-tauri-drag-region
          // Window chrome remains usable without dismissing a modal or moving
          // focus away from its editor. Escape ancestor stacking contexts too.
          onPointerDown={(event) => {
            event.stopPropagation()
            event.preventDefault()
          }}
          onClick={(event) => event.stopPropagation()}
        >
          {!hiddenAlwaysOnTop && <AlwaysOnTopButton />}

          <MinimizeButton />

          <MaximizeButton />

          <CloseButton beforeClose={beforeClose} />
        </div>,
        document.body,
      )}
    </>
  )
}
