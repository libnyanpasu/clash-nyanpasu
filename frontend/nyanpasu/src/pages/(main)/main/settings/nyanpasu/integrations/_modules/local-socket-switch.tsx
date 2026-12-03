import { ItemSwitch } from '@nyanpasu/ui/item-group'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { useLocalSocket } from '@nyanpasu/query'

function LocalSocketDescription({
  enabled,
  socket,
}: {
  enabled: boolean
  socket: ReturnType<typeof useLocalSocket>
}) {
  if (socket.setEnabled.error) {
    return (
      <span className="text-error" role="alert">
        {m.settings_integrations_local_socket_failed({
          error: formatError(socket.setEnabled.error),
        })}
      </span>
    )
  }

  if (socket.status.data?.fault) {
    return (
      <span className="text-error" role="alert">
        {m.settings_integrations_local_socket_fault()}
      </span>
    )
  }

  if (socket.status.isError) {
    return (
      <span className="text-error" role="alert">
        {m.settings_integrations_local_socket_status_error()}
      </span>
    )
  }

  if (!enabled) {
    return (
      <span className="text-warn">
        {m.settings_integrations_local_socket_off()}
      </span>
    )
  }

  return m.settings_integrations_local_socket_on()
}

/**
 * Lets programs of this system user, the command-line tool and the agents that run it, reach the
 * app through its local socket. It is off by default, and the tool cannot turn it on itself
 * because it connects through it.
 */
export default function LocalSocketSwitch() {
  const socket = useLocalSocket()

  // The committed setting: a listener that failed to bind leaves it on, and the user can still
  // turn it off.
  const enabled = socket.enabled ?? false

  return (
    <ItemSwitch
      data-slot="integrations-local-socket"
      title={m.settings_integrations_local_socket_title()}
      description={<LocalSocketDescription enabled={enabled} socket={socket} />}
      checked={enabled}
      disabled={socket.enabled == null}
      loading={socket.setEnabled.isPending}
      onCheckedChange={(next) => socket.setEnabled.mutate(next)}
    />
  )
}
