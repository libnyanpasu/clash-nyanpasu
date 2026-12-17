import type { ReactNode } from 'react'
import { CopyButton } from '@nyanpasu/ui/copy-button'
import { EmptyState } from '@nyanpasu/ui/empty-state'
import { m } from '@/paraglide/messages'
import { writeClipboardText } from '@/utils/clipboard'
import type {
  ProxyNodeConfigSource,
  ProxyNodeProtocolSpec_Serialize,
} from '@nyanpasu/rpc/types'
import {
  InspectorFieldRow,
  InspectorSection,
  inspectorSubCardVariants,
} from './section-primitives'
import { maskAddressValue } from './types'

type FieldItem = {
  id: string
  label: string
  value: ReactNode
  mono?: boolean
  trailing?: ReactNode
}

function FieldGroup({ slot, items }: { slot: string; items: FieldItem[] }) {
  if (items.length === 0) {
    return null
  }

  return (
    <div className={inspectorSubCardVariants()} data-slot={slot}>
      {items.map((item) => (
        <InspectorFieldRow
          key={item.id}
          label={item.label}
          value={item.value}
          mono={item.mono}
          trailing={item.trailing}
        />
      ))}
    </div>
  )
}

function boolLabel(value: boolean): string {
  return value
    ? m.proxies_node_inspector_value_enabled()
    : m.proxies_node_inspector_value_disabled()
}

export type ProtocolSectionProps = {
  protocolSpec: ProxyNodeProtocolSpec_Serialize | null | undefined
  configSource: ProxyNodeConfigSource
  hideAddresses: boolean
}

