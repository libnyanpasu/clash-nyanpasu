/**
 * Host tests of the KernelSU module's control script, with the module and state roots moved to
 * a temporary directory and a small C program standing in for the daemon and the core.
 */

import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, describe, test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'

const SCRIPT = path.join(WORKSPACE_ROOT, 'android/kernelsu/nyanpasu.sh')

// The daemon starts the core found in `--nyanpasu-app-dir`, then waits.
const FAKE_SOURCE = `
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
int main(int argc, char **argv) {
  if (getenv("FAKE_IGNORE_TERM")) signal(SIGTERM, SIG_IGN);
  if (getenv("FAKE_EXIT")) return 1;
  for (int i = 1; i + 1 < argc; i++)
    if (!strcmp(argv[i], "--nyanpasu-app-dir") && fork() == 0) {
      char core[4096];
      snprintf(core, sizeof core, "%s/mihomo", argv[i + 1]);
      execl(core, core, (char *)0);
      return 1;
    }
  for (int i = 1; i < argc; i++) printf("%s ", argv[i]);
  printf("\\nHOME=%s TMPDIR=%s SSL_CERT_DIR=%s\\n", getenv("HOME"),
         getenv("TMPDIR"), getenv("SSL_CERT_DIR"));
  fflush(stdout);
  for (;;) pause();
}
`

const supported =
  process.platform === 'linux' && spawnSync('cc', ['--version']).status === 0

async function waitFor<T>(
  probe: () => T | undefined | false | Promise<T | undefined>,
): Promise<T> {
  const deadline = Date.now() + 10_000
  for (;;) {
    const value = await probe()
    if (value) return value
    if (Date.now() > deadline) throw new Error('timed out')
    await delay(100)
  }
}

function alive(pid: number): boolean {
  try {
    // A zombie is dead for these tests.
    return !/\) Z /.test(readFileSync(`/proc/${pid}/stat`, 'utf8'))
  } catch {
    return false
  }
}

