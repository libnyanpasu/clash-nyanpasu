import FlashOnRounded from '~icons/material-symbols/flash-on-rounded'
import VisibilityOffRounded from '~icons/material-symbols/visibility-off-rounded'
import VisibilityRounded from '~icons/material-symbols/visibility-rounded'
import { useState } from 'react'
import { Badge } from '@nyanpasu/ui/badge'
import { Button } from '@nyanpasu/ui/button'
import { EmptyState } from '@nyanpasu/ui/empty-state'
import { LoadingIndicator } from '@nyanpasu/ui/loading-indicator'
import { useCapabilities } from '@/components/auth/capabilities'
import DelayChip from '@/components/proxies/delay-chip'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import { useLockFn } from '@nyanpasu/hooks'
import {
  useProxyNodeInspection,
  type ClashProxiesQueryProxyItem,
} from '@nyanpasu/query'
import type {
  DelayHistory as DelayHistorySample,
  ProxyNodeConfigSource,
  ProxyNodeInspection_Serialize,
} from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import { DiagnosticsSection } from './diagnostics-section'
import { EntryNetworkSection } from './entry-network-section'
import { ProtocolSection } from './protocol-section'
import { RedactedYamlSection } from './redacted-yaml-section'
import {
  InspectorFieldRow,
  InspectorSection,
  inspectorSubCardVariants,
} from './section-primitives'

const RECENT_LATENCY_LIMIT = 10

function formatConfigSource(source: ProxyNodeConfigSource): string {
  switch (source.kind) {
    case 'runtime_profile':
      return m.proxies_node_inspector_source_runtime_profile()
    case 'inline_provider':
      return m.proxies_node_inspector_source_inline_provider({
        provider: source.provider,
      })
    case 'provider_file':
      return m.proxies_node_inspector_source_provider_file({
        provider: source.provider,
      })
    case 'built_in_or_group':
      return m.proxies_node_inspector_source_builtin()
    case 'provider_unavailable':
      return m.proxies_node_inspector_source_unavailable({
        provider: source.provider,
      })
    case 'not_found':
      return m.proxies_node_inspector_source_not_found()
  }
}

function formatSampleTime(time: string): string {
  const date = new Date(time)
  return Number.isNaN(date.getTime())
    ? time
    : date.toLocaleString(getLocale(), { hour12: false })
}

function resolveStatusBadge(
  inspection: ProxyNodeInspection_Serialize,
  proxy: ClashProxiesQueryProxyItem | undefined,
  delay: number | undefined,
) {
  const alive = inspection.alive ?? proxy?.alive

  if (alive === true || (alive == null && delay != null && delay > 0)) {
    return {
      variant: 'primary' as const,
      label: m.proxies_node_inspector_status_alive(),
    }
  }

  if (alive === false || (delay != null && delay <= 0)) {
    return {
      variant: 'error' as const,
      label: m.proxies_node_inspector_status_unavailable(),
    }
  }

  return {
    variant: 'neutral' as const,
    label: m.proxies_node_inspector_status_unknown(),
  }
}

export type ProxyNodeInspectorContentProps = {
  nodeName: string
  proxy?: ClashProxiesQueryProxyItem
  delay?: number
  history?: DelayHistorySample[]
  leaf?: string
  onDelayTest?: (proxy: ClashProxiesQueryProxyItem) => Promise<void> | void
  hideAddresses: boolean
  onToggleHideAddresses: () => void
  className?: string
}

