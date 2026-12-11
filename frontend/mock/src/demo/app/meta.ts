import { HTTP_COMMANDS } from '@nyanpasu/rpc'
import type { MockHandlers } from '../../backend'
import type { DemoWorld } from '../world'

export const metaHandlers: MockHandlers<DemoWorld> = {
  // The demo caller is the desktop owner, holding every permission.
  rpcDescribe: () => ({
    protocol: 2,
    server: { kind: 'desktop', version: 'web-demo' },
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
    commands: HTTP_COMMANDS.map((command) => ({ ...command, allowed: true })),
  }),
}
