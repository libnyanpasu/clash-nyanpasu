import assert from 'node:assert/strict'
import { test } from 'node:test'
import { $, createShell } from './shell.ts'

test('default $ executes commands and auto-escapes interpolated arguments', async () => {
  const value = 'hello world & $USER'
  const out = await $`echo ${value}`.text()
  assert.equal(out, value)
})

test('default $ configures stdin("null") so non-interactive commands do not hang', async () => {
  const out =
    await $`${process.execPath} -e ${'let n = 0; process.stdin.on("data", c => n += c.length); process.stdin.on("end", () => process.stdout.write(String(n)))'}`.text()
  assert.equal(out, '0')
})

test('default $ includes trailing stderr in error messages via errorTail', async () => {
  await assert.rejects(
    async () => {
      await $`${process.execPath} -e ${'console.error("sentinel-tail-error"); process.exit(2)'}`.quiet()
    },
    (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.match(error.message, /sentinel-tail-error/)
      return true
    },
  )
})

test('createShell supports custom command handlers for unit-test DI', async () => {
  const seen: string[][] = []
  const mock$ = createShell({
    commands: {
      'fake-tool': (ctx) => {
        seen.push(ctx.args)
        ctx.stdout.writeLine(`ok:${ctx.args.join(',')}`)
        return { code: 0 }
      },
    },
  })

  const out = await mock$`fake-tool --flag ${'two words'}`.text()
  assert.equal(out, 'ok:--flag,two words')
  assert.deepStrictEqual(seen, [['--flag', 'two words']])
})