describe('nyanpasu.sh', { skip: !supported, concurrency: true }, () => {
  let buildDir: string
  let fake: string

  before(async () => {
    buildDir = await mkdtemp(path.join(tmpdir(), 'nyanpasu-fake-'))
    fake = path.join(buildDir, 'fake')
    await writeFile(`${fake}.c`, FAKE_SOURCE)
    execFileSync('cc', ['-o', fake, `${fake}.c`])
  })
  after(() => rm(buildDir, { recursive: true, force: true }))

  async function installBinaries(moduleDir: string) {
    for (const binary of ['bin/nyanpasu-service', 'core/mihomo']) {
      const file = path.join(moduleDir, binary)
      await mkdir(path.dirname(file), { recursive: true })
      await copyFile(fake, file)
      await chmod(file, 0o755)
    }
  }

  async function module(
    t: TestContext,
    env: Record<string, string> = {},
    { appOpened = true } = {},
  ) {
    const root = await mkdtemp(path.join(tmpdir(), 'nyanpasu-sh-'))
    const moduleDir = path.join(root, 'module')
    const state = path.join(root, 'state')
    const appData = path.join(root, 'app')
    const openApp = async () => {
      await mkdir(path.join(appData, 'config'), { recursive: true })
      await mkdir(path.join(appData, 'data'), { recursive: true })
    }
    if (appOpened) await openApp()
    await installBinaries(moduleDir)
    await copyFile(SCRIPT, path.join(moduleDir, 'nyanpasu.sh'))
    const environment = {
      ...process.env,
      NYANPASU_MODULE_DIR: moduleDir,
      NYANPASU_STATE_DIR: state,
      NYANPASU_SOCKET_DIR: path.join(root, 'socket'),
      NYANPASU_APP_DATA_DIR: appData,
      NYANPASU_POLL_SECONDS: '0.2',
      ...env,
    }
    const run = (verb: string) =>
      new Promise<{ code: number; output: string }>((resolve) => {
        execFile(
          'sh',
          [path.join(moduleDir, 'nyanpasu.sh'), verb],
          { env: environment, encoding: 'utf8', timeout: 40_000 },
          (error, stdout, stderr) =>
            resolve({
              code: error ? Number(error.code) : 0,
              output: `${stdout}${stderr}`,
            }),
        )
      })
    t.after(async () => {
      await run('stop')
      rmSync(root, { recursive: true, force: true })
    })
    const servicePid = async () => {
      const { output } = await run('status')
      const match = /service: running \(pid (\d+)/.exec(output)
      return match ? Number(match[1]) : undefined
    }
    const supervisorPid = () =>
      Number(readFileSync(path.join(state, 'run/supervisor.pid'), 'utf8'))
    const logFile = path.join(state, 'logs/service-output.log')
    // The supervisor creates it with the first start.
    const log = () => (existsSync(logFile) ? readFileSync(logFile, 'utf8') : '')
    const corePids = () =>
      spawnSync('pgrep', ['-f', `^${moduleDir}/core/mihomo`], {
        encoding: 'utf8',
      })
        .stdout.split('\n')
        .filter(Boolean)
        .map(Number)
    return {
      moduleDir,
      state,
      environment,
      appData,
      openApp,
      socketDir: environment.NYANPASU_SOCKET_DIR,
      run,
      servicePid,
      supervisorPid,
      log,
      corePids,
    }
  }

  test('starts one detached supervisor and stops everything', async (t) => {
    const m = await module(t)

    // An extra descriptor of the caller must not reach the daemon.
    const child = spawn(
      'sh',
      [path.join(m.moduleDir, 'nyanpasu.sh'), 'start'],
      {
        env: m.environment,
        stdio: ['ignore', 'ignore', 'inherit', 'pipe'],
      },
    )
    const closed = new Promise((resolve) => child.on('close', resolve))
    assert.equal(await closed, 0)

    const service = await waitFor(m.servicePid)
    const supervisor = m.supervisorPid()
    const core = await waitFor(() => m.corePids()[0])
    assert.ok(
      m
        .log()
        .includes(
          `server --nyanpasu-config-dir ${m.appData}/config --nyanpasu-data-dir ${m.appData}/data --nyanpasu-app-dir ${m.moduleDir}/core --service \n`,
        ),
      m.log(),
    )
    for (const name of ['config', 'data'])
      assert.equal(existsSync(path.join(m.state, name)), false)
    assert.match(m.log(), new RegExp(`HOME=${m.state} TMPDIR=${m.state}/tmp`))
    assert.match(m.log(), /SSL_CERT_DIR=\/apex\/com\.android\.conscrypt\//)

    assert.equal((await m.run('start')).code, 0)
    assert.equal(m.supervisorPid(), supervisor)
    assert.equal(await m.servicePid(), service)

    assert.equal((await m.run('stop')).code, 0)
    for (const pid of [supervisor, service, core])
      assert.equal(alive(pid), false)
    assert.equal(existsSync(path.join(m.state, 'disabled')), true)

    // Boot keeps it stopped until the user starts it again.
    assert.equal((await m.run('resume')).code, 0)
    assert.equal((await m.run('status')).code, 1)
    assert.equal((await m.run('start')).code, 0)
    assert.equal(existsSync(path.join(m.state, 'disabled')), false)
    await waitFor(m.servicePid)
  })

  test('boot honours the module disable flag', async (t) => {
    const m = await module(t)
    await writeFile(path.join(m.moduleDir, 'disable'), '')

    assert.equal((await m.run('resume')).code, 0)

    assert.equal((await m.run('status')).code, 1)
  })

  test('restarts a service that exits, with a growing delay', async (t) => {
    const m = await module(t, { FAKE_EXIT: '1' })

    assert.equal((await m.run('start')).code, 0)

    await waitFor(() => m.log().includes('restarting in 4s'))
    assert.match(m.log(), /status 1, restarting in 2s/)
    // The backoff sleep does not hold up `stop`.
    const supervisor = m.supervisorPid()
    assert.equal((await m.run('stop')).code, 0)
    assert.equal(alive(supervisor), false)
  })

  test('the delay doubles to 60s and starts over after a long run', () => {
    const source = readFileSync(SCRIPT, 'utf8')
    const nextDelay = /^next_delay\(\) \{\n[^]*?^\}$/m.exec(source)![0]
    const next = (previous: number, ran: number) =>
      Number(
        execFileSync(
          'sh',
          ['-c', `${nextDelay}\nnext_delay ${previous} ${ran}`],
          {
            encoding: 'utf8',
          },
        ),
      )
    const delays = [0]
    for (let i = 0; i < 7; i++) delays.push(next(delays.at(-1)!, 1))
    assert.deepEqual(delays.slice(1), [2, 4, 8, 16, 32, 60, 60])
    assert.equal(next(60, 59), 60)
    assert.equal(next(60, 60), 2)
  })

  test('kills a service that ignores TERM, also after a module update', async (t) => {
    const m = await module(t, { FAKE_IGNORE_TERM: '1' })
    assert.equal((await m.run('start')).code, 0)
    const service = await waitFor(m.servicePid)
    const core = await waitFor(() => m.corePids()[0])

    // A hot install moves the old files away and puts new ones at the same path.
    for (const name of ['bin', 'core']) {
      await rename(
        path.join(m.moduleDir, name),
        path.join(m.moduleDir, `old-${name}`),
      )
    }
    await installBinaries(m.moduleDir)

    assert.equal((await m.run('stop')).code, 0)
    assert.equal(alive(service), false)
    assert.equal(alive(core), false)
  })

  test('uninstall stops everything and deletes the state', async (t) => {
    const m = await module(t)
    assert.equal((await m.run('start')).code, 0)
    const service = await waitFor(m.servicePid)

    await mkdir(m.socketDir)

    assert.equal((await m.run('purge')).code, 0)

    assert.equal(alive(service), false)
    assert.equal(existsSync(m.state), false)
    assert.equal(existsSync(m.socketDir), false)
  })

  test('leaves processes it did not start alone', async (t) => {
    const m = await module(t)
    const elsewhere = path.join(m.moduleDir, 'nyanpasu-service')
    await copyFile(fake, elsewhere)
    await chmod(elsewhere, 0o755)
    const namesake = spawn(elsewhere, [], { stdio: 'ignore' })
    const stranger = spawn('sleep', ['30'], { stdio: 'ignore' })
    t.after(() => {
      namesake.kill()
      stranger.kill()
    })
    await mkdir(path.join(m.state, 'run'), { recursive: true })
    // A pid file left from an earlier boot, its pid since reused.
    await writeFile(
      path.join(m.state, 'run/supervisor.pid'),
      `${stranger.pid}\n`,
    )

    assert.equal((await m.run('stop')).code, 0)

    assert.equal(alive(stranger.pid!), true)
    assert.equal(alive(namesake.pid!), true)
  })

  test('waits until the app has created its data directories', async (t) => {
    const m = await module(t, {}, { appOpened: false })
    const status = () => m.run('status')

    assert.equal((await m.run('start')).code, 0)
    const absent = await status()
    assert.equal(absent.code, 1)
    assert.match(absent.output, /supervisor: running/)
    assert.match(absent.output, /waiting for the app: it is not installed/)

    await mkdir(path.join(m.appData, 'config'), { recursive: true })
    assert.match((await status()).output, /it has not been opened yet/)
    assert.equal(await m.servicePid(), undefined)

    await m.openApp()
    await waitFor(m.servicePid)
    assert.equal((await status()).code, 0)
  })

  test('starts the service anew, without delay, when the app data changes', async (t) => {
    const m = await module(t)
    assert.equal((await m.run('start')).code, 0)
    const service = await waitFor(m.servicePid)
    const core = await waitFor(() => m.corePids()[0])

    await rm(path.join(m.appData, 'data'), { recursive: true })
    await waitFor(() => !alive(service) && !alive(core))
    assert.match((await m.run('status')).output, /waiting for the app/)

    await m.openApp()
    await waitFor(m.servicePid)
    assert.match(m.log(), /data directory changed, starting over/)
    assert.doesNotMatch(m.log(), /restarting in/)
  })

  test('the Action button starts a stopped service and opens the app', async (t) => {
    const tools = await mkdtemp(path.join(tmpdir(), 'nyanpasu-tools-'))
    t.after(() => rm(tools, { recursive: true, force: true }))
    const calls = path.join(tools, 'calls')
    const m = await module(t, { PATH: `${tools}:${process.env.PATH}` })
    const tool = async (name: string, body: string) => {
      const file = path.join(tools, name)
      await writeFile(
        file,
        `#!/bin/sh\necho "${name} $*" >>'${calls}'\n${body}`,
      )
      await chmod(file, 0o755)
    }
    await tool('pm', 'exit 1\n')
    await tool('am', 'echo "Starting: Intent"\n')

    await m.run('stop')
    const absent = await m.run('open')
    assert.equal(absent.code, 1)
    assert.equal(absent.output, 'nyanpasu: the app is not installed\n')
    assert.equal(existsSync(path.join(m.state, 'disabled')), false)
    await waitFor(m.servicePid)

    await tool('pm', '')
    const opened = await m.run('open')
    assert.equal(opened.code, 0, opened.output)
    assert.equal(opened.output, 'Opened the app.\n')
    assert.equal(
      readFileSync(calls, 'utf8'),
      [
        'pm path moe.elaina.clash.nyanpasu',
        'pm path moe.elaina.clash.nyanpasu',
        'am start -n moe.elaina.clash.nyanpasu/.MainActivity',
        '',
      ].join('\n'),
    )

    // `am` exits 0 although it failed.
    await tool('am', 'echo "Error: Activity class does not exist."\n')
    assert.equal((await m.run('open')).code, 1)
  })
})
