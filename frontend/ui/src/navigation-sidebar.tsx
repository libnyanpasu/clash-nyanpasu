import MenuOpenRounded from '~icons/material-symbols/menu-open-rounded'
import { cva } from 'class-variance-authority'
import { useReducedMotion } from 'motion/react'
import {
  useEffect,
  useRef,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from 'react'
import { chains, cn } from '@nyanpasu/utils'
import { Button } from './button'
import { Ripple, useRipple } from './ripple'
import { Sidebar, useSidebar } from './slider-sidebar'

export const NAVIGATION_SIDEBAR_WIDTH = { open: 200, closed: 88 } as const

export const navigationSidebarVariants = cva(
  'bg-surface-container dark:bg-surface-container-low z-10 flex min-h-0 shrink-0 flex-col max-md:inset-y-0 max-md:left-0 md:relative',
)

export const navigationSidebarItemVariants = cva(
  'group relative flex w-full min-w-0 shrink-0 overflow-hidden rounded-large p-0 text-on-surface-variant shadow-none transition-[height,background-color] duration-300 motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary',
  {
    variants: {
      open: {
        true: [
          'h-11',
          'data-[active=true]:bg-secondary-container data-[active=true]:text-on-secondary-container',
          'data-[active=false]:bg-transparent data-[active=false]:hover:bg-on-surface/8',
        ],
        false:
          'h-18 bg-transparent hover:bg-transparent data-[active=true]:text-on-secondary-container',
      },
    },
  },
)

const navigationSidebarIconVariants = cva(
  [
    'absolute top-0 left-0 grid shrink-0 place-items-center rounded-full [&>svg]:size-6 [&>img]:size-6',
    'transition-[transform,width,height,background-color] duration-300 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none',
  ],
  {
    variants: {
      open: {
        true: '',
        false:
          'group-data-[active=true]:bg-secondary-container group-data-[active=false]:group-hover:bg-on-surface/8',
      },
    },
  },
)

/** Place inside `SidebarProvider` to render the animated navigation rail. */
export function NavigationSidebar({
  className,
  transition,
  ...props
}: Omit<ComponentProps<typeof Sidebar>, 'width'>) {
  const reducedMotion = useReducedMotion()

  return (
    <Sidebar
      className={cn(navigationSidebarVariants(), className)}
      width={NAVIGATION_SIDEBAR_WIDTH}
      transition={reducedMotion ? { type: 'tween', duration: 0 } : transition}
      data-slot="navigation-sidebar"
      {...props}
    />
  )
}

export type NavigationSidebarItemProps = Omit<
  ComponentProps<typeof Button>,
  'asChild' | 'children' | 'className' | 'disableRipple' | 'icon' | 'variant'
> & {
  active: boolean
  /** Hide the rail label for icon-only controls such as the sidebar toggle. */
  hideCollapsedLabel?: boolean
  children: ReactNode
  className?: string
  icon: ReactNode
  renderLink?: (content: ReactNode) => ReactElement
}

/**
 * Use inside `NavigationSidebar` under `SidebarProvider`; children are the
 * label. Keep routing in the caller by passing `renderLink` for a link item.
 */
export function NavigationSidebarItem({
  active,
  children,
  className,
  disabled,
  hideCollapsedLabel = false,
  icon,
  onClick,
  onPointerDown,
  renderLink,
  ...props
}: NavigationSidebarItemProps) {
  const { open } = useSidebar()
  const iconRef = useRef<HTMLSpanElement>(null)
  const ripple = useRipple({
    getHost: () => (open ? null : iconRef.current),
  })
  const { clearAll: clearRipples, onClear: handleRippleClear } = ripple

  useEffect(() => {
    clearRipples()
  }, [open, clearRipples])

  const content = (
    <>
      <span
        ref={iconRef}
        className={cn(navigationSidebarIconVariants({ open }))}
        data-slot="navigation-sidebar-icon"
        aria-hidden
        style={{
          width: open ? 24 : 56,
          height: open ? 24 : 32,
          transform: open
            ? 'translate3d(16px, 10px, 0)'
            : 'translate3d(8px, 6px, 0)',
        }}
      >
        <span className="relative z-10 grid place-items-center [&>img]:size-6 [&>svg]:size-6">
          {icon}
        </span>
        {/* Clips the ripple to the pill without cutting the icon's corners. */}
        {!open && ripple.ripples.length > 0 && (
          <span
            className="absolute inset-0 overflow-hidden rounded-[inherit]"
            data-slot="navigation-sidebar-ripple"
          >
            <Ripple ripples={ripple.ripples} onClear={handleRippleClear} />
          </span>
        )}
      </span>

      <span
        className="absolute top-0 left-0 z-10 overflow-hidden text-center text-xs leading-5 font-medium text-ellipsis whitespace-nowrap transition-[transform,width,opacity,font-size] duration-300 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none"
        data-slot="navigation-sidebar-label"
        aria-hidden={hideCollapsedLabel && !open}
        style={{
          width: open ? 116 : hideCollapsedLabel ? 0 : 72,
          opacity: hideCollapsedLabel && !open ? 0 : 1,
          fontSize: open ? 14 : 12,
          textAlign: open ? 'left' : 'center',
          transform: open
            ? 'translate3d(52px, 12px, 0)'
            : 'translate3d(0px, 44px, 0)',
        }}
      >
        {children}
      </span>

      {open && ripple.ripples.length > 0 && (
        <Ripple ripples={ripple.ripples} onClear={handleRippleClear} />
      )}
    </>
  )

  return (
    <Button
      variant="basic"
      data-active={String(active)}
      className={cn(
        navigationSidebarItemVariants({ open }),
        hideCollapsedLabel && !open && 'h-11',
        className,
      )}
      onClick={chains(onClick, ripple.onClick)}
      onPointerDown={
        disabled ? onPointerDown : chains(onPointerDown, ripple.onPointerDown)
      }
      disabled={disabled}
      data-slot="navigation-sidebar-item"
      disableRipple
      asChild={Boolean(renderLink) && !disabled}
      {...props}
    >
      {renderLink && !disabled ? renderLink(content) : content}
    </Button>
  )
}

const navigationSidebarContentVariants = cva('flex flex-col gap-2 p-2')

export function NavigationSidebarContent({
  className,
  ...props
}: ComponentProps<'div'>) {
  return (
    <div
      className={cn(navigationSidebarContentVariants(), className)}
      {...props}
    />
  )
}

const navigationSidebarToggleVariants = cva(
  'absolute bottom-2 left-2 z-20 w-[calc(100%_-_1rem)]',
)

export function NavigationSidebarToggle({
  children,
  className,
  onClick,
  ...props
}: Omit<ComponentProps<typeof Button>, 'children'> & { children: string }) {
  const { open, setOpen } = useSidebar()

  return (
    <NavigationSidebarItem
      active
      hideCollapsedLabel
      icon={<MenuOpenRounded />}
      className={cn(navigationSidebarToggleVariants(), className)}
      aria-expanded={open}
      data-slot="navigation-sidebar-toggle"
      onClick={(event) => {
        onClick?.(event)
        if (!event.defaultPrevented) setOpen(!open)
      }}
      {...props}
    >
      {children}
    </NavigationSidebarItem>
  )
}
