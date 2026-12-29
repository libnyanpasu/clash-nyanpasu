import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import * as path from 'node:path'
import { test } from 'node:test'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'
import {
  createVersionManifest,
  resolveClashRsAlpha,
  resolveMeowAlphaRelease,
  resolveMihomoAlpha,
  type ArchMapping,
  type GitHubRelease,
  type ResolvedCoreVersion,
  type SupportedCore,
} from './manifest.ts'

const activeCoreNames = [
  'mihomo',
  'mihomo_alpha',
  'clash_rs',
  'clash_rs_alpha',
  'meow',
  'meow_alpha',
] as const satisfies readonly SupportedCore[]

const legacyClashPremiumArchMapping: ArchMapping = {
  'windows-x86_64': 'clash-windows-amd64-n{}.zip',
  'windows-arm64': 'clash-windows-arm64-n{}.zip',
  'linux-aarch64': 'clash-linux-arm64-n{}.gz',
  'linux-amd64': 'clash-linux-amd64-n{}.gz',
  'darwin-arm64': 'clash-darwin-arm64-n{}.gz',
  'darwin-x64': 'clash-darwin-amd64-n{}.gz',
}

function archMapping(name: string): ArchMapping {
  return {
    'windows-x86_64': `${name}-windows-x86_64`,
    'windows-arm64': `${name}-windows-arm64`,
    'linux-aarch64': `${name}-linux-aarch64`,
    'linux-amd64': `${name}-linux-amd64`,
    'darwin-arm64': `${name}-darwin-arm64`,
    'darwin-x64': `${name}-darwin-x64`,
  }
}

function activeVersions(): ResolvedCoreVersion[] {
  return activeCoreNames.map((name) => ({
    name,
    version: `test-${name}`,
    archMapping: archMapping(name),
  }))
}

const alphaRelease: GitHubRelease = {
  tag_name: 'Prerelease-Alpha',
  prerelease: true,
  assets: [
    { name: 'meow-alpha-3c27aca-aarch64-apple-darwin.tar.gz' },
    { name: 'meow-alpha-3c27aca-aarch64-pc-windows-msvc.zip' },
    { name: 'meow-alpha-3c27aca-aarch64-unknown-linux-musl.tar.gz' },
    { name: 'meow-alpha-3c27aca-x86_64-apple-darwin.tar.gz' },
    { name: 'meow-alpha-3c27aca-x86_64-pc-windows-msvc.zip' },
    { name: 'meow-alpha-3c27aca-x86_64-unknown-linux-musl.tar.gz' },
  ],
}

test('resolve Meow Alpha from all official release assets', () => {
  const result = resolveMeowAlphaRelease(alphaRelease)
  assert.deepStrictEqual(result.name, 'meow_alpha')
  assert.deepStrictEqual(result.version, 'alpha-3c27aca')
  assert.deepStrictEqual(
    result.archMapping['darwin-arm64'],
    'meow-{}-aarch64-apple-darwin.tar.gz',
  )
  assert.deepStrictEqual(
    result.archMapping['linux-amd64'],
    'meow-{}-x86_64-unknown-linux-musl.tar.gz',
  )
})

test('reject incomplete or mixed-commit Meow Alpha release assets', () => {
  assert.throws(() =>
    resolveMeowAlphaRelease({
      ...alphaRelease,
      assets: alphaRelease.assets.slice(1),
    }),
  )

  const mixedRelease = structuredClone(alphaRelease)
  mixedRelease.assets[0].name = mixedRelease.assets[0].name.replace(
    '3c27aca',
    'deadbee',
  )
  assert.throws(() => resolveMeowAlphaRelease(mixedRelease))
})

test('generated manifest keeps the fields required by older clients', () => {
  const manifest = createVersionManifest(activeVersions())

  assert.strictEqual(manifest.latest.clash_premium, '2023-09-05-gdcc8d87')
  assert.deepStrictEqual(
    manifest.arch_template.clash_premium,
    legacyClashPremiumArchMapping,
  )
})

