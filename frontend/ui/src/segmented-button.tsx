import Check from '~icons/material-symbols/check-rounded'
import { cva, type VariantProps } from 'class-variance-authority'
import { useReducedMotion } from 'motion/react'
import { ToggleGroup as ToggleGroupPrimitive } from 'radix-ui'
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
} from 'react'
import { chains, cn } from '@nyanpasu/utils'
import { useControllableState } from '@radix-ui/react-use-controllable-state'
import { Ripple, useRipple } from './ripple'

export const segmentedButtonVariants = cva(
  'relative inline-flex w-full items-stretch',
  {
    variants: {
      variant: {
        filled: [
          'rounded-full overflow-hidden',
          'border border-outline-variant',
          'divide-x divide-outline-variant',
          'bg-surface-container',
          'transition-opacity',
        ],
        tabs: [
          'rounded-full',
          'bg-surface-container-high',
          'transition-opacity',
        ],
        glass: [
          'h-9 w-auto shrink-0 rounded-full bg-transparent',
          'transition-opacity',
          '*:data-[slot=segmented-button-slider-pill]:rounded-full',
          '**:data-[slot=segmented-button-item-state-layer]:rounded-full',
        ],
      },
      size: {
        sm: 'h-9 text-xs',
        md: 'h-11 text-sm',
        lg: 'h-13 text-base',
      },
      disabled: {
        true: 'cursor-not-allowed opacity-50',
        false: '',
      },
    },
    defaultVariants: {
      variant: 'filled',
      size: 'md',
      disabled: false,
    },
  },
)

export type SegmentedButtonVariantsProps = VariantProps<
  typeof segmentedButtonVariants
>

export const segmentedButtonItemVariants = cva(
  [
    'group relative overflow-hidden',
    'flex min-w-0 flex-1 items-center justify-center whitespace-nowrap',
    'cursor-pointer select-none',
    'font-medium outline-hidden',
    'transition-[color,filter]',
    '[&_svg]:shrink-0',
    'data-disabled:cursor-not-allowed data-disabled:text-on-surface/40',
  ],
  {
    variants: {
      variant: {
        filled: [
          'px-3',
          'text-on-surface',
          'transition-[background-color,color,filter]',
          'hover:bg-on-surface/8',
          'focus-visible:bg-on-surface/10',
          'data-disabled:hover:bg-transparent',
          'data-[state=on]:bg-secondary-container',
          'data-[state=on]:text-on-secondary-container',
          'data-[state=on]:hover:brightness-95 dark:data-[state=on]:hover:brightness-105',
        ],
        tabs: [
          'rounded-full px-4',
          'text-on-surface-variant',
          'data-[state=on]:text-on-secondary-container',
        ],
        glass: [
          'rounded-full px-4 flex-none whitespace-nowrap',
          'text-on-surface-variant',
          'data-[state=on]:text-on-secondary-container',
        ],
      },
    },
    defaultVariants: {
      variant: 'filled',
    },
  },
)

export type SegmentedButtonItemVariantsProps = VariantProps<
  typeof segmentedButtonItemVariants
>

type SegmentedButtonVariant = NonNullable<
  SegmentedButtonVariantsProps['variant']
>

type SegmentedValue = string | undefined

type PillRect = { x: number; width: number } | null

const SegmentedButtonContext = createContext<{
  variant: SegmentedButtonVariant
  currentValue: SegmentedValue
  registerItemRef: (value: string, el: HTMLButtonElement | null) => void
} | null>(null)

const useSegmentedButtonContext = () => {
  const context = useContext(SegmentedButtonContext)

  if (context === null) {
    throw new Error(
      'SegmentedButton compound components cannot be rendered outside the SegmentedButton component',
    )
  }

  return context
}

type ToggleGroupRootProps = ComponentProps<typeof ToggleGroupPrimitive.Root>

type SegmentedButtonRootProps = Omit<
  ToggleGroupRootProps,
  'type' | 'value' | 'defaultValue' | 'onValueChange'
