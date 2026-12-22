import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  mergeIndexDumps,
  parsePackageVersion,
  selectApkTargets,
  updateFeedHistory,
} from './openwrt-repo.ts'

function dump(version: string, description = 'daemon'): string {
  return [
    '#%SCHEMA: 78646E69',
    '# ADB block, size: 1, compat: 0, ver: 0',
    'packages: # 2 items',
    '  - name: nyanpasu',
    `    version: ${version}`,
    '    description: |',
    `      ${description}`,
    '    depends: # 1 items',
    '      - libc',
    '  - name: nyanpasu-webui',
    `    version: ${version}`,
    '# sig v00: UNTRUSTED signature',
    '',
  ].join('\n')
}

test('selectApkTargets leaves the reserved opkg release out of the feed', () => {
  const releases = new Set(selectApkTargets().map((target) => target.release))
  assert.deepStrictEqual([...releases], ['25.12', '26'])
})

test('parsePackageVersion reads the daemon package, not its siblings', () => {
  assert.equal(
    parsePackageVersion([
      'nyanpasu-tproxy-2.0.1-r9.apk',
      'nyanpasu-2.0.1-r10.apk',
    ]),
    '2.0.1-r10',
  )
  assert.throws(() => parsePackageVersion(['nyanpasu-webui-2.0.1-r10.apk']))
})

test('updateFeedHistory keeps the newest builds and lists unreferenced files', () => {
  const build = (version: string) => ({
    version,
    files: [`nyanpasu-${version}.apk`, 'shared.apk'],
  })
  const { history, removedFiles, removedVersions } = updateFeedHistory(
    { versions: [build('1-r2'), build('1-r1')] },
    build('1-r3'),
    2,
  )
  assert.deepStrictEqual(
    history.versions.map((item) => item.version),
    ['1-r3', '1-r2'],
  )
  assert.deepStrictEqual(removedFiles, ['nyanpasu-1-r1.apk'])
  assert.deepStrictEqual(removedVersions, ['1-r1'])
})

test('updateFeedHistory removes files a rebuilt version no longer ships', () => {
  const { history, removedFiles, removedVersions } = updateFeedHistory(
    { versions: [{ version: '1-r1', files: ['old-i18n.apk'] }] },
    { version: '1-r1', files: ['new-i18n.apk'] },
    3,
  )
  assert.equal(history.versions.length, 1)
  assert.deepStrictEqual(removedFiles, ['old-i18n.apk'])
  assert.deepStrictEqual(removedVersions, [])
})

test('mergeIndexDumps keeps every version and prefers the newest duplicate', () => {
  const merged = mergeIndexDumps([
    dump('1-r2', 'new'),
    dump('1-r2', 'stale'),
    dump('1-r1'),
  ])
  assert.match(merged, /^#%SCHEMA: 78646E69\npackages: # 4 items\n/)
  assert.equal(merged.match(/version: 1-r2/g)?.length, 2)
  assert.equal(merged.match(/version: 1-r1/g)?.length, 2)
  assert.doesNotMatch(merged, /stale|# sig/)
})
