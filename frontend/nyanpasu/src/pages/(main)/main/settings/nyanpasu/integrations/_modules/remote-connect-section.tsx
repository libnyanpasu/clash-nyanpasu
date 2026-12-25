import {
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
} from '@nyanpasu/ui/item-group'
import { m } from '@/paraglide/messages'
import { useHttpServerStatus } from '@nyanpasu/query'
import { useHttpServerOrigin } from '../../_modules/web-ui-origin'
import CommandCard from './command-card'

/**
 * The `context add` line that lets the CLI on this device reach the app: the server's origin, the pinned certificate authority when the server speaks HTTPS, and
 * the token read from standard input so it never lands in shell history.
 */
function remoteConnectCommand(origin: string, fingerprint: string | null) {
  const pin = fingerprint == null ? [] : [`  --fingerprint ${fingerprint} \\`]

  return [
    'nyanpasu-cli context add home \\',
    `  --url ${origin} \\`,
    ...pin,
    '  --token-stdin',
  ].join('\n')
}

/** In the WebUI, the command-line tool runs on the visitor's device and connects over HTTP. */
export default function RemoteConnectSection() {
  const { data: status } = useHttpServerStatus()
  const origin = useHttpServerOrigin()

  // A router that other devices cannot reach has no address to connect to.
  if (origin == null) {
    return null
  }

  return (
    <ItemSection data-slot="integrations-remote-connect-section">
      <ItemSectionHeader>
        <ItemSectionTitle>
          {m.settings_integrations_cli_label()}
        </ItemSectionTitle>
      </ItemSectionHeader>

      <ItemGroup>
        <CommandCard
          data-slot="integrations-remote-connect-card"
          title={m.settings_integrations_remote_connect_title()}
          description={m.settings_integrations_remote_connect_description()}
          command={remoteConnectCommand(
            origin,
            status?.tls?.fingerprint ?? null,
          )}
          copiedMessage={m.settings_integrations_cli_copied()}
        />
      </ItemGroup>
    </ItemSection>
  )
}
