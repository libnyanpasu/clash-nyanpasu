import RefreshRounded from '~icons/material-symbols/refresh-rounded'
import { cva } from 'class-variance-authority'
import { ComponentProps, PropsWithChildren } from 'react'
import { Button } from '@nyanpasu/ui/button'
import { Card, CardContent, CardFooter } from '@nyanpasu/ui/card'
import { EmptyState } from '@nyanpasu/ui/empty-state'
import { LinearProgress } from '@nyanpasu/ui/progress'
import TextMarquee from '@nyanpasu/ui/text-marquee'
import { usePublish } from '@/components/activity/activity-provider'
import { updateProviders } from '@/components/activity/bridges/block-tasks'
import { PageTitle } from '@/components/page-title'
import { useBlockTask } from '@/components/providers/block-task-provider'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import { formatRelativeTime } from '@/utils/date'
import { formatBytes } from '@/utils/format-bytes'
import { useLockFn } from '@nyanpasu/hooks'
import {
  ClashProxiesProviderQueryItem,
  ClashRulesProviderQueryItem,
  useClashProxiesProvider,
  useClashRulesProvider,
  useUpdateClashProxiesProvider,
  useUpdateClashRulesProvider,
} from '@nyanpasu/query'
import { cn } from '@nyanpasu/utils'
import { createFileRoute, Link } from '@tanstack/react-router'
import { ClashQueryResult } from '../_modules/clash-read-alert'
import { useProxiesProviderUpdate } from './_modules/use-proxies-provider-update'
import { useProxiesSubscription } from './_modules/use-proxies-subscription'
import { useRulesProviderUpdate } from './_modules/use-rules-provider-update'

export const Route = createFileRoute('/(main)/main/providers/')({
  component: RouteComponent,
})

const providerCardVariants = cva([
  'flex flex-col justify-between',
  'transition-colors duration-200 motion-reduce:transition-none',
  'hover:bg-surface-container-highest',
])

const providerCardLinkVariants = cva([
  'flex-1 pb-0 outline-none',
  'focus-visible:outline-primary focus-visible:outline-2 focus-visible:-outline-offset-2',
])

const ProviderCard = ({ className, ...props }: ComponentProps<typeof Card>) => {
  return (
    <Card
      variant="raised"
      className={cn(providerCardVariants(), className)}
      data-slot="providers-card"
      {...props}
    />
  )
}

const ProviderCardHeader = ({ name, type }: { name: string; type: string }) => {
  return (
    <div className="flex flex-col">
      <TextMarquee className="text-base font-semibold">{name}</TextMarquee>

      <div className="text-on-surface-variant text-xs">{type}</div>
    </div>
  )
}

const ProviderCardCount = ({ children }: PropsWithChildren) => {
  return (
    <div
      className="text-2xl font-bold tracking-tight"
      data-slot="providers-card-count"
    >
      {children}
    </div>
  )
}

const ProviderCardFooter = ({
  name,
  updatedAt,
  loading,
  onRefresh,
}: {
  name: string
  updatedAt: Parameters<typeof formatRelativeTime>[0]
  loading: boolean
  onRefresh: () => void
}) => {
  return (
    // The footer lays its children out in reverse, so the button comes first.
    <CardFooter className="justify-between pl-4">
      <Button
        variant="tonal"
        size="sm"
        icon
        aria-label={`${m.providers_update_provider()} ${name}`}
        loading={loading}
        onClick={onRefresh}
      >
        <RefreshRounded />
      </Button>

      <div className="text-on-surface-variant text-xs text-nowrap">
        {formatRelativeTime(updatedAt, Date.now(), getLocale())}
      </div>
    </CardFooter>
  )
}

const Group = ({ children }: PropsWithChildren) => {
  return (
    <div className="flex flex-col gap-1" data-slot="providers-group">
      {children}
    </div>
  )
}

const GroupTitle = ({ children }: PropsWithChildren) => {
  return (
    <div
      className="text-on-surface flex h-16 items-center justify-between pl-1 text-xl font-semibold"
      data-slot="providers-group-title"
    >
      {children}
    </div>
  )
}

const GroupContent = ({ children }: PropsWithChildren) => {
  return (
    <div
      className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-4"
      data-slot="providers-group-content"
    >
      {children}
    </div>
  )
}

