import type { ComponentProps } from 'react'
import { ActivityEntry } from '@/components/activity/activity-entry'
import { DefaultHeader, MacOSHeader } from '@/components/window/system-titlebar'
import WindowTitle from '@/components/window/window-title'
import { SECTION_LABELS } from '@/utils/sections'
import { PlatformMacos } from '@nyanpasu/platform/react'
import type { NavigationSection } from '@nyanpasu/rpc/types'
import { useSectionCloseGuard } from './use-draft-close-guard'

/** The title bar of a page's own window, which has no navigation or app menu. */
export function SectionHeader({
  section,
  ...props
}: ComponentProps<'div'> & { section: NavigationSection }) {
  const beforeClose = useSectionCloseGuard()

  const title = (
    <WindowTitle>
      <h1
        // `!` overrides unlayered normalize.css `:where(h1)` (font-size: 2em,
        // margin-block: 0.67em), which beats Tailwind's `@layer utilities`.
        className="text-on-primary-container m-0! text-base! font-bold text-nowrap"
        data-slot="section-header-title"
        data-tauri-drag-region
      >
        {SECTION_LABELS[section]()}
      </h1>
    </WindowTitle>
  )

  return (
    <PlatformMacos
      fallback={
        <DefaultHeader
          actions={<ActivityEntry />}
          beforeClose={beforeClose}
          {...props}
        >
          {title}
        </DefaultHeader>
      }
    >
      <MacOSHeader actions={<ActivityEntry />} {...props}>
        {title}
      </MacOSHeader>
    </PlatformMacos>
  )
}
