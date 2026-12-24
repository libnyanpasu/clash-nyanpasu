import OpenInBrowserRounded from '~icons/material-symbols/open-in-browser-rounded'
import OpenInNewRounded from '~icons/material-symbols/open-in-new-rounded'
import SelectWindowOutlineRounded from '~icons/material-symbols/select-window-outline-rounded'
import {
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from '@nyanpasu/ui/context-menu'
import { useSectionWindows } from '@/components/providers/section-windows-provider'
import { useSectionOpenSettings } from '@/hooks/use-section-open-settings'
import { m } from '@/paraglide/messages'
import { sectionOpenMode } from '@/utils/sections'
import type {
  NavigationSection,
  SectionOpenOverride,
} from '@nyanpasu/rpc/types'

/** The context menu of a navigation bar item: which window its page opens in. */
export function SectionMenuItems({ section }: { section: NavigationSection }) {
  const sectionWindows = useSectionWindows()
  const { settings, overrideMessages, setOverride } = useSectionOpenSettings()

  if (!sectionWindows) return null

  const { canDetach, openHere, openInWindow } = sectionWindows

  return (
    <>
      <ContextMenuItem
        disabled={!canDetach}
        onSelect={() => openInWindow(section)}
      >
        <OpenInNewRounded />
        <span>{m.section_window_open()}</span>
      </ContextMenuItem>

      {sectionOpenMode(settings, section) === 'window' && (
        <ContextMenuItem onSelect={() => openHere(section)}>
          <OpenInBrowserRounded />
          <span>{m.section_window_open_in_main()}</span>
        </ContextMenuItem>
      )}

      <ContextMenuSeparator />

      <ContextMenuSub>
        <ContextMenuSubTrigger>
          <SelectWindowOutlineRounded />
          <span>{m.section_window_default()}</span>
        </ContextMenuSubTrigger>

        <ContextMenuSubContent>
          <ContextMenuRadioGroup
            value={settings[section]}
            onValueChange={(value) =>
              setOverride(section, value as SectionOpenOverride)
            }
          >
            {Object.entries(overrideMessages).map(([value, label]) => (
              <ContextMenuRadioItem key={value} value={value}>
                {label}
              </ContextMenuRadioItem>
            ))}
          </ContextMenuRadioGroup>
        </ContextMenuSubContent>
      </ContextMenuSub>
    </>
  )
}
