import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import type { CommandOptions } from '../shared/command.ts'
import { cleanTargetStale, type CommandRunner } from './clean-target.ts'

test('cleanTargetStale rejects invalid day counts or extra arguments', async () => {
  const unusedRunner: CommandRunner = async () => {
    throw new Error('runner should not be invoked for invalid args')
  }
  await assert.rejects(
    () => cleanTargetStale(['abc'], unusedRunner, '/repo'),
    /Usage: pnpm run ops dev clean-target \[days\]/,
  )
  await assert.rejects(
    () => cleanTargetStale(['7', '14'], unusedRunner, '/repo'),
    /Usage: pnpm run ops dev clean-target \[days\]/,
  )
})

test('cleanTargetStale prints an install hint when cargo-sweep is absent', async () => {
  const runner: CommandRunner = async () => ({ success: false, code: 101 })
  await assert.rejects(
    () => cleanTargetStale([], runner, '/repo'),
    /cargo-sweep is not installed/,
  )
})

test('cleanTargetStale runs --installed and --time with default or custom days', async () => {
  const calls: Array<{ command: string; options?: CommandOptions }> = []
  const runner: CommandRunner = async (command, options) => {
    calls.push({ command, options })
    return { success: true, code: 0 }
  }

  await cleanTargetStale([], runner, '/repo')
  assert.deepStrictEqual(
    calls.map((c) => [c.command, c.options?.cwd, c.options?.args]),
    [
      ['cargo', '/repo', ['sweep', '--version']],
      ['cargo', join('/repo', 'backend'), ['sweep', '--installed']],
      ['cargo', join('/repo', 'backend'), ['sweep', '--time', '14']],
    ],
  )

  calls.length = 0
  await cleanTargetStale(['30'], runner, '/repo')
  assert.deepStrictEqual(calls[2]?.options?.args, ['sweep', '--time', '30'])
})

test('cleanTargetStale throws when a cargo sweep invocation fails', async () => {
  let step = 0
  const runner: CommandRunner = async () => {
    step += 1
    return step === 2 ? { success: false, code: 1 } : { success: true, code: 0 }
  }
  await assert.rejects(
    () => cleanTargetStale(['14'], runner, '/repo'),
    /cargo sweep --installed failed \(1\)/,
  )
})
