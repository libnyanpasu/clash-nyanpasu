import { m } from '@/paraglide/messages'
import { DEFAULT_SECTION_OPEN_SETTINGS } from '@/utils/sections'
import { useSetting } from '@nyanpasu/query'
import type {
  NavigationSection,
  SectionOpenBehavior,
  SectionOpenOverride,
} from '@nyanpasu/rpc/types'

/** Where the navigation bar pages open, with the labels of each choice. */
export function useSectionOpenSettings() {
  const { value, upsert } = useSetting('section_open')

  const settings = { ...DEFAULT_SECTION_OPEN_SETTINGS, ...value }

  const behaviorMessages = {
    main: m.section_open_main(),
    last: m.section_open_last(),
  } satisfies Record<SectionOpenBehavior, string>

  const overrideMessages = {
    inherit: m.section_open_inherit({
      behavior: behaviorMessages[settings.global],
    }),
    main: behaviorMessages.main,
    window: m.section_open_window(),
    last: behaviorMessages.last,
  } satisfies Record<SectionOpenOverride, string>

  return {
    settings,
    behaviorMessages,
    overrideMessages,
    setGlobal: (global: SectionOpenBehavior) => upsert({ global }),
    setOverride: (section: NavigationSection, choice: SectionOpenOverride) =>
      upsert({ [section]: choice }),
  }
}