> & {
  value?: string
  defaultValue?: string
  onValueChange?: (value: string) => void
}

export type SegmentedButtonProps = SegmentedButtonRootProps &
  SegmentedButtonVariantsProps

export const SegmentedButton = ({
  className,
  variant,
  size,
  disabled,
  value,
  defaultValue,
  onValueChange,
  children,
  ...rest
}: SegmentedButtonProps) => {
  const reducedMotion = useReducedMotion()
  const rootRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef(new Map<string, HTMLButtonElement>())
  const rectCacheRef = useRef(new Map<string, { x: number; width: number }>())
  const [pillRect, setPillRect] = useState<PillRect>(null)
  const [canAnimatePill, setCanAnimatePill] = useState(false)

  const handleControllableChange = useCallback(
    (nextValue: SegmentedValue) => {
      if (typeof nextValue === 'string') {
        onValueChange?.(nextValue)
      }
    },
    [onValueChange],
  )

  const [currentValue, setCurrentValue] = useControllableState<SegmentedValue>({
    prop: value,
    defaultProp: defaultValue,
    onChange: handleControllableChange,
  })

  const handleValueChange = useCallback(
    (nextValue: string) => {
      setCurrentValue(nextValue)
    },
    [setCurrentValue],
  )

  const resolvedVariant: SegmentedButtonVariant = variant ?? 'filled'

  const registerItemRef = useCallback(
    (itemValue: string, el: HTMLButtonElement | null) => {
      if (el) {
        itemRefs.current.set(itemValue, el)
      } else {
        itemRefs.current.delete(itemValue)
      }
    },
    [],
  )

  const syncPillFromCache = useCallback(
    (animate: boolean) => {
      if (resolvedVariant !== 'tabs' && resolvedVariant !== 'glass') {
        setPillRect(null)
        return
      }

      if (!currentValue || Array.isArray(currentValue)) {
        setPillRect(null)
        return
      }

      const cached = rectCacheRef.current.get(currentValue)
      const target = itemRefs.current.get(currentValue)
      const next =
        cached ??
        (target && target.offsetWidth > 0
          ? { x: target.offsetLeft, width: target.offsetWidth }
          : null)

      if (!next) {
        return
      }

      setCanAnimatePill(animate)
      setPillRect((current) =>
        current?.x === next.x && current.width === next.width ? current : next,
      )
    },
    [resolvedVariant, currentValue],
  )

  // Only react to post-mount selection changes here; initial layout measurement
  // runs inside the ResizeObserver callback so mount never forces reflow.
  const prevValueRef = useRef(currentValue)
  useLayoutEffect(() => {
    if (prevValueRef.current !== currentValue) {
      prevValueRef.current = currentValue
      syncPillFromCache(true)
    }
  }, [currentValue, syncPillFromCache])

  useEffect(() => {
    const root = rootRef.current
    if (!root || (resolvedVariant !== 'tabs' && resolvedVariant !== 'glass'))
      return

    const observer = new ResizeObserver(() => {
      rectCacheRef.current.clear()
      for (const [key, el] of itemRefs.current) {
        rectCacheRef.current.set(key, {
          x: el.offsetLeft,
          width: el.offsetWidth,
        })
      }
      syncPillFromCache(false)
    })
    observer.observe(root)
    itemRefs.current.forEach((el) => observer.observe(el))

    return () => observer.disconnect()
  }, [syncPillFromCache, resolvedVariant])

  const showSliderPill =
    (resolvedVariant === 'tabs' || resolvedVariant === 'glass') &&
    pillRect !== null &&
    !!currentValue

  // Kept across renders, so measuring the pill does not re-render the items.
  const context = useMemo(
    () => ({ variant: resolvedVariant, currentValue, registerItemRef }),
    [resolvedVariant, currentValue, registerItemRef],
  )

  return (
    <SegmentedButtonContext.Provider value={context}>
      <ToggleGroupPrimitive.Root
        ref={rootRef}
        type="single"
        className={cn(
          segmentedButtonVariants({
            variant,
            size,
            disabled,
          }),
          className,
        )}
        disabled={disabled ?? undefined}
        value={currentValue}
        onValueChange={handleValueChange}
        {...rest}
      >
        {showSliderPill && (
          <div
            aria-hidden
            data-slot="segmented-button-slider-pill"
            className={cn(
              'pointer-events-none absolute top-0 bottom-0 left-0',
              'bg-secondary-container rounded-full',
              'duration-350 ease-[cubic-bezier(0.27,1.06,0.18,1)] motion-reduce:transition-none',
            )}
            style={{
              width: `${pillRect.width}px`,
              transform: `translate3d(${pillRect.x}px, 0, 0)`,
              contain: 'layout paint style',
              transitionProperty:
                canAnimatePill && !reducedMotion ? 'transform, width' : 'none',
            }}
          />
        )}

        {children}
      </ToggleGroupPrimitive.Root>
    </SegmentedButtonContext.Provider>
  )
}

