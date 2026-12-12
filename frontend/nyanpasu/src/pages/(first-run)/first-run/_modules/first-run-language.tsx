import LanguageRounded from '~icons/material-symbols/language-rounded'
import { useState } from 'react'
import { Button } from '@nyanpasu/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@nyanpasu/ui/dropdown-menu'
import { useLanguage } from '@/components/providers/language-provider'
import { m } from '@/paraglide/messages'
import { Locale, locales } from '@/paraglide/runtime'

export function FirstRunLanguage() {
  const { language, setLanguage } = useLanguage()
  const [failed, setFailed] = useState(false)

  async function selectLanguage(value: Locale) {
    setFailed(false)
    try {
      await setLanguage(value)
    } catch (error) {
      console.error('[first-run] failed to save the language', error)
      setFailed(true)
    }
  }

  return (
    <>
      <DropdownMenu align="end">
        <DropdownMenuTrigger asChild>
          <Button
            data-slot="first-run-language"
            variant="stroked"
            size="sm"
            className="min-h-11"
            aria-label={m.settings_user_interface_language_label()}
          >
            <LanguageRounded className="size-5" aria-hidden="true" />
            {language
              ? m.language(language, { locale: language })
              : m.settings_user_interface_language_label()}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuRadioGroup
            value={language}
            onValueChange={(value) => selectLanguage(value as Locale)}
          >
            {Object.entries(locales).map(([key, locale]) => (
              <DropdownMenuRadioItem key={key} value={locale}>
                {m.language(key, { locale })}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {failed && (
        <p role="alert" className="text-error basis-full text-sm">
          {m.first_run_language_save_failed()}
        </p>
      )}
    </>
  )
}
