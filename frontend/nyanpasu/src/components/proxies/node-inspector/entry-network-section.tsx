import RefreshRounded from '~icons/material-symbols/refresh-rounded'
import TravelExploreRounded from '~icons/material-symbols/travel-explore-rounded'
import { Badge } from '@nyanpasu/ui/badge'
import { Button } from '@nyanpasu/ui/button'
import { CopyButton } from '@nyanpasu/ui/copy-button'
import { LoadingIndicator } from '@nyanpasu/ui/loading-indicator'
import { useCapabilities } from '@/components/auth/capabilities'
import { m } from '@/paraglide/messages'
import { writeClipboardText } from '@/utils/clipboard'
import { regionName } from '@/utils/traffic-usage'
import {
  findProxyNodeProbe,
  useProxyNodeProbes,
  useRunProxyNodeProbe,
} from '@nyanpasu/query'
import type {
  EntryAddressResolutionSource,
  EntryIpScope,
  NodeProbeKind,
} from '@nyanpasu/rpc/types'
import {
  InspectorSection,
  inspectorSubCardVariants,
} from './section-primitives'
import { maskAddressValue } from './types'

const ENTRY_PROBE: NodeProbeKind = { kind: 'entry_address' }

const SOURCE_LABELS = {
  literal: m.proxies_node_inspector_entry_source_literal,
  core_dns: m.proxies_node_inspector_entry_source_core_dns,
  direct_doh: m.proxies_node_inspector_entry_source_direct_doh,
} satisfies Record<EntryAddressResolutionSource, () => string>

const SCOPE_LABELS = {
  public: m.proxies_node_inspector_entry_scope_public,
  private: m.proxies_node_inspector_entry_scope_private,
  loopback: m.proxies_node_inspector_entry_scope_loopback,
  link_local: m.proxies_node_inspector_entry_scope_link_local,
  other: m.proxies_node_inspector_entry_scope_other,
} satisfies Record<EntryIpScope, () => string>

export type EntryNetworkSectionProps = {
  nodeName: string
  hideAddresses: boolean
  enabled?: boolean
}

export function EntryNetworkSection({
  nodeName,
  hideAddresses,
  enabled = true,
}: EntryNetworkSectionProps) {
  const { hasPermission } = useCapabilities()
  const canProxy = hasPermission('proxy:write')

  const probesQuery = useProxyNodeProbes(nodeName ? [nodeName] : [], {
    enabled: enabled && Boolean(nodeName),
  })

  const runProbe = useRunProxyNodeProbe()

  const entry = findProxyNodeProbe(probesQuery.data, nodeName, ENTRY_PROBE)

  const handleRunProbe = (force: boolean) => {
    if (!canProxy || !nodeName) {
      return
    }

    runProbe.mutate({
      name: nodeName,
      probe: ENTRY_PROBE,
      force,
    })
  }

  const outcome = entry?.outcome

  return (
    <InspectorSection
      title={m.proxies_node_inspector_section_entry()}
      data-slot="node-inspector-entry-network"
      actions={
        outcome?.status === 'ready' || outcome?.status === 'failed' ? (
          <Button
            variant="tonal"
            size="xs"
            disabled={!canProxy}
            loading={runProbe.isPending}
            onClick={() => handleRunProbe(true)}
            data-slot="node-inspector-entry-refresh-button"
          >
            <RefreshRounded className="size-3.5" />
            <span>{m.proxies_node_inspector_entry_probe_refresh()}</span>
          </Button>
        ) : null
      }
    >
      {probesQuery.isLoading && !outcome ? (
        <div
          className="flex items-center justify-center py-4"
          data-slot="node-inspector-entry-loading"
        >
          <LoadingIndicator size="sm" />
        </div>
      ) : outcome?.status === 'ready' ? (
        <div
          className="flex flex-col gap-2"
          data-slot="node-inspector-entry-ready"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary" size="sm">
              {SOURCE_LABELS[outcome.data.source]()}
            </Badge>

            <span className="text-on-surface-variant text-xs tabular-nums">
              {outcome.duration_ms} ms
            </span>
          </div>

          <div className={inspectorSubCardVariants()}>
            {outcome.data.addresses.map((addr) => {
              const displayAddress = hideAddresses
                ? maskAddressValue(addr.address)
                : addr.address
              const country = addr.country ? regionName(addr.country) : null

              return (
                <div
                  key={`${addr.family}:${addr.address}`}
                  className="border-outline-variant/40 flex flex-wrap items-center justify-between gap-2 border-b py-1.5 last:border-b-0"
                  data-slot="node-inspector-entry-address-row"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <Badge variant="primary" size="sm">
                      {addr.family === 'ipv4' ? 'IPv4' : 'IPv6'}
                    </Badge>

                    <span className="font-mono text-xs font-medium break-all">
                      {displayAddress}
                    </span>

                    <CopyButton
                      className="size-7 shrink-0"
                      copyLabel={m.common_copy()}
                      copiedLabel={m.proxies_node_action_copied()}
                      onCopy={async () => {
                        await writeClipboardText(addr.address)
                      }}
                    />
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <Badge variant="outline" size="sm">
                      {SCOPE_LABELS[addr.scope]()}
                    </Badge>

                    {country && (
                      <span className="text-on-surface-variant text-xs">
                        {country}
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      ) : outcome?.status === 'unsupported' ? (
        <p
          className="text-on-surface-variant text-xs leading-5"
          data-slot="node-inspector-entry-unsupported"
        >
          {m.proxies_node_inspector_entry_unsupported()}
        </p>
      ) : outcome?.status === 'failed' || runProbe.isError ? (
        <div
          className="bg-error-container text-on-error-container rounded-medium flex flex-col gap-1 p-3 text-xs"
          data-slot="node-inspector-entry-failed"
        >
          <span className="font-medium">
            {m.proxies_node_inspector_entry_failed()}
          </span>

          {outcome?.status === 'failed' && outcome.message && (
            <span className="opacity-85">{outcome.message}</span>
          )}
        </div>
      ) : (
        <div
          className="flex flex-col items-start gap-3"
          data-slot="node-inspector-entry-idle"
        >
          <p className="text-on-surface-variant text-xs leading-5">
            {m.proxies_node_inspector_entry_idle()}
          </p>

          <Button
            variant="tonal"
            size="sm"
            disabled={!canProxy}
            loading={runProbe.isPending}
            onClick={() => handleRunProbe(false)}
            data-slot="node-inspector-entry-run-button"
          >
            <TravelExploreRounded className="size-4" />
            <span>{m.proxies_node_inspector_entry_probe_run()}</span>
          </Button>
        </div>
      )}
    </InspectorSection>
  )
}
