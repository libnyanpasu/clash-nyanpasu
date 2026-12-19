import BoltRounded from '~icons/material-symbols/bolt-rounded'
import CheckRounded from '~icons/material-symbols/check-rounded'
import FlashOnRounded from '~icons/material-symbols/flash-on-rounded'
import KeepOffRounded from '~icons/material-symbols/keep-off-rounded'
import KeepRounded from '~icons/material-symbols/keep-rounded'
import {
  useCallback,
  useMemo,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from 'react'
import { Button } from '@nyanpasu/ui/button'
import { EmptyState } from '@nyanpasu/ui/empty-state'
import { useScrollAreaViewportElement } from '@nyanpasu/ui/scroll-area'
import { useSnackbar } from '@nyanpasu/ui/snackbar'
import TextMarquee from '@nyanpasu/ui/text-marquee'
import { useCapabilities } from '@/components/auth/capabilities'
import { useBlockTask } from '@/components/providers/block-task-provider'
import { m } from '@/paraglide/messages'
import { useLockFn } from '@nyanpasu/hooks'
import { useWindowAdapter } from '@nyanpasu/platform/react'
import {
  ClashDelayOptions,
  ClashProxiesQueryGroupItem,
  ClashProxiesQueryProxyItem,
  memberState,
  useClashProxies,
  useProxyMode,
  type MemberState,
} from '@nyanpasu/query'
import { cn } from '@nyanpasu/utils'
import { createFileRoute } from '@tanstack/react-router'
import { useVirtualizer } from '@tanstack/react-virtual'
import BackButton from '../_modules/back-button'
import DelayValue from '../_modules/delay-value'
import { ActionButton } from '../../_modules/action-button'

export const Route = createFileRoute(
  '/(tray-menu)/tray-menu/proxies/group/$name',
)({
  component: RouteComponent,
  staticData: { crumb: { title: ({ params }) => params.name } },
})

const DelayTestButton = ({
  group,
  delayOptions,
  disabled,
}: {
  group: string | undefined
  delayOptions: ClashDelayOptions
  disabled: boolean
}) => {
  const { updateGroupDelay } = useClashProxies()
  const { enqueue } = useSnackbar()

  const blockTask = useBlockTask(
    `tray-delay-group-test-${group ?? ''}`,
    async () => {
      if (!group) {
        return
      }

      await updateGroupDelay.mutateAsync([group, delayOptions])
    },
  )

  const handleClick = async () => {
    if (!group || disabled) {
      return
    }

    try {
      await blockTask.execute()
    } catch (error) {
      console.error('[tray-menu] failed to test group delay', error)
      enqueue({
        tone: 'error',
        message: m.proxies_group_delay_test_title(),
      })
    }
  }

  const label = blockTask.isPending
    ? m.proxies_group_delay_test_pending_title()
    : m.proxies_group_delay_test_title()

  return (
    <ActionButton
      className="w-10 min-w-0 shrink-0 justify-center px-0 backdrop-blur-lg"
      disableClose
      disabled={disabled || !group}
      aria-label={label}
      aria-busy={blockTask.isPending || undefined}
      title={label}
      onClick={handleClick}
      loading={blockTask.isPending}
    >
      <BoltRounded aria-hidden="true" />
    </ActionButton>
  )
}

const ClearFixedButton = ({
  group,
  disabled,
}: {
  group: string
  disabled: boolean
}) => {
  const { clearProxyFixed } = useClashProxies()
  const { enqueue } = useSnackbar()

  const [isPending, setIsPending] = useState(false)

  const handleClick = useLockFn(async () => {
    if (disabled) {
      return
    }

    setIsPending(true)

    try {
      await clearProxyFixed(group)
    } catch (error) {
      // A dialog would take focus and dismiss the tray menu; keep feedback
      // in-window via the snackbar and log the failure.
      console.error('[tray-menu] failed to restore automatic selection', error)
      enqueue({
        tone: 'error',
        message: m.proxies_clear_fixed_failed_message({ group }),
      })
    } finally {
      setIsPending(false)
    }
  })

  const label = m.proxies_group_clear_fixed_button()

  return (
    <ActionButton
      className="w-10 min-w-0 shrink-0 justify-center px-0 backdrop-blur-lg"
      title={label}
      aria-label={label}
      aria-busy={isPending || undefined}
      disabled={disabled}
      loading={isPending}
      disableClose
      onClick={handleClick}
    >
      <KeepOffRounded aria-hidden="true" />
    </ActionButton>
  )
}

const ProxyButton = ({
  group,
  proxy,
  state,
  active,
  selectable,
  canProxy,
  fixed,
  onSelect,
  onDelayTest,
}: {
  group: string
  proxy: ClashProxiesQueryProxyItem
  state: MemberState
  active: boolean
  selectable: boolean
  canProxy: boolean
  fixed: boolean
  onSelect: (proxy: ClashProxiesQueryProxyItem) => Promise<boolean>
  onDelayTest: (proxy: ClashProxiesQueryProxyItem) => Promise<void>
}) => {
  const { enqueue } = useSnackbar()

  const [isSelecting, setIsSelecting] = useState(false)

  const delayTask = useBlockTask(
    `tray-proxy-delay-check-${group}-${proxy.name.toLowerCase()}`,
    async () => {
      await onDelayTest(proxy)
    },
  )

  const handleSelect = useLockFn(async () => {
    // The core picks this group's member on its own, or caller lacks proxy:write.
    if (!selectable || !canProxy) {
      return
    }

    setIsSelecting(true)

    try {
      await onSelect(proxy)
    } finally {
      setIsSelecting(false)
    }
  })

  const runDelayTest = useLockFn(async () => {
    if (!canProxy) {
      return
    }

    try {
      await delayTask.execute()
    } catch (error) {
      console.error('[tray-menu] failed to test proxy delay', error)
      enqueue({
        tone: 'error',
        message: `${proxy.name}: ${m.proxies_delay_history_failed()}`,
      })
    }
  })

  const handleDelayClick = (e: MouseEvent<HTMLSpanElement>) => {
    e.preventDefault()
    e.stopPropagation()
    runDelayTest()
  }

  const handleDelayKeyDown = (e: KeyboardEvent<HTMLSpanElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      e.stopPropagation()
      runDelayTest()
    }
  }

  return (
    <ActionButton
      className={cn(
        'w-full min-w-0 pr-2 pl-3',
        state.leaf ? 'h-auto min-h-11 py-1.5' : 'h-10',
        'data-[selectable=false]:cursor-default',
      )}
      checked={active}
      aria-label={proxy.name}
      aria-pressed={active}
      // Keep non-selectable auto groups readable and focusable instead of
      // dimming active highlight, pin, and delay with native `disabled`.
      aria-disabled={!selectable || !canProxy}
      aria-busy={isSelecting || undefined}
      data-selectable={String(selectable && canProxy)}
      loading={isSelecting}
      disableClose
      onClick={handleSelect}
    >
      {active && (
        <CheckRounded
          className="text-primary size-4 shrink-0"
          aria-hidden="true"
        />
      )}

      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <TextMarquee className="min-w-0 leading-tight">
          {proxy.name}
        </TextMarquee>

        {state.leaf && (
          <span
            className="text-on-surface-variant truncate text-[10px] leading-tight font-normal"
            title={state.leaf}
            data-slot="proxy-node-leaf"
          >
            → {state.leaf}
          </span>
        )}
      </div>

      {fixed && (
        <span
          className="text-primary shrink-0"
          title={m.proxies_group_fixed_label()}
          data-slot="tray-menu-proxy-fixed-icon"
        >
          <KeepRounded className="size-4" aria-hidden="true" />
        </span>
      )}

      <Button
        variant="basic"
        className={cn(
          'h-6 min-w-6 shrink-0 rounded-full px-1.5',
          'hover:bg-on-surface/10 active:bg-on-surface/15 bg-transparent',
          !canProxy && 'cursor-default opacity-38 hover:bg-transparent',
        )}
        loading={delayTask.isPending}
        aria-disabled={!canProxy}
        aria-busy={delayTask.isPending || undefined}
        aria-label={`${m.proxies_node_action_test_delay()}: ${proxy.name}`}
        title={m.proxies_node_action_test_delay()}
        disableRipple
        onPointerDown={(e) => e.stopPropagation()}
        onClick={handleDelayClick}
        onKeyDown={handleDelayKeyDown}
        asChild
      >
        <span role="button" tabIndex={canProxy ? 0 : -1}>
          <DelayValue
            delay={state.delay}
            fallback={
              <FlashOnRounded className="size-3.5" aria-hidden="true" />
            }
          />
        </span>
      </Button>
    </ActionButton>
  )
}

