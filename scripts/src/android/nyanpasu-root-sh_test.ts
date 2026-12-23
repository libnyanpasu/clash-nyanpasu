/**
 * Host tests of the root helper script, fed to `sh -s` as the app does, with the state and
 * module directories moved to a temporary directory.
 */

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, describe, test, type TestContext } from 'node:test'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'
import { alive, buildFakeDaemon, supported, waitFor } from './fake-daemon.ts'

const ROOT_SCRIPT = readFileSync(
  path.join(WORKSPACE_ROOT, 'android/root/nyanpasu-root.sh'),
  'utf8',
)
const CONTROL_SCRIPT = readFileSync(
  path.join(WORKSPACE_ROOT, 'android/kernelsu/nyanpasu.sh'),
  'utf8',
)

/** What the app writes to stdin: the control script as a function, then the helper. */
const input = `control_script() {
cat <<'NYANPASU_CONTROL_SCRIPT'
${CONTROL_SCRIPT}NYANPASU_CONTROL_SCRIPT
}
${ROOT_SCRIPT}`

describe('nyanpasu-root.sh', { skip: !supported, concurrency: true }, () => {
  let fake: string

  before(async () => {
    fake = await buildFakeDaemon()
  })
  after(() => rm(path.dirname(fake), { recursive: true, force: true }))

  async function phone(t: TestContext) {
    const root = await mkdtemp(path.join(tmpdir(), 'nyanpasu-root-'))
    const state = path.join(root, 'state')
    const app = path.join(state, 'app')
    const moduleDir = path.join(root, 'module')
    const lib = path.join(root, 'lib')
    const appData = path.join(root, 'data')
    await mkdir(path.join(appData, 'config'), { recursive: true })
    await mkdir(path.join(appData, 'data'), { recursive: true })
    await mkdir(lib)
    for (const name of ['libnyanpasu_service.so', 'libmihomo.so']) {
      await copyFile(fake, path.join(lib, name))
    }
    const env = {
      ...process.env,
      NYANPASU_STATE_DIR: state,
      NYANPASU_MODULE_DIR: moduleDir,
      NYANPASU_SOCKET_DIR: path.join(root, 'socket'),
      NYANPASU_APP_DATA_DIR: appData,
      NYANPASU_POLL_SECONDS: '0.2',
      NYANPASU_OWNER: `${process.getuid!()}:${process.getgid!()}`,
    }

    /** Resolves once every descriptor handed to the script has been closed. */
    const run = (action: string, script = input) =>
      new Promise<{ code: number | null; stderr: string }>((resolve) => {
        // A restrictive umask, and an extra descriptor the daemon must not keep.
        const child = spawn(
          'sh',
          ['-c', 'umask 077; exec sh -s "$@"', 'sh', action, lib],
          { env, stdio: ['pipe', 'pipe', 'pipe', 'pipe'], timeout: 40_000 },
        )
        let stderr = ''
        child.stdout!.resume()
        child.stderr!.on('data', (chunk) => (stderr += chunk))
        child.on('close', (code) => resolve({ code, stderr }))
        child.stdin!.end(script)
      })
    t.after(async () => {
      await rm(moduleDir, { recursive: true, force: true })
      await run('stop')
      rmSync(root, { recursive: true, force: true })
    })

    const succeed = async (action: string) => {
      const { code, stderr } = await run(action)
      assert.equal(code, 0, stderr)
    }
    const pid = (file: string) => {
      try {
        return Number(readFileSync(file, 'utf8')) || undefined
      } catch {
        return undefined
      }
    }
    const supervisorPid = () => pid(path.join(state, 'run/supervisor.pid'))
    const log = path.join(state, 'logs/service-output.log')
    // The fake daemon prints its arguments once it runs.
    const launched = () =>
      waitFor(
        () =>
          existsSync(log) &&
          readFileSync(log, 'utf8').includes(`--nyanpasu-app-dir ${app}/core`),
      )
    const installModule = async () => {
      await mkdir(moduleDir, { recursive: true })
      const calls = path.join(root, 'calls')
      await writeFile(
        path.join(moduleDir, 'nyanpasu.sh'),
        `echo "$1 $NYANPASU_MODULE_DIR" >>'${calls}'\n`,
      )
      return () => (existsSync(calls) ? readFileSync(calls, 'utf8') : '')
    }
    return {
      state,
      app,
      lib,
      moduleDir,
      run,
      succeed,
      supervisorPid,
      launched,
      installModule,
    }
  }

  const mode = (file: string) => statSync(file).mode & 0o777

  test('install deploys the module layout and starts the service', async (t) => {
    const p = await phone(t)

    await p.succeed('install')

    await p.launched()
    assert.ok(alive(p.supervisorPid()!))
    assert.equal(mode(p.state), 0o700)
    for (const name of [
      '.',
      'bin',
      'core',
      'nyanpasu.sh',
      'bin/nyanpasu-service',
      'core/mihomo',
    ]) {
      assert.equal(mode(path.join(p.app, name)), 0o755, name)
    }
    assert.equal(
      readFileSync(path.join(p.app, 'nyanpasu.sh'), 'utf8'),
      CONTROL_SCRIPT,
    )
    assert.equal(existsSync(`${p.app}.new`), false)
  })

  test('update replaces a running deployment and clears a stop', async (t) => {
    const p = await phone(t)
    await p.succeed('install')
    await p.launched()
    const first = p.supervisorPid()!

    await p.succeed('update')

    const second = await waitFor(p.supervisorPid)
    assert.notEqual(second, first)
    assert.equal(alive(first), false)
    assert.equal(existsSync(`${p.app}.old`), false)

    await p.succeed('stop')
    assert.equal(alive(second), false)
    await p.succeed('install')
    assert.equal(existsSync(path.join(p.state, 'disabled')), false)
    assert.ok(alive(await waitFor(p.supervisorPid)))
  })

  test('a failed deployment leaves the old one running', async (t) => {
    const p = await phone(t)
    await p.succeed('install')
    await p.launched()
    const supervisor = p.supervisorPid()!
    const deployed = readFileSync(path.join(p.app, 'core/mihomo'))

    const noControlScript = await p.run('update', ROOT_SCRIPT)
    assert.equal(noControlScript.code, 1)
    assert.match(noControlScript.stderr, /cannot prepare the new files/)

    await writeFile(path.join(p.lib, 'libmihomo.so'), '')
    const empty = await p.run('update')
    assert.equal(empty.code, 1)
    assert.match(empty.stderr, /missing or empty: .*libmihomo\.so/)

    assert.equal(p.supervisorPid(), supervisor)
    assert.ok(alive(supervisor))
    assert.deepEqual(readFileSync(path.join(p.app, 'core/mihomo')), deployed)
    assert.equal(existsSync(`${p.app}.new`), false)
  })

  test('start and stop need a deployment', async (t) => {
    const p = await phone(t)

    for (const action of ['start', 'stop']) {
      const { code, stderr } = await p.run(action)
      assert.equal(code, 21, stderr)
    }
    assert.equal(existsSync(p.state), false)
  })

  test('uninstall removes the deployment, also when there is none', async (t) => {
    const p = await phone(t)
    await p.succeed('uninstall')
    await p.succeed('install')
    await p.launched()
    const supervisor = p.supervisorPid()!

    await p.succeed('uninstall')

    assert.equal(alive(supervisor), false)
    assert.equal(existsSync(p.app), false)
    assert.equal(existsSync(p.state), false)
  })

  test('the module manages the service while it is enabled', async (t) => {
    const p = await phone(t)
    const calls = await p.installModule()

    for (const action of ['install', 'update', 'uninstall']) {
      const { code, stderr } = await p.run(action)
      assert.equal(code, 20, stderr)
    }
    await p.succeed('start')
    await p.succeed('stop')

    assert.equal(existsSync(p.app), false)
    assert.equal(calls(), `start ${p.moduleDir}\nstop ${p.moduleDir}\n`)
  })

  for (const flag of ['disable', 'remove']) {
    test(`a module with a ${flag} file does not count`, async (t) => {
      const p = await phone(t)
      const calls = await p.installModule()
      await writeFile(path.join(p.moduleDir, flag), '')

      await p.succeed('install')

      await p.launched()
      assert.equal(calls(), '')
    })
  }
})
