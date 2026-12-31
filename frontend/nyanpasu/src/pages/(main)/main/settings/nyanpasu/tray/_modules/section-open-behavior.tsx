import {
  Item,
  ItemContent,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nyanpasu/ui/select'
import { useSectionOpenSettings } from '@/hooks/use-section-open-settings'
import { m } from '@/paraglide/messages'
import { NAVIGATION_SECTIONS, SECTION_LABELS } from '@/utils/sections'
import { SettingsLinkRow } from '../../../_modules/settings-link-row'

function SectionOpenRow<V extends string>({
  slot,
  label,
  value,
  messages,
  onChange,
}: {
  slot: string
  label: string
  value: V
  messages: Record<V, string>
  onChange: (value: V) => void
}) {
  return (
    <Item data-slot={slot}>
      <ItemContent>
        <ItemTitle>{label}</ItemTitle>
      </ItemContent>

      <ItemTrailing>
        <Select
          variant="chip"
          value={value}
          onValueChange={(next) => onChange(next as V)}
        >
          <SelectTrigger aria-label={label}>
            <SelectValue />
          </SelectTrigger>

          <SelectContent>
            {Object.entries<string>(messages).map(([key, message]) => (
              <SelectItem key={key} value={key}>
                {message}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </ItemTrailing>
    </Item>
  )
}

/** The window the navigation bar pages open in unless set otherwise. */
export function SectionOpenDefaultRow() {
  const { settings, behaviorMessages, setGlobal } = useSectionOpenSettings()

  return (
    <SectionOpenRow
      slot="section-open-behavior-global"
      label={m.section_open_global()}
      value={settings.global}
      messages={behaviorMessages}
      onChange={setGlobal}
    />
  )
}

/** The entry to the per-page rows, saying how many pages differ. */
export function SectionOpenPagesEntry() {
  const { settings } = useSectionOpenSettings()

  const count = NAVIGATION_SECTIONS.filter(
    (section) => !['inherit', settings.global].includes(settings[section]),
  ).length

  return (
    <SettingsLinkRow
      to="/main/settings/nyanpasu/tray/section-open"
      title={m.section_open_pages()}
      description={
        count
          ? m.section_open_pages_differ({ count })
          : m.section_open_pages_default()
      }
      data-slot="section-open-pages-entry"
    />
  )
}

/** Which window each navigation bar page opens in. */
export default function SectionOpenBehaviorItems() {
  const { settings, overrideMessages, setOverride } = useSectionOpenSettings()

  return (
    <>
      {NAVIGATION_SECTIONS.map((section) => (
        <SectionOpenRow
          key={section}
          slot={`section-open-behavior-${section}`}
          label={SECTION_LABELS[section]()}
          value={settings[section]}
          messages={overrideMessages}
          onChange={(choice) => setOverride(section, choice)}
        />
      ))}
    </>
  )
}
