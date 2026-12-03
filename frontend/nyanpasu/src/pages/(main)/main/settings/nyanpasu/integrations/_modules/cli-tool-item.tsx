import TerminalRounded from '~icons/material-symbols/terminal-rounded'
import type { ReactNode } from 'react'
import { Button } from '@nyanpasu/ui/button'
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemLeading,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import { useInstallCli, useIsAppImage } from '@nyanpasu/query'

export type CliInstall = ReturnType<typeof useInstallCli>

function CliToolRow({
  description,
  children,
}: {
  description: ReactNode
  children?: ReactNode
}) {
  return (
    <Item data-slot="integrations-cli-tool">
      <ItemLeading variant="tonal">
        <TerminalRounded />
      </ItemLeading>

      <ItemContent>
        <ItemTitle>nyanpasu-cli</ItemTitle>

        <ItemDescription className="wrap-anywhere select-text">
          {description}
        </ItemDescription>
      </ItemContent>

      {children != null && <ItemTrailing>{children}</ItemTrailing>}
    </Item>
  )
}

/**
 * The bundled `nyanpasu-cli`. Only the macOS app and the AppImage link it onto `PATH` from here:
 * the Windows installer and the Linux packages already put the tool there.
 */
export default function CliToolItem({ install }: { install: CliInstall }) {
  const isMacos = useMatchesPlatform({ surface: 'desktop', clientOs: 'macos' })
  const { data: isAppImage } = useIsAppImage()

  if (!isMacos && !isAppImage) {
    return <CliToolRow description={m.settings_integrations_cli_bundled()} />
  }

  if (install.data) {
    return (
      <CliToolRow
        description={m.settings_integrations_cli_installed({
          link: install.data.link,
        })}
      />
    )
  }

  const installButton = (
    <Button
      variant="tonal"
      loading={install.isPending}
      onClick={() => install.mutate()}
    >
      {m.settings_integrations_cli_install()}
    </Button>
  )

  if (install.error) {
    return (
      <CliToolRow
        description={
          <span
            className="text-error"
            data-slot="integrations-cli-error"
            role="alert"
          >
            {m.settings_integrations_cli_failed({
              error: formatError(install.error),
            })}
          </span>
        }
      >
        {installButton}
      </CliToolRow>
    )
  }

  return (
    <CliToolRow description={m.settings_integrations_cli_description()}>
      {installButton}
    </CliToolRow>
  )
}
