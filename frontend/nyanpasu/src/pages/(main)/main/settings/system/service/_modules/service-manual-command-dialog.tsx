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
import {
  useServiceOperation,
  type ServiceOperation,
} from './service-operation-context'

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

/**
 * The service command that does what `operation` does, or `null` when none can
 * be offered: the service mode switches are settings of the app, and outside
 * Windows `update` takes a user and a data directory this page does not know.
 */
export function manualServiceCommand(
  operation: ServiceOperation,
  isWindows: boolean,
) {
  switch (operation) {
    case 'install':
    case 'start':
    case 'stop':
    case 'restart':
    case 'uninstall':
      return operation
    case 'update':
      return isWindows ? operation : null
    case 'enable_mode':
    case 'disable_mode':
      return null
  }
}

/** The commands to run by hand. Must be rendered inside the `Dialog` that opens it. */
export function ServiceManualCommandDialog() {
  const platform = usePlatform()
  const isWindows =
    platform.surface === 'desktop' && platform.clientOs === 'windows'

  const view = useServiceView()
  const { failure } = useServiceOperation()
  const { data: serviceInstallPrompt } = useServicePrompt()
  const { data: coreDir } = useCoreDir()

  const userOperationCommands = useMemo(() => {
    if (platform.surface !== 'desktop' || platform.clientOs === 'unknown') {
      return ''
    }

    // A failed operation asks for its own command. Without one, offer what
    // the service's state calls for next.
    const operation =
      (failure && manualServiceCommand(failure.operation, isWindows)) ??
      (view.kind === 'loading'
        ? null
        : view.kind === 'not_installed'
          ? 'install'
          : view.kind === 'ready'
            ? 'stop'
            : 'start')

    if (operation === null) {
      return ''
    }

    // Installing takes arguments, so the backend words the whole command.
    if (operation === 'install') {
      return serviceInstallPrompt
        ? `cd "${coreDir}"\n${serviceInstallPrompt}`
        : ''
    }

    const prefix = isWindows ? '' : 'sudo '

    return `cd "${coreDir}"\n${prefix}./nyanpasu-service ${operation}`
  }, [view.kind, failure, serviceInstallPrompt, coreDir, platform, isWindows])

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
