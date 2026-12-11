import FlashOnRounded from '~icons/material-symbols/flash-on-rounded'
import InfoOutlineRounded from '~icons/material-symbols/info-outline-rounded'
import KeepRounded from '~icons/material-symbols/keep-rounded'
import { ComponentProps, KeyboardEvent, memo, MouseEvent } from 'react'
import { Button } from '@nyanpasu/ui/button'
import HighlightText from '@nyanpasu/ui/highlight-text'
import { useCapabilities } from '@/components/auth/capabilities'
import { useBlockTask } from '@/components/providers/block-task-provider'
import DelayChip from '@/components/proxies/delay-chip'
import DelayHistory from '@/components/proxies/delay-history'
import { m } from '@/paraglide/messages'
import { useLockFn } from '@nyanpasu/hooks'
import { ClashProxiesQueryProxyItem, MemberState } from '@nyanpasu/query'
import { cn } from '@nyanpasu/utils'

function FeatureChip({
  label,
  variant = 'feature',
}: {
  label: string
  variant?: 'type' | 'feature'
}) {
  return (
    <span
      className={cn(
        'shrink-0 rounded-full px-1.5 py-0.5 text-[9px] leading-none font-medium uppercase',
        variant === 'type'
          ? 'bg-primary/10 text-primary'
          : 'bg-secondary-container text-on-secondary-container',
      )}
    >
      {label}
    </span>
  )
}

