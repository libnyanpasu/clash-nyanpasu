import { PageTitle } from '@/components/page-title'
import { useClashRulesProvider } from '@nyanpasu/query'
import { createFileRoute } from '@tanstack/react-router'
import { InfoCard } from './_modules/info-card'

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

      <div className="grid grid-cols-2 gap-4 p-4 md:grid-cols-4">
        <InfoCard data={currentRule} />
      </div>
    </>
  )
}
