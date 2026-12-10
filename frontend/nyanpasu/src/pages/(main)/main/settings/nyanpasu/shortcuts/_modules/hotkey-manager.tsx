import {
  Item,
  ItemContent,
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import { m } from '@/paraglide/messages'
import { usePlatform } from '@nyanpasu/platform/react'
import HotkeyField from './hotkey-field'
import { getHotkeyFunctionLabel, getHotkeySections } from './hotkey-sections'
import type { HotkeyMap } from './hotkey-utils'

export type HotkeyManagerProps = {
  functions: readonly string[]
  hotkeys: HotkeyMap
  onSave: (func: string, keys: string[]) => Promise<void>
}

export default function HotkeyManager({
  functions,
  hotkeys,
  onSave,
}: HotkeyManagerProps) {
  const platform = usePlatform()
  const browser = platform.surface === 'browser'
  const sections = getHotkeySections(functions)

  return (
    <div data-slot="hotkey-manager" className="space-y-4">
      {browser && (
        <p className="text-on-surface-variant px-4 text-sm">
          {m.error_config_hotkey_capability_unsupported()}
        </p>
      )}

      {sections.map((section) => (
        <ItemSection
          key={section.id}
          data-slot="hotkey-section"
          data-section={section.id}
        >
          {section.title && (
            <ItemSectionHeader>
              <ItemSectionTitle>{section.title()}</ItemSectionTitle>
            </ItemSectionHeader>
          )}

          <ItemGroup>
            {section.functions.map((func) => {
              const label = func.label()

              return (
                <Item
                  key={func.id}
                  data-slot="hotkey-row"
                  data-function={func.id}
                >
                  <ItemContent>
                    <ItemTitle>{label}</ItemTitle>
                  </ItemContent>

                  <ItemTrailing>
                    <HotkeyField
                      func={func.id}
                      label={label}
                      binding={hotkeys[func.id] ?? []}
                      hotkeys={hotkeys}
                      clientOs={platform.clientOs}
                      disabled={browser}
                      labelFor={getHotkeyFunctionLabel}
                      onSave={(keys) => onSave(func.id, keys)}
                    />
                  </ItemTrailing>
                </Item>
              )
            })}
          </ItemGroup>
        </ItemSection>
      ))}
    </div>
  )
}
