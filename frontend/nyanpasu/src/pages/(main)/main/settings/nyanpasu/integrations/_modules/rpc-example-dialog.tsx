import { Button } from '@nyanpasu/ui/button'
import { CodeBlock, CodeBlockContent } from '@nyanpasu/ui/code-block'
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@nyanpasu/ui/dialog'
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import { m } from '@/paraglide/messages'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import { CommandCopyButton } from './command-card'

/** The file name the remote access page suggests when it exports the certificate authority. */
const AUTHORITY_FILE = 'clash-nyanpasu-local-ca.crt'

/**
 * A `curl` call of `rpc_describe` at `origin`: it only lists what the token may call, so the
 * example never changes anything. The token comes from the environment, never the command line.
 * Windows `curl` (Schannel) refuses the local authority, which has no revocation endpoint, unless
 * it skips the revocation check.
 */
function rpcExampleCommand(origin: string, https: boolean, windows: boolean) {
  return [
    `curl -sS ${new URL('bridge/rpc', origin).href} \\`,
    ...(https ? [`  --cacert ${AUTHORITY_FILE} \\`] : []),
    ...(https && windows ? ['  --ssl-no-revoke \\'] : []),
    '  -H "Authorization: Bearer $NYANPASU_TOKEN" \\',
    '  -H "Content-Type: application/json" \\',
    `  -d '{"method":"rpc_describe","params":{}}'`,
  ].join('\n')
}

/**
 * The row offering an experimental call of the HTTP server, whose methods are the app's internal
 * commands; the example itself opens in a dialog.
 */
export default function RpcExampleItem({ origin }: { origin: string }) {
  const https = new URL(origin).protocol === 'https:'
  // The computer that runs the command: the desktop's, or the one the browser runs on.
  const windows = useMatchesPlatform({ clientOs: 'windows' })
  const command = rpcExampleCommand(origin, https, windows)

  return (
    <Item data-slot="integrations-rpc-example">
      <ItemContent>
        <ItemTitle>{m.settings_integrations_http_example_title()}</ItemTitle>

        <ItemDescription>
          {m.settings_integrations_http_example_description()}
        </ItemDescription>
      </ItemContent>

      <ItemTrailing>
        <Dialog>
          <DialogTrigger asChild>
            <Button variant="tonal">
              {m.settings_integrations_http_example_view()}
            </Button>
          </DialogTrigger>

          <DialogContent data-slot="integrations-rpc-example-dialog">
            <DialogHeader>
              <DialogTitle>
                {m.settings_integrations_http_example_title()}
              </DialogTitle>
            </DialogHeader>

            <DialogBody className="gap-3">
              <p className="text-on-surface-variant text-sm">
                {m.settings_integrations_http_example_dialog_description()}
              </p>

              {/* Outlined, since the dialog has the tonal block's color. */}
              <CodeBlock variant="outlined" className="select-text">
                <CodeBlockContent data-slot="integrations-rpc-example-command">
                  {command}
                </CodeBlockContent>
              </CodeBlock>

              <p className="text-on-surface-variant text-sm">
                {m.settings_integrations_http_example_token_note()}
              </p>

              {https && (
                <p
                  className="text-on-surface-variant text-sm"
                  data-slot="integrations-rpc-example-cacert"
                >
                  {m.settings_integrations_http_example_cacert_note({
                    file: AUTHORITY_FILE,
                  })}
                </p>
              )}

              {windows && (
                <p
                  className="text-on-surface-variant text-sm"
                  data-slot="integrations-rpc-example-shell"
                >
                  {m.settings_integrations_http_example_shell_note()}
                </p>
              )}
            </DialogBody>

            <DialogFooter>
              <DialogClose>{m.common_close()}</DialogClose>

              <CommandCopyButton
                command={command}
                copiedMessage={m.settings_integrations_cli_copied()}
              />
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </ItemTrailing>
    </Item>
  )
}