function RouteComponent() {
  const { name: proxyGroupName } = Route.useParams()

  const {
    proxies: { data: proxies, isLoading },
    selectProxy,
    updateProxiesDelay: { mutateAsync: mutateProxyDelay },
  } = useClashProxies()

  const { hasPermission } = useCapabilities()
  const { value: proxyMode } = useProxyMode()
  const { enqueue } = useSnackbar()
  const appWindow = useWindowAdapter()

  const canProxy = hasPermission('proxy:write')

  const currentGroup = useMemo<ClashProxiesQueryGroupItem | undefined>(() => {
    if (proxyMode.global) {
      return proxies?.global ?? undefined
    }

    return proxies?.groups.find((group) => group.name === proxyGroupName)
  }, [proxies, proxyGroupName, proxyMode.global])

  const groupName = currentGroup?.name

  const delayOptions = useMemo<ClashDelayOptions>(
    () => ({ expected: currentGroup?.expectedStatus ?? null }),
    [currentGroup?.expectedStatus],
  )

  const memberStates = useMemo(() => {
    const states = new Map<string, MemberState>()

    if (!currentGroup || !proxies) {
      return states
    }

    for (const name of currentGroup.all) {
      states.set(name, memberState(name, currentGroup, proxies))
    }

    return states
  }, [currentGroup, proxies])

  const handleSelectProxy = useCallback(
    async (proxy: ClashProxiesQueryProxyItem): Promise<boolean> => {
      if (!groupName) {
        return false
      }

      try {
        await selectProxy(groupName, proxy.name)
        // Close only after selection succeeds so errors remain visible in the menu.
        await appWindow?.close().catch(console.error)

        return true
      } catch (error) {
        // A dialog would take focus and dismiss the tray menu; keep feedback
        // in-window via the snackbar and log the failure.
        console.error('[tray-menu] failed to select proxy', error)
        enqueue({
          tone: 'error',
          message: m.proxies_select_failed_message({
            group: groupName,
            name: proxy.name,
          }),
        })

        return false
      }
    },
    [groupName, selectProxy, appWindow, enqueue],
  )

  const handleDelayTest = useCallback(
    async (proxy: ClashProxiesQueryProxyItem) => {
      if (!groupName) {
        return
      }

      await mutateProxyDelay([
        proxy.name,
        proxy.provider,
        { ...delayOptions, group: groupName },
      ])
    },
    [mutateProxyDelay, delayOptions, groupName],
  )

  const viewportElement = useScrollAreaViewportElement()

  const virtualizer = useVirtualizer({
    count: currentGroup?.all?.length || 0,
    getScrollElement: () => viewportElement,
    estimateSize: () => 52,
    overscan: 5,
    measureElement: (element) => element?.getBoundingClientRect().height,
  })

  const virtualItems = virtualizer.getVirtualItems()

  return (
    <div className="w-dvw p-3">
      <div className="sticky top-3 z-10 flex gap-2">
        <BackButton className="min-w-0 flex-1">
          <span className="truncate">{m.tray_menu_back_to_proxies_menu()}</span>
        </BackButton>

        {currentGroup?.fixed && currentGroup.capabilities.clearFixed && (
          <ClearFixedButton group={currentGroup.name} disabled={!canProxy} />
        )}

        <DelayTestButton
          group={groupName}
          delayOptions={delayOptions}
          disabled={!canProxy}
        />
      </div>

      {!isLoading && !currentGroup ? (
        <div className="pt-3">
          <EmptyState
            size="compact"
            tone="normal"
            message={
              proxyMode.direct
                ? m.proxies_group_direct_message()
                : m.proxies_group_empty_message()
            }
          />
        </div>
      ) : (
        <div
          className="relative"
          data-slot="proxies-virtual-list"
          style={{
            height: `${virtualizer.getTotalSize()}px`,
          }}
        >
          {virtualItems.map((virtualItem) => {
            const name = currentGroup?.all?.[virtualItem.index]
            const proxy = name ? proxies?.nodes[name] : undefined
            const state = name ? memberStates.get(name) : undefined

            if (!name || !proxy || !state || !groupName) {
              return null
            }

            const active = name === currentGroup?.now

            return (
              <div
                key={name}
                ref={virtualizer.measureElement}
                className={cn(
                  'absolute top-0 left-0 w-full',
                  'flex flex-col pt-2',
                )}
                style={{
                  transform: `translateY(${virtualItem.start}px)`,
                }}
                data-index={virtualItem.index}
                data-slot="proxies-virtual-item"
                data-active={String(active)}
              >
                <ProxyButton
                  group={groupName}
                  proxy={proxy}
                  state={state}
                  active={active}
                  selectable={currentGroup?.capabilities.select ?? false}
                  canProxy={canProxy}
                  fixed={name === currentGroup?.fixed}
                  onSelect={handleSelectProxy}
                  onDelayTest={handleDelayTest}
                />
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