export function ProtocolSection({
  protocolSpec,
  configSource,
  hideAddresses,
}: ProtocolSectionProps) {
  if (!protocolSpec) {
    const emptyMessage =
      configSource.kind === 'built_in_or_group'
        ? m.proxies_node_inspector_protocol_empty_builtin()
        : m.proxies_node_inspector_protocol_empty_unavailable()

    return (
      <InspectorSection
        title={m.proxies_node_inspector_section_protocol()}
        data-slot="node-inspector-protocol"
      >
        <EmptyState size="compact" tone="normal" message={emptyMessage} />
      </InspectorSection>
    )
  }

  const endpointItems: FieldItem[] = []

  if (protocolSpec.server) {
    const rawServer = protocolSpec.server
    const displayServer = hideAddresses
      ? maskAddressValue(rawServer)
      : rawServer

    endpointItems.push({
      id: 'server',
      label: m.proxies_node_inspector_field_server(),
      value: displayServer,
      mono: true,
      trailing: (
        <CopyButton
          className="size-7 shrink-0"
          copyLabel={m.common_copy()}
          copiedLabel={m.proxies_node_action_copied()}
          onCopy={async () => {
            await writeClipboardText(rawServer)
          }}
        />
      ),
    })
  }

  if (protocolSpec.port != null) {
    endpointItems.push({
      id: 'port',
      label: m.proxies_node_inspector_field_port(),
      value: String(protocolSpec.port),
      mono: true,
    })
  }

  if (protocolSpec.ports) {
    endpointItems.push({
      id: 'ports',
      label: m.proxies_node_inspector_field_ports(),
      value: protocolSpec.ports,
      mono: true,
    })
  }

  if (protocolSpec.ipVersion) {
    endpointItems.push({
      id: 'ipVersion',
      label: m.proxies_node_inspector_field_ip_version(),
      value: protocolSpec.ipVersion,
    })
  }

  if (protocolSpec.up || protocolSpec.down) {
    const bandwidth = [
      protocolSpec.up && `↑ ${protocolSpec.up}`,
      protocolSpec.down && `↓ ${protocolSpec.down}`,
    ]
      .filter(Boolean)
      .join(' / ')

    endpointItems.push({
      id: 'bandwidth',
      label: m.proxies_node_inspector_field_bandwidth(),
      value: bandwidth,
      mono: true,
    })
  }

  const transportItems: FieldItem[] = []
  const transport = protocolSpec.transport

  if (transport) {
    if (transport.network) {
      transportItems.push({
        id: 'network',
        label: m.proxies_node_inspector_field_network(),
        value: transport.network,
      })
    }

    if (transport.path) {
      transportItems.push({
        id: 'path',
        label: m.proxies_node_inspector_field_path(),
        value: transport.path,
        mono: true,
      })
    }

    if (transport.host) {
      transportItems.push({
        id: 'host',
        label: m.proxies_node_inspector_field_host(),
        value: transport.host,
        mono: true,
      })
    }

    if (transport.serviceName) {
      transportItems.push({
        id: 'serviceName',
        label: m.proxies_node_inspector_field_service_name(),
        value: transport.serviceName,
        mono: true,
      })
    }

    if (transport.mode) {
      transportItems.push({
        id: 'mode',
        label: m.proxies_node_inspector_field_mode(),
        value: transport.mode,
      })
    }

    if (transport.httpMethod) {
      transportItems.push({
        id: 'httpMethod',
        label: 'HTTP method',
        value: transport.httpMethod,
        mono: true,
      })
    }

    if (transport.v2rayHttpUpgrade != null) {
      transportItems.push({
        id: 'v2rayHttpUpgrade',
        label: 'HTTP upgrade',
        value: boolLabel(transport.v2rayHttpUpgrade),
      })
    }

    if (transport.earlyDataHeader) {
      transportItems.push({
        id: 'earlyDataHeader',
        label: 'Early-data header',
        value: transport.earlyDataHeader,
        mono: true,
      })
    }

    if (transport.maxEarlyData != null) {
      transportItems.push({
        id: 'maxEarlyData',
        label: 'Max early data',
        value: String(transport.maxEarlyData),
        mono: true,
      })
    }
  }

  const securityItems: FieldItem[] = []
  const security = protocolSpec.security

  if (security) {
    if (security.tls != null) {
      securityItems.push({
        id: 'tls',
        label: m.proxies_node_inspector_field_tls(),
        value: boolLabel(security.tls),
      })
    }

    if (security.reality) {
      securityItems.push({
        id: 'reality',
        label: m.proxies_node_inspector_field_reality(),
        value: boolLabel(true),
      })
    }

    if (security.sni) {
      securityItems.push({
        id: 'sni',
        label: m.proxies_node_inspector_field_sni(),
        value: security.sni,
        mono: true,
      })
    }

    if (security.alpn.length > 0) {
      securityItems.push({
        id: 'alpn',
        label: m.proxies_node_inspector_field_alpn(),
        value: security.alpn.join(', '),
        mono: true,
      })
    }

    if (security.clientFingerprint) {
      securityItems.push({
        id: 'clientFingerprint',
        label: m.proxies_node_inspector_field_fingerprint(),
        value: security.clientFingerprint,
        mono: true,
      })
    }

    if (security.skipCertVerify != null) {
      securityItems.push({
        id: 'skipCertVerify',
        label: m.proxies_node_inspector_field_skip_cert_verify(),
        value: boolLabel(security.skipCertVerify),
      })
    }

    if (security.cipher) {
      securityItems.push({
        id: 'cipher',
        label: m.proxies_node_inspector_field_cipher(),
        value: security.cipher,
        mono: true,
      })
    }

    if (security.flow) {
      securityItems.push({
        id: 'flow',
        label: m.proxies_node_inspector_field_flow(),
        value: security.flow,
        mono: true,
      })
    }

    if (security.congestionController) {
      securityItems.push({
        id: 'congestionController',
        label: m.proxies_node_inspector_field_congestion(),
        value: security.congestionController,
        mono: true,
      })
    }

    if (security.obfs) {
      securityItems.push({
        id: 'obfs',
        label: m.proxies_node_inspector_field_obfs(),
        value: security.obfs,
        mono: true,
      })
    }

    if (security.version) {
      securityItems.push({
        id: 'version',
        label: 'Version',
        value: security.version,
        mono: true,
      })
    }
  }

  const smuxItems: FieldItem[] = []
  const smux = protocolSpec.smux

  if (smux) {
    smuxItems.push({
      id: 'smuxEnabled',
      label: m.proxies_node_inspector_field_smux(),
      value: boolLabel(smux.enabled),
    })

    if (smux.protocol) {
      smuxItems.push({
        id: 'smuxProtocol',
        label: 'SMUX protocol',
        value: smux.protocol,
        mono: true,
      })
    }

    if (smux.maxConnections != null) {
      smuxItems.push({
        id: 'smuxMaxConnections',
        label: 'Max connections',
        value: String(smux.maxConnections),
        mono: true,
      })
    }

    if (smux.minStreams != null) {
      smuxItems.push({
        id: 'smuxMinStreams',
        label: 'Min streams',
        value: String(smux.minStreams),
        mono: true,
      })
    }

    if (smux.maxStreams != null) {
      smuxItems.push({
        id: 'smuxMaxStreams',
        label: 'Max streams',
        value: String(smux.maxStreams),
        mono: true,
      })
    }

    if (smux.padding != null) {
      smuxItems.push({
        id: 'smuxPadding',
        label: 'SMUX padding',
        value: boolLabel(smux.padding),
      })
    }
  }

  const extraItems: FieldItem[] = protocolSpec.extraFields.map((field) => ({
    id: `extra-${field.key}`,
    label: field.key,
    value: field.value,
    mono: true,
  }))

  return (
    <InspectorSection
      title={m.proxies_node_inspector_section_protocol()}
      data-slot="node-inspector-protocol"
    >
      <FieldGroup
        slot="node-inspector-protocol-endpoint"
        items={endpointItems}
      />
      <FieldGroup
        slot="node-inspector-protocol-transport"
        items={transportItems}
      />
      <FieldGroup
        slot="node-inspector-protocol-security"
        items={securityItems}
      />
      <FieldGroup slot="node-inspector-protocol-smux" items={smuxItems} />
      <FieldGroup slot="node-inspector-protocol-extra" items={extraItems} />
    </InspectorSection>
  )
}