// Memoized with stable actions: query data keeps unchanged nodes' identity
// across refetches, so only nodes whose data changed re-render.
export default memo(function ProxyNodeButton({
  proxy,
  selectable,
  fixed,
  onSelect,
  onDelayTest,
  onInspect,
  history,
  delay,
  leaf,
  searchText = '',
  ...props
}: Omit<ComponentProps<typeof Button>, 'onClick' | 'children' | 'onSelect'> & {
  proxy: ClashProxiesQueryProxyItem
  selectable: boolean
  fixed: boolean
  onSelect: (proxy: ClashProxiesQueryProxyItem) => Promise<void>
  onDelayTest: (proxy: ClashProxiesQueryProxyItem) => Promise<void>
  onInspect?: (proxy: ClashProxiesQueryProxyItem) => void
  /** The samples the delay is the latest of; keep its identity while they hold. */
  history: MemberState['history']
  /** The delay the group sees; a nested group reports its leaf's. */
  delay: MemberState['delay']
  /** The node a nested group member currently resolves to. */
  leaf?: MemberState['leaf']
  /** The term highlighted in the name; empty highlights nothing. */
  searchText?: string
}) {
  // A caller without the `proxy` scope reads the group but cannot change it.
  const { hasPermission } = useCapabilities()
  const canProxy = hasPermission('proxy:write')

  const handleSelectProxy = useLockFn(async () => {
    // The core picks this group's member on its own.
    if (!selectable || !canProxy) {
      return
    }

    await onSelect(proxy)
  })

  const delayTask = useBlockTask(
    `proxy-delay-check-${proxy.name.toLowerCase()}`,
    async () => {
      await onDelayTest(proxy)
    },
  )

  const handleDelayClick = useLockFn(
    async (e: MouseEvent<HTMLButtonElement>) => {
      e.preventDefault()
      e.stopPropagation()

      if (!canProxy) {
        return
      }

      await delayTask.execute()
    },
  )

  const handleInspectClick = (e: MouseEvent<HTMLSpanElement>) => {
    e.preventDefault()
    e.stopPropagation()
    onInspect?.(proxy)
  }

  const handleInspectKeyDown = (e: KeyboardEvent<HTMLSpanElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      e.stopPropagation()
      onInspect?.(proxy)
    }
  }

  return (
    <DelayHistory
      history={history}
      meta={{
        type: proxy.type,
        provider: proxy.provider,
        dialerProxy: proxy['dialer-proxy'],
        leaf,
      }}
      showInspectHint={Boolean(onInspect)}
    >
      <Button
        variant="fab"
        className={cn(
          'group/node flex w-full flex-col justify-center gap-1 px-2 text-left',
          // The fab hover brightness filter would dim the nested chips and
          // delay button too, so a state layer below the content tints only
          // the card itself. It fades its color rather than its opacity:
          // WebKit composites an opacity animation, which moves the content
          // above it into layers and makes it jitter.
          'isolate hover:filter-none!',
          'before:absolute before:inset-0 before:-z-10 before:transition-colors',
          'hover:before:bg-on-surface/5',
          'group-data-[active=true]:bg-primary-container/75',
          'dark:group-data-[active=true]:bg-primary-container/50',
          'group-data-[active=false]:bg-on-background/3',
          'dark:group-data-[active=false]:bg-surface/30',
          'group-data-[active=false]:shadow-none',
          'group-data-[active=false]:hover:shadow-none',
          'group-data-[active=false]:hover:bg-on-surface/8',
          'data-[selectable=false]:cursor-default',
          'data-[selectable=false]:hover:before:bg-transparent',
        )}
        data-selectable={String(selectable)}
        // Not `disabled`: the card holds the latency control, which must stay
        // clickable.
        aria-disabled={!selectable}
        onClick={handleSelectProxy}
        {...props}
      >
        <div className="flex w-full items-center justify-between gap-2 px-2">
          <div className="min-w-0 flex-1 truncate text-sm font-medium">
            <HighlightText searchText={searchText}>{proxy.name}</HighlightText>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {fixed && (
              <span
                className="text-primary shrink-0"
                title={m.proxies_group_fixed_label()}
                data-slot="proxy-node-fixed-icon"
              >
                <KeepRounded className="size-4" />
              </span>
            )}

            {onInspect && (
              <span
                role="button"
                tabIndex={0}
                aria-label={m.proxies_node_action_inspect()}
                title={m.proxies_node_action_inspect()}
                data-slot="proxy-node-inspect-button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={handleInspectClick}
                onKeyDown={handleInspectKeyDown}
                className={cn(
                  'inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full',
                  'text-on-surface-variant opacity-60 transition-[opacity,background-color,color] duration-150 motion-reduce:transition-none',
                  'hover:bg-on-surface/10 hover:text-on-surface group-hover/node:opacity-100 hover:opacity-100',
                  'focus-visible:outline-primary focus-visible:opacity-100 focus-visible:outline-2',
                )}
              >
                <InfoOutlineRounded className="size-3.5" aria-hidden="true" />
              </span>
            )}
          </div>
          {/* TODO: takes up too much space and needs to be redesigned */}
          {/* <DelayHistoryBar history={proxy.history ?? []} /> */}
        </div>

        <div className="flex w-full items-center justify-between gap-2 overflow-hidden px-2">
          <div
            className="flex items-center gap-1 overflow-hidden"
            data-slot="proxy-node-features"
          >
            <FeatureChip label={proxy.type} variant="type" />
            {proxy.udp && <FeatureChip label="UDP" />}
            {proxy.xudp && <FeatureChip label="XUDP" />}
            {proxy.tfo && <FeatureChip label="TFO" />}
          </div>

          {/* The leaf takes only the room the chips and the delay leave, so a
              long name truncates instead of clipping the chips. */}
          {leaf && (
            <span
              className="text-on-surface-variant min-w-0 flex-1 truncate text-xs"
              title={leaf}
              data-slot="proxy-node-leaf"
            >
              → {leaf}
            </span>
          )}

          <Button
            className="grid h-4 min-w-10 shrink-0 place-content-center px-2 text-center"
            variant="raised"
            onClick={handleDelayClick}
            loading={delayTask.isPending}
            disabled={!canProxy}
            asChild
          >
            <span>
              {delay !== undefined && delay > 0 ? (
                <DelayChip delay={delay} />
              ) : (
                <FlashOnRounded className="py-1" />
              )}
            </span>
          </Button>
        </div>
      </Button>
    </DelayHistory>
  )
})
