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
import { useServicePrompt, useServiceView } from '@nyanpasu/query'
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

export function manualServiceCommand(operation: ServiceOperation) {
  if (operation === 'enable_mode' || operation === 'disable_mode') return null
  return operation
}

export function suggestedCommand(view: ReturnType<typeof useServiceView>) {
  switch (view.kind) {
    case 'not_installed':
      return 'install'
    case 'incompatible':
      return view.mismatch === 'invalid_bundle' ? null : 'update'
    case 'ready':
      return 'stop'
    case 'stopped':
    case 'exhausted':
      return 'start'
    default:
      return null
  }
}

export function ServiceManualCommandDialog() {
  const view = useServiceView()
  const { failure } = useServiceOperation()
  const operation =
    (failure && manualServiceCommand(failure.operation)) ??
    suggestedCommand(view)
  const { data } = useServicePrompt(operation)
  const userOperationCommands = operation ? (data ?? '') : ''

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
