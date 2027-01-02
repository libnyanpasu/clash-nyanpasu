import { cva, type VariantProps } from 'class-variance-authority'
import { useReducedMotion } from 'motion/react'
import { Slot } from 'radix-ui'
import {
  cloneElement,
  ComponentProps,
  createContext,
  isValidElement,
  use,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react'
import { cn } from '@nyanpasu/utils'

const containerVariants = cva('relative inline-flex items-stretch', {
  variants: {
    variant: {
      pill: ['rounded-full', 'bg-surface-container-high'],
      segment: [
        'rounded-full overflow-hidden',
        'border border-outline-variant',
        'divide-x divide-outline-variant',
        '[&>[data-slot=animated-tabs-indicator]]:border-0!',
        'bg-surface-container',
      ],
    },
    size: {
      sm: 'h-9 text-xs',
      md: 'h-11 text-sm',
      lg: 'h-13 text-base',
    },
  },
  defaultVariants: {
    variant: 'pill',
    size: 'md',
  },
})

type AnimatedTabContainer = VariantProps<typeof containerVariants>

const tabVariants = cva(
  [
    'group relative',
    'flex min-w-0 flex-1 items-center justify-center',
    'cursor-pointer select-none',
    'font-medium outline-hidden',
    'focus-visible:outline-none focus-visible:ring-2',
    'focus-visible:ring-primary focus-visible:ring-offset-2',
  ],
  {
    variants: {
      variant: {
        pill: [
          'rounded-full px-4',
          'text-on-surface-variant',
          'aria-selected:text-on-secondary-container',
          'transition-colors duration-200',
        ],
        segment: [
          'px-3',
          'text-on-surface',
          'transition-[background-color,color,filter]',
          'hover:bg-on-surface/8',
          'focus-visible:bg-on-surface/10',
          'aria-selected:text-on-secondary-container',
          'aria-selected:hover:brightness-95 dark:aria-selected:hover:brightness-105',
        ],
      },
    },
    defaultVariants: {
      variant: 'pill',
    },
  },
)

const activeIndicatorVariants = cva(
  [
    'pointer-events-none absolute top-0 left-0 z-1',
    'bg-secondary-container',
    // M3E Standard fast spatial cubic-bezier fallback runs off the main thread
    // on WebKit Core Animation without Motion `layoutId` projection thrashing.
    'duration-350 ease-[cubic-bezier(0.27,1.06,0.18,1)] motion-reduce:transition-none',
  ],
  {
    variants: {
      variant: {
        pill: 'rounded-full',
        segment: '',
      },
    },
    defaultVariants: {
      variant: 'pill',
    },
  },
)

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (!ref) return
  if (typeof ref === 'function') {
    ref(value)
  } else {
    ;(ref as { current: T | null }).current = value
  }
}

const AnimatedTabsContext = createContext<{
  activeTab: string
  layoutId: string
  onKeyDown: (event: React.KeyboardEvent, tabId?: string) => void
  onTabChange: (tabId?: string) => void
  reportActiveTab: (element: HTMLElement) => () => void
  variant: AnimatedTabContainer['variant']
} | null>(null)

function useAnimatedTabsContext() {
  const ctx = use(AnimatedTabsContext)

  if (!ctx) {
    throw new Error('AnimatedTabsItem must be used within AnimatedTabs')
  }

  return ctx
}

