import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { sectionBody } from './e2e/checks-core.ts'
import { squash } from './e2e/checks-net.ts'
import { getPath, parseHttpResponse, waitFor } from './e2e/helpers.ts'
import { isCheckSelected, parseE2eArgs, selectReleases } from './e2e/options.ts'
import {
  buildExecArgs,
  buildRunArgs,
  containerName,
  installLocalCommand,
  installReinstallCommand,
  removeCommand,
  selectPackageFiles,
  shellQuote,
} from './e2e/podman.ts'
import {
  countByStatus,
  formatDetails,
  formatResultTable,
  hasFailures,
  type ReleaseResults,
} from './e2e/report.ts'
import { ALL_CHECKS, selectChecks } from './e2e/runner.ts'

const required = ['--packages-dir', 'pkgs', '--core', 'mihomo']

test('parseE2eArgs defaults to every release and resolves paths against cwd', () => {
  const cwd = path.resolve('/work')
  const options = parseE2eArgs(required, cwd)
  assert.deepEqual(
    options.releases.map((target) => target.release),
    ['24.10', '25.12', '26'],
  )
  assert.equal(options.packagesDir, path.join(cwd, 'pkgs'))
  assert.equal(options.coreBinary, path.join(cwd, 'mihomo'))
  assert.equal(options.keep, false)
  assert.deepEqual(options.only, [])
})

test('parseE2eArgs reads release, keep and repeated only filters', () => {
  const options = parseE2eArgs(
    [
      ...required,
      '--release',
      '25.12',
      '--keep',
      '--only',
      'tproxy,boot',
      '--only',
      'diag.bundle',
    ],
    '/work',
  )
  assert.deepEqual(
    options.releases.map((target) => [target.release, target.packageFormat]),
    [['25.12', 'apk']],
  )
  assert.equal(options.keep, true)
  assert.deepEqual(options.only, ['tproxy', 'boot', 'diag.bundle'])
})

test('parseE2eArgs rejects unknown, valueless and missing arguments', () => {
  assert.throws(
    () => parseE2eArgs([...required, '--bogus']),
    /unknown argument/,
  )
  assert.throws(() => parseE2eArgs(['--packages-dir']), /needs a value/)
  assert.throws(
    () => parseE2eArgs(['--core', 'x']),
    /--packages-dir is required/,
  )
  assert.throws(
    () => parseE2eArgs(['--packages-dir', 'x']),
    /--core is required/,
  )
  assert.throws(() => selectReleases('23.05'), /unknown release/)
})

test('release targets pair each image with its package format', () => {
  const formats = selectReleases('all').map((target) => target.packageFormat)
  assert.deepEqual(formats, ['ipk', 'apk', 'apk'])
})

test('isCheckSelected matches exact names and group prefixes only', () => {
  assert.equal(isCheckSelected('tproxy.apply-tproxy', []), true)
  assert.equal(isCheckSelected('tproxy.apply-tproxy', ['tproxy']), true)
  assert.equal(
    isCheckSelected('tproxy.apply-tproxy', ['tproxy.apply-tproxy']),
    true,
  )
  assert.equal(isCheckSelected('tproxy.apply-tproxy', ['tprox']), false)
  assert.equal(isCheckSelected('boot.restart-cron', ['tproxy']), false)
})

test('check names are unique, dotted and the prerequisites are always selected', () => {
  const names = ALL_CHECKS.map((check) => check.name)
  assert.equal(new Set(names).size, names.length)
  for (const name of names) assert.match(name, /^[a-z]+\.[a-z0-9-]+$/)
  const selected = selectChecks(['boot']).map((check) => check.name)
  assert.ok(selected.includes('install.packages'))
  assert.ok(selected.includes('procd.uid-650'))
  assert.ok(selected.includes('boot.restart-cron'))
  assert.ok(!selected.includes('tproxy.apply-tproxy'))
})

test('podman command builders', () => {
  assert.equal(containerName('24.10', 42), 'nyanpasu-e2e-2410-42')
  assert.deepEqual(buildRunArgs('c', 'img'), [
    'run',
    '-d',
    '--name',
    'c',
    '--cap-add',
    'NET_ADMIN,NET_RAW',
    'img',
    '/sbin/init',
  ])
  assert.deepEqual(buildExecArgs('c', 'id', '650:650'), [
    'exec',
    '-i',
    '--user',
    '650:650',
    'c',
    'sh',
    '-c',
    'id',
  ])
  assert.deepEqual(buildExecArgs('c', 'id'), [
    'exec',
    '-i',
    'c',
    'sh',
    '-c',
    'id',
  ])
  assert.equal(shellQuote("it's"), `'it'\\''s'`)
})

