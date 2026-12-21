import { expect, test } from 'vitest'
import {
  resolveColumnOrder,
  resolveSorting,
  toColumnSettings,
} from '../src/pages/(main)/main/connections/list/_modules/column-settings.ts'

const ids = ['Host', 'Chains', 'Process', 'Time']

test('nothing saved keeps the default order', () => {
  expect(resolveColumnOrder([], ids)).toEqual(ids)
})

test('a saved order is kept', () => {
  expect(
    resolveColumnOrder(['Time', 'Host', 'Process', 'Chains'], ids),
  ).toEqual(['Time', 'Host', 'Process', 'Chains'])
})

test('columns added since the order was saved follow it in default order', () => {
  expect(resolveColumnOrder(['Process', 'Host'], ids)).toEqual([
    'Process',
    'Host',
    'Chains',
    'Time',
  ])
})

test('saved ids of columns that are gone, or repeated, are dropped', () => {
  expect(resolveColumnOrder(['Removed', 'Time', 'Time', 'Host'], ids)).toEqual([
    'Time',
    'Host',
    'Chains',
    'Process',
  ])
})

test('a saved sorting is kept for known columns', () => {
  expect(resolveSorting([{ id: 'Time', desc: true }], ids)).toEqual([
    { id: 'Time', desc: true },
  ])
})

test('saved sorting drops columns that are gone, or repeated', () => {
  expect(
    resolveSorting(
      [
        { id: 'Removed', desc: true },
        { id: 'Time', desc: false },
        { id: 'Time', desc: true },
        { id: 'Host', desc: true },
      ],
      ids,
    ),
  ).toEqual([
    { id: 'Time', desc: false },
    { id: 'Host', desc: true },
  ])
})

test('toColumnSettings falls back when stored data is malformed', () => {
  expect(toColumnSettings(null)).toEqual({
    order: [],
    visibility: {},
    sorting: [],
  })
  expect(toColumnSettings([])).toEqual({
    order: [],
    visibility: {},
    sorting: [],
  })
  expect(
    toColumnSettings({
      order: ['Host', 42, null, 'Time'],
      visibility: { Host: false, Process: 'yes', Chains: true },
      sorting: [
        null,
        { id: 'Host', desc: 'no' },
        { id: 123, desc: true },
        { id: 'Time', desc: true, extra: 'ignored' },
      ],
    }),
  ).toEqual({
    order: ['Host', 'Time'],
    visibility: { Host: false, Chains: true },
    sorting: [{ id: 'Time', desc: true }],
  })
})

test('toColumnSettings defaults missing or null fields', () => {
  expect(
    toColumnSettings({ order: null, visibility: null, sorting: null }),
  ).toEqual({
    order: [],
    visibility: {},
    sorting: [],
  })
  expect(toColumnSettings({})).toEqual({
    order: [],
    visibility: {},
    sorting: [],
  })
})
