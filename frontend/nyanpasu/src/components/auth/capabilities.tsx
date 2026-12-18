import {
  createContext,
  useContext,
  useMemo,
  type PropsWithChildren,
  type ReactNode,
} from 'react'
import type {
  Access,
  DescribedCommand,
  Principal,
  Resource,
  RpcDescribeResponse,
} from '@nyanpasu/rpc/types'

export type RpcDescribeCommand = DescribedCommand
export type RpcDescribeSnapshot = RpcDescribeResponse
export type RpcPrincipal = Principal

/** A permission written as the backend displays it, such as `proxy:write`. */
export type PermissionName = `${Resource}:${Access}`

/** The levels a caller holds, by resource; a resource that is not listed is not held. */
export type HeldPermissions = RpcDescribeResponse['permissions']

/**
 * Whether `held` satisfies `required`: `write` includes `read`, and every
 * resolved caller holds `meta:read`.
 */
export function permits(held: HeldPermissions, required: PermissionName) {
  const [resource, access] = required.split(':') as [Resource, Access]
  if (resource === 'meta' && access === 'read') {
    return true
  }
  const level = held[resource]
  return level === 'write' || level === access
}

/** Whether `snapshot` allows invoking the named RPC command. */
export function canCallCommand(
  snapshot: RpcDescribeResponse,
  name: string,
): boolean {
  const command = snapshot.commands.find((item) => item.name === name)
  if (!command || !command.allowed) return false
  const isDesktop = snapshot.principal.kind === 'desktop'
  const permission: PermissionName = `${command.permission.resource}:${command.permission.access}`
  return (
    permits(snapshot.permissions, permission) &&
    (!permission.startsWith('remote:') || isDesktop)
  )
}

export const CapabilitiesContext = createContext<RpcDescribeResponse | null>(
  null,
)

export function CapabilitiesProvider({
  snapshot,
  children,
}: PropsWithChildren<{ snapshot: RpcDescribeResponse }>) {
  return (
    <CapabilitiesContext.Provider value={snapshot}>
      {children}
    </CapabilitiesContext.Provider>
  )
}

/** The immutable capability snapshot of this page runtime. */
export function useCapabilities() {
  const snapshot = useContext(CapabilitiesContext)
  if (!snapshot) {
    throw new Error('useCapabilities must be used within an AuthBootstrapGate')
  }

  return useMemo(() => {
    const { principal, role, permissions, transport, commands, server } =
      snapshot
    // `remote` controls exist only in the desktop app.
    const isDesktop = principal.kind === 'desktop'
    const isHeadless = server.kind === 'headless'
    const hasPermission = (permission: PermissionName) =>
      permits(permissions, permission) &&
      (!permission.startsWith('remote:') || isDesktop)
    const byName = new Map(commands.map((command) => [command.name, command]))

    return {
      principal,
      role,
      permissions,
      transport,
      commands,
      server,
      isDesktop,
      isHeadless,
      hasPermission,
      /** Whether every permission in `required` is held. */
      hasPermissions: (required: readonly PermissionName[]) =>
        required.every(hasPermission),
      canCall: (name: string) => {
        const command = byName.get(name)
        return (
          !!command &&
          command.allowed &&
          hasPermission(
            `${command.permission.resource}:${command.permission.access}`,
          )
        )
      },
      /** Whether mutation controls guarded by `permission` must be unavailable. */
      isReadOnly: (permission: PermissionName) => !hasPermission(permission),
    }
  }, [snapshot])
}

export type Capabilities = ReturnType<typeof useCapabilities>

type RequireCapabilityProps = PropsWithChildren<
  { fallback?: ReactNode } & (
    | {
        permission: PermissionName
        permissions?: never
        command?: never
        commands?: never
      }
    | {
        permissions: readonly PermissionName[]
        permission?: never
        command?: never
        commands?: never
      }
    | {
        command: string
        commands?: never
        permission?: never
        permissions?: never
      }
    | {
        commands: readonly string[]
        command?: never
        permission?: never
        permissions?: never
      }
  )
>

/** Renders `children` only when the caller holds the permissions or may call the command(s). */
export function RequireCapability({
  permission,
  permissions,
  command,
  commands,
  fallback = null,
  children,
}: RequireCapabilityProps) {
  const capabilities = useCapabilities()
  const allowed =
    permission !== undefined
      ? capabilities.hasPermission(permission)
      : permissions !== undefined
        ? capabilities.hasPermissions(permissions)
        : command !== undefined
          ? capabilities.canCall(command)
          : commands.every(capabilities.canCall)

  return <>{allowed ? children : fallback}</>
}
