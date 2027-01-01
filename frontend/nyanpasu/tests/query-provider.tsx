import { useState, type PropsWithChildren } from 'react'
import { ActivityProvider } from '@/components/activity/activity-provider'
import { CapabilitiesProvider } from '@/components/auth/capabilities'
import {
  KvStorageProvider,
  RpcProvider,
  type KvStoragePersistence,
} from '@nyanpasu/query/provider'
import { createRpcClient, HTTP_COMMANDS, type RpcClient } from '@nyanpasu/rpc'
import type { DescribedCommand, RpcDescribeResponse } from '@nyanpasu/rpc/types'
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'

const DEFAULT_TEST_COMMANDS: DescribedCommand[] = [
  ...HTTP_COMMANDS.map((command) => ({
    name: command.name,
    effect: command.effect,
    permission: command.permission,
    sensitive: command.sensitive,
    allowed: true,
  })),
  {
    name: 'open_that',
    effect: 'mutation',
    permission: { resource: 'settings', access: 'read' },
    sensitive: false,
    allowed: true,
  },
  ...['open_profile', 'view_profile'].map((name) => ({
    name,
    effect: 'mutation' as const,
    permission: { resource: 'system' as const, access: 'write' as const },
    sensitive: false,
    allowed: true,
  })),
  // What the desktop app and a LuCI dialog may call, but HTTP never offers.
  ...(
    [
      ['set_remote_access', 'mutation', 'remote', 'write'],
      ['list_remote_access_tokens', 'query', 'remote', 'read'],
      ['refresh_core_catalog', 'mutation', 'system', 'write'],
      ['list_config_backups', 'query', 'settings', 'read'],
      ['test_stun_server', 'mutation', 'settings', 'write'],
    ] as const
  ).map(([name, effect, resource, access]) => ({
    name,
    effect,
    permission: { resource, access },
    sensitive: false,
    allowed: true,
  })),
]

/** The desktop owner: every resource written. */
export const DEFAULT_TEST_CAPABILITIES: RpcDescribeResponse = {
  protocol: 2,
  server: { kind: 'desktop', version: '0.0.0-test' },
  transport: 'desktop',
  principal: { kind: 'desktop', window: 'main' },
  role: 'owner',
  permissions: {
    proxy: 'write',
    profile: 'write',
    settings: 'write',
    system: 'write',
    logs: 'write',
    traffic: 'write',
    remote: 'write',
  },
  commands: DEFAULT_TEST_COMMANDS,
}

export function TestQueryProvider({
  client,
  rpc: injectedRpc,
  capabilities = DEFAULT_TEST_CAPABILITIES,
  kvPersistence = 'backend',
  children,
}: PropsWithChildren<{
  client: QueryClient
  rpc?: RpcClient
  capabilities?: RpcDescribeResponse
  kvPersistence?: KvStoragePersistence
}>) {
  const [rpc] = useState(() => injectedRpc ?? createRpcClient())

  return (
    <CapabilitiesProvider snapshot={capabilities}>
      <RpcProvider rpc={rpc}>
        <QueryClientProvider client={client}>
          <KvStorageProvider persistence={kvPersistence}>
            <ActivityProvider>{children}</ActivityProvider>
          </KvStorageProvider>
        </QueryClientProvider>
      </RpcProvider>
    </CapabilitiesProvider>
  )
}
