import { PageTitle } from '@/components/page-title'
import { createFileRoute } from '@tanstack/react-router'
import HelpLinks from './_modules/help-links'
import NyanpasuVersion from './_modules/nyanpasu-version'
import { UsageNoticeRow } from './_modules/usage-notice-row'

export const Route = createFileRoute('/(main)/main/settings/about/')({
  component: RouteComponent,
})

function RouteComponent() {
  return (
    <>
      <PageTitle />

      <div className="space-y-4 px-4 pb-4">
        <NyanpasuVersion />

        <UsageNoticeRow />

        <HelpLinks />
      </div>
    </>
  )
}
