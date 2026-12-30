import BugReportRounded from '~icons/material-symbols/bug-report-rounded'
import DescriptionRounded from '~icons/material-symbols/description-rounded'
import HelpRounded from '~icons/material-symbols/help-rounded'
import InfoRounded from '~icons/material-symbols/info-rounded'
import {
  MenubarContent,
  MenubarGroup,
  MenubarMenu,
  MenubarTrigger,
} from '@nyanpasu/ui/menubar'
import { useCapabilities } from '@/components/auth/capabilities'
import { m } from '@/paraglide/messages'
import { rpc } from '@/services/rpc'
import { hasDesktopNativeBridge } from '@/services/runtime'
import { useLockFn } from '@nyanpasu/hooks'
import { createBrowserAdapter } from '@nyanpasu/platform'
import { useRuntime } from '@nyanpasu/platform/react'
import { Link } from '@tanstack/react-router'
import { useHeaderMenuPrimitives } from './header-menu-primitives'
import { openIssueReport, openRepositoryIssues, openWiki } from './help-links'

const WikiItem = () => {
  const { mode, Item } = useHeaderMenuPrimitives()
  const handleClick = useLockFn(openWiki)

  return (
    <Item onSelect={handleClick}>
      {mode === 'launcher' && (
        <HelpRounded className="size-5 shrink-0" aria-hidden="true" />
      )}
      <span>{m.header_help_action_wiki()}</span>
    </Item>
  )
}

const IssuesItem = () => {
  const { mode, Item } = useHeaderMenuPrimitives()
  const { canCall } = useCapabilities()
  // Only a host that offers `report_issue` can prefill the report.
  const handleClick = useLockFn(
    canCall('report_issue') ? openIssueReport : openRepositoryIssues,
  )

  return (
    <Item onSelect={handleClick}>
      {mode === 'launcher' && (
        <BugReportRounded className="size-5 shrink-0" aria-hidden="true" />
      )}
      <span>{m.header_help_action_issues()}</span>
    </Item>
  )
}

const CollectLogItem = () => {
  const { mode, Item } = useHeaderMenuPrimitives()
  const runtime = useRuntime()
  const { bridge, platform } = runtime
  const handleClick = useLockFn(async () => {
    if (import.meta.env.VITE_NYANPASU_BACKEND === 'mock') {
      const payload = JSON.stringify(
        {
          demo: true,
          collectedAt: new Date().toISOString(),
          platform,
          coreStatus: await rpc.getCoreStatus(),
          logs: (
            await rpc.queryCoreLogs({
              direction: 'before',
              keyword: '',
              limit: 50,
            })
          ).rows,
        },
        null,
        2,
      )
      const blob = new Blob([payload], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      try {
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = 'clash-nyanpasu-demo-logs.json'
        anchor.click()
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
      return
    }

    if (!hasDesktopNativeBridge(runtime)) {
      createBrowserAdapter(runtime)?.download('/bridge/logs/archive')
      return
    }

    await rpc.collectLogs()
  })

  // Neither a LuCI dialog nor the mobile app has an archive route to download from.
  if (bridge === 'luci' || platform.surface === 'mobile') return null

  return (
    <Item onSelect={handleClick}>
      {mode === 'launcher' && (
        <DescriptionRounded className="size-5 shrink-0" aria-hidden="true" />
      )}
      <span>{m.header_help_action_collect_logs()}</span>
    </Item>
  )
}

export function HeaderHelpItems() {
  const { mode, Item } = useHeaderMenuPrimitives()

  return (
    <>
      <WikiItem />

      <IssuesItem />

      <CollectLogItem />

      <Item asChild>
        <Link to="/main/settings/about">
          {mode === 'launcher' && (
            <InfoRounded className="size-5 shrink-0" aria-hidden="true" />
          )}
          <span>{m.header_help_action_about()}</span>
        </Link>
      </Item>
    </>
  )
}

export default function HeaderHelpAction() {
  return (
    <MenubarMenu value="help">
      <MenubarTrigger className="min-h-8 py-1">
        {m.header_help_action_title()}
      </MenubarTrigger>

      <MenubarContent>
        <MenubarGroup>
          <HeaderHelpItems />
        </MenubarGroup>
      </MenubarContent>
    </MenubarMenu>
  )
}
