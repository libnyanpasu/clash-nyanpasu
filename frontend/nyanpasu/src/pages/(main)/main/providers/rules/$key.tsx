import { PageTitle } from '@/components/page-title'
import { useClashRulesProvider } from '@nyanpasu/query'
import { createFileRoute } from '@tanstack/react-router'
import { InfoCard } from './_modules/info-card'
import { ProviderRulesSection } from './_modules/provider-rules-section'
import { ReferencesCard } from './_modules/references-card'

export const Route = createFileRoute('/(main)/main/providers/rules/$key')({
  component: RouteComponent,
  staticData: { crumb: { title: ({ params }) => params.key } },
})

function RouteComponent() {
  const { key } = Route.useParams()

  const rulesProvider = useClashRulesProvider()

  const currentRule = rulesProvider.data?.[key]

  if (!currentRule) {
    return null
  }

  return (
    <>
      <PageTitle title={key} />

      <div className="flex flex-col gap-6 p-4 pt-0">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(20rem,1fr))] items-start gap-4">
          <InfoCard data={currentRule} />

          <ReferencesCard provider={key} />
        </div>

        <ProviderRulesSection provider={key} />
      </div>
    </>
  )
}
