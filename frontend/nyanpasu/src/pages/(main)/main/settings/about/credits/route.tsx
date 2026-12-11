import { useState } from 'react'
import { PageTitle } from '@/components/page-title'
import { AnimatedOutletPreset } from '@/components/router/animated-outlet'
import { m } from '@/paraglide/messages'
import { createFileRoute } from '@tanstack/react-router'
import { CreditsProvider } from './_modules/credits-context'
import CreditsStatus from './_modules/credits-status'
import {
  useOpenSourceCredits,
  type CreditSource,
} from './_modules/use-open-source-credits'

export const Route = createFileRoute('/(main)/main/settings/about/credits')({
  component: RouteComponent,
  staticData: {
    crumb: {
      title: () => m.settings_about_credits_title(),
      // Listed beside About in the settings navigation, so it returns to the
      // settings hub rather than to the route it is nested under.
      parent: () => ({ to: '/main/settings' }),
    },
  },
})

function RouteComponent() {
  const { data, error, isPending } = useOpenSourceCredits()

  const [search, setSearch] = useState('')

  const [source, setSource] = useState<CreditSource | null>(null)

  if (!data) {
    return (
      <>
        <PageTitle />

        <div className="px-4 pb-4" data-slot="credits-content">
          <CreditsStatus error={error} isPending={isPending} />
        </div>
      </>
    )
  }

  return (
    <CreditsProvider
      credits={data}
      search={search}
      onSearchChange={setSearch}
      source={source}
      onSourceChange={setSource}
    >
      <AnimatedOutletPreset className="flex flex-1 flex-col" />
    </CreditsProvider>
  )
}
