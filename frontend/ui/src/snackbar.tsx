import CloseRounded from '~icons/material-symbols/close-rounded'
import { cva, type VariantProps } from 'class-variance-authority'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Toast as ToastPrimitive } from 'radix-ui'
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react'
import { cn } from '@nyanpasu/utils'
import { useControllableState } from '@radix-ui/react-use-controllable-state'
import { M3E_MOTION } from './m3e-motion'

export const snackbarVariants = cva(
  [
    'pointer-events-auto flex min-h-12 w-full items-center gap-3 sm:w-auto sm:min-w-86',
    'rounded-extra-small max-w-2xl px-4 py-3.5 text-sm shadow-lg',
  ],
  {
    variants: {
      tone: {
        default: 'bg-inverse-surface text-inverse-on-surface',
        error: 'bg-error-container text-on-error-container',
      },
    },
    defaultVariants: {
      tone: 'default',
    },
  },
)

export type SnackbarTone = NonNullable<
  VariantProps<typeof snackbarVariants>['tone']
>

export interface SnackbarEnqueueOptions {
  /** Optional title displayed above the message. */
  title?: ReactNode
  /** Primary snackbar message content. */
  message: ReactNode
  /** Optional action button text. */
  actionLabel?: string
  /** Screen-reader alternative text describing the action; defaults to `actionLabel`. */
  actionAltText?: string
  /** Callback invoked when the action button is activated. */
  onAction?: () => void
  /** Auto-dismiss duration in milliseconds. */
  duration?: number
  /** Visual tone (`'default'` inverse-surface or `'error'` error-container). */
  tone?: SnackbarTone
  /** Accessible label for an optional close button. When provided, renders a close button. */
  closeLabel?: string
}

export interface SnackbarManager {
  /** Enqueue a transient snackbar and return its unique id. */
  enqueue: (options: SnackbarEnqueueOptions) => string
  /** Alias for `enqueue`. */
  show: (options: SnackbarEnqueueOptions) => string
  /** Dismiss one snackbar by id, or all active snackbars when omitted. */
  dismiss: (id?: string) => void
}

interface QueuedSnackbar extends SnackbarEnqueueOptions {
  id: string
  open: boolean
}

const SnackbarManagerContext = createContext<SnackbarManager | null>(null)

const SnackbarToneContext = createContext<SnackbarTone>('default')

export function useSnackbar(): SnackbarManager {
  const manager = useContext(SnackbarManagerContext)

  if (!manager) {
    throw new Error('useSnackbar must be used within a SnackbarProvider')
  }

  return manager
}

export type SnackbarProviderProps = ComponentProps<
  typeof ToastPrimitive.Provider
>

/** Shows the snackbars rendered below it at the bottom of the window. */
export function SnackbarProvider({
  children,
  ...props
}: SnackbarProviderProps) {
  const [items, setItems] = useState<QueuedSnackbar[]>([])
  const nextIdRef = useRef(0)

  const enqueue = useCallback((options: SnackbarEnqueueOptions) => {
    nextIdRef.current += 1
    const id = `snackbar-${nextIdRef.current}`

    setItems((current) => [...current, { ...options, id, open: true }])

    return id
  }, [])

  const dismiss = useCallback((id?: string) => {
    setItems((current) =>
      current.map((item) =>
        id == null || item.id === id ? { ...item, open: false } : item,
      ),
    )
  }, [])

  const remove = useCallback((id: string) => {
    setItems((current) => current.filter((item) => item.id !== id))
  }, [])

  const manager = useMemo<SnackbarManager>(
    () => ({
      enqueue,
      show: enqueue,
      dismiss,
    }),
    [enqueue, dismiss],
  )

  return (
    <SnackbarManagerContext.Provider value={manager}>
      <ToastPrimitive.Provider {...props}>
        {children}

        {items.map((item) => (
          <Snackbar
            key={item.id}
            open={item.open}
            duration={item.duration}
            tone={item.tone}
            onOpenChange={(open) => {
              if (!open) {
                dismiss(item.id)
              }
            }}
            onExitComplete={() => remove(item.id)}
          >
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              {item.title != null && (
                <SnackbarTitle>{item.title}</SnackbarTitle>
              )}

              <SnackbarDescription>{item.message}</SnackbarDescription>
            </div>

            {item.actionLabel && (
              <SnackbarAction
                altText={item.actionAltText ?? item.actionLabel}
                onClick={() => item.onAction?.()}
              >
                {item.actionLabel}
              </SnackbarAction>
            )}

            {item.closeLabel && <SnackbarClose aria-label={item.closeLabel} />}
          </Snackbar>
        ))}

        <ToastPrimitive.Viewport
          data-slot="snackbar-viewport"
          className={cn(
            'pointer-events-none fixed inset-x-0 z-50',
            // Clears the app's floating bottom chrome when there is one.
            'bottom-[var(--app-bottom-inset,0px)]',
            'flex flex-col items-center gap-2 p-4 outline-none',
          )}
        />
      </ToastPrimitive.Provider>
    </SnackbarManagerContext.Provider>
  )
}

