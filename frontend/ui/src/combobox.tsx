import ArrowDropDown from '~icons/material-symbols/arrow-drop-down-rounded'
import CheckRounded from '~icons/material-symbols/check-rounded'
import CloseRounded from '~icons/material-symbols/close-rounded'
import SearchRounded from '~icons/material-symbols/search-rounded'
import { Slot } from 'radix-ui'
import {
  Children,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { cn } from '@nyanpasu/utils'
import { useControllableState } from '@radix-ui/react-use-controllable-state'
import { type FloatingSurfaceVariant } from './glass-surface'
import {
  menuItemVariants,
  menuLabelVariants,
  type MenuDensity,
} from './menu-surface'
import { Popover, PopoverContent, PopoverTrigger } from './popover'
import {
  selectLineVariants,
  selectTriggerVariants,
  selectValuePlaceholderFieldsetVariants,
  selectValuePlaceholderLegendVariants,
  selectValuePlaceholderVariants,
  selectValueVariants,
} from './select'

export type ComboboxVariant = 'outlined' | 'filled'

export type ComboboxFilterFn = (
  itemText: string,
  search: string,
  itemValue: string,
) => boolean

const defaultComboboxFilter: ComboboxFilterFn = (
  itemText,
  search,
  itemValue,
) => {
  const query = search.trim().toLowerCase()
  if (!query) return true

  return (
    itemText.toLowerCase().includes(query) ||
    itemValue.toLowerCase().includes(query)
  )
}

function extractNodeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node)
  }

  if (Array.isArray(node)) {
    return node.map(extractNodeText).join(' ')
  }

  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractNodeText(node.props.children)
  }

  return ''
}

function collectComboboxLabels(
  nodes: ReactNode,
  labels: Map<string, ReactNode>,
) {
  Children.forEach(nodes, (child) => {
    if (!isValidElement<{ value?: unknown; children?: ReactNode }>(child)) {
      return
    }

    if (child.type === ComboboxItem && typeof child.props.value === 'string') {
      labels.set(child.props.value, child.props.children)
      return
    }

    if (child.props.children !== undefined) {
      collectComboboxLabels(child.props.children, labels)
    }
  })
}

function hasComboboxPlaceholder(nodes: ReactNode): boolean {
  let found = false

  Children.forEach(nodes, (child) => {
    if (
      found ||
      !isValidElement<{ placeholder?: ReactNode; children?: ReactNode }>(child)
    ) {
      return
    }

    if (child.type === ComboboxValue && Boolean(child.props.placeholder)) {
      found = true
      return
    }

    if (child.props.children !== undefined) {
      found = hasComboboxPlaceholder(child.props.children)
    }
  })

  return found
}

function mapsEqual(a: Map<string, ReactNode>, b: Map<string, ReactNode>) {
  if (a.size !== b.size) return false
  for (const [key, value] of a) {
    if (!b.has(key) || b.get(key) !== value) return false
  }
  return true
}

interface ComboboxContextValue {
  open: boolean
  setOpen: (open: boolean) => void
  multiple: boolean
  selectedValues: string[]
  selectValue: (value: string) => void
  search: string
  setSearch: (search: string) => void
  filter: ComboboxFilterFn
  variant: ComboboxVariant
  surface: FloatingSurfaceVariant
  density: MenuDensity
  disabled: boolean
  listboxId: string
  highlightedValue: string | null
  setHighlightedValue: (value: string | null) => void
  highlightedItemId: string | undefined
  getItemId: (value: string) => string
  listRef: RefObject<HTMLDivElement | null>
  inputRef: RefObject<HTMLInputElement | null>
  visibleCount: number
  setVisibleCount: (count: number) => void
  itemLabels: Map<string, ReactNode>
  registerLabels: (next: Map<string, ReactNode>) => void
  handleListKeyDown: (event: KeyboardEvent<HTMLElement>) => void
}

const ComboboxContext = createContext<ComboboxContextValue | null>(null)

function useComboboxContext() {
  const context = useContext(ComboboxContext)

  if (!context) {
    throw new Error('Combobox compound components must be used inside Combobox')
  }

  return context
}