export function AnimatedTabsItem({
  value,
  isActive: isActiveProp,
  className,
  children,
  asChild,
  ref: forwardedRef,
  ...props
}: ComponentProps<'button'> & {
  value?: string
  isActive?: boolean
  asChild?: boolean
}) {
  const {
    activeTab,
    variant,
    layoutId,
    onTabChange,
    onKeyDown,
    reportActiveTab,
  } = useAnimatedTabsContext()

  const isActive = isActiveProp ?? activeTab === value

  const itemRef = useRef<HTMLButtonElement>(null)

  const setItemRef = useCallback(
    (element: HTMLButtonElement | null) => {
      itemRef.current = element
      assignRef(forwardedRef, element)
    },
    [forwardedRef],
  )

  useLayoutEffect(() => {
    if (isActive && itemRef.current) {
      return reportActiveTab(itemRef.current)
    }
  }, [isActive, reportActiveTab])

  const Comp = asChild ? Slot.Root : 'button'

  const { id, onClick, onKeyDown: onKeyDownProp, type, ...restProps } = props

  const tabValue = value || 'null'

  const tabId = id ?? `${layoutId}-tab-${tabValue}`

  const renderLabel = (content: ReactNode) => (
    <span
      className="relative z-3 flex items-center gap-2 whitespace-nowrap [&_svg]:shrink-0"
      data-slot="animated-tabs-item-label"
    >
      {content}
    </span>
  )

  const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    onClick?.(event)

    if (!event.defaultPrevented) {
      onTabChange(value)
    }
  }

  const handleItemKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    onKeyDownProp?.(event)

    if (!event.defaultPrevented) {
      onKeyDown(event, value)
    }
  }

  let slottableChild: ReactNode

  if (asChild) {
    if (!isValidElement(children)) {
      throw new Error(
        'AnimatedTabsItem with asChild expects a single React element child',
      )
    }

    const childContent = (children.props as { children?: ReactNode }).children

    slottableChild = cloneElement(
      children,
      undefined,
      renderLabel(childContent),
    )
  } else {
    slottableChild = renderLabel(children)
  }

  return (
    <Comp
      ref={setItemRef}
      aria-selected={isActive}
      className={cn(tabVariants({ variant }), className)}
      data-slot="animated-tabs-item"
      data-tab-id={tabValue}
      id={tabId}
      onClick={handleClick}
      onKeyDown={handleItemKeyDown}
      role="tab"
      tabIndex={isActive ? 0 : -1}
      type={asChild ? undefined : (type ?? 'button')}
      {...restProps}
    >
      {/* Hover state layer for pill — sits above the indicator */}
      {variant === 'pill' && (
        <span
          aria-hidden
          className={cn(
            'absolute inset-0 z-2 rounded-full',
            'opacity-0 transition-opacity duration-150',
            'bg-on-surface',
            'group-focus-visible:opacity-10',
          )}
          data-slot="animated-tabs-hover-layer"
        />
      )}

      <Slot.Slottable>{slottableChild}</Slot.Slottable>
    </Comp>
  )
}

