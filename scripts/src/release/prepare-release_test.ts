import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nightlyPackageVersion } from './finalize-linux-release.ts'
import { nightlyLinuxVersion } from './prepare-nightly.ts'
import { linuxPackageVersions } from './prepare-release.ts'

test('stable releases keep one version everywhere', () => {
  assert.deepStrictEqual(linuxPackageVersions('2.0.0'), {
    tauriVersion: '2.0.0',
    rpmRelease: '1',
    debVersion: '2.0.0',
  })
})

test('prereleases sort before the release in rpm and dpkg', () => {
  // Orderings checked with `rpm.vercmp` and `dpkg --compare-versions`:
  // 2.0.0-0.beta.1 < 2.0.0-0.rc.1 < 2.0.0-1 and 2.0.0~beta.1 < 2.0.0~rc.1 < 2.0.0.
  assert.deepStrictEqual(linuxPackageVersions('2.0.0-beta.1'), {
    tauriVersion: '2.0.0',
    rpmRelease: '0.beta.1',
    debVersion: '2.0.0~beta.1',
  })
  assert.deepStrictEqual(linuxPackageVersions('2.1.0-rc.2'), {
    tauriVersion: '2.1.0',
    rpmRelease: '0.rc.2',
    debVersion: '2.1.0~rc.2',
  })
})

test('release versions must be plain semver', () => {
  assert.throws(() => linuxPackageVersions('2.0.0-alpha+abc'))
  assert.throws(() => linuxPackageVersions('v2'))
})

test('nightlies are ordered by commit time and finalize from their config', () => {
  // Orderings checked with `rpm.vercmp` and `dpkg --compare-versions`:
  // 2.0.2+alpha.<hash> < 2.1.0~alpha.<older> < 2.1.0~alpha.<newer> < 2.1.0.
  const version = nightlyLinuxVersion(
    '2.1.0',
    new Date('2026-12-23T15:43:38Z'),
    '0123456',
  )
  assert.deepStrictEqual(version, '2.1.0-alpha.20261223154338.g0123456')
  const { tauriVersion, rpmRelease, debVersion } = linuxPackageVersions(version)
  assert.deepStrictEqual(debVersion, '2.1.0~alpha.20261223154338.g0123456')
  assert.deepStrictEqual(
    nightlyPackageVersion({
      version: tauriVersion,
      bundle: { linux: { rpm: { release: rpmRelease } } },
    }),
    version,
  )
})