export function ProxyNodeInspectorContent({
  nodeName,
  proxy,
  delay,
  history,
  leaf,
  onDelayTest,
  hideAddresses,
  onToggleHideAddresses,
  className,
}: ProxyNodeInspectorContentProps) {
  const { hasPermission } = useCapabilities()
  const canProxy = hasPermission('proxy:write')

  const inspectionQuery = useProxyNodeInspection(nodeName)

  const [testingDelay, setTestingDelay] = useState(false)

  const handleDelayTest = useLockFn(async () => {
    if (!canProxy || !onDelayTest || !proxy) {
      return
    }

    setTestingDelay(true)
    try {
      await onDelayTest(proxy)
    } finally {
      setTestingDelay(false)
    }
  })

  if (inspectionQuery.isLoading && !inspectionQuery.data) {
    return (
      <div
        className={cn(
          'flex min-h-48 flex-col items-center justify-center gap-3 p-6',
          className,
        )}
        data-slot="node-inspector-loading"
      >
        <LoadingIndicator size="md" />
        <p className="text-on-surface-variant text-xs">
          {m.proxies_node_inspector_loading()}
        </p>
      </div>
    )
  }

  if (inspectionQuery.isError && !inspectionQuery.data) {
    return (
      <div className={cn('p-4', className)} data-slot="node-inspector-error">
        <EmptyState
          size="compact"
          tone="normal"
          message={m.proxies_node_inspector_error()}
        />
      </div>
    )
  }

  const inspection = inspectionQuery.data

  if (!inspection) {
    return null
  }

  const status = resolveStatusBadge(inspection, proxy, delay)
  const provider = inspection.provider ?? proxy?.provider
  const dialerProxy = inspection.dialerProxy ?? proxy?.['dialer-proxy']
  const interfaceName = inspection.interface ?? proxy?.interface
  const routingMark = inspection.routingMark ?? proxy?.['routing-mark']
  const currentTarget = inspection.groupNow ?? leaf ?? proxy?.now

  const capabilityLabels = [
    inspection.udp ? 'UDP' : null,
    inspection.xudp ? 'XUDP' : null,
    inspection.tfo ? 'TFO' : null,
    inspection.mptcp ? 'MPTCP' : null,
    inspection.smux ? 'SMUX' : null,
    inspection.uot ? 'UoT' : null,
  ].filter((item): item is string => item !== null)

  const recentSamples = (history ?? proxy?.history ?? [])
    .slice(-RECENT_LATENCY_LIMIT)
    .reverse()

  return (
    <div
      className={cn('flex flex-col gap-3', className)}
      data-slot="node-inspector-content"
    >
      <InspectorSection
        title={m.proxies_node_inspector_section_overview()}
        data-slot="node-inspector-overview"
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            {onDelayTest && proxy && (
              <Button
                variant="tonal"
                size="xs"
                disabled={!canProxy}
                loading={testingDelay}
                onClick={handleDelayTest}
                data-slot="node-inspector-delay-test-button"
              >
                <FlashOnRounded className="size-3.5" />
                <span>{m.proxies_node_action_test_delay()}</span>
              </Button>
            )}

            <Button
              variant="basic"
              size="xs"
              aria-pressed={hideAddresses}
              onClick={onToggleHideAddresses}
              data-slot="node-inspector-toggle-mask-button"
            >
              {hideAddresses ? (
                <VisibilityRounded className="size-3.5" />
              ) : (
                <VisibilityOffRounded className="size-3.5" />
              )}
              <span>
                {hideAddresses
                  ? m.proxies_node_inspector_show_addresses()
                  : m.proxies_node_inspector_mask_addresses()}
              </span>
            </Button>
          </div>
        }
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant={status.variant} size="sm">
            {status.label}
          </Badge>

          {delay != null && delay > 0 && (
            <Badge variant="neutral" size="sm">
              <DelayChip delay={delay} />
            </Badge>
          )}

          <Badge variant="secondary" size="sm">
            {inspection.proxyType}
          </Badge>

          {capabilityLabels.map((label) => (
            <Badge key={label} variant="outline" size="sm">
              {label}
            </Badge>
          ))}
        </div>

        <div className={inspectorSubCardVariants()}>
          <InspectorFieldRow
            label={m.proxies_node_inspector_field_protocol()}
            value={inspection.proxyType}
          />

          {provider && (
            <InspectorFieldRow
              label={m.proxies_node_inspector_field_provider()}
              value={provider}
            />
          )}

          {dialerProxy && (
            <InspectorFieldRow
              label={m.proxies_node_inspector_field_dialer_proxy()}
              value={dialerProxy}
            />
          )}

          {interfaceName && (
            <InspectorFieldRow
              label={m.proxies_node_inspector_field_interface()}
              value={interfaceName}
              mono
            />
          )}

          {routingMark != null && (
            <InspectorFieldRow
              label={m.proxies_node_inspector_field_routing_mark()}
              value={String(routingMark)}
              mono
            />
          )}

          {currentTarget && (
            <InspectorFieldRow
              label={m.proxies_node_inspector_field_current_target()}
              value={currentTarget}
            />
          )}

          <InspectorFieldRow
            label={m.proxies_node_inspector_field_source()}
            value={formatConfigSource(inspection.configSource)}
          />
        </div>
      </InspectorSection>

      <ProtocolSection
        protocolSpec={inspection.protocolSpec}
        configSource={inspection.configSource}
        hideAddresses={hideAddresses}
      />

      <EntryNetworkSection
        nodeName={nodeName}
        hideAddresses={hideAddresses}
        enabled={Boolean(nodeName)}
      />

      <InspectorSection
        title={m.proxies_node_inspector_section_latency()}
        data-slot="node-inspector-latency"
      >
        {recentSamples.length === 0 ? (
          <EmptyState
            size="compact"
            tone="normal"
            message={m.proxies_delay_history_empty()}
          />
        ) : (
          <ol className={inspectorSubCardVariants()}>
            {recentSamples.map((sample, index) => (
              <li
                key={`${sample.time}-${index}`}
                className="border-outline-variant/40 flex items-center justify-between gap-4 border-b py-1 text-xs tabular-nums last:border-b-0"
              >
                <time
                  dateTime={sample.time}
                  className="text-on-surface-variant"
                >
                  {formatSampleTime(sample.time)}
                </time>

                {sample.delay > 0 ? (
                  <DelayChip delay={sample.delay} />
                ) : (
                  <span className="text-error text-xs font-medium">
                    {m.proxies_delay_history_failed()}
                  </span>
                )}
              </li>
            ))}
          </ol>
        )}
      </InspectorSection>

      <DiagnosticsSection />

      {inspection.redactedYaml && (
        <RedactedYamlSection yaml={inspection.redactedYaml} />
      )}
    </div>
  )
}
