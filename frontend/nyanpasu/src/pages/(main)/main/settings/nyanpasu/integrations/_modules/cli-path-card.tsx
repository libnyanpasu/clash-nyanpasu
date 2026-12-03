import { ItemDescription } from '@nyanpasu/ui/item-group'
import { m } from '@/paraglide/messages'
import { useIsAppImage } from '@nyanpasu/query'
import type { CliInstallation } from '@nyanpasu/rpc/types'
import CommandCard from './command-card'

/**
 * What to do after linking the tool: add its folder to `PATH` when the shell does not search it,
 * refresh an AppImage's copy after an update, or link it for every user instead.
 */
export default function CliPathCard({
  installation,
}: {
  installation: CliInstallation | undefined
}) {
  const { data: isAppImage } = useIsAppImage()

  if (!installation) {
    return null
  }

  return (
    <CommandCard
      data-slot="integrations-cli-path-card"
      title={m.settings_integrations_cli_path_title()}
      command={installation.system_command}
      copiedMessage={m.settings_integrations_cli_copied()}
    >
      {!installation.on_path && (
        <ItemDescription
          className="text-warn select-text"
          data-slot="integrations-cli-not-on-path"
          role="note"
        >
          {m.settings_integrations_cli_not_on_path({
            link: installation.link,
          })}
        </ItemDescription>
      )}

      {isAppImage && (
        <ItemDescription data-slot="integrations-cli-appimage">
          {m.settings_integrations_cli_appimage()}
        </ItemDescription>
      )}

      <ItemDescription>
        {m.settings_integrations_cli_system_command()}
      </ItemDescription>
    </CommandCard>
  )
}