const Proxies = ({ data }: { data: ClashProxiesProviderQueryItem }) => {
  const { progress, total, used, hasSubscriptionInfo } =
    useProxiesSubscription(data)

  const blockTask = useProxiesProviderUpdate(data)

  const handleClick = useLockFn(blockTask.execute)

  return (
    <ProviderCard>
      <CardContent className={providerCardLinkVariants()} asChild>
        <Link
          to="/main/providers/proxies/$key"
          params={{
            key: data.name,
          }}
        >
          <ProviderCardHeader
            name={data.name}
            type={`${data.vehicleType}/${data.type}`}
          />

          <ProviderCardCount>
            {m.providers_proxies_proxy_count_label({
              count: data.proxyCount.toLocaleString(getLocale()),
            })}
          </ProviderCardCount>

          {hasSubscriptionInfo && (
            <div className="text-on-surface-variant flex flex-col gap-2 text-xs">
              <LinearProgress value={progress} />

              <TextMarquee>
                <div className="flex items-center justify-between gap-2 text-xs font-bold">
                  <div>{progress.toFixed(2)}%</div>

                  <div>
                    {formatBytes(used)} / {formatBytes(total)}
                  </div>
                </div>
              </TextMarquee>
            </div>
          )}
        </Link>
      </CardContent>

      <ProviderCardFooter
        name={data.name}
        updatedAt={data.updatedAt}
        loading={blockTask.isPending}
        onRefresh={handleClick}
      />
    </ProviderCard>
  )
}

const Rules = ({ data }: { data: ClashRulesProviderQueryItem }) => {
  const blockTask = useRulesProviderUpdate(data)

  const handleClick = useLockFn(blockTask.execute)

  return (
    <ProviderCard>
      <CardContent className={providerCardLinkVariants()} asChild>
        <Link
          to="/main/providers/rules/$key"
          params={{
            key: data.name,
          }}
        >
          <ProviderCardHeader
            name={data.name}
            type={`${data.vehicleType}/${data.type}`}
          />

          <ProviderCardCount>
            {m.providers_rules_rule_count_label({
              count: (data.ruleCount ?? 0).toLocaleString(getLocale()),
            })}
          </ProviderCardCount>
        </Link>
      </CardContent>

      <ProviderCardFooter
        name={data.name}
        updatedAt={data.updatedAt}
        loading={blockTask.isPending}
        onRefresh={handleClick}
      />
    </ProviderCard>
  )
}

function RouteComponent() {
  const publish = usePublish()
  const proxiesProvider = useClashProxiesProvider()

  const proxies = proxiesProvider.data
    ? Object.entries(proxiesProvider.data)
    : null

  const updateProxies = useUpdateClashProxiesProvider()

  const proxiesBlockTask = useBlockTask('update-proxies-provider', async () => {
    if (!proxies) {
      return
    }

    await updateProviders(
      'retryProvider',
      proxies.map(([, data]) => data.name),
      (name) => updateProxies.mutateAsync(name),
      publish,
    )
  })

  const handleUpdateProxies = useLockFn(proxiesBlockTask.execute)

  const rulesProvider = useClashRulesProvider()

  const rules = rulesProvider.data ? Object.entries(rulesProvider.data) : null

  const updateRules = useUpdateClashRulesProvider()

  const rulesBlockTask = useBlockTask('update-rules-provider', async () => {
    if (!rules) {
      return
    }

    await updateProviders(
      'retryRule',
      rules.map(([, data]) => data.name),
      (name) => updateRules.mutateAsync(name),
      publish,
    )
  })

  const handleUpdateRules = useLockFn(rulesBlockTask.execute)

  return (
    <>
      <PageTitle
        backTo="/main/more"
        backLabel={m.navigation_return_to({ page: m.navbar_label_more() })}
      />

      <div className="flex flex-col gap-4 p-4 pt-0">
        <Group>
          <GroupTitle>
            <span>{m.providers_proxies_title()}</span>

            <Button
              variant="tonal"
              size="sm"
              disabled={!proxies?.length || proxiesProvider.isError}
              onClick={handleUpdateProxies}
              loading={proxiesBlockTask.isPending}
            >
              {m.providers_update_provider()}
            </Button>
          </GroupTitle>

          <ClashQueryResult
            query={proxiesProvider}
            message={m.providers_proxies_load_failed()}
          >
            {proxies && proxies.length ? (
              <GroupContent>
                {proxies.map(([key, data]) => (
                  <Proxies key={key} data={data} />
                ))}
              </GroupContent>
            ) : (
              <EmptyState
                className="min-h-40"
                message={m.providers_no_proxies_message()}
              />
            )}
          </ClashQueryResult>
        </Group>

        <Group>
          <GroupTitle>
            <span>{m.providers_rules_title()}</span>

            <Button
              variant="tonal"
              size="sm"
              disabled={!rules?.length || rulesProvider.isError}
              onClick={handleUpdateRules}
              loading={rulesBlockTask.isPending}
            >
              {m.providers_update_provider()}
            </Button>
          </GroupTitle>

          <ClashQueryResult
            query={rulesProvider}
            message={m.providers_rules_load_failed()}
          >
            {rules && rules.length ? (
              <GroupContent>
                {rules.map(([key, data]) => (
                  <Rules key={key} data={data} />
                ))}
              </GroupContent>
            ) : (
              <EmptyState
                className="min-h-40"
                message={m.providers_no_rules_message()}
              />
            )}
          </ClashQueryResult>
        </Group>
      </div>
    </>
  )
}
