import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { CliUsageError, createCliRouter, defineCommand } from './cli.ts'

test('defineCommand renders --help with arguments, options, and env docs', async () => {
  const output: string[] = []
  const cmd = defineCommand({
    name: 'demo upload',
    summary: 'Upload demo artifact',
    positionals: [
      { name: 'file', required: true, description: 'Artifact file path' },
    ],
    options: {
      dryRun: {
        type: 'boolean',
        default: false,
        description: 'Validate without uploading',
      },
      tag: {
        type: 'string',
        short: 't',
        placeholder: 'tag',
        description: 'Release tag',
      },
    },
    envDocs: [
      {
        name: 'API_TOKEN',
        required: true,
        description: 'Upload bearer token',
      },
    ],
    run() {
      throw new Error('run must not execute on --help')
    },
  })

  await cmd.execute({ argv: ['--help'], stdout: (line) => output.push(line) })
  const help = output.join('\n')
  assert.match(help, /demo upload — Upload demo artifact/)
  assert.match(help, /Usage: demo upload \[options\] <file>/)
  assert.match(help, /--dryRun/)
  assert.match(help, /-t, --tag <tag>/)
  assert.match(help, /API_TOKEN.*\(required\)/)
})

test('defineCommand validates options, positionals, and zod env fail-fast', async () => {
  let received: { file: string; tag?: string; token: string } | undefined
  const cmd = defineCommand({
    name: 'demo sync',
    summary: 'Sync assets',
    positionals: [{ name: 'file', required: true, description: 'Input file' }],
    options: {
      tag: { type: 'string', description: 'Optional tag' },
    },
    env: z.object({
      API_TOKEN: z.string().min(1, 'API_TOKEN is required'),
    }),
    run({ options, positionals, env }) {
      received = {
        file: positionals[0]!,
        tag: options.tag,
        token: env.API_TOKEN,
      }
    },
  })

  await assert.rejects(
    () => cmd.execute({ argv: [], env: { API_TOKEN: 'secret' } }),
    (error: unknown) => {
      assert.ok(error instanceof CliUsageError)
      assert.match(error.message, /Missing required argument <file>/)
      return true
    },
  )

  await assert.rejects(
    () => cmd.execute({ argv: ['a.bin'], env: {} }),
    (error: unknown) => {
      assert.ok(error instanceof CliUsageError)
      assert.match(error.message, /API_TOKEN/)
      return true
    },
  )

  await cmd.execute({
    argv: ['--tag', 'v1', 'a.bin'],
    env: { API_TOKEN: 'tok_123' },
  })
  assert.deepStrictEqual(received, {
    file: 'a.bin',
    tag: 'v1',
    token: 'tok_123',
  })
})

test('createCliRouter dispatches groups, commands, and help output', async () => {
  const ran: string[] = []
  const ping = defineCommand({
    name: 'ops dev ping',
    summary: 'Ping test',
    positionals: [{ name: 'target', description: 'Target name' }],
    run({ positionals }) {
      ran.push(positionals[0] ?? 'default')
    },
  })

  const router = createCliRouter({
    name: 'pnpm run ops',
    summary: 'Repository operations CLI',
    groups: [
      {
        name: 'dev',
        summary: 'Local development utilities',
        commands: [{ kind: 'command', name: 'ping', command: ping }],
      },
    ],
  })

  const rootOut: string[] = []
  await router.execute({ argv: ['--help'], stdout: (l) => rootOut.push(l) })
  assert.match(rootOut.join('\n'), /dev\s+Local development utilities/)

  const groupOut: string[] = []
  await router.execute({
    argv: ['dev', '--help'],
    stdout: (l) => groupOut.push(l),
  })
  assert.match(groupOut.join('\n'), /ping\s+Ping test/)

  await router.execute({ argv: ['dev', 'ping', 'local'] })
  assert.deepStrictEqual(ran, ['local'])

  await assert.rejects(
    () => router.execute({ argv: ['unknown'] }),
    CliUsageError,
  )
})
