import { expect, test } from 'vitest'
import {
  DIAGNOSTIC_PROBE_SLOTS,
  maskAddressValue,
} from '../src/components/proxies/node-inspector/types'

test('maskAddressValue masks characters while preserving separators', () => {
  expect(maskAddressValue('')).toBe('')
  expect(maskAddressValue('203.0.113.42')).toBe('•••.•.•••.••')
  expect(maskAddressValue('2001:db8::1')).toBe('••••:•••::•')
  expect(maskAddressValue('hk-edge-01.example.com')).toBe(
    '••-••••-••.•••••••.•••',
  )
})

test('DIAGNOSTIC_PROBE_SLOTS registers the three planned probe families', () => {
  expect(DIAGNOSTIC_PROBE_SLOTS.map((slot) => slot.id)).toEqual([
    'exit_address',
    'ip_purity',
    'service_connectivity',
  ])
  expect(
    DIAGNOSTIC_PROBE_SLOTS.every((slot) => slot.status === 'planned'),
  ).toBe(true)
})
