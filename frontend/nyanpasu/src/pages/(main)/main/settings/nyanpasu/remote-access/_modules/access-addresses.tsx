import { useState } from 'react'
import { Button } from '@nyanpasu/ui/button'
import { InlineCode } from '@nyanpasu/ui/code-block'
import { CopyButton } from '@nyanpasu/ui/copy-button'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { writeClipboardText } from '@/utils/clipboard'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import { useLocalNetworks, useRemoteAccess } from '@nyanpasu/query'
import {
  ItemLabel,
  ItemLabelDescription,
  ItemLabelText,
  SettingsCard,
  SettingsCardContent,
} from '../../../../_modules/settings-card'
import OpenRouterWebUi from './open-router-web-ui'

/**
 * The addresses the running server answers at: this computer's loopback, then every address of
 * this computer the listen scope reaches. A router's loopback is left out, since the visitor's
 * browser would look for it on their own computer. Shown only while the server listens.
 */
export default function AccessAddresses() {
  const { status, http, openInBrowser } = useRemoteAccess()
  const isOpenwrt = useMatchesPlatform('openwrt')
  const [error, setError] = useState<string | null>(null)

  const listen = http?.listen ?? 'local'
  const lanAllow = http?.lan_allow ?? []
  const running = status.data?.enabled === true && status.data.port != null
  const networks = useLocalNetworks({
    enabled: running && listen !== 'local',
  })

  if (!running || status.data?.port == null) {
    return null
  }

  const scheme = status.data.tls ? 'https' : 'http'
  const port = status.data.port
  const reached =
    listen === 'local'
      ? []
      : (networks.data ?? []).filter(
          ({ network }) => listen === 'any' || lanAllow.includes(network),
        )
  const addresses = [
    ...(isOpenwrt
      ? []
      : [
          {
            url: `${scheme}://127.0.0.1:${port}/`,
            detail: m.settings_remote_access_address_this_computer(),
          },
        ]),
    ...reached.map(({ address, interface: name }) => ({
      url: `${scheme}://${address}:${port}/`,
      detail: name,
    })),
  ]

  const copy = async (url: string) => {
    setError(null)
    try {
      await writeClipboardText(url)
    } catch (failure) {
      setError(formatError(failure))
      throw failure
    }
  }

  return (
    <SettingsCard data-slot="remote-access-addresses">
      <SettingsCardContent>
        <ItemLabel>
          <ItemLabelText>
            {m.settings_remote_access_addresses_title()}
          </ItemLabelText>

          <ItemLabelDescription>
            {listen === 'local'
              ? isOpenwrt
                ? m.settings_remote_access_addresses_router_description()
                : m.settings_remote_access_addresses_local_description()
              : m.settings_remote_access_addresses_network_description()}
          </ItemLabelDescription>
        </ItemLabel>

        <ul className="flex flex-col gap-1">
          {addresses.map(({ url, detail }) => (
            <li
              key={url}
              className="flex items-center gap-3"
              data-slot="remote-access-address"
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <InlineCode className="w-fit max-w-full text-sm break-all select-text">
                  {url}
                </InlineCode>

                <span className="text-on-surface-variant text-xs">
                  {detail}
                </span>
              </span>

              <CopyButton
                value={url}
                aria-label={`${m.common_copy()} ${url}`}
                onCopy={() => copy(url)}
              />
            </li>
          ))}
        </ul>

        {isOpenwrt ? (
          <OpenRouterWebUi port={port} />
        ) : (
          <div>
            <Button
              variant="flat"
              data-slot="remote-access-open"
              disabled={openInBrowser.isPending}
              onClick={() => {
                setError(null)
                openInBrowser.mutate(undefined, {
                  onError: (failure) => setError(formatError(failure)),
                })
              }}
            >
              {m.settings_remote_access_open()}
            </Button>
          </div>
        )}

        {error && (
          <p role="alert" className="text-error text-sm">
            {error}
          </p>
        )}
      </SettingsCardContent>
    </SettingsCard>
  )
}
