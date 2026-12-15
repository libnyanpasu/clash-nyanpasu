import { useDeferredValue, useMemo } from 'react'
import { FilterChip } from '@nyanpasu/ui/chip'
import { SearchField } from '@nyanpasu/ui/search-field'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { createFileRoute } from '@tanstack/react-router'
import {
  SettingsCard,
  SettingsCardContent,
} from '../../../_modules/settings-card'
import CreditCountBadge from './_modules/credit-count-badge'
import { CREDIT_SOURCES, creditSourceLabel } from './_modules/credit-labels'
import CreditList from './_modules/credit-list'
import { useCredits } from './_modules/credits-context'
import type { CreditSource } from './_modules/use-open-source-credits'

export const Route = createFileRoute('/(main)/main/settings/about/credits/')({
  component: RouteComponent,
})

function RouteComponent() {
  const { credits, search, onSearchChange, source, onSourceChange } =
    useCredits()

  const deferredSearch = useDeferredValue(search)

  const counts = useMemo(() => {
    const result: Record<CreditSource, number> = {
      bundled: 0,
      cargo: 0,
      npm: 0,
    }

    credits.packages.forEach((pkg) => result[pkg.source]++)

    return result
  }, [credits])

  const packages = useMemo(() => {
    const term = deferredSearch.trim().toLowerCase()

    return credits.packages.filter(
      (pkg) =>
        (source === null || pkg.source === source) &&
        (!term ||
          pkg.name.toLowerCase().includes(term) ||
          pkg.license?.toLowerCase().includes(term)),
    )
  }, [credits, source, deferredSearch])

  return (
    <>
      <PageTitle />

      <div
        className="flex flex-col gap-4 px-4 pb-4"
        data-slot="credits-content"
      >
        <p className="text-on-surface-variant px-2 text-sm">
          {m.settings_about_credits_description()}
        </p>

        <div
          className="flex flex-col gap-3 sm:flex-row sm:items-center"
          data-slot="credits-toolbar"
        >
          <SearchField
            className="sm:max-w-80 sm:flex-1"
            value={search}
            onValueChange={onSearchChange}
            placeholder={m.settings_about_credits_search()}
            aria-label={m.settings_about_credits_search()}
            clearLabel={m.settings_about_credits_search_clear()}
          />

          <div className="flex flex-wrap gap-2" data-slot="credits-sources">
            {CREDIT_SOURCES.map((value) => (
              <FilterChip
                key={value}
                className="group"
                pressed={source === value}
                onPressedChange={(pressed) =>
                  onSourceChange(pressed ? value : null)
                }
                data-source={value}
              >
                {creditSourceLabel[value]()}
                <CreditCountBadge count={counts[value]} />
              </FilterChip>
            ))}
          </div>
        </div>

        {packages.length > 0 ? (
          <CreditList packages={packages} />
        ) : (
          <SettingsCard data-slot="credits-card">
            <SettingsCardContent>
              <p className="text-on-surface-variant text-center text-sm">
                {m.settings_about_credits_no_match()}
              </p>
            </SettingsCardContent>
          </SettingsCard>
        )}
      </div>
    </>
  )
}