export interface SegmentedButtonItemProps extends ComponentProps<
  typeof ToggleGroupPrimitive.Item
> {
  /**
   * Hide the automatic check indicator shown when the item is selected.
   * Only relevant in the `filled` variant �?tabs never render the check.
   * Use this when providing a persistent leading icon via `children`.
   */
  hideIndicator?: boolean
}

export const SegmentedButtonItem = ({
  className,
  children,
  hideIndicator,
  onClick,
  onPointerDown,
  disabled,
  value,
  ...props
}: SegmentedButtonItemProps) => {
  const { variant, registerItemRef } = useSegmentedButtonContext()

  const ripple = useRipple()

  const handleClick = disabled ? undefined : chains(onClick, ripple.onClick)
  const handlePointerDown = disabled
    ? onPointerDown
    : chains(onPointerDown, ripple.onPointerDown)

  const handleClear = useCallback(
    (key: React.Key) => {
      ripple.onClear(key)
    },
    [ripple],
  )

  const setRef = useCallback(
    (el: HTMLButtonElement | null) => {
      registerItemRef(value, el)
    },
    [registerItemRef, value],
  )

  const showCheck = variant === 'filled' && !hideIndicator

  return (
    <ToggleGroupPrimitive.Item
      ref={setRef}
      className={cn(segmentedButtonItemVariants({ variant }), className)}
      disabled={disabled}
      onClick={handleClick}
      onPointerDown={handlePointerDown}
      value={value}
      {...props}
    >
      {(variant === 'tabs' || variant === 'glass') && (
        <span
          aria-hidden
          data-slot="segmented-button-item-state-layer"
          className={cn(
            'absolute inset-0 rounded-full',
            'opacity-0 transition-opacity duration-150',
            'bg-on-surface',
            'group-hover:opacity-[0.08]',
            'group-focus-visible:opacity-[0.10]',
            'group-data-disabled:group-hover:opacity-0',
          )}
        />
      )}

      <span
        data-slot="segmented-button-item-content"
        className={cn(
          'relative z-10 flex max-w-full min-w-0 items-center justify-center gap-1.5 whitespace-nowrap',
        )}
      >
        {showCheck && (
          <Check
            aria-hidden
            className={cn(
              'size-4 shrink-0',
              '-ml-5 scale-75 opacity-0',
              'transition-[opacity,margin,transform] duration-200',
              'group-data-[state=on]:ml-0',
              'group-data-[state=on]:scale-100',
              'group-data-[state=on]:opacity-100',
            )}
          />
        )}

        {typeof children === 'string' || typeof children === 'number' ? (
          <span className="truncate">{children}</span>
        ) : (
          children
        )}
      </span>

      {!disabled && ripple.ripples.length > 0 && (
        <Ripple ripples={ripple.ripples} onClear={handleClear} />
      )}
    </ToggleGroupPrimitive.Item>
  )
}