export type ComboboxProps = (
  | {
      multiple?: false
      value?: string
      defaultValue?: string
      onValueChange?: (value: string) => void
    }
  | {
      multiple: true
      value?: string[]
      defaultValue?: string[]
      onValueChange?: (value: string[]) => void
    }
) & {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  search?: string
  defaultSearch?: string
  onSearchChange?: (search: string) => void
  filter?: ComboboxFilterFn
  variant?: ComboboxVariant
  surface?: FloatingSurfaceVariant
  density?: MenuDensity
  disabled?: boolean
  children: ReactNode
}

export function Combobox(props: ComboboxProps) {
  const {
    multiple = false,
    open: controlledOpen,
    defaultOpen,
    onOpenChange,
    search: controlledSearch,
    defaultSearch,
    onSearchChange,
    filter = defaultComboboxFilter,
    variant = 'outlined',
    surface = 'solid',
    density = 'comfortable',
    disabled = false,
    children,
  } = props

  const baseId = useId()
  const listboxId = `${baseId}-listbox`
  const listRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const [open, setOpenState] = useControllableState({
    prop: controlledOpen,
    defaultProp: defaultOpen ?? false,
    onChange: onOpenChange,
  })

  const [search, setSearch] = useControllableState({
    prop: controlledSearch,
    defaultProp: defaultSearch ?? '',
    onChange: onSearchChange,
  })

  const [singleValue, setSingleValue] = useControllableState<string>({
    prop: !props.multiple ? props.value : undefined,
    defaultProp: !props.multiple ? (props.defaultValue ?? '') : '',
    onChange: !props.multiple ? props.onValueChange : undefined,
  })

  const [multiValue, setMultiValue] = useControllableState<string[]>({
    prop: props.multiple ? props.value : undefined,
    defaultProp: props.multiple ? (props.defaultValue ?? []) : [],
    onChange: props.multiple ? props.onValueChange : undefined,
  })

  const selectedValues = useMemo(
    () => (multiple ? multiValue : singleValue ? [singleValue] : []),
    [multiple, multiValue, singleValue],
  )

  const [highlightedValue, setHighlightedValue] = useState<string | null>(null)
  const [visibleCount, setVisibleCount] = useState(0)
  const [itemLabels, setItemLabels] = useState<Map<string, ReactNode>>(
    () => new Map(),
  )

  const registerLabels = useCallback((next: Map<string, ReactNode>) => {
    setItemLabels((current) => (mapsEqual(current, next) ? current : next))
  }, [])

  const setOpen = useCallback(
    (nextOpen: boolean) => {
      if (disabled && nextOpen) return
      setOpenState(nextOpen)
      if (!nextOpen) {
        if (controlledSearch === undefined) {
          setSearch('')
        }
        setHighlightedValue(null)
      }
    },
    [controlledSearch, disabled, setOpenState, setSearch],
  )

  const selectValue = useCallback(
    (itemValue: string) => {
      if (multiple) {
        const next = multiValue.includes(itemValue)
          ? multiValue.filter((entry) => entry !== itemValue)
          : [...multiValue, itemValue]
        setMultiValue(next)
      } else {
        setSingleValue(itemValue)
        setOpen(false)
      }
    },
    [multiValue, multiple, setMultiValue, setOpen, setSingleValue],
  )

  const getItemId = useCallback(
    (value: string) => `${baseId}-option-${encodeURIComponent(value)}`,
    [baseId],
  )

  const getEnabledItems = useCallback(() => {
    const listEl = listRef.current
    if (!listEl) return []

    return Array.from(
      listEl.querySelectorAll<HTMLElement>(
        '[data-slot="combobox-item"]:not([data-disabled])',
      ),
    )
  }, [])

  const handleListKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) {
        return
      }

      if (event.key === 'Escape') {
        event.preventDefault()
        setOpen(false)
        return
      }

      const items = getEnabledItems()
      if (items.length === 0) return

      const fromEditable =
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        (event.target instanceof HTMLElement && event.target.isContentEditable)

      const allowEnterSelection =
        event.target === inputRef.current ||
        (event.target instanceof Node &&
          listRef.current?.contains(event.target))

      const currentIndex = items.findIndex(
        (el) => el.dataset.value === highlightedValue,
      )

      if (event.key === 'ArrowDown') {
        event.preventDefault()
        const nextIndex =
          currentIndex < 0 ? 0 : (currentIndex + 1) % items.length
        const nextEl = items[nextIndex]
        if (nextEl?.dataset.value !== undefined) {
          setHighlightedValue(nextEl.dataset.value)
          nextEl.scrollIntoView({ block: 'nearest' })
        }
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        const nextIndex =
          currentIndex <= 0 ? items.length - 1 : currentIndex - 1
        const nextEl = items[nextIndex]
        if (nextEl?.dataset.value !== undefined) {
          setHighlightedValue(nextEl.dataset.value)
          nextEl.scrollIntoView({ block: 'nearest' })
        }
      } else if (event.key === 'Home' && !fromEditable) {
        event.preventDefault()
        const nextEl = items[0]
        if (nextEl?.dataset.value !== undefined) {
          setHighlightedValue(nextEl.dataset.value)
          nextEl.scrollIntoView({ block: 'nearest' })
        }
      } else if (event.key === 'End' && !fromEditable) {
        event.preventDefault()
        const nextEl = items[items.length - 1]
        if (nextEl?.dataset.value !== undefined) {
          setHighlightedValue(nextEl.dataset.value)
          nextEl.scrollIntoView({ block: 'nearest' })
        }
      } else if (event.key === 'Enter' && allowEnterSelection) {
        if (currentIndex >= 0) {
          event.preventDefault()
          const targetEl = items[currentIndex]
          targetEl?.click()
        }
      }
    },
    [getEnabledItems, highlightedValue, setOpen],
  )

  const highlightedItemId =
    highlightedValue != null ? getItemId(highlightedValue) : undefined

  const contextValue = useMemo<ComboboxContextValue>(
    () => ({
      open,
      setOpen,
      multiple,
      selectedValues,
      selectValue,
      search,
      setSearch,
      filter,
      variant,
      surface,
      density,
      disabled,
      listboxId,
      highlightedValue,
      setHighlightedValue,
      highlightedItemId,
      getItemId,
      listRef,
      inputRef,
      visibleCount,
      setVisibleCount,
      itemLabels,
      registerLabels,
      handleListKeyDown,
    }),
    [
      open,
      setOpen,
      multiple,
      selectedValues,
      selectValue,
      search,
      setSearch,
      filter,
      variant,
      surface,
      density,
      disabled,
      listboxId,
      highlightedValue,
      highlightedItemId,
      getItemId,
      visibleCount,
      itemLabels,
      registerLabels,
      handleListKeyDown,
    ],
  )

  return (
    <ComboboxContext.Provider value={contextValue}>
      <Popover open={open} onOpenChange={setOpen}>
        {children}
      </Popover>
    </ComboboxContext.Provider>
  )
}

