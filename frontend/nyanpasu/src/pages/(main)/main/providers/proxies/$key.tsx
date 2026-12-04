import { PageTitle } from '@/components/page-title'
import { useClashProxiesProvider } from '@nyanpasu/query'
import { createFileRoute } from '@tanstack/react-router'
import { InfoCard } from './_modules/info-card'
import { SubscriptionCard } from './_modules/subscription-card'

export const Route = createFileRoute('/(main)/main/providers/proxies/$key')({
  component: RouteComponent,
  staticData: { crumb: { title: ({ params }) => params.key } },
})

function RouteComponent() {
  const { key } = Route.useParams()

  const proxiesProvider = useClashProxiesProvider()

  const currentProxy = proxiesProvider.data?.[key]

  if (!currentProxy) {
    return null
  }

  return (
    <>
      <PageTitle title={key} />

      <div className="grid grid-cols-2 gap-4 p-4 md:grid-cols-4">
        <SubscriptionCard data={currentProxy} />

        <InfoCard data={currentProxy} />
      </div>
    </>
  )
}
