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
import { useCapabilities } from '@/components/auth/capabilities'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import {
  useCliIntegration,
  useInstallCli,
  useIsAppImage,
  useSetCliUserPath,
} from '@nyanpasu/query'

export type CliInstall = ReturnType<typeof useInstallCli>

function CliToolRow({
  description,
  children,
}: {
  description: ReactNode
  children?: ReactNode
}) {
  return (
    <Item data-slot="integrations-cli-tool" className="flex-wrap">
      <ItemLeading variant="tonal">
        <TerminalRounded />
      </ItemLeading>

      <ItemContent className="basis-44">
        <ItemTitle>nyanpasu-cli</ItemTitle>

        <ItemDescription className="wrap-anywhere select-text">
          {description}
        </ItemDescription>
      </ItemContent>

      {children != null && (
        <ItemTrailing className="ml-auto">{children}</ItemTrailing>
      )}
    </Item>
  )
}

function ErrorText({ children }: { children: ReactNode }) {
  return (
    <span
      className="text-error block"
      data-slot="integrations-cli-error"
      role="alert"
    >
      {children}
    </span>
  )
}

function WindowsPathItem({
  added,
  executable,
}: {
  added: boolean
  executable: string
}) {
  const canWrite = useCapabilities().hasPermission('system:write')
  const change = useSetCliUserPath()

  const status = added
    ? m.settings_integrations_cli_user_path({ path: executable })
    : m.settings_integrations_cli_not_on_path_windows()
  const label = added
    ? m.settings_integrations_cli_remove_path()
    : m.settings_integrations_cli_add_to_path_title()

  return (
    <CliToolRow
      description={
        <>
          {status}
          {change.isSuccess && (
            <span className="block" role="status">
              {m.settings_integrations_cli_restart_terminal()}
            </span>
          )}
          {change.error && (
            <ErrorText>
              {m.settings_integrations_cli_path_failed({
                error: formatError(change.error),
              })}
            </ErrorText>
          )}
        </>
      }
    >
      <Button
        variant="tonal"
        disabled={!canWrite}
        loading={change.isPending}
        onClick={() => change.mutate(!added)}
      >
        {label}
      </Button>
    </CliToolRow>
  )
}

/** Only a persisted user entry can be removed here. System entries stay read-only. */
export default function CliToolItem({
  install,
  integration,
}: {
  install: CliInstall
  integration: ReturnType<typeof useCliIntegration>
}) {
  const isMacos = useMatchesPlatform({ surface: 'desktop', clientOs: 'macos' })
  const isWindows = useMatchesPlatform({
    surface: 'desktop',
    clientOs: 'windows',
  })
  const { data: isAppImage } = useIsAppImage()
  const canWrite = useCapabilities().hasPermission('system:write')
  const links = isMacos || !!isAppImage

  const installButton = (label: string) => (
    <Button
      variant="tonal"
      disabled={!canWrite}
      loading={install.isPending}
      onClick={() => install.mutate()}
    >
      {label}
    </Button>
  )

  if (install.error) {
    return (
      <CliToolRow
        description={
          <ErrorText>
            {m.settings_integrations_cli_failed({
              error: formatError(install.error),
            })}
          </ErrorText>
        }
      >
        {installButton(m.settings_integrations_cli_retry())}
      </CliToolRow>
    )
  }

  if (integration.error) {
    return (
      <CliToolRow
        description={
          <ErrorText>
            {m.settings_integrations_cli_check_failed({
              error: formatError(integration.error),
            })}
          </ErrorText>
        }
      />
    )
  }

  const report = integration.data?.cli

  if (!report) {
    return <CliToolRow description={m.settings_integrations_cli_checking()} />
  }

  if (report.state === 'on_path') {
    return (
      <CliToolRow
        description={m.settings_integrations_cli_on_path({
          path: report.executable,
        })}
      />
    )
  }

  if (isWindows) {
    return (
      <WindowsPathItem
        added={report.state === 'user_path'}
        executable={report.executable}
      />
    )
  }

  if (report.state === 'linked') {
    return (
      <CliToolRow
        description={m.settings_integrations_cli_linked({
          link: report.link ?? report.executable,
        })}
      />
    )
  }

  if (report.state === 'stale') {
    return (
      <CliToolRow description={m.settings_integrations_cli_stale()}>
        {installButton(m.settings_integrations_cli_reinstall())}
      </CliToolRow>
    )
  }

  if (report.state === 'conflict') {
    return (
      <CliToolRow
        description={m.settings_integrations_cli_conflict({
          link: report.link ?? '',
        })}
      />
    )
  }

  if (links) {
    return (
      <CliToolRow description={m.settings_integrations_cli_not_linked()}>
        {installButton(m.settings_integrations_cli_install())}
      </CliToolRow>
    )
  }

  return <CliToolRow description={m.settings_integrations_cli_bundled()} />
}