export interface ComboboxTriggerProps extends ComponentProps<'button'> {
  asChild?: boolean
}

export function ComboboxTrigger({
  className,
  children,
  asChild = false,
  disabled: disabledProp,
  onKeyDown,
  type = 'button',
  ...props
}: ComboboxTriggerProps) {
  const {
    open,
    setOpen,
    variant,
    disabled: rootDisabled,
    listboxId,
  } = useComboboxContext()
  const isDisabled = disabledProp ?? rootDisabled
  const havePlaceholder = hasComboboxPlaceholder(children)

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    onKeyDown?.(event)
    if (event.defaultPrevented || isDisabled) return

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setOpen(true)
    }
  }

  if (asChild) {
    return (
      <PopoverTrigger asChild disabled={isDisabled}>
        <Slot.Root
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-haspopup="listbox"
          aria-disabled={isDisabled || undefined}
          data-slot="combobox-trigger"
          data-state={open ? 'open' : 'closed'}
          data-disabled={isDisabled ? '' : undefined}
          className={className}
          onKeyDown={handleKeyDown}
          {...props}
        >
          {children}
        </Slot.Root>
      </PopoverTrigger>
    )
  }

  return (
    <PopoverTrigger asChild>
      <button
        type={type}
        role="combobox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-haspopup="listbox"
        disabled={isDisabled}
        data-slot="combobox-trigger"
        data-state={open ? 'open' : 'closed'}
        className={cn(
          selectTriggerVariants({ variant, havePlaceholder }),
          'disabled:pointer-events-none disabled:opacity-38',
          className,
        )}
        onKeyDown={handleKeyDown}
        {...props}
      >
        {children}

        <div className={selectLineVariants({ variant })} />

        <span
          aria-hidden="true"
          data-slot="combobox-icon"
          className="ms-auto size-5 shrink-0 transition-transform duration-200 group-data-[state=open]:rotate-180 motion-reduce:transition-none"
        >
          <ArrowDropDown className="size-5" />
        </span>
      </button>
    </PopoverTrigger>
  )
}

