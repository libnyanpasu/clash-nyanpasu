import { cva } from 'class-variance-authority'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useId, type ReactNode } from 'react'
import { Button, type ButtonProps } from '@nyanpasu/ui/button'
import { MaterialShape } from '@nyanpasu/ui/material-shape'
import { CircularProgress } from '@nyanpasu/ui/progress'
import { m } from '@/paraglide/messages'
import { M3E_MOTION } from '@nyanpasu/ui'
import { cn } from '@nyanpasu/utils'

const captureTileVariants = cva(
  [
    'h-auto w-full flex-col items-stretch justify-start gap-5 p-5',
    'text-start whitespace-normal',
    'disabled:hover:brightness-100',
    'duration-300',
  ],
  {
    variants: {
      active: {
        true: [
          'rounded-extra-large active:rounded-large',
          'bg-primary-container text-on-primary-container',
          'hover:bg-primary-container',
          'hover:brightness-95 dark:hover:brightness-105',
          'disabled:bg-primary-container disabled:text-on-primary-container',
        ],
        false: [
          'rounded-large active:rounded-medium',
          'bg-surface-container-lowest dark:bg-surface-container text-on-surface',
          'hover:bg-surface-container-high active:bg-surface-container-highest',
          'dark:hover:bg-surface-container dark:active:bg-surface-container',
          'dark:hover:brightness-105',
          'disabled:bg-surface-container-lowest dark:disabled:bg-surface-container',
          'disabled:hover:bg-surface-container-lowest dark:disabled:hover:bg-surface-container',
          'disabled:text-on-surface-variant',
        ],
      },
    },
  },
)

function CaptureTileShape({ active }: { active: boolean }) {
  const reducedMotion = useReducedMotion()
  const hidden = reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0 }
  const shown = reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }

  return (
    <AnimatePresence initial={false}>
      {active && (
        // `MaterialShape` owns `rotate`, so the wrapper scales and fades it.
        <motion.span
          aria-hidden
          className="pointer-events-none absolute -top-10 -right-10 size-36"
          data-slot="capture-tile-shape"
          initial={hidden}
          animate={shown}
          exit={hidden}
          transition={
            reducedMotion
              ? { duration: 0 }
              : {
                  ...M3E_MOTION.expressive.defaultSpatial,
                  opacity: M3E_MOTION.expressive.defaultEffects,
                }
          }
        >
          <MaterialShape
            spinning
            petals={12}
            depth={5}
            spinDuration={16}
            className="size-full bg-current/10"
          />
        </motion.span>
      )}
    </AnimatePresence>
  )
}

export type CaptureTileProps = Omit<
  ButtonProps,
  'children' | 'loading' | 'title' | 'icon'
> & {
  icon: ReactNode
  label: string
  description: ReactNode
  active: boolean
  pending?: boolean
  /** The mode cannot be turned on now; `description` says why. */
  unavailable?: boolean
}

export default function CaptureTile({
  icon,
  label,
  description,
  active,
  pending = false,
  unavailable = false,
  disabled,
  className,
  ...props
}: CaptureTileProps) {
  const labelId = useId()
  const descriptionId = useId()

  return (
    <Button
      {...props}
      className={cn(captureTileVariants({ active }), className)}
      disabled={pending || disabled}
      aria-pressed={active}
      aria-busy={pending}
      aria-labelledby={labelId}
      aria-describedby={descriptionId}
      data-slot="capture-tile"
      data-active={String(active)}
      data-unavailable={String(unavailable)}
    >
      <CaptureTileShape active={active} />

      <span
        className="relative flex items-center justify-between gap-2"
        data-slot="capture-tile-header"
      >
        <span
          className="grid size-7 place-items-center [&_svg]:size-7"
          data-slot="capture-tile-icon"
        >
          {pending ? (
            <CircularProgress className="size-7" indeterminate />
          ) : (
            icon
          )}
        </span>

        <span className="text-sm font-medium" data-slot="capture-tile-state">
          {unavailable
            ? m.settings_system_proxy_capture_state_unavailable()
            : active
              ? m.settings_system_proxy_capture_state_on()
              : m.settings_system_proxy_capture_state_off()}
        </span>
      </span>

      <span
        className="relative flex min-w-0 flex-col"
        data-slot="capture-tile-body"
      >
        <span
          id={labelId}
          className="text-base font-semibold"
          data-slot="capture-tile-title"
        >
          {label}
        </span>

        <span
          id={descriptionId}
          className="text-sm font-normal wrap-break-word"
          data-slot="capture-tile-description"
        >
          {description}
        </span>
      </span>
    </Button>
  )
}
