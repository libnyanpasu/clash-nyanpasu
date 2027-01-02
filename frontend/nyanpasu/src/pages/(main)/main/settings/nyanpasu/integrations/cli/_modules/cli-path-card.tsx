import { AnimatePresence } from 'motion/react'
import { AnimatedItem } from '@nyanpasu/ui/animated-item'
import {
  ItemDescription,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
} from '@nyanpasu/ui/item-group'
import { m } from '@/paraglide/messages'
import type { CliPathReport } from '@nyanpasu/rpc/types'
import CommandCard from '../../_modules/command-card'

function PathNote({ report }: { report: CliPathReport }) {
  // An app started from Finder does not see the terminal's PATH, so macOS cannot tell.
  if (report.on_path == null) {
    return (
      <ItemDescription data-slot="integrations-cli-path-unknown">
        {m.settings_integrations_cli_path_unknown()}
      </ItemDescription>
    )
  }

  return (
    <ItemDescription
      className="text-warn select-text"
      data-slot="integrations-cli-not-on-path"
      role="note"
    >
      {m.settings_integrations_cli_not_on_path({
        link: report.link ?? report.executable,
      })}
    </ItemDescription>
  )
}

/** The commands that put the tool on PATH by hand, or `null` when none would help. */
function manualPathCards(report: CliPathReport | undefined) {
  if (!report?.path_command && !report?.system_command) {
    return null
  }

  if (report.state === 'not_installed' && report.link == null) {
    return (
      <CommandCard
        data-slot="integrations-cli-path-card"
        title={m.settings_integrations_cli_add_to_path_title()}
        description={m.settings_integrations_cli_path_windows()}
        command={report.path_command ?? ''}
        copiedMessage={m.settings_integrations_cli_copied()}
      />
    )
  }

  if (report.state !== 'linked' || report.on_path === true) {
    return null
  }

  return (
    <>
      {report.path_command != null && (
        <CommandCard
          data-slot="integrations-cli-path-card"
          title={m.settings_integrations_cli_path_title()}
          command={report.path_command}
          copiedMessage={m.settings_integrations_cli_copied()}
        >
          <PathNote report={report} />
        </CommandCard>
      )}

      {report.system_command != null && (
        <CommandCard
          data-slot="integrations-cli-system-card"
          title={m.settings_integrations_cli_system_title()}
          description={m.settings_integrations_cli_system_command()}
          command={report.system_command}
          copiedMessage={m.settings_integrations_cli_copied()}
        />
      )}
    </>
  )
}

export default function CliPathCards({
  report,
}: {
  report: CliPathReport | undefined
}) {
  const cards = manualPathCards(report)

  // The report arrives after the page and can change while it is open.
  return (
    <AnimatePresence initial={false}>
      {cards != null && (
        <AnimatedItem key="manual-path">
          <ItemSection
            className="pb-4"
            data-slot="integrations-cli-manual-path"
          >
            <ItemSectionHeader>
              <ItemSectionTitle>
                {m.settings_integrations_cli_manual_path()}
              </ItemSectionTitle>
            </ItemSectionHeader>

            <div className="flex flex-col gap-2">{cards}</div>
          </ItemSection>
        </AnimatedItem>
      )}
    </AnimatePresence>
  )
}