export interface ComboboxValueProps extends ComponentProps<'div'> {
  placeholder?: string
  /** Custom formatter for multi-select or single-select display. */
  renderValue?: (selectedValues: string[], labels: ReactNode[]) => ReactNode
}

export function ComboboxValue({
  className,
  placeholder,
  renderValue,
  children,
  ...props
}: ComboboxValueProps) {
  const { open, variant, selectedValues, itemLabels, multiple } =
    useComboboxContext()

  const haveValue = selectedValues.length > 0
  const havePlaceholder = Boolean(placeholder)
  const floated = Boolean(haveValue || open)

  const resolvedLabels = selectedValues.map(
    (entry) => itemLabels.get(entry) ?? entry,
  )

  let displayContent: ReactNode = children
  if (displayContent === undefined && haveValue) {
    if (renderValue) {
      displayContent = renderValue(selectedValues, resolvedLabels)
    } else if (multiple) {
      displayContent = (
        <span className="truncate">
          {resolvedLabels.map((label, index) => (
            <span key={selectedValues[index]}>
              {index > 0 ? ', ' : null}
              {label}
            </span>
          ))}
        </span>
      )
    } else {
      displayContent = resolvedLabels[0]
    }
  }

  return (
    <>
      <div
        data-slot="combobox-value"
        className={cn(
          selectValueVariants({ variant, haveValue, havePlaceholder }),
          'min-w-0 truncate',
          className,
        )}
        {...props}
      >
        {displayContent}
      </div>

      {variant === 'outlined' && (
        <>
          <fieldset
            aria-hidden="true"
            className={selectValuePlaceholderFieldsetVariants({
              variant,
              layer: 'base',
              havePlaceholder,
            })}
          >
            {placeholder && (
              <legend
                className={selectValuePlaceholderLegendVariants({
                  variant,
                  layer: 'base',
                  haveValue: floated,
                })}
              >
                {placeholder}
              </legend>
            )}
          </fieldset>

          <fieldset
            aria-hidden="true"
            className={selectValuePlaceholderFieldsetVariants({
              variant,
              layer: 'focus',
              havePlaceholder,
            })}
          >
            {placeholder && (
              <legend
                className={selectValuePlaceholderLegendVariants({
                  variant,
                  layer: 'focus',
                  haveValue: floated,
                })}
              >
                {placeholder}
              </legend>
            )}
          </fieldset>
        </>
      )}

      {placeholder && (
        <div
          className={cn(
            selectValuePlaceholderVariants({
              variant,
              focus: floated,
            }),
          )}
        >
          {placeholder}
        </div>
      )}
    </>
  )
}

export interface ComboboxContentProps extends Omit<
  ComponentProps<typeof PopoverContent>,
  'shape'
> {
  surface?: FloatingSurfaceVariant
}

