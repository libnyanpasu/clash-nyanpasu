import assert from 'node:assert/strict'
import test from 'node:test'
import { Octokit } from 'octokit'
import {
  deleteReleaseAsset,
  listReleaseAssets,
  replaceAssets,
  retireAssets,
  UnconfirmedPublication,
  type Asset,
  type ReleaseAssets,
} from './release-assets.ts'

function asset(id: number, name: string): Asset {
  return { id, name, state: 'uploaded', size: 42, digest: 'sha256:old' }
}
const files = ['main.json', 'proxy.json'].map((name) => ({
  name,
  size: 43,
  digest: 'sha256:new',
  body: async () => new Blob(),
}))

function fixture() {
  const previous = [
    asset(1, 'main.json'),
    asset(2, 'proxy.json'),
    asset(3, 'other.json'),
    { ...asset(4, 'starter.json'), state: 'starter' },
  ]
  const assets = new Map(previous.map((item) => [item.id, item]))
  const writes: string[] = []
  const api: ReleaseAssets = {
    async list() {
      return [...assets.values()]
    },
    async upload(name, file) {
      const item = {
        ...asset(assets.size + 1, name),
        size: file.size,
        digest: file.digest,
      }
      assets.set(item.id, item)
      writes.push('upload')

      return item
    },
    async rename(id, name) {
      if (
        [...assets.values()].some(
          (item) => item.id !== id && item.name === name,
        )
      )
        throw new Error('duplicate')
      assets.set(id, { ...assets.get(id)!, name })
      writes.push('rename')
    },
    async remove(item) {
      assets.delete(item.id)
      writes.push('delete')
    },
  }

  return { api, assets, previous, writes }
}

test('an unconfirmed tag keeps the verified files and backups for inspection', async () => {
  const { api, assets, writes } = fixture()
  await assert.rejects(
    replaceAssets(api, files, async () => {
      throw new UnconfirmedPublication()
    }),
    UnconfirmedPublication,
  )
  assert.equal(assets.get(5)?.name, 'main.json')
  assert.equal(assets.get(6)?.name, 'proxy.json')
  assert.match(assets.get(1)!.name, /^nyanpasu-backup-1-/)
  assert.match(assets.get(2)!.name, /^nyanpasu-backup-2-/)
  assert.ok(!writes.includes('delete'))
})

test('cleanup failures preserve both promoted feeds and reject changed IDs', async () => {
  const { api, assets } = fixture()
  const { backups } = await replaceAssets(api, files)
  api.remove = async () => {
    throw new Error('cleanup failed')
  }
  await assert.rejects(retireAssets(api, backups), /cleanup failed/)
  assets.set(1, asset(1, 'user.json'))
  await assert.rejects(retireAssets(api, backups), /changed/)
  assert.equal(assets.get(5)?.name, 'main.json')
  assert.equal(assets.get(6)?.name, 'proxy.json')
})

test('stage all files, verify both feeds, retire only replaced IDs and skip identical retries', async () => {
  const { api, assets, writes, previous } = fixture()
  const { backups } = await replaceAssets(api, files, async (published) => {
    assert.deepEqual(
      published.map((item) => item.id),
      [5, 6],
    )
    assert.deepEqual(writes, [
      'upload',
      'upload',
      'rename',
      'rename',
      'rename',
      'rename',
    ])
  })
  await retireAssets(api, backups)
  assert.deepEqual([...assets.keys()], [3, 4, 5, 6])
  assert.deepEqual(assets.get(4), previous[3])
  writes.length = 0
  await replaceAssets(api, files)
  await retireAssets(api, backups)
  assert.deepEqual(writes, [])
})

test('reject duplicate names and starter conflicts before staging', async () => {
  const { api, writes } = fixture()
  await assert.rejects(replaceAssets(api, [files[0], files[0]]), /duplicate/)
  await assert.rejects(
    replaceAssets(api, [...files, { ...files[0], name: 'starter.json' }]),
    /Unfinished/,
  )
  assert.deepEqual(writes, [])
})

for (const failure of [
  'upload interrupted',
  'rename response lost',
  'bad digest',
  'wrong size',
  'final inventory',
  'tag failed',
]) {
  test(`restore old IDs on ${failure}`, async () => {
    const { api, previous, assets } = fixture()
    const { upload, rename } = api
    api.upload = async (name, file) => {
      const item = await upload(name, file)
      if (item.id === 6) {
        if (failure === 'upload interrupted') throw new Error(failure)
        if (failure === 'bad digest') return { ...item, digest: null }
        if (failure === 'wrong size') return { ...item, size: 0 }
      }

      return item
    }
    api.rename = async (id, name) => {
      await rename(id, name)
      if (id === 6 && name === 'proxy.json') {
        if (failure === 'rename response lost') throw new Error(failure)
        if (failure === 'final inventory')
          assets.set(id, { ...assets.get(id)!, digest: 'wrong' })
      }
    }
    await assert.rejects(
      replaceAssets(api, files, async () => {
        throw new Error('tag failed')
      }),
      /interrupted|lost|mismatch|tag failed/,
    )
    assert.deepEqual(await api.list(), previous)
  })
}

test('DELETE 17 succeeds despite a truncated JSON response once GET confirms the ID is gone', async () => {
  const probes: number[] = []
  for (let id = 1; id <= 19; id++) {
    await deleteReleaseAsset(
      'https://example.org/' + id,
      '',
      asset(id, 'old'),
      async (url, init) => {
        if (init?.method === 'DELETE') {
          if (id === 17)
            return new Response('{', {
              status: 502,
              headers: { 'x-github-request-id': 'req17' },
            })

          return new Response(null, { status: id % 2 ? 204 : 205 })
        }
        assert.equal(url, 'https://example.org/17')
        probes.push(id)

        return new Response(null, { status: 404 })
      },
    )
  }
  assert.deepEqual(probes, [17])
})

test('retry DELETE only for confirmed unchanged assets and bound the attempts', async () => {
  const item = asset(17, 'old')
  for (const status of [200, 403, 500]) {
    let attempts = 0
    await assert.rejects(
      deleteReleaseAsset(
        'https://example.org/17',
        '',
        item,
        async (_, init) => {
          if (init?.method === 'DELETE') {
            attempts++
            throw new SyntaxError('Unexpected EOF')
          }

          return Response.json(item, { status })
        },
      ),
      /still exists|Cannot confirm/,
    )
    assert.equal(attempts, status === 200 ? 3 : 1)
  }
})

test('release consumers paginate past 100 assets and restrict nightly reads to the published IDs', async () => {
  const github = new Octokit({
    request: {
      fetch: async (url: string) => {
        if (new URL(url).searchParams.has('page'))
          return Response.json([asset(101, 'new')])

        return Response.json(
          Array.from({ length: 100 }, (_, i) => asset(i + 1, 'old' + i)),
          {
            headers: {
              link: '<https://api.github.com/repos/a/b/releases/1/assets?page=2>; rel="next"',
            },
          },
        )
      },
    },
  })
  const repo = { owner: 'a', repo: 'b' }
  assert.equal((await listReleaseAssets(github, repo, 1)).length, 101)
  assert.deepEqual(
    (await listReleaseAssets(github, repo, 1, '[101]')).map((a) => a.name),
    ['new'],
  )
  await assert.rejects(listReleaseAssets(github, repo, 1, '[102]'), /changed/)
})
