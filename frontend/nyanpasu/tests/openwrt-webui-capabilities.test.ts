import { describe, expect, test, vi } from 'vitest'
import { canCallCommand } from '@/components/auth/capabilities'
import { editorUrl } from '@/utils/open-editor'
import type { RpcDescribeResponse } from '@nyanpasu/rpc/types'

vi.mock('@/services/rpc', () => ({
  rpc: {
    createEditorWindow: vi.fn(async () => {}),
  },
}))

function openwrtOperatorSnapshot(): RpcDescribeResponse {
  return {
    protocol: 2,
    server: { kind: 'headless', version: '2.0.1' },
    transport: 'http',
    principal: { kind: 'session', id: 'sess_openwrt' },
    role: 'operator',
    permissions: {
      proxy: 'write',
      profile: 'write',
      settings: 'write',
      logs: 'read',
      traffic: 'read',
    },
    commands: [
      {
        name: 'get_app_settings',
        effect: 'query',
        permission: { resource: 'settings', access: 'read' },
        sensitive: false,
        allowed: true,
      },
      {
        name: 'get_app_config',
        effect: 'query',
        permission: { resource: 'settings', access: 'read' },
        sensitive: true,
        allowed: false,
      },
      {
        name: 'get_clash_config',
        effect: 'query',
        permission: { resource: 'settings', access: 'read' },
        sensitive: true,
        allowed: false,
      },
      {
        name: 'get_clash_info',
        effect: 'query',
        permission: { resource: 'settings', access: 'read' },
        sensitive: true,
        allowed: false,
      },
      {
        name: 'report_frontend_events',
        effect: 'mutation',
        permission: { resource: 'logs', access: 'write' },
        sensitive: false,
        allowed: false,
      },
      {
        name: 'retry_configuration_runtime',
        effect: 'mutation',
        permission: { resource: 'system', access: 'write' },
        sensitive: false,
        allowed: false,
      },
      {
        name: 'create_editor_window',
        effect: 'mutation',
        permission: { resource: 'settings', access: 'write' },
        sensitive: false,
        allowed: false,
      },
    ],
  }
}

describe('OpenWrt WebUI capability gating & browser editor helpers', () => {
  test('canCallCommand respects host transport allowlist even when broad resource permission is held', () => {
    const snapshot = openwrtOperatorSnapshot()

    expect(canCallCommand(snapshot, 'get_app_settings')).toBe(true)
    // Broad `settings:write` does NOT authorize commands denied by HostTransportPolicy.
    expect(canCallCommand(snapshot, 'get_app_config')).toBe(false)
    expect(canCallCommand(snapshot, 'get_clash_config')).toBe(false)
    expect(canCallCommand(snapshot, 'get_clash_info')).toBe(false)
    // Operator lacks `logs:write` and `system:write`.
    expect(canCallCommand(snapshot, 'report_frontend_events')).toBe(false)
    expect(canCallCommand(snapshot, 'retry_configuration_runtime')).toBe(false)
    // Native-only and absent commands are not callable.
    expect(canCallCommand(snapshot, 'create_editor_window')).toBe(false)
    expect(canCallCommand(snapshot, 'unknown_command')).toBe(false)
  })

  test('editorUrl encodes profile and css editor routes for browser tabs', () => {
    expect(editorUrl('profile', 'prof/1?a=b')).toBe(
      '/editor/profile?uid=prof%2F1%3Fa%3Db',
    )
    expect(editorUrl('css-editor', 'theme_1')).toBe('/editor/css?uid=theme_1')
  })
})