export function ComboboxContent({
  className,
  children,
  surface: surfaceProp,
  sideOffset = 4,
  align = 'start',
  collisionPadding = 8,
  onOpenAutoFocus,
  onKeyDown,
  style,
  ...props
}: ComboboxContentProps) {
  const {
    surface: contextSurface,
    registerLabels,
    inputRef,
    handleListKeyDown,
  } = useComboboxContext()
  const surface = surfaceProp ?? contextSurface

  useLayoutEffect(() => {
    const labels = new Map<string, ReactNode>()
    collectComboboxLabels(children, labels)
    registerLabels(labels)
  }, [children, registerLabels])

  return (
    <PopoverContent
      {...props}
      surface={surface}
      shape="medium"
      sideOffset={sideOffset}
      align={align}
      collisionPadding={collisionPadding}
      className={cn('w-auto min-w-56 p-1.5', className)}
      style={{
        width: 'var(--radix-popover-trigger-width)',
        ...style,
      }}
      onOpenAutoFocus={(event) => {
        onOpenAutoFocus?.(event)
        if (!event.defaultPrevented && inputRef.current) {
          event.preventDefault()
          inputRef.current.focus()
        }
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event)
        if (!event.defaultPrevented) {
          handleListKeyDown(event)
        }
      }}
    >
      <div
        data-slot="combobox-content"
        className="flex min-h-0 flex-1 flex-col"
      >
        {children}
      </div>
    </PopoverContent>
  )
}

export interface ComboboxInputProps extends Omit<
  ComponentProps<'input'>,
  'value' | 'onChange' | 'type'
> {
  /** Accessible label for the clear-search button when the input has text. */
  clearLabel?: string
}

export function ComboboxInput({
  className,
  placeholder = 'Search...',
  clearLabel = 'Clear search',
  onKeyDown,
  ...props
}: ComboboxInputProps) {
  const {
    search,
    setSearch,
    inputRef,
    listboxId,
    highlightedItemId,
    handleListKeyDown,
  } = useComboboxContext()

  return (
    <div
      data-slot="combobox-input-wrapper"
      className={cn(
        'mb-1.5 flex h-10 items-center gap-2 rounded-full px-3',
        'bg-surface-container-highest text-on-surface',
        'focus-within:outline-primary focus-within:outline-2',
      )}
    >
      <SearchRounded
        aria-hidden="true"
        className="text-on-surface-variant size-4.5 shrink-0"
      />

      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-autocomplete="list"
        aria-controls={listboxId}
        aria-activedescendant={highlightedItemId}
        data-slot="combobox-input"
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        value={search}
        placeholder={placeholder}
        className={cn(
          'h-full min-w-0 flex-1 bg-transparent text-sm outline-none',
          'placeholder:text-on-surface-variant',
          className,
        )}
        onChange={(event) => setSearch(event.target.value)}
        onKeyDown={(event) => {
          onKeyDown?.(event)
          if (!event.defaultPrevented) {
            handleListKeyDown(event)
          }
        }}
        {...props}
      />

      {search && (
        <button
          type="button"
          data-slot="combobox-input-clear"
          aria-label={clearLabel}
          className={cn(
            'grid size-6 shrink-0 cursor-pointer place-items-center rounded-full',
            'text-on-surface-variant hover:bg-on-surface/8',
            'focus-visible:outline-primary outline-none focus-visible:outline-2',
          )}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.stopPropagation()
            }
          }}
          onClick={() => {
            setSearch('')
            inputRef.current?.focus()
          }}
        >
          <CloseRounded aria-hidden="true" className="size-4" />
        </button>
      )}
    </div>
  )
}

