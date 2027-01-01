import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parse as parseYaml } from 'nyan-builtin-yaml'
import {
  buildWingetManifests,
  manifestDirectory,
  parseSha256Digest,
  resolveWingetTarget,
  sanitizeReleaseNotes,
  selectWingetInstallers,
} from './winget.ts'

const X64_DIGEST = `sha256:${'a'.repeat(64)}`
const ARM64_DIGEST = `sha256:${'b'.repeat(64)}`

describe('resolveWingetTarget', () => {
  it('accepts stable release tags', () => {
    const result = resolveWingetTarget(
      { tag_name: 'v2.0.1', draft: false, prerelease: false },
      'stable',
    )
    assert.deepEqual(result, {
      skip: false,
      version: '2.0.1',
      packageIdentifier: 'LibNyanpasu.clash-nyanpasu',
    })
  })

  it('skips prerelease tags on stable channel', () => {
    const result = resolveWingetTarget(
      { tag_name: 'v2.0.2-rc.1', draft: false, prerelease: true },
      'stable',
    )
    assert.equal(result.skip, true)
  })

  it('accepts versioned prerelease tags on prerelease channel', () => {
    const result = resolveWingetTarget(
      { tag_name: 'v2.0.2-rc.1', draft: false, prerelease: true },
      'prerelease',
    )
    assert.deepEqual(result, {
      skip: false,
      version: '2.0.2-rc.1',
      packageIdentifier: 'LibNyanpasu.clash-nyanpasu.Pre-release',
    })
  })

  it('skips stable releases on prerelease channel', () => {
    const result = resolveWingetTarget(
      { tag_name: 'v2.0.1', draft: false, prerelease: false },
      'prerelease',
    )
    assert.equal(result.skip, true)
  })

  it('skips draft releases', () => {
    const result = resolveWingetTarget(
      { tag_name: 'v2.0.1', draft: true, prerelease: false },
      'stable',
    )
    assert.equal(result.skip, true)
  })

  it('rejects rolling pre-release tags', () => {
    assert.throws(
      () =>
        resolveWingetTarget(
          { tag_name: 'pre-release', draft: false, prerelease: true },
          'prerelease',
        ),
      /immutable/,
    )
  })
})

describe('parseSha256Digest', () => {
  it('uppercases valid sha256 digests', () => {
    assert.equal(parseSha256Digest(X64_DIGEST), 'A'.repeat(64))
  })

  it('rejects missing or malformed digests', () => {
    assert.throws(() => parseSha256Digest(undefined), /missing/)
    assert.throws(() => parseSha256Digest('sha1:deadbeef'), /Unsupported/)
  })
})

describe('selectWingetInstallers', () => {
  it('selects x64 and arm64 installers with per-arch VC++ dependencies', () => {
    const installers = selectWingetInstallers('2.0.1', [
      {
        name: 'Clash.Nyanpasu_2.0.1_x64-installer.exe',
        browser_download_url:
          'https://github.com/libnyanpasu/clash-nyanpasu/releases/download/v2.0.1/Clash.Nyanpasu_2.0.1_x64-installer.exe',
        digest: X64_DIGEST,
      },
      {
        name: 'Clash.Nyanpasu_2.0.1_arm64-installer.exe',
        browser_download_url:
          'https://github.com/libnyanpasu/clash-nyanpasu/releases/download/v2.0.1/Clash.Nyanpasu_2.0.1_arm64-installer.exe',
        digest: ARM64_DIGEST,
      },
      {
        name: 'Clash.Nyanpasu_2.0.1_fixed-webview-x64-installer.exe',
        browser_download_url: 'https://example.com/ignored.exe',
        digest: X64_DIGEST,
      },
    ])

    assert.deepEqual(installers, [
      {
        architecture: 'x64',
        installerUrl:
          'https://github.com/libnyanpasu/clash-nyanpasu/releases/download/v2.0.1/Clash.Nyanpasu_2.0.1_x64-installer.exe',
        installerSha256: 'A'.repeat(64),
        dependencyIdentifier: 'Microsoft.VCRedist.2015+.x64',
      },
      {
        architecture: 'arm64',
        installerUrl:
          'https://github.com/libnyanpasu/clash-nyanpasu/releases/download/v2.0.1/Clash.Nyanpasu_2.0.1_arm64-installer.exe',
        installerSha256: 'B'.repeat(64),
        dependencyIdentifier: 'Microsoft.VCRedist.2015+.arm64',
      },
    ])
  })

  it('rejects partial releases even when the fixed ARM64 installer is present', () => {
    assert.throws(
      () =>
        selectWingetInstallers(
          '2.0.1',
          ['x64', 'fixed-webview-arm64'].map((arch) => ({
            name: `Clash.Nyanpasu_2.0.1_${arch}-installer.exe`,
            browser_download_url: 'https://example.com/installer.exe',
            digest: 'sha256:' + 'a'.repeat(64),
          })),
        ),
      /arm64-installer\.exe/,
    )
  })

  it('throws when x64 installer is missing', () => {
    assert.throws(
      () => selectWingetInstallers('2.0.1', []),
      /x64-installer\.exe/,
    )
  })
})

