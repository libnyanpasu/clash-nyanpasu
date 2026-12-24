import ExpandMoreRounded from '~icons/material-symbols/expand-more-rounded'
import type { ReactNode } from 'react'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@nyanpasu/ui/collapsible'
import { ItemDescription } from '@nyanpasu/ui/item-group'
import { m } from '@/paraglide/messages'
import type { CliPathReport } from '@nyanpasu/rpc/types'
import CommandCard from './command-card'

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

function ManualPath({ children }: { children: ReactNode }) {
  return (
    <Collapsible data-slot="integrations-cli-manual-path">
      <CollapsibleTrigger className="group text-primary min-h-12 justify-start text-sm font-medium">
        <ExpandMoreRounded
          aria-hidden="true"
          className="size-5 transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none"
        />
        {m.settings_integrations_cli_manual_path()}
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-2">
        {children}
      </CollapsibleContent>
    </Collapsible>
  )
}

export default function CliPathCards({
  report,
}: {
  report: CliPathReport | undefined
}) {
  if (!report?.path_command && !report?.system_command) {
    return null
  }

  if (report.state === 'not_installed' && report.link == null) {
    return (
      <ManualPath>
        <CommandCard
          data-slot="integrations-cli-path-card"
          title={m.settings_integrations_cli_add_to_path_title()}
          description={m.settings_integrations_cli_path_windows()}
          command={report.path_command ?? ''}
          copiedMessage={m.settings_integrations_cli_copied()}
        />
      </ManualPath>
    )
  }

  if (report.state !== 'linked' || report.on_path === true) {
    return null
  }

  return (
    <ManualPath>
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
    </ManualPath>
  )
}