export function ComboboxList({
  className,
  children,
  ...props
}: ComponentProps<'div'>) {
  const {
    listboxId,
    multiple,
    listRef,
    search,
    selectedValues,
    highlightedValue,
    setHighlightedValue,
    setVisibleCount,
  } = useComboboxContext()

  useLayoutEffect(() => {
    const listEl = listRef.current
    if (!listEl) return

    const allVisible = Array.from(
      listEl.querySelectorAll<HTMLElement>('[data-slot="combobox-item"]'),
    )
    setVisibleCount(allVisible.length)

    const enabled = allVisible.filter((el) => !el.hasAttribute('data-disabled'))
    if (enabled.length === 0) {
      setHighlightedValue(null)
      return
    }

    const stillVisible =
      highlightedValue != null &&
      enabled.some((el) => el.dataset.value === highlightedValue)

    if (!stillVisible) {
      const firstSelected = !search
        ? enabled.find(
            (el) =>
              el.dataset.value !== undefined &&
              selectedValues.includes(el.dataset.value),
          )
        : undefined
      setHighlightedValue(
        firstSelected?.dataset.value ?? enabled[0]?.dataset.value ?? null,
      )
    }
  }, [
    children,
    highlightedValue,
    listRef,
    search,
    selectedValues,
    setHighlightedValue,
    setVisibleCount,
  ])

  return (
    <div
      ref={listRef}
      id={listboxId}
      role="listbox"
      aria-multiselectable={multiple || undefined}
      data-slot="combobox-list"
      className={cn(
        'flex max-h-64 flex-col gap-0.5 overflow-y-auto overscroll-contain',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  )
}

export function ComboboxEmpty({
  className,
  children = 'No results found.',
  ...props
}: ComponentProps<'div'>) {
  const { visibleCount } = useComboboxContext()

  if (visibleCount > 0) {
    return null
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-slot="combobox-empty"
      className={cn(
        'text-on-surface-variant px-3 py-6 text-center text-sm',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  )
}

export interface ComboboxGroupProps extends ComponentProps<'div'> {
  heading?: ReactNode
}

export function ComboboxGroup({
  heading,
  className,
  children,
  ...props
}: ComboboxGroupProps) {
  const { density } = useComboboxContext()
  const headingId = useId()

  return (
    <div
      role="group"
      aria-labelledby={heading ? headingId : undefined}
      data-slot="combobox-group"
      className={cn(
        'hidden flex-col gap-0.5 has-[[data-slot=combobox-item]]:flex',
        className,
      )}
      {...props}
    >
      {heading != null && (
        <div
          id={headingId}
          data-slot="combobox-group-heading"
          className={cn(
            menuLabelVariants({ variant: 'default', density }),
            'text-primary',
          )}
        >
          {heading}
        </div>
      )}

      {children}
    </div>
  )
}

export interface ComboboxItemProps extends Omit<
  ComponentProps<'div'>,
  'onSelect'
> {
  value: string
  /** Optional explicit searchable text override (defaults to children text). */
  textValue?: string
  /** Extra keywords matched by the default search filter. */
  keywords?: string[]
  disabled?: boolean
  onSelect?: (value: string) => void
}

export function ComboboxItem({
  value,
  textValue,
  keywords,
  disabled = false,
  onSelect,
  className,
  children,
  onClick,
  onPointerMove,
  ...props
}: ComboboxItemProps) {
  const {
    search,
    filter,
    density,
    selectedValues,
    selectValue,
    highlightedValue,
    setHighlightedValue,
    getItemId,
  } = useComboboxContext()

  const searchableText = useMemo(() => {
    const base = textValue ?? extractNodeText(children)
    return keywords?.length ? `${base} ${keywords.join(' ')}` : base
  }, [children, keywords, textValue])

  const isVisible = filter(searchableText, search, value)

  useEffect(() => {
    if (!isVisible && highlightedValue === value) {
      setHighlightedValue(null)
    }
  }, [highlightedValue, isVisible, setHighlightedValue, value])

  if (!isVisible) {
    return null
  }

  const isSelected = selectedValues.includes(value)
  const isHighlighted = highlightedValue === value

  return (
    <div
      id={getItemId(value)}
      role="option"
      aria-selected={isSelected}
      aria-disabled={disabled || undefined}
      data-slot="combobox-item"
      data-value={value}
      data-state={isSelected ? 'checked' : 'unchecked'}
      data-highlighted={isHighlighted ? '' : undefined}
      data-disabled={disabled ? '' : undefined}
      className={cn(
        menuItemVariants({
          variant: 'default',
          density,
          checkedHighlight: true,
        }),
        'rounded-small data-[state=checked]:font-medium',
        className,
      )}
      onPointerMove={(event) => {
        onPointerMove?.(event)
        if (!disabled && highlightedValue !== value) {
          setHighlightedValue(value)
        }
      }}
      onClick={(event) => {
        onClick?.(event)
        if (event.defaultPrevented || disabled) return
        selectValue(value)
        onSelect?.(value)
      }}
      {...props}
    >
      {isSelected && (
        <span
          data-slot="combobox-item-indicator"
          className="text-on-primary-container inline-flex shrink-0"
        >
          <CheckRounded className="size-4.5" aria-hidden="true" />
        </span>
      )}

      <span className="min-w-0 truncate">{children}</span>
    </div>
  )
}