describe('manifestDirectory', () => {
  it('derives the winget-pkgs directory layout', () => {
    assert.equal(
      manifestDirectory('LibNyanpasu.clash-nyanpasu', '2.0.1'),
      'manifests/l/LibNyanpasu/clash-nyanpasu/2.0.1',
    )
  })
})

describe('sanitizeReleaseNotes', () => {
  it('normalizes CRLF and removes control and zero-width characters', () => {
    assert.equal(
      sanitizeReleaseNotes('Line 1\u200B\r\nLine\u0007 2\r\n'),
      'Line 1\nLine 2',
    )
  })

  it('truncates release notes exceeding the WinGet 10000-char schema limit', () => {
    const truncated = sanitizeReleaseNotes('a'.repeat(12_000))
    assert.ok(truncated)
    assert.equal(truncated.length, 10_000)
    assert.ok(truncated.endsWith('...'))
  })
})

describe('buildWingetManifests', () => {
  it('renders canonical 1.10.0 manifests with both architectures', () => {
    const installers = selectWingetInstallers('2.0.1', [
      {
        name: 'Clash.Nyanpasu_2.0.1_x64-installer.exe',
        browser_download_url:
          'https://github.com/libnyanpasu/clash-nyanpasu/releases/download/v2.0.1/Clash.Nyanpasu_2.0.1_x64-installer.exe',
        digest: X64_DIGEST,
      },
      {
        name: 'Clash.Nyanpasu_2.0.1_arm64-installer.exe',
        browser_download_url:
          'https://github.com/libnyanpasu/clash-nyanpasu/releases/download/v2.0.1/Clash.Nyanpasu_2.0.1_arm64-installer.exe',
        digest: ARM64_DIGEST,
      },
    ])
    const manifests = buildWingetManifests({
      packageIdentifier: 'LibNyanpasu.clash-nyanpasu',
      version: '2.0.1',
      sourceRepo: 'libnyanpasu/clash-nyanpasu',
      tag: 'v2.0.1',
      releaseNotes: 'Fix bug\nAdd arm64',
      releaseDate: '2026-10-31',
      installers,
    })

    assert.equal(
      manifests.versionFile.path,
      'manifests/l/LibNyanpasu/clash-nyanpasu/2.0.1/LibNyanpasu.clash-nyanpasu.yaml',
    )
    assert.match(manifests.versionFile.content, /ManifestVersion: 1\.10\.0\n$/)
    assert.match(manifests.localeFile.content, /Publisher: LibNyanpasu\n/)
    assert.match(manifests.localeFile.content, /License: GPL-3\.0-only\n/)
    assert.match(
      manifests.localeFile.content,
      /PackageUrl: https:\/\/nyanpasu\.org\n/,
    )
    assert.ok(
      manifests.localeFile.content.includes(
        'ReleaseNotes: |-\n  Fix bug\n  Add arm64\n',
      ),
    )
    assert.doesNotMatch(manifests.localeFile.content, /\u200B/)
    assert.match(
      manifests.installerFile.content,
      /- Architecture: x64[\s\S]*Microsoft\.VCRedist\.2015\+\.x64/,
    )
    assert.match(
      manifests.installerFile.content,
      /- Architecture: arm64[\s\S]*Microsoft\.VCRedist\.2015\+\.arm64/,
    )
    const manifest = parseYaml(manifests.installerFile.content)
    assert.equal(manifest.InstallerType, 'exe')
    assert.deepEqual(manifest.InstallModes, [
      'interactive',
      'silent',
      'silentWithProgress',
    ])
    assert.deepEqual(manifest.AppsAndFeaturesEntries, [
      {
        DisplayName: 'Clash Nyanpasu',
        Publisher: 'elaina',
        ProductCode: 'Clash Nyanpasu',
      },
    ])
    assert.deepEqual(
      manifest.Installers,
      installers.flatMap((installer) =>
        ['user', 'machine'].map((scope) => ({
          Architecture: installer.architecture,
          Scope: scope,
          InstallerUrl: installer.installerUrl,
          InstallerSha256: installer.installerSha256,
          ...(scope === 'machine'
            ? {
                ElevationRequirement: 'elevatesSelf',
                Dependencies: {
                  PackageDependencies: [
                    { PackageIdentifier: installer.dependencyIdentifier },
                  ],
                },
              }
            : {}),
          InstallerSwitches: {
            Silent: '/S',
            SilentWithProgress: '/P',
            Custom: scope === 'user' ? '/CurrentUser' : '/AllUsers',
            Upgrade: '/UPDATE',
            InstallLocation: '/D=<INSTALLPATH>',
          },
        })),
      ),
    )
    assert.match(manifests.installerFile.content, /ReleaseDate: 2026-10-31\n/)
  })
})
