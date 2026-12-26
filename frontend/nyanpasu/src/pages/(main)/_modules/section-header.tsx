import type { ComponentProps } from 'react'
import { ActivityEntry } from '@/components/activity/activity-entry'
import { useHasUnsavedDraft } from '@/components/providers/unsaved-draft-provider'
import { DefaultHeader, MacOSHeader } from '@/components/window/system-titlebar'
import WindowTitle from '@/components/window/window-title'
import { m } from '@/paraglide/messages'
import { ask } from '@/utils/notification'
import { SECTION_LABELS } from '@/utils/sections'
import { useLockFn } from '@nyanpasu/hooks'
import { PlatformMacos } from '@nyanpasu/platform/react'
import type { NavigationSection } from '@nyanpasu/rpc/types'

/** The title bar of a page's own window, which has no navigation or app menu. */
export function SectionHeader({
  section,
  ...props
}: ComponentProps<'div'> & { section: NavigationSection }) {
  const hasUnsavedDraft = useHasUnsavedDraft()

  // Like the editor window, this covers the close button of the title bar.
  const confirmClose = useLockFn(
    async () =>
      !hasUnsavedDraft() ||
      (await ask(m.section_window_unsaved_message(), { kind: 'warning' })),
  )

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
          beforeClose={async () => (await confirmClose()) ?? false}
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
