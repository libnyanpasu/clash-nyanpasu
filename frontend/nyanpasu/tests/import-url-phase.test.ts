import { expect, test } from 'vitest'
import type { ProfileUrlProbe } from '@nyanpasu/rpc/types'
import { importUrlPhase } from '../src/components/profile-import/import-url-phase'

const probe = {
  classification: { suggested: null, evidence: [] },
  accepted: ['config'],
  suggested_name: 'sub',
  subscription: {},
  suggested_update_interval_minutes: null,
  content: '',
} satisfies ProfileUrlProbe

const state = {
  isEditing: false,
  isFetching: false,
  data: undefined,
  error: null,
  importing: false,
}

const error = new Error('refused')

test('editing wins over the download', () => {
  expect(importUrlPhase({ ...state, isEditing: true, data: probe })).toEqual({
    type: 'editing',
  })
  expect(importUrlPhase({ ...state, isEditing: true, error })).toEqual({
    type: 'editing',
  })
})

test('a download in progress is probing, also after a failure', () => {
  expect(importUrlPhase({ ...state, isFetching: true })).toEqual({
    type: 'probing',
  })
  expect(importUrlPhase({ ...state, isFetching: true, error })).toEqual({
    type: 'probing',
  })
})

test('a finished failure is failed', () => {
  expect(importUrlPhase({ ...state, error })).toEqual({
    type: 'failed',
    error,
  })
})

test('content no kind accepts is unsupported', () => {
  expect(
    importUrlPhase({ ...state, data: { ...probe, accepted: [] } }),
  ).toEqual({ type: 'unsupported' })
})

test('accepted content is ready, and says when it is importing', () => {
  expect(importUrlPhase({ ...state, data: probe })).toEqual({
    type: 'ready',
    probe,
    importing: false,
  })
  expect(
    importUrlPhase({ ...state, data: probe, importing: true }),
  ).toMatchObject({ type: 'ready', importing: true })
})
