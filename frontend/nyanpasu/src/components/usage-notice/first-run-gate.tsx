import ShieldRounded from '~icons/material-symbols/shield-rounded'
import { PropsWithChildren, useEffect, useState } from 'react'
import { Button } from '@nyanpasu/ui/button'
import { EmptyState } from '@nyanpasu/ui/empty-state'
import { LoadingIndicator } from '@nyanpasu/ui/loading-indicator'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { DefaultHeader, MacOSHeader } from '@/components/window/system-titlebar'
import { m } from '@/paraglide/messages'
import { useLockFn } from '@nyanpasu/hooks'
import { usePlatform } from '@nyanpasu/platform/react'
import { useRpc, useUsageNoticeRequired } from '@nyanpasu/query'

function GateFrame({ children }: PropsWithChildren) {
  const platform = usePlatform()
  const Header = platform.clientOs === 'macos' ? MacOSHeader : DefaultHeader
  return (
    <div
      data-slot="first-run-gate"
      className="bg-surface-container-low text-on-surface dark:bg-surface flex h-dvh min-w-0 flex-col"
    >
      {platform.surface === 'desktop' && (
        <Header>
          <span data-tauri-drag-region className="text-sm font-medium">
            Clash Nyanpasu
          </span>
        </Header>
      )}
      <main className="flex min-h-0 flex-1 flex-col">
        <ScrollArea
          fade="vertical"
          fadeSize={24}
          className="min-h-0 flex-1"
          viewportClassName="overscroll-none"
        >
          <div className="flex min-h-full items-center justify-center p-4">
            {children}
          </div>
        </ScrollArea>
      </main>
    </div>
  )
}

export function FirstRunGate({ children }: PropsWithChildren) {
  const required = useUsageNoticeRequired()
  const platform = usePlatform()
  const rpc = useRpc()
  const [entryFailed, setEntryFailed] = useState(false)
  const continueSetup = useLockFn(async () => {
    setEntryFailed(false)
    try {
      await rpc.createMainWindow()
    } catch (error) {
      console.error('[first-run] failed to open first-run setup', error)
      setEntryFailed(true)
    }
  })

  useEffect(() => {
    if (required.error) {
      console.error(
        '[first-run] failed to query the entry gate',
        required.error,
      )
    }
  }, [required.error])

  // A confirmed gate decision survives a failed refresh in this host session.
  if (required.data === false) return children
  if (required.isError) {
    return (
      <GateFrame>
        <EmptyState
          message={
            <span role="alert">{m.first_run_notice_status_failed()}</span>
          }
        >
          <Button
            type="button"
            variant="stroked"
            onClick={() => required.refetch()}
          >
            {m.first_run_notice_retry()}
          </Button>
        </EmptyState>
      </GateFrame>
    )
  }
  if (required.isPending) {
    return (
      <GateFrame>
        <LoadingIndicator />
      </GateFrame>
    )
  }
  return (
    <GateFrame>
      <EmptyState
        icon={ShieldRounded}
        className="max-w-xl"
        message={
          <h1 className="text-on-surface text-xl font-semibold">
            {m.first_run_gate_browser()}
          </h1>
        }
        description={m.first_run_gate_description()}
      >
        {platform.surface === 'desktop' && (
          <Button
            type="button"
            variant="flat"
            className="min-h-12"
            onClick={continueSetup}
          >
            {m.first_run_gate_desktop_action()}
          </Button>
        )}
        {entryFailed && (
          <p role="alert" className="text-error text-sm">
            {m.first_run_gate_desktop_failed()}
          </p>
        )}
      </EmptyState>
    </GateFrame>
  )
}
