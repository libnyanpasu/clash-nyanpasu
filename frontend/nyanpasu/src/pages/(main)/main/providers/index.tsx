import RefreshRounded from '~icons/material-symbols/refresh-rounded'
import { cva } from 'class-variance-authority'
import { ComponentProps, PropsWithChildren } from 'react'
import { Button } from '@nyanpasu/ui/button'
import { Card } from '@nyanpasu/ui/card'
import { EmptyState } from '@nyanpasu/ui/empty-state'
import { LinearProgress } from '@nyanpasu/ui/progress'
import TextMarquee from '@nyanpasu/ui/text-marquee'
import { PageTitle } from '@/components/page-title'
import { useBlockTask } from '@/components/providers/block-task-provider'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import { formatError } from '@/utils'
import { formatRelativeTime } from '@/utils/date'
import { formatBytes } from '@/utils/format-bytes'
import { message } from '@/utils/notification'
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
import { useProxiesProviderUpdate } from './_modules/use-proxies-provider-update'
import { useProxiesSubscription } from './_modules/use-proxies-subscription'
import { useRulesProviderUpdate } from './_modules/use-rules-provider-update'

export const Route = createFileRoute('/(main)/main/providers/')({
  component: RouteComponent,
})

const providerCardVariants = cva([
  'rounded-lg-inc flex flex-col justify-between gap-4',
  'border-outline-variant border',
  'transition-colors duration-200 motion-reduce:transition-none',
  'hover:bg-surface-container-highest hover:border-outline',
])

const providerCardLinkVariants = cva([
  'flex flex-1 flex-col gap-3 p-4 pb-0 outline-none',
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
    <div className="flex flex-col" data-slot="providers-card-header">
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
    <div
      className="flex items-center justify-between gap-2 pr-2 pb-2 pl-4"
      data-slot="providers-card-footer"
    >
      <div className="text-on-surface-variant text-xs text-nowrap">
        {formatRelativeTime(updatedAt, Date.now(), getLocale())}
      </div>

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
    </div>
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
      className={cn(
        'sticky top-16 z-10 pl-1 text-xl font-semibold',
        'text-on-surface bg-surface-container-low dark:bg-surface flex h-16 items-center justify-between',
      )}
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
      <Link
        className={providerCardLinkVariants()}
        to="/main/providers/proxies/$key"
        params={{
          key: data.name,
        }}
        data-slot="providers-card-link"
      >
        <ProviderCardHeader
          name={data.name}
          type={`${data.vehicleType}/${data.type}`}
        />

        <ProviderCardCount>
          {m.providers_proxies_proxy_count_label({
            count: data.proxyCount,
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
      <Link
        className={providerCardLinkVariants()}
        to="/main/providers/rules/$key"
        params={{
          key: data.name,
        }}
        data-slot="providers-card-link"
      >
        <ProviderCardHeader
          name={data.name}
          type={`${data.vehicleType}/${data.type}`}
        />

        <ProviderCardCount>
          {m.providers_rules_rule_count_label({
            count: data.ruleCount ?? 0,
          })}
        </ProviderCardCount>
      </Link>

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
  const proxiesProvider = useClashProxiesProvider()

  const proxies = proxiesProvider.data
    ? Object.entries(proxiesProvider.data)
    : null

  const updateProxies = useUpdateClashProxiesProvider()

  const proxiesBlockTask = useBlockTask('update-proxies-provider', async () => {
    if (!proxies) {
      return
    }

    try {
      await Promise.all(
        proxies.map(([_, data]) => updateProxies.mutateAsync(data.name)),
      )
    } catch (error) {
      console.error('Failed to update proxies provider', error)
      message(`Update provider failed: \n ${formatError(error)}`, {
        title: 'Error',
        kind: 'error',
        error,
      })
    }
  })

  const handleUpdateProxies = useLockFn(proxiesBlockTask.execute)

  const rulesProvider = useClashRulesProvider()

  const rules = rulesProvider.data ? Object.entries(rulesProvider.data) : null

  const updateRules = useUpdateClashRulesProvider()

  const rulesBlockTask = useBlockTask('update-rules-provider', async () => {
    if (!rules) {
      return
    }

    try {
      await Promise.all(
        rules.map(([_, data]) => updateRules.mutateAsync(data.name)),
      )
    } catch (error) {
      console.error('Failed to update rules provider', error)
      message(`Update provider failed: \n ${formatError(error)}`, {
        title: 'Error',
        kind: 'error',
        error,
      })
    }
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
              onClick={handleUpdateProxies}
              loading={proxiesBlockTask.isPending}
            >
              {m.providers_update_provider()}
            </Button>
          </GroupTitle>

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
        </Group>

        <Group>
          <GroupTitle>
            <span>{m.providers_rules_title()}</span>

            <Button
              variant="tonal"
              size="sm"
              onClick={handleUpdateRules}
              loading={rulesBlockTask.isPending}
            >
              {m.providers_update_provider()}
            </Button>
          </GroupTitle>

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
        </Group>
      </div>
    </>
  )
}
