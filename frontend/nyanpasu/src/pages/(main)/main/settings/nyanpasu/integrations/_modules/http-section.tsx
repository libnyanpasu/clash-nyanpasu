import type { ReactNode } from 'react'
import { Alert } from '@nyanpasu/ui/alert'
import {
  Item,
  ItemAction,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
  ItemTitle,
} from '@nyanpasu/ui/item-group'
import {
  RequireCapability,
  useCapabilities,
} from '@/components/auth/capabilities'
import { m } from '@/paraglide/messages'
import { useRuntime } from '@nyanpasu/platform/react'
import {
  useClashInfo,
  useHttpServerStatus,
  useRemoteAccessTokens,
} from '@nyanpasu/query'
import type { HttpServerFault } from '@nyanpasu/rpc/types'
import { Link } from '@tanstack/react-router'
import { useHttpServerOrigin } from '../../_modules/web-ui-origin'
import RpcExampleItem from './rpc-example-dialog'

type HttpServerStatusQuery = ReturnType<typeof useHttpServerStatus>

const REMOTE_ACCESS_PATH = '/main/settings/nyanpasu/remote-access'

function HttpServerDescription({
  status,
  origin,
}: {
  status: HttpServerStatusQuery
  origin: string | null
}) {
  const { bridge } = useRuntime()

  const faultMessages = {
    port_in_use: m.settings_remote_access_fault_port_in_use(),
    bind_failed: m.settings_remote_access_fault_bind_failed(),
    tls_unavailable: m.settings_remote_access_fault_tls_unavailable(),
  } satisfies Record<HttpServerFault, string>

  if (status.data?.fault) {
    return (
      <span className="text-error" role="alert">
        {faultMessages[status.data.fault]}
      </span>
    )
  }

  if (status.isError) {
    return (
      <span className="text-error" role="alert">
        {m.settings_remote_access_status_error()}
      </span>
    )
  }

  if (status.data == null) {
    return m.settings_integrations_http_server_loading()
  }

  if (status.data.url != null) {
    return m.settings_integrations_http_server_running({
      // The reported address is the router's own loopback, which a LuCI visitor cannot open.
      url: (bridge === 'luci' && origin) || status.data.url,
    })
  }

  return m.settings_integrations_http_server_off()
}

/**
 * A row leading to the remote access page, which owns what it summarizes. A caller who may not
 * manage remote access only sees the summary.
 */
function RemoteAccessRow({
  title,
  description,
  'data-slot': slot,
}: {
  title: string
  description: ReactNode
  'data-slot': string
}) {
  const { canCall } = useCapabilities()

  if (canCall('set_remote_access')) {
    return (
      <ItemAction
        asChild
        data-slot={slot}
        title={title}
        description={description}
      >
        <Link to={REMOTE_ACCESS_PATH} />
      </ItemAction>
    )
  }

  return (
    <Item data-slot={slot}>
      <ItemContent>
        <ItemTitle>{title}</ItemTitle>

        <ItemDescription>{description}</ItemDescription>
      </ItemContent>
    </Item>
  )
}

function AccessTokensItem() {
  const { query } = useRemoteAccessTokens()

  const description = () => {
    if (query.isError) {
      return m.settings_remote_access_tokens_error()
    }

    if (query.data == null) {
      return m.settings_integrations_http_server_loading()
    }

    if (query.data.length === 0) {
      return m.settings_integrations_http_tokens_none()
    }

    return m.settings_integrations_http_tokens_count({
      count: query.data.length,
    })
  }

  return (
    <RemoteAccessRow
      data-slot="integrations-access-tokens"
      title={m.settings_remote_access_tokens_title()}
      description={description()}
    />
  )
}

function ClashApiItem() {
  const { data } = useClashInfo()

  return (
    <ItemAction
      asChild
      data-slot="integrations-clash-api"
      title={m.settings_integrations_clash_api_title()}
      description={
        data?.server
          ? m.settings_integrations_clash_api_description({
              address: data.server,
            })
          : m.settings_integrations_clash_api_hint()
      }
    >
      <Link to="/main/settings/clash/control" />
    </ItemAction>
  )
}

/**
 * How programs reach the app over HTTP: the server and its tokens, which the remote access page
 * manages, an experimental call example, and the core's own API. The app's commands are not a
 * public API yet, and the note below says so.
 */
export default function HttpSection() {
  const status = useHttpServerStatus()
  const origin = useHttpServerOrigin()
  const running = status.data?.url != null

  return (
    <ItemSection data-slot="integrations-http-section">
      <ItemSectionHeader>
        <ItemSectionTitle>
          {m.settings_integrations_http_label()}
        </ItemSectionTitle>
      </ItemSectionHeader>

      <div className="flex flex-col gap-2">
        <ItemGroup>
          <RemoteAccessRow
            data-slot="integrations-http-server"
            title={m.settings_integrations_http_server_title()}
            description={
              <HttpServerDescription status={status} origin={origin} />
            }
          />

          <RequireCapability command="list_remote_access_tokens">
            <AccessTokensItem />
          </RequireCapability>

          {origin != null && <RpcExampleItem origin={origin} />}

          <RequireCapability permission="settings:read">
            <ClashApiItem />
          </RequireCapability>
        </ItemGroup>

        <Alert data-slot="integrations-public-api-note" role="note" tone="info">
          {running
            ? m.settings_integrations_http_public_api_note()
            : m.settings_integrations_http_public_api_note_off()}
        </Alert>
      </div>
    </ItemSection>
  )
}
