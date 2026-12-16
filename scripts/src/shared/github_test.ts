import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildGitHubApiHeaders,
  getGitHubToken,
  isGitHubApiUrl,
} from './github.ts'

test('getGitHubToken reads GITHUB_TOKEN with GH_TOKEN fallback', () => {
  assert.strictEqual(getGitHubToken({}), undefined)
  assert.strictEqual(getGitHubToken({ GITHUB_TOKEN: '   ' }), undefined)
  assert.strictEqual(
    getGitHubToken({ GITHUB_TOKEN: ' ghp_primary ', GH_TOKEN: 'ghp_backup' }),
    'ghp_primary',
  )
  assert.strictEqual(getGitHubToken({ GH_TOKEN: 'ghp_backup' }), 'ghp_backup')
})

test('isGitHubApiUrl only matches api.github.com', () => {
  assert.strictEqual(
    isGitHubApiUrl('https://api.github.com/repos/MetaCubeX/mihomo/releases'),
    true,
  )
  assert.strictEqual(
    isGitHubApiUrl('https://github.com/MetaCubeX/mihomo/releases/download/v1'),
    false,
  )
  assert.strictEqual(
    isGitHubApiUrl('https://release-assets.githubusercontent.com/blob'),
    false,
  )
  assert.strictEqual(isGitHubApiUrl('not-a-url'), false)
})

test('buildGitHubApiHeaders attaches Bearer auth only when token is set', () => {
  assert.deepStrictEqual(buildGitHubApiHeaders({}), {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'clash-nyanpasu',
  })
  assert.deepStrictEqual(
    buildGitHubApiHeaders({ GITHUB_TOKEN: 'secret-123' }),
    {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'clash-nyanpasu',
      Authorization: 'Bearer secret-123',
    },
  )
})
