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
import { useLanguage } from '@/components/providers/language-provider'
import { m } from '@/paraglide/messages'
import { Locale, locales } from '@/paraglide/runtime'

export default function LanguageSelector() {
  const { language, setLanguage } = useLanguage()

  const handleLanguageChange = (value: string) => {
    setLanguage(value as Locale)
  }

  return (
    <Item data-slot="language-selector">
      <ItemContent>
        <ItemTitle>{m.settings_user_interface_language_label()}</ItemTitle>
      </ItemContent>

      <ItemTrailing>
        <Select
          variant="chip"
          value={language}
          onValueChange={handleLanguageChange}
        >
          <SelectTrigger
            aria-label={m.settings_user_interface_language_label()}
          >
            <SelectValue />
          </SelectTrigger>

          <SelectContent>
            {Object.entries(locales).map(([key, locale]) => (
              <SelectItem key={key} value={locale}>
                {m.language(key, { locale })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </ItemTrailing>
    </Item>
  )
}
