import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { globby } from 'globby'
import semver from 'semver'
import {
  policySchema,
  serializeDeclaration,
  type SignedCorePolicy,
  type UpdateChannel,
} from '../updater/core-compat.ts'
import { targetsForArchive } from '../updater/updater-platforms.ts'
import { signFile, type SigningContext } from './sign-nightly-updater.ts'

export function policyChannels(
  version: string,
  nightly: boolean,
): UpdateChannel[] {
  if (nightly) return ['nightly']

  // The beta feed also serves final releases.
  return semver.prerelease(version) ? ['beta'] : ['beta', 'stable']
}

async function main() {
  const { version } = JSON.parse(await readFile('package.json', 'utf8'))
  const nightly = process.argv.includes('--nightly')
  const channels = policyChannels(version, nightly)
  const archives = await globby(
    'backend/target/**/bundle/**/*{-updater.zip,.app.tar.gz,.AppImage.tar.gz}',
  )
  await signCoreCompat(archives, version, channels)
}

export async function signCoreCompat(
  archives: readonly string[],
  version: string,
  channels: readonly UpdateChannel[],
  context: SigningContext = {},
) {
  if (!archives.length) throw new Error('No updater archives to bind')
  const root = context.cwd ?? process.cwd()
  const policy = policySchema.parse(
    JSON.parse(await readFile(path.resolve(root, 'core-compat.json'), 'utf8')),
  )
  const dir = await mkdtemp(path.join(tmpdir(), 'nyanpasu-compat-'))
  try {
    const file = path.join(dir, 'policy.json')
    for (const name of archives) {
      const archive = path.resolve(root, name)
      const targets = targetsForArchive(path.basename(archive))
      if (!targets.length)
        throw new Error(`Unknown updater target for ${archive}`)
      const hash = createHash('sha256')
      for await (const chunk of createReadStream(archive)) hash.update(chunk)
      const packageSha256 = hash.digest('hex')
      const entries: Record<string, SignedCorePolicy> = {}
      for (const channel of channels) {
        for (const target of targets) {
          const payload = serializeDeclaration({
            ...policy,
            app: version,
            channel,
            target,
            package_sha256: packageSha256,
          })
          await writeFile(file, payload)
          await signFile(file, version, context)
          const signature = (await readFile(`${file}.sig`, 'utf8')).trim()
          await rm(`${file}.sig`)
          entries[`${channel}/${target}`] = { payload, signature }
        }
      }
      await writeFile(`${archive}.core-compat.json`, JSON.stringify(entries))
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

if (import.meta.main) await main()
