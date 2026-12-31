import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { useClashProxiesProvider } from '@nyanpasu/query'
import { createFileRoute } from '@tanstack/react-router'
import { ClashReadAlert } from '../../_modules/clash-read-alert'
import { InfoCard } from './_modules/info-card'
import { ProviderNodes } from './_modules/provider-nodes'
import { SubscriptionCard } from './_modules/subscription-card'

export const Route = createFileRoute('/(main)/main/providers/proxies/$key')({
  component: RouteComponent,
  staticData: { crumb: { title: ({ params }) => params.key } },
})

function RouteComponent() {
  const { key } = Route.useParams()

  const proxiesProvider = useClashProxiesProvider()

  const currentProxy = proxiesProvider.data?.[key]

  if (proxiesProvider.isError) {
    return (
      <>
        <PageTitle title={key} />
        <div className="px-4">
          <ClashReadAlert
            message={m.providers_proxies_load_failed()}
            retry={proxiesProvider.refetch}
            pending={proxiesProvider.isFetching}
          />
        </div>
      </>
    )
  }

  if (!currentProxy) {
    return null
  }

  return (
    <>
      <PageTitle title={key} />

      <div className="flex flex-col gap-6 p-4 pt-0">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(20rem,1fr))] items-start gap-4">
          <InfoCard data={currentProxy} />

          <SubscriptionCard data={currentProxy} />
        </div>

        <ProviderNodes provider={key} />
      </div>
    </>
  )
}
