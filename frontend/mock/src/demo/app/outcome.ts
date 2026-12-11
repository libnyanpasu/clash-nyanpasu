import type {
  RpcUnitMutationOutcome_Serialize,
  StateChanged,
} from '@nyanpasu/rpc/types'
import type { MockContext } from '../../backend'
import type { DemoWorld } from '../world'

type ConfigDomain = 'application' | 'clash'

/**
 * Commits a configuration change the way the backend does: the domain takes
 * the next source version and the page is told which state to read again.
 */
export function commitConfig(
  { world, events }: MockContext<DemoWorld>,
  domain: ConfigDomain,
): RpcUnitMutationOutcome_Serialize {
  const versions = world.app.sourceVersions
  const sourceVersion = ++versions[domain]
  const changed: StateChanged =
    domain === 'application'
      ? { kind: 'nyanpasu_config' }
      : { kind: 'clash_config' }
  events.stateChangedEvent.emit(changed)
  return {
    status: 'committed',
    value: null,
    commits: [
      {
        operation_id: null,
        domain,
        source_version: sourceVersion,
        runtime: 'applied',
      },
    ],
    notifications_pending: false,
  }
}