test('package manager commands follow the package format', () => {
  assert.equal(installLocalCommand('ipk', ['/a.ipk']), 'opkg install /a.ipk')
  assert.equal(
    installLocalCommand('apk', ['/a.apk']),
    'apk add --allow-untrusted /a.apk',
  )
  assert.equal(
    installReinstallCommand('ipk', ['/a.ipk']),
    'opkg install --force-reinstall /a.ipk',
  )
  assert.match(
    installReinstallCommand('apk', ['/a.apk']),
    /^apk add --allow-untrusted /,
  )
  assert.equal(removeCommand('ipk', ['a', 'b']), 'opkg remove a b')
  assert.equal(removeCommand('apk', ['a', 'b']), 'apk del a b')
})

test('selectPackageFiles tells nyanpasu apart from its prefixed siblings', () => {
  const ipk = selectPackageFiles(
    [
      'luci-app-nyanpasu_2.0.1-r1_all.ipk',
      'nyanpasu-tproxy_2.0.1-r1_x86_64.ipk',
      'nyanpasu-webui_2.0.1-r1_all.ipk',
      'nyanpasu_2.0.1-r1_x86_64.ipk',
    ],
    'ipk',
  )
  assert.equal(ipk.nyanpasu, 'nyanpasu_2.0.1-r1_x86_64.ipk')
  assert.equal(ipk['nyanpasu-webui'], 'nyanpasu-webui_2.0.1-r1_all.ipk')
  const apk = selectPackageFiles(
    [
      'luci-app-nyanpasu-2.0.1-r1.apk',
      'luci-i18n-nyanpasu-zh-cn-0.1.apk',
      'nyanpasu-2.0.1-r1.apk',
      'nyanpasu-tproxy-2.0.1-r1.apk',
      'nyanpasu-webui-2.0.1-r1.apk',
    ],
    'apk',
  )
  assert.equal(apk.nyanpasu, 'nyanpasu-2.0.1-r1.apk')
  assert.equal(apk['nyanpasu-tproxy'], 'nyanpasu-tproxy-2.0.1-r1.apk')
  assert.throws(
    () => selectPackageFiles(['nyanpasu_1_x86_64.ipk'], 'ipk'),
    /no nyanpasu-webui/,
  )
})

const results: ReleaseResults = new Map([
  [
    '24.10',
    [
      { name: 'a.one', status: 'PASS' as const, detail: '' },
      { name: 'a.two', status: 'FAIL' as const, detail: 'broke' },
    ],
  ],
  [
    '25.12',
    [
      { name: 'a.one', status: 'PASS' as const, detail: 'RSS 1 MiB' },
      { name: 'a.three', status: 'SKIP' as const, detail: 'no tun' },
    ],
  ],
])

test('formatResultTable aligns a column per release and marks absent checks', () => {
  const lines = formatResultTable(results).split('\n')
  assert.equal(lines[0], 'check    24.10  25.12')
  assert.equal(lines[2], 'a.one    PASS   PASS')
  assert.equal(lines[3], 'a.two    FAIL   -')
  assert.equal(lines[4], 'a.three  -      SKIP')
})

test('result summaries count statuses and list reasons and notes', () => {
  assert.deepEqual(countByStatus(results), { PASS: 2, FAIL: 1, SKIP: 1 })
  assert.equal(hasFailures(results), true)
  assert.equal(
    formatDetails(results),
    '[24.10] FAIL a.two: broke\n[25.12] PASS a.one: RSS 1 MiB\n[25.12] SKIP a.three: no tun',
  )
})

test('parseHttpResponse reads status, lower-cased headers and body', () => {
  const response = parseHttpResponse(
    'HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\nX-A: b: c\r\n\r\nno entry',
  )
  assert.equal(response.status, 403)
  assert.equal(response.headers.get('content-type'), 'text/plain')
  assert.equal(response.headers.get('x-a'), 'b: c')
  assert.equal(response.body, 'no entry')
})

test('getPath, squash and sectionBody read nested values and text', () => {
  assert.equal(getPath({ a: { b: [1] } }, 'a.b')?.toString(), '1')
  assert.equal(getPath({ a: null }, 'a.b'), undefined)
  assert.equal(squash('a \n\t b'), 'a b')
  const text = '== One ==\nx\n\n== Two ==\ny'
  assert.equal(sectionBody(text, 'One'), '== One ==\nx\n')
  assert.equal(sectionBody(text, 'Three'), '')
})

test('waitFor resolves once the probe passes and reports a timeout otherwise', async () => {
  let calls = 0
  await waitFor('third call', async () => ++calls === 3, {
    timeoutMs: 1000,
    intervalMs: 1,
  })
  assert.equal(calls, 3)
  await assert.rejects(
    waitFor('never', async () => false, { timeoutMs: 20, intervalMs: 5 }),
    /timed out waiting for never/,
  )
})
