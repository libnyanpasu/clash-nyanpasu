import { ComponentProps, createContext, useContext } from 'react'
import { useIsCompact } from '@nyanpasu/hooks'
import { cn } from '@nyanpasu/utils'
import { AppContentScrollArea } from './scroll-area'

const SidebarContext = createContext<{
  isHiddenSide: boolean
} | null>(null)

export const useSidebarContext = () => {
  const context = useContext(SidebarContext)

  if (!context) {
    throw new Error(
      'useSidebarContext must be used within a SidebarContext.Provider',
    )
  }

  return context
}

export function Sidebar({ className, ...props }: ComponentProps<'div'>) {
  const isCompact = useIsCompact()

  return (
    <SidebarContext.Provider
      value={{
        isHiddenSide: isCompact,
      }}
    >
      <div
        className={cn('flex min-h-0', className)}
        data-slot="sidebar-container"
        {...props}
      />
    </SidebarContext.Provider>
  )
}

export function SidebarContent({
  className,
  ...props
}: ComponentProps<typeof AppContentScrollArea>) {
  const { isHiddenSide } = useSidebarContext()

  if (isHiddenSide) {
    return null
  }

  return (
    <AppContentScrollArea
      className={cn(
        'z-50 max-w-96 min-w-64',
        // Below 900px the pane takes a share of the window and the content the
        // rest, whatever minimum the caller sets for wide windows.
        'max-md:w-[clamp(232px,36%,288px)] max-md:max-w-none max-md:min-w-0 max-md:flex-none',
        className,
      )}
      data-slot="sidebar-scroll-area"
      {...props}
    />
  )
}
