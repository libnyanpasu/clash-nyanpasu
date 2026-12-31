import assert from 'node:assert/strict'
import test from 'node:test'
import { Octokit } from 'octokit'
import { latestBuild, updaterReleaseId } from './publish-updater.ts'

test('optional latest.json distinguishes absence from empty or failed responses', async () => {
  const read = (status: number, text: string) =>
    latestBuild(
      'https://example.org/latest.json',
      async () => new Response(text, { status }),
    )
  assert.equal(await read(404, ''), undefined)
  assert.equal(await read(200, '{"version":"2.1.0-alpha+abcdef0"}'), 'abcdef0')
  await assert.rejects(read(503, '{'), /HTTP 503/)
  await assert.rejects(read(200, '   '), /Empty latest.json/)
  await assert.rejects(read(200, '{'), SyntaxError)
})

test('only create the updater release on a confirmed 404', async () => {
  for (const status of [200, 404, 403]) {
    let creates = 0
    const github = new Octokit({
      request: {
        fetch: async (_: string, init: RequestInit) => {
          if (init.method === 'POST') {
            creates++
            return Response.json({ id: 2 }, { status: 201 })
          }

          return Response.json({ id: 1, message: 'lookup failed' }, { status })
        },
      },
    })
    const result = updaterReleaseId(github, { owner: 'a', repo: 'b' })
    if (status === 403) await assert.rejects(result, /lookup failed/)
    else assert.equal(await result, status === 200 ? 1 : 2)
    assert.equal(creates, status === 404 ? 1 : 0)
  }
})
