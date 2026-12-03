import { cva, type VariantProps } from 'class-variance-authority'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ComponentProps,
} from 'react'
import { cn } from '@nyanpasu/utils'
import { type FloatingSurfaceVariant } from './glass-surface'
import { M3E_MOTION } from './m3e-motion'

export type AppBarVariant = 'small' | 'medium' | 'large'

export type AppBarSurface = FloatingSurfaceVariant

export const appBarVariants = cva(
  [
    'sticky top-0 z-20 grid w-full grid-cols-[auto_minmax(0,1fr)_auto]',
    'grid-rows-[minmax(4rem,auto)_auto] items-center',
    'px-4 pt-[env(safe-area-inset-top)] md:px-6',
    'text-on-surface transition-colors duration-200 motion-reduce:transition-none',
  ],
  {
    variants: {
      variant: {
        small: '',
        medium: '',
        large: '',
      },
      scrolled: {
        false: 'bg-surface border-b border-transparent',
        true: '',
      },
      surface: {
        solid: '',
        glass: '',
      },
    },
    compoundVariants: [
      {
        scrolled: true,
        surface: 'solid',
        className: 'bg-surface-container border-b border-transparent',
      },
      {
        scrolled: true,
        surface: 'glass',
        className: [
          'bg-surface-container border-outline-variant/40 border-b',
          'supports-[backdrop-filter]:bg-surface-container/76 supports-[backdrop-filter]:backdrop-blur-xl',
          'motion-reduce:backdrop-blur-none',
          '[@media(prefers-reduced-transparency:reduce)]:bg-surface-container',
          'contrast-more:bg-surface-container',
        ],
      },
    ],
    defaultVariants: {
      variant: 'small',
      scrolled: false,
      surface: 'solid',
    },
  },
)

export type AppBarVariants = VariantProps<typeof appBarVariants>

const appBarExpandedTitleVariants = cva(
  'text-on-surface col-span-3 row-start-2 min-w-0 overflow-hidden text-balance',
  {
    variants: {
      variant: {
        small: 'hidden',
        medium: 'text-2xl leading-8 font-semibold tracking-tight',
        large: 'text-3xl leading-9 font-semibold tracking-tight',
      },
    },
    defaultVariants: {
      variant: 'medium',
    },
  },
)

const AppBarContext = createContext<{
  variant: AppBarVariant
  scrolled: boolean
  surface: AppBarSurface
  hasExpandedTitle: boolean
  registerExpandedTitle: () => () => void
  reducedMotion: boolean
} | null>(null)

function useAppBarContext() {
  const context = useContext(AppBarContext)

  if (!context) {
    throw new Error('AppBar parts must be rendered inside AppBar')
  }

  return context
}

export interface AppBarProps extends ComponentProps<'header'>, AppBarVariants {
  variant?: AppBarVariant
  scrolled?: boolean
  surface?: AppBarSurface
}

/**
 * Pure, route-agnostic M3E Top App Bar supporting `small`, `medium`, and `large`
 * heights, tonal/glass scroll separation, and smooth expanded-title collapse.
 */
export function AppBar({
  variant = 'small',
  scrolled = false,
  surface = 'solid',
  className,
  children,
  ...props
}: AppBarProps) {
  const reducedMotion = Boolean(useReducedMotion())
  const [expandedCount, setExpandedCount] = useState(0)

  const registerExpandedTitle = useCallback(() => {
    setExpandedCount((count) => count + 1)
    return () => setExpandedCount((count) => Math.max(0, count - 1))
  }, [])

  const contextValue = useMemo(
    () => ({
      variant,
      scrolled,
      surface,
      hasExpandedTitle: expandedCount > 0,
      registerExpandedTitle,
      reducedMotion,
    }),
    [
      variant,
      scrolled,
      surface,
      expandedCount,
      registerExpandedTitle,
      reducedMotion,
    ],
  )

  return (
    <AppBarContext.Provider value={contextValue}>
      <header
        data-slot="app-bar"
        data-variant={variant}
        data-scrolled={String(scrolled)}
        data-surface={surface}
        className={cn(
          appBarVariants({ variant, scrolled, surface }),
          className,
        )}
        {...props}
      >
        {children}
      </header>
    </AppBarContext.Provider>
  )
}

export function AppBarLeading({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="app-bar-leading"
      className={cn(
        'col-start-1 row-start-1 me-2 flex shrink-0 items-center gap-1',
        className,
      )}
      {...props}
    />
  )
}

export function AppBarTitle({
  className,
  children,
  ...props
}: ComponentProps<'div'>) {
  const { variant, scrolled, hasExpandedTitle, reducedMotion } =
    useAppBarContext()

  const visible = variant === 'small' || scrolled || !hasExpandedTitle

  return (
    <div
      data-slot="app-bar-title"
      data-visible={String(visible)}
      aria-hidden={!visible || undefined}
      className={cn(
        'text-on-surface col-start-2 row-start-1 min-w-0 text-xl leading-7 font-medium text-balance',
        className,
      )}
      {...props}
    >
      <AnimatePresence initial={false}>
        {visible && (
          <motion.span
            key="app-bar-compact-title"
            className="block truncate"
            initial={reducedMotion ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={
              reducedMotion
                ? M3E_MOTION.instant
                : {
                    y: M3E_MOTION.expressive.fastSpatial,
                    opacity: M3E_MOTION.expressive.fastEffects,
                  }
            }
          >
            {children}
          </motion.span>
        )}
      </AnimatePresence>
    </div>
  )
}

export function AppBarActions({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="app-bar-actions"
      className={cn(
        'col-start-3 row-start-1 ms-2 flex shrink-0 items-center justify-end gap-1',
        className,
      )}
      {...props}
    />
  )
}

export function AppBarExpandedTitle({
  className,
  children,
  ...props
}: ComponentProps<'div'>) {
  const { variant, scrolled, registerExpandedTitle, reducedMotion } =
    useAppBarContext()

  useEffect(() => registerExpandedTitle(), [registerExpandedTitle])

  const expanded = variant !== 'small' && !scrolled

  if (variant === 'small') {
    return null
  }

  return (
    <AnimatePresence initial={false}>
      {expanded && (
        <motion.div
          key="app-bar-expanded-title"
          data-slot="app-bar-expanded-title"
          data-variant={variant}
          className={cn(appBarExpandedTitleVariants({ variant }), className)}
          initial={reducedMotion ? false : { opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
          transition={
            reducedMotion
              ? M3E_MOTION.instant
              : {
                  height: M3E_MOTION.expressive.defaultSpatial,
                  opacity: M3E_MOTION.expressive.defaultEffects,
                }
          }
        >
          <div
            className={cn(variant === 'large' ? 'pt-6 pb-5' : 'pt-2 pb-4')}
            {...props}
          >
            {children}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
