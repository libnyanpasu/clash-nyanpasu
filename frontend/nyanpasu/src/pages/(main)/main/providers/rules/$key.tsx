import RefreshRounded from '~icons/material-symbols/refresh-rounded'
import { useRef } from 'react'
import { Badge } from '@nyanpasu/ui/badge'
import { Button } from '@nyanpasu/ui/button'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { BackButton, PageTitle } from '@/components/page-title'
import PageToolbar from '@/components/page-toolbar'
import { m } from '@/paraglide/messages'
import { useContainerBreakpointValue, useLockFn } from '@nyanpasu/hooks'
import {
  useClashRulesProvider,
  type ClashRulesProviderQueryItem,
} from '@nyanpasu/query'
import { createFileRoute } from '@tanstack/react-router'
import { useRulesProviderUpdate } from '../_modules/use-rules-provider-update'
import { InfoCard } from './_modules/info-card'
import { ProviderRulesSection } from './_modules/provider-rules-section'
import { ReferencesCard } from './_modules/references-card'

export const Route = createFileRoute('/(main)/main/providers/rules/$key')({
  component: RouteComponent,
  staticData: {
    crumb: { title: ({ params }) => params.key },
    layout: 'fill',
  },
})

function RuleProviderDetail({
  provider,
  data,
}: {
  provider: string
  data: ClashRulesProviderQueryItem
}) {
  const sectionRef = useRef<HTMLElement>(null)

  const isTwoPane = useContainerBreakpointValue(
    sectionRef,
    { xs: false, sm: false, md: true },
    true,
  )

  const blockTask = useRulesProviderUpdate(data)

  const handleRefresh = useLockFn(async () => {
    await blockTask.execute()
  })

  const updateAction = (
    <Button
      variant="flat"
      onClick={handleRefresh}
      loading={blockTask.isPending}
      aria-label={m.providers_update_provider()}
      data-slot="providers-rules-update-button"
      className="max-sm:size-10 max-sm:px-0"
    >
      <RefreshRounded className="size-4" aria-hidden />
      <span className="max-sm:sr-only">{m.providers_update_provider()}</span>
    </Button>
  )

  return (
    <section
      ref={sectionRef}
      data-slot="providers-rules-detail"
      className="@container relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      {isTwoPane ? (
        <>
          <PageToolbar
            title={provider}
            start={<BackButton />}
            context={
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="neutral" size="sm">
                  {data.vehicleType}/{data.type}
                </Badge>

                {data.behavior && (
                  <Badge variant="neutral" size="sm">
                    {data.behavior}
                  </Badge>
                )}

                {data.format && (
                  <Badge variant="neutral" size="sm">
                    {data.format}
                  </Badge>
                )}
              </div>
            }
            actions={updateAction}
          />

          <div
            data-slot="providers-rules-detail-body"
            className="flex min-h-0 flex-1 overflow-hidden"
          >
            <aside
              aria-label={m.providers_info_title()}
              data-slot="providers-rules-supporting-pane"
              className="border-outline-variant/40 bg-surface-container-low dark:bg-surface flex min-h-0 w-80 shrink-0 flex-col border-r xl:w-96"
            >
              <ScrollArea
                data-slot="providers-rules-supporting-scroll-area"
                className="min-h-0 flex-1"
                type="hover"
              >
                <div className="flex flex-col gap-4 p-4">
                  <InfoCard data={data} />

                  <ReferencesCard provider={provider} />
                </div>
              </ScrollArea>
            </aside>

            <div
              data-slot="providers-rules-main-pane"
              className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
            >
              <ProviderRulesSection
                provider={provider}
                layout="pane"
                onUpdateProvider={handleRefresh}
                isUpdatingProvider={blockTask.isPending}
              />
            </div>
          </div>
        </>
      ) : (
        <ScrollArea
          data-slot="providers-rules-detail-scroll-area"
          className="min-h-0 flex-1 [&>[data-slot=scroll-area-viewport]]:scroll-pt-32"
          type="hover"
        >
          <PageTitle title={provider} actions={updateAction} />

          <div className="grid grid-cols-1 gap-4 px-4 pb-4 sm:grid-cols-2">
            <InfoCard data={data} />

            <ReferencesCard provider={provider} />
          </div>

          <ProviderRulesSection
            provider={provider}
            layout="inline"
            onUpdateProvider={handleRefresh}
            isUpdatingProvider={blockTask.isPending}
          />
        </ScrollArea>
      )}
    </section>
  )
}

function RouteComponent() {
  const { key } = Route.useParams()

  const rulesProvider = useClashRulesProvider()

  const currentRule = rulesProvider.data?.[key]

  if (!currentRule) {
    return null
  }

  return <RuleProviderDetail provider={key} data={currentRule} />
}
