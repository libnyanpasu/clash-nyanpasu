import {
  Item,
  ItemContent,
  ItemDescription,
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

function SectionOpenRow<V extends string>({
  slot,
  label,
  description,
  value,
  messages,
  onChange,
}: {
  slot: string
  label: string
  description?: string
  value: V
  messages: Record<V, string>
  onChange: (value: V) => void
}) {
  return (
    <Item data-slot={slot}>
      <ItemContent>
        <ItemTitle>{label}</ItemTitle>
        {description && <ItemDescription>{description}</ItemDescription>}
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

/** Which window each navigation bar page opens in. */
export default function SectionOpenBehaviorItems() {
  const {
    settings,
    behaviorMessages,
    overrideMessages,
    setGlobal,
    setOverride,
  } = useSectionOpenSettings()

  return (
    <>
      <SectionOpenRow
        slot="section-open-behavior-global"
        label={m.section_open_global()}
        description={m.section_open_description()}
        value={settings.global}
        messages={behaviorMessages}
        onChange={setGlobal}
      />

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