export type SnackbarProps = Omit<
  ComponentProps<typeof ToastPrimitive.Root>,
  'asChild' | 'forceMount'
> & {
  tone?: SnackbarTone
  /** Called once the exit animation finishes after closing. */
  onExitComplete?: () => void
}

export function Snackbar({
  open: controlledOpen,
  defaultOpen,
  onOpenChange,
  tone = 'default',
  onExitComplete,
  className,
  children,
  ...props
}: SnackbarProps) {
  const [open, setOpen] = useControllableState({
    prop: controlledOpen,
    defaultProp: defaultOpen ?? false,
    onChange: onOpenChange,
  })
  const reducedMotion = useReducedMotion()

  const transition = reducedMotion
    ? M3E_MOTION.instant
    : {
        y: M3E_MOTION.expressive.fastSpatial,
        opacity: M3E_MOTION.expressive.fastEffects,
      }

  return (
    <SnackbarToneContext.Provider value={tone}>
      <AnimatePresence
        onExitComplete={() => {
          if (!open) {
            onExitComplete?.()
          }
        }}
      >
        {open && (
          <ToastPrimitive.Root
            {...props}
            open
            onOpenChange={setOpen}
            forceMount
            asChild
          >
            <motion.li
              data-slot="snackbar"
              data-tone={tone}
              className={cn(snackbarVariants({ tone }), className)}
              initial={{ opacity: 0, y: reducedMotion ? 0 : 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: reducedMotion ? 0 : 16 }}
              transition={transition}
            >
              {children}
            </motion.li>
          </ToastPrimitive.Root>
        )}
      </AnimatePresence>
    </SnackbarToneContext.Provider>
  )
}

export type SnackbarTitleProps = ComponentProps<typeof ToastPrimitive.Title>

export function SnackbarTitle({ className, ...props }: SnackbarTitleProps) {
  return (
    <ToastPrimitive.Title
      data-slot="snackbar-title"
      className={cn('text-sm leading-5 font-medium', className)}
      {...props}
    />
  )
}

export type SnackbarDescriptionProps = ComponentProps<
  typeof ToastPrimitive.Description
>

export function SnackbarDescription({
  className,
  ...props
}: SnackbarDescriptionProps) {
  return (
    <ToastPrimitive.Description
      data-slot="snackbar-description"
      className={cn('text-sm leading-5', className)}
      {...props}
    />
  )
}

const snackbarActionVariants = cva(
  [
    'inline-flex h-8 shrink-0 cursor-pointer items-center justify-center rounded-full px-3',
    'text-sm font-medium whitespace-nowrap transition-colors motion-reduce:transition-none',
    'outline-none focus-visible:outline-2 focus-visible:outline-offset-2',
    'disabled:cursor-not-allowed disabled:opacity-38',
  ],
  {
    variants: {
      tone: {
        default: [
          'text-inverse-primary',
          'hover:bg-inverse-primary/12',
          'focus-visible:outline-inverse-primary',
        ],
        error: [
          'text-on-error-container',
          'hover:bg-on-error-container/12',
          'focus-visible:outline-on-error-container',
        ],
      },
    },
    defaultVariants: {
      tone: 'default',
    },
  },
)

export type SnackbarActionProps = ComponentProps<typeof ToastPrimitive.Action>

export function SnackbarAction({ className, ...props }: SnackbarActionProps) {
  const tone = useContext(SnackbarToneContext)

  return (
    <ToastPrimitive.Action
      data-slot="snackbar-action"
      className={cn(snackbarActionVariants({ tone }), className)}
      {...props}
    />
  )
}

const snackbarCloseVariants = cva(
  [
    'inline-grid size-8 shrink-0 cursor-pointer place-content-center rounded-full',
    'transition-colors motion-reduce:transition-none',
    'outline-none focus-visible:outline-2 focus-visible:outline-offset-2',
  ],
  {
    variants: {
      tone: {
        default: [
          'text-inverse-on-surface',
          'hover:bg-inverse-on-surface/12',
          'focus-visible:outline-inverse-primary',
        ],
        error: [
          'text-on-error-container',
          'hover:bg-on-error-container/12',
          'focus-visible:outline-on-error-container',
        ],
      },
    },
    defaultVariants: {
      tone: 'default',
    },
  },
)

export type SnackbarCloseProps = ComponentProps<typeof ToastPrimitive.Close>

export function SnackbarClose({
  className,
  children,
  ...props
}: SnackbarCloseProps) {
  const tone = useContext(SnackbarToneContext)

  return (
    <ToastPrimitive.Close
      data-slot="snackbar-close"
      className={cn(snackbarCloseVariants({ tone }), className)}
      {...props}
    >
      {children ?? <CloseRounded aria-hidden="true" className="size-4" />}
    </ToastPrimitive.Close>
  )
}