test('resolveClashRsAlpha falls back to stable tag when latest tag is 404', async () => {
  const originalFetch = globalThis.fetch
  const requested: string[] = []
  globalThis.fetch = (input) => {
    const url = String(input)
    requested.push(url)
    if (url.endsWith('/git/ref/tags/latest')) {
      return Promise.resolve(new Response('not found', { status: 404 }))
    }
    if (url.endsWith('/releases/latest')) {
      return Promise.resolve(
        new Response(JSON.stringify({ tag_name: 'v0.12.2' }), { status: 200 }),
      )
    }
    if (url.endsWith('/git/ref/tags/v0.12.2')) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            object: {
              type: 'commit',
              sha: 'bfa09d15d3c3818fb4c6870b5faacd20c33767a8',
              url: 'https://api.github.com/repos/oxi-proxy/clash-rs/git/commits/bfa09d1',
            },
          }),
          { status: 200 },
        ),
      )
    }
    return Promise.reject(new Error(`unexpected URL: ${url}`))
  }

  try {
    const resolved = await resolveClashRsAlpha()
    assert.deepStrictEqual(resolved.name, 'clash_rs_alpha')
    assert.deepStrictEqual(resolved.version, '0.12.2-alpha+sha.bfa09d1')
    assert.deepStrictEqual(requested, [
      'https://api.github.com/repos/oxi-proxy/clash-rs/git/ref/tags/latest',
      'https://api.github.com/repos/oxi-proxy/clash-rs/releases/latest',
      'https://api.github.com/repos/oxi-proxy/clash-rs/git/ref/tags/v0.12.2',
    ])
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('checked-in manifest keeps the fields required by older clients', async () => {
  const manifest = JSON.parse(
    await readFile(path.join(WORKSPACE_ROOT, 'manifest/version.json'), 'utf8'),
  )

  assert.strictEqual(manifest.latest.clash_premium, '2023-09-05-gdcc8d87')
  assert.deepStrictEqual(
    manifest.arch_template.clash_premium,
    legacyClashPremiumArchMapping,
  )
})

test('resolveMihomoAlpha prefers complete expanded_assets over a skewed version.txt', async () => {
  const originalFetch = globalThis.fetch
  const completeAssetsHtml = [
    'mihomo-windows-amd64-v1-alpha-1111111.zip',
    'mihomo-windows-amd64-v2-alpha-1111111.zip',
    'mihomo-windows-arm64-alpha-1111111.zip',
    'mihomo-linux-arm64-alpha-1111111.gz',
    'mihomo-linux-amd64-v1-alpha-1111111.gz',
    'mihomo-linux-amd64-v2-alpha-1111111.gz',
    'mihomo-darwin-arm64-alpha-1111111.gz',
    'mihomo-darwin-amd64-v2-alpha-1111111.gz',
  ].join('\n')

  globalThis.fetch = (input) => {
    const url = String(input)
    if (url.endsWith('/expanded_assets/Prerelease-Alpha')) {
      return Promise.resolve(new Response(completeAssetsHtml, { status: 200 }))
    }
    if (url.endsWith('/version.txt')) {
      return Promise.resolve(new Response('alpha-2222222\n', { status: 200 }))
    }
    return Promise.reject(new Error(`unexpected URL: ${url}`))
  }

  try {
    const resolved = await resolveMihomoAlpha()
    assert.strictEqual(resolved.name, 'mihomo_alpha')
    assert.strictEqual(resolved.version, 'alpha-1111111')
    // Packages and older clients read the plain key, so it must run on every CPU.
    assert.strictEqual(
      resolved.archMapping['windows-x86_64'],
      'mihomo-windows-amd64-v1-{}.zip',
    )
    assert.strictEqual(
      resolved.archMapping['windows-x86_64-v2'],
      'mihomo-windows-amd64-v2-{}.zip',
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('resolveMihomoAlpha rejects incomplete expanded_assets mid-upload', async () => {
  const originalFetch = globalThis.fetch
  const partialAssetsHtml = 'mihomo-windows-amd64-v2-alpha-1111111.zip'

  globalThis.fetch = (input) => {
    const url = String(input)
    if (url.endsWith('/expanded_assets/Prerelease-Alpha')) {
      return Promise.resolve(new Response(partialAssetsHtml, { status: 200 }))
    }
    if (url.endsWith('/version.txt')) {
      return Promise.resolve(new Response('alpha-1111111\n', { status: 200 }))
    }
    return Promise.reject(new Error(`unexpected URL: ${url}`))
  }

  try {
    await assert.rejects(() => resolveMihomoAlpha(), {
      message: /Incomplete mihomo alpha release assets/,
    })
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('GitHub API requests forward GITHUB_TOKEN as Bearer authorization', async () => {
  const originalFetch = globalThis.fetch
  const originalToken = process.env['GITHUB_TOKEN']
  const authHeaders: Array<string | undefined> = []
  process.env['GITHUB_TOKEN'] = 'ghp_test_token_123'

  globalThis.fetch = (input, init) => {
    const headers = init?.headers as Record<string, string> | undefined
    authHeaders.push(headers?.['Authorization'])
    const url = String(input)
    if (url.endsWith('/git/ref/tags/latest')) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            object: {
              type: 'commit',
              sha: 'abcdef1234567890',
              url: 'https://api.github.com/repos/oxi-proxy/clash-rs/git/commits/abcdef1',
            },
          }),
          { status: 200 },
        ),
      )
    }
    if (url.endsWith('/releases/latest')) {
      return Promise.resolve(
        new Response(JSON.stringify({ tag_name: 'v0.12.2' }), { status: 200 }),
      )
    }
    return Promise.reject(new Error(`unexpected URL: ${url}`))
  }

  try {
    await resolveClashRsAlpha()
    assert.deepStrictEqual(authHeaders, [
      'Bearer ghp_test_token_123',
      'Bearer ghp_test_token_123',
    ])
  } finally {
    globalThis.fetch = originalFetch
    if (originalToken === undefined) {
      delete process.env['GITHUB_TOKEN']
    } else {
      process.env['GITHUB_TOKEN'] = originalToken
    }
  }
})
