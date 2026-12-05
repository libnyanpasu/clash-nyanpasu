import { useMemo } from 'react'
import { CopyButton } from '@nyanpasu/ui/copy-button'
import {
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@nyanpasu/ui/dialog'
import { HighlightedCode } from '@/components/ui/highlighted-code'
import { m } from '@/paraglide/messages'
import { writeClipboardText } from '@/utils/clipboard'
import { usePlatform } from '@nyanpasu/platform/react'
import { useCoreDir, useServicePrompt, useServiceView } from '@nyanpasu/query'

const ServicePromptCode = ({ code }: { code: string }) => {
  return (
    <HighlightedCode
      code={code}
      lang="bash"
      variant="outlined"
      className="select-text"
      contentProps={{
        className: 'bg-surface-container-lowest p-2',
      }}
    />
  )
}

/** The commands to run by hand. Must be rendered inside the `Dialog` that opens it. */
export function ServiceManualCommandDialog() {
  const platform = usePlatform()
  const isWindows =
    platform.surface === 'desktop' && platform.clientOs === 'windows'

  const view = useServiceView()
  const { data: serviceInstallPrompt } = useServicePrompt()
  const { data: coreDir } = useCoreDir()

  const userOperationCommands = useMemo(() => {
    if (platform.surface !== 'desktop' || platform.clientOs === 'unknown') {
      return ''
    }

    if (view.kind === 'not_installed' && serviceInstallPrompt) {
      return `cd "${coreDir}"\n${serviceInstallPrompt}`
    }

    if (view.kind !== 'loading' && view.kind !== 'not_installed') {
      const operation = view.kind === 'ready' ? 'stop' : 'start'
      const prefix = isWindows ? '' : 'sudo '

      return `cd "${coreDir}"\n${prefix}./nyanpasu-service ${operation}`
    }

    return ''
  }, [view.kind, serviceInstallPrompt, coreDir, platform, isWindows])

  return (
    <DialogContent size="2xl">
      <DialogHeader>
        <DialogTitle>
          {m.settings_system_proxy_system_service_ctrl_manual_command()}
        </DialogTitle>
      </DialogHeader>

      <DialogBody>
        <p className="leading-6">
          {m.settings_system_proxy_system_service_ctrl_manual_operation_prompt()}
        </p>

        <ServicePromptCode code={userOperationCommands} />
      </DialogBody>

      <DialogFooter>
        <DialogClose>{m.common_close()}</DialogClose>

        <CopyButton
          variant="flat"
          disabled={!userOperationCommands}
          onCopy={async () => {
            await writeClipboardText(userOperationCommands)
          }}
        >
          {m.common_copy()}
        </CopyButton>
      </DialogFooter>
    </DialogContent>
  )
}
