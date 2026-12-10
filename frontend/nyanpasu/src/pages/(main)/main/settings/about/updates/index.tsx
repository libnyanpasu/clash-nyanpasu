import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { createFileRoute } from '@tanstack/react-router'
import ReleaseChannelPreference from './_modules/release-channel-preference'
import UpdateChangelogSection from './_modules/update-changelog-section'
import UpdatePreferencesSection from './_modules/update-preferences-section'
import UpdateSourceSelector from './_modules/update-source-selector'
import UpdateStatusHero from './_modules/update-status-hero'

export const Route = createFileRoute('/(main)/main/settings/about/updates/')({
  component: RouteComponent,
  staticData: {
    crumb: {
      title: () => m.settings_label_updates(),
      // Listed beside About in the settings navigation, so it returns to the
      // settings hub rather than to the route it is nested under.
      parent: () => ({ to: '/main/settings' }),
    },
  },
})

function RouteComponent() {
  return (
    <>
      <PageTitle />

      <ReadOnlyScope permissions={['settings:write']}>
        <div
          className="flex flex-col gap-6 px-4 pb-4 lg:flex-row lg:items-start"
          data-slot="updates-layout"
        >
          <div
            className="flex min-w-0 flex-col gap-6 lg:flex-3"
            data-slot="updates-status-column"
          >
            <UpdateStatusHero />

            <UpdateChangelogSection />
          </div>

          <div
            className="flex min-w-0 flex-col gap-6 lg:flex-2"
            data-slot="updates-settings-column"
          >
            <ReleaseChannelPreference />

            <UpdatePreferencesSection />

            <UpdateSourceSelector />
          </div>
        </div>
      </ReadOnlyScope>
    </>
  )
}
