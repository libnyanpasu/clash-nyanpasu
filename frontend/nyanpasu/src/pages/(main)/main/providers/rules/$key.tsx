import RefreshRounded from '~icons/material-symbols/refresh-rounded'
import { useRef } from 'react'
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
import { cn } from '@nyanpasu/utils'
import { createFileRoute } from '@tanstack/react-router'
import { useRulesProviderUpdate } from '../_modules/use-rules-provider-update'
import { ClashReadAlert } from '../../_modules/clash-read-alert'
import { InfoCard } from './_modules/info-card'
import {
  ProviderRules,
  ProviderRulesList,
  ProviderRulesSearch,
} from './_modules/provider-rules-section'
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
      <ProviderRules
        provider={provider}
        onUpdateProvider={handleRefresh}
        isUpdatingProvider={blockTask.isPending}
      >
        {isTwoPane ? (
          <>
            <PageToolbar
              title={provider}
              start={<BackButton />}
              subtitle={`${data.vehicleType}/${data.type}`}
              className="shadow-none"
              actions={
                <>
                  <ProviderRulesSearch fieldClassName="w-72 shrink-0 xl:w-96" />

                  {updateAction}
                </>
              }
            />

            <div
              data-slot="providers-rules-detail-body"
              className="flex min-h-0 flex-1 gap-4 overflow-hidden p-4 pt-3"
            >
              <aside
                aria-label={m.providers_info_title()}
                data-slot="providers-rules-supporting-pane"
                className="flex min-h-0 w-80 shrink-0 flex-col xl:w-96"
              >
                <ScrollArea
                  data-slot="providers-rules-supporting-scroll-area"
                  className="min-h-0 flex-1"
                  type="hover"
                >
                  <div className="flex flex-col gap-4">
                    <InfoCard data={data} />

                    <ReferencesCard provider={provider} />
                  </div>
                </ScrollArea>
              </aside>

              <div
                data-slot="providers-rules-main-pane"
                className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
              >
                <ProviderRulesList layout="pane" />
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

            <ProviderRulesSearch
              className={cn(
                'sticky top-[calc(4rem+var(--safe-area-top,0px))] z-20 px-4 py-2',
                'bg-surface-container-low dark:bg-surface',
              )}
            />

            <ProviderRulesList layout="inline" />
          </ScrollArea>
        )}
      </ProviderRules>
    </section>
  )
}

function RouteComponent() {
  const { key } = Route.useParams()

  const rulesProvider = useClashRulesProvider()

  const currentRule = rulesProvider.data?.[key]

  if (rulesProvider.isError) {
    return (
      <>
        <PageTitle title={key} />
        <div className="px-4">
          <ClashReadAlert
            message={m.providers_rules_load_failed()}
            retry={rulesProvider.refetch}
            pending={rulesProvider.isFetching}
          />
        </div>
      </>
    )
  }

  if (!currentRule) {
    return null
  }

  return <RuleProviderDetail provider={key} data={currentRule} />
}
