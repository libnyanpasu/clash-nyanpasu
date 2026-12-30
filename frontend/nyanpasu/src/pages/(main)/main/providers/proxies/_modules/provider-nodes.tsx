import { useCallback, useMemo } from 'react'
import { EmptyState } from '@nyanpasu/ui/empty-state'
import {
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
} from '@nyanpasu/ui/item-group'
import { DelayHistoryTooltip } from '@/components/proxies/delay-history'
import { m } from '@/paraglide/messages'
import {
  ClashProxiesQueryProxyItem,
  DEFAULT_DELAY_KEY,
  memberState,
  useClashProxies,
} from '@nyanpasu/query'
import { ClashReadAlert } from '../../../_modules/clash-read-alert'
import ProxyNodeButton from '../../../_modules/proxy-node-button'

const NODE_SOURCE = { delayKey: DEFAULT_DELAY_KEY }

// A provider's nodes are only listed here; the button still asks for a handler.
const handleSelect = async () => {}

export const ProviderNodes = ({ provider }: { provider: string }) => {
  const { proxies, updateProxiesDelay } = useClashProxies()

  const { mutateAsync: mutateProxyDelay } = updateProxiesDelay

  // The query holds only the nodes a group uses, so a provider no group
  // references has none to show.
  const nodes = useMemo(
    () =>
      Object.values(proxies.data?.nodes ?? {}).filter(
        (node) => node.provider === provider && !node.all,
      ),
    [proxies.data, provider],
  )

  // No group is named, so the node is tested with the app's default test URL.
  const handleDelayTest = useCallback(
    async (proxy: ClashProxiesQueryProxyItem) => {
      await mutateProxyDelay([proxy.name, proxy.provider])
    },
    [mutateProxyDelay],
  )

  const snapshot = proxies.data

  if (proxies.isError) {
    return (
      <ClashReadAlert
        message={m.proxies_load_failed()}
        retry={proxies.refetch}
        pending={proxies.isFetching}
      />
    )
  }

  if (!snapshot) {
    return null
  }

  return (
    <ItemSection data-slot="providers-nodes">
      <ItemSectionHeader>
        <ItemSectionTitle>{m.providers_proxies_nodes_title()}</ItemSectionTitle>
      </ItemSectionHeader>

      {nodes.length ? (
        <DelayHistoryTooltip>
          <div
            className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-2 px-2"
            data-slot="providers-nodes-list"
          >
            {nodes.map((node) => {
              const state = memberState(node.name, NODE_SOURCE, snapshot)

              return (
                <div
                  key={node.name}
                  className="group"
                  data-active="false"
                  data-slot="providers-node"
                >
                  <ProxyNodeButton
                    proxy={node}
                    selectable={false}
                    fixed={false}
                    onSelect={handleSelect}
                    onDelayTest={handleDelayTest}
                    history={state.history}
                    delay={state.delay}
                  />
                </div>
              )
            })}
          </div>
        </DelayHistoryTooltip>
      ) : (
        <EmptyState
          className="min-h-40"
          message={m.providers_proxies_nodes_empty()}
        />
      )}
    </ItemSection>
  )
}