export default function AnimatedTabs({
  children,
  activeTab: controlledActiveTab,
  defaultTab,
  onChange,
  variant = 'pill',
  size,
  className,
}: {
  activeTab?: string
  children: ReactNode
  className?: string
  defaultTab?: string
  onChange?: (tabId: string) => void
  variant?: AnimatedTabContainer['variant']
  size?: AnimatedTabContainer['size']
}) {
  const shouldReduceMotion = useReducedMotion()
  const reduceMotionRef = useRef(Boolean(shouldReduceMotion))

  const layoutId = useId()

  const containerRef = useRef<HTMLDivElement>(null)
  const indicatorRef = useRef<HTMLSpanElement>(null)
  const activeElRef = useRef<HTMLElement | null>(null)
  const hasPositionedRef = useRef(false)
  const resizeObserverRef = useRef<ResizeObserver | null>(null)

  const [internalActiveTab, setInternalActiveTab] = useState(defaultTab ?? '')

  const isControlled = controlledActiveTab !== undefined

  const activeTab = isControlled ? controlledActiveTab : internalActiveTab

  useLayoutEffect(() => {
    reduceMotionRef.current = Boolean(shouldReduceMotion)
  }, [shouldReduceMotion])

  const syncIndicator = useCallback((animate: boolean) => {
    const indicator = indicatorRef.current
    const activeEl = activeElRef.current
    if (!indicator) return

    if (!activeEl) {
      indicator.style.transitionProperty = 'none'
      indicator.style.opacity = '0'
      hasPositionedRef.current = false
      return
    }

    const left = activeEl.offsetLeft
    const top = activeEl.offsetTop
    const width = activeEl.offsetWidth
    const height = activeEl.offsetHeight

    if (width === 0 && height === 0) {
      return
    }

    const canAnimate =
      animate && hasPositionedRef.current && !reduceMotionRef.current
    indicator.style.transitionProperty = canAnimate
      ? 'transform, width, height'
      : 'none'
    indicator.style.opacity = '1'
    indicator.style.width = `${width}px`
    indicator.style.height = `${height}px`
    indicator.style.transform = `translate3d(${left}px, ${top}px, 0)`
    hasPositionedRef.current = true
  }, [])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const resizeObserver = new ResizeObserver(() => {
      syncIndicator(false)
    })
    resizeObserverRef.current = resizeObserver
    resizeObserver.observe(container)
    if (activeElRef.current) {
      resizeObserver.observe(activeElRef.current)
    }

    const mutationObserver = new MutationObserver(() => {
      syncIndicator(false)
    })
    mutationObserver.observe(container, { childList: true })

    return () => {
      resizeObserver.disconnect()
      resizeObserverRef.current = null
      mutationObserver.disconnect()
    }
  }, [syncIndicator])

  const reportActiveTab = useCallback(
    (element: HTMLElement) => {
      activeElRef.current = element
      resizeObserverRef.current?.observe(element)
      syncIndicator(true)

      return () => {
        resizeObserverRef.current?.unobserve(element)
        if (activeElRef.current === element) {
          activeElRef.current = null
          // Defer hiding until after sibling layout effects in the same commit
          // have reported the newly selected tab, preserving `hasPositionedRef`.
          queueMicrotask(() => {
            if (!activeElRef.current) {
              syncIndicator(false)
            }
          })
        }
      }
    },
    [syncIndicator],
  )

  const handleTabChange = useCallback(
    (tabId?: string) => {
      if (!isControlled) {
        setInternalActiveTab(tabId || 'null')
      }
      onChange?.(tabId || 'null')
    },
    [isControlled, onChange],
  )

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent, tabId?: string) => {
      if (!containerRef.current) return
      const tabElements = Array.from(
        containerRef.current.querySelectorAll<HTMLElement>('[role="tab"]'),
      )
      const currentIndex = tabElements.findIndex(
        (el) => el.dataset.tabId === (tabId || 'null'),
      )
      let newIndex = currentIndex

      if (event.key === 'ArrowRight') {
        event.preventDefault()
        newIndex = (currentIndex + 1) % tabElements.length
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        newIndex = (currentIndex - 1 + tabElements.length) % tabElements.length
      } else if (event.key === 'Home') {
        event.preventDefault()
        newIndex = 0
      } else if (event.key === 'End') {
        event.preventDefault()
        newIndex = tabElements.length - 1
      } else {
        return
      }

      const newTabEl = tabElements[newIndex]
      if (newTabEl) {
        const newTabId = newTabEl.dataset.tabId
        handleTabChange(newTabId)
        newTabEl.focus()
      }
    },
    [handleTabChange],
  )

  const contextValue = useMemo(
    () => ({
      activeTab,
      layoutId,
      onKeyDown: handleKeyDown,
      onTabChange: handleTabChange,
      reportActiveTab,
      variant,
    }),
    [
      activeTab,
      layoutId,
      handleKeyDown,
      handleTabChange,
      reportActiveTab,
      variant,
    ],
  )

  return (
    <AnimatedTabsContext.Provider value={contextValue}>
      <div
        aria-label="Tabs"
        className={cn(
          containerVariants({
            variant,
            size,
          }),
          className,
        )}
        data-slot="animated-tabs-container"
        ref={containerRef}
        role="tablist"
      >
        <span
          ref={indicatorRef}
          aria-hidden
          className={activeIndicatorVariants({ variant })}
          data-slot="animated-tabs-indicator"
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            opacity: 0,
            pointerEvents: 'none',
            contain: 'layout paint style',
            transitionDuration: '350ms',
            transitionTimingFunction: 'cubic-bezier(0.27, 1.06, 0.18, 1)',
            transitionProperty: 'none',
          }}
        />
        {children}
      </div>
    </AnimatedTabsContext.Provider>
  )
}
