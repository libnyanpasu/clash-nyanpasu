import { useState } from 'react'
import { FloatingBoundaryProvider } from '@nyanpasu/ui/floating-boundary'
import { DefaultHeader, MacOSHeader } from '@/components/window/system-titlebar'
import WindowTitle from '@/components/window/window-title'
import { m } from '@/paraglide/messages'
import { usePlatform } from '@nyanpasu/platform/react'
import { createFileRoute, Outlet } from '@tanstack/react-router'

export const Route = createFileRoute('/(inspector)/candidate-config')({
  component: CandidateConfigLayout,
})

function CandidateConfigLayout() {
  const Header =
    usePlatform().clientOs === 'macos' ? MacOSHeader : DefaultHeader
  const [floatingBoundary, setFloatingBoundary] =
    useState<HTMLDivElement | null>(null)

  return (
    <div
      data-slot="candidate-config-window"
      className="bg-background/30 flex h-dvh min-w-0 flex-col overflow-hidden"
    >
      <Header className="shrink-0">
        <WindowTitle className="min-w-0">
          <span
            className="text-on-surface min-w-0 truncate text-base font-bold"
            data-tauri-drag-region
          >
            {m.inspect_candidate_title()}
          </span>
        </WindowTitle>
      </Header>

      <div
        ref={setFloatingBoundary}
        className="relative flex min-h-0 flex-1 flex-col"
        data-slot="app-floating-boundary"
      >
        <FloatingBoundaryProvider boundary={floatingBoundary}>
          <Outlet />
        </FloatingBoundaryProvider>
      </div>
    </div>
  )
}
