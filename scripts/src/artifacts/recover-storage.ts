import { mkdir, readFile, writeFile } from 'node:fs/promises'
import * as path from 'node:path'
import { parseArgs } from 'node:util'
import { runCommand } from '../shared/command.ts'
import { CENTRAL_PUBLICATION_TARGETS } from './central-publication.ts'
import { runPublicationTasks } from './publication-concurrency.ts'
import { sourceforgeDownloadUrl } from './sourceforge.ts'
import { verifySourceforgeMirror } from './verify-sourceforge-mirror.ts'

if (import.meta.main) {
  const args = parseArgs({
    options: {
      mode: { type: 'string' },
      backend: { type: 'string' },
      target: { type: 'string' },
      'publication-dir': { type: 'string' },
      'reports-dir': { type: 'string' },
      'defer-sourceforge-verification': { type: 'boolean' },
    },
    allowPositionals: true,
    strict: false,
  }).values as {
    mode?: string
    backend?: string
    target?: string
    'publication-dir'?: string
    'reports-dir'?: string
    'defer-sourceforge-verification'?: boolean
  }
  if (
    !['register', 'upload', 'verify'].includes(args.mode ?? '') ||
    !['both', 'telegram', 'sourceforge'].includes(args.backend ?? '') ||
    !args['publication-dir'] ||
    !args['reports-dir'] ||
    (args.target !== 'all' &&
      !CENTRAL_PUBLICATION_TARGETS.some((target) => target === args.target))
  ) {
    throw new Error(
      'Expected --mode register|upload|verify --backend both|telegram|sourceforge --target all|<target> --publication-dir <dir> --reports-dir <dir>',
    )
  }
  if (args.mode === 'register' && args.backend === 'sourceforge') {
    throw new Error('Registration-only mode requires the Telegram backend')
  }
  if (
    args['defer-sourceforge-verification'] &&
    (args.mode !== 'upload' || args.backend !== 'sourceforge')
  ) {
    throw new Error(
      'Deferred verification requires a SourceForge-only upload followed by its independent verification job',
    )
  }
  const publicationDir = args['publication-dir']
  const reportsDir = args['reports-dir']
  const context = JSON.parse(
    await readFile(
      path.join(publicationDir, 'publication-context.json'),
      'utf8',
    ),
  )
  const targets =
    args.target === 'all' ? CENTRAL_PUBLICATION_TARGETS : [args.target!]
  let failures = 0
  let sourceforgeSuccesses = 0
  let sourceforgeMirror:
    Awaited<ReturnType<typeof verifySourceforgeMirror>> | undefined
  const results = await runPublicationTasks(
    targets,
    args.mode === 'upload' && args.backend === 'telegram' ? 6 : 2,
    async (target, index) => {
      console.log(
        `[storage] ${args.mode} ${args.backend} target ${target} (${
          index + 1
        }/${targets.length})`,
      )
      const manifestPath = path.resolve(
        publicationDir,
        'manifests',
        `${target}.json`,
      )
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
      const reports = path.resolve(reportsDir, target)
      await mkdir(reports, { recursive: true })
      if (args.backend !== 'telegram' && args.mode !== 'register') {
        try {
          if (args.mode === 'upload') {
            const result = await runCommand(process.execPath, {
              args: [
                '--run',
                'ops',
                '--',
                'storage',
                'sourceforge-upload',
                manifestPath,
                path.join(reports, 'sourceforge-report.json'),
              ],
              env: {
                SOURCEFORGE_CHANNEL: context.channel,
                SOURCEFORGE_BUILD_ID: context.buildId,
                SOURCEFORGE_RELEASE_TAG: context.tag ?? '',
              },
              stdout: 'inherit',
              stderr: 'inherit',
            })
            if (!result.success) {
              throw new Error(`SourceForge upload failed for ${target}`)
            }
          }
          if (args['defer-sourceforge-verification']) return
          const project = process.env['SOURCEFORGE_PROJECT'] ?? ''
          const remotePath = `${
            context.channel === 'nightly' ? 'nightly' : 'releases'
          }/${context.buildId}`
          const candidate = {
            schemaVersion: 1,
            status: 'uploaded',
            project,
            target,
            channel: context.channel,
            buildId: context.buildId,
            remotePath,
            publishedAt: context.publishedAt,
            artifacts: manifest.artifacts.map(
              (artifact: {
                fileName: string
                fileSize: number
                sha256: string
              }) => ({
                fileName: artifact.fileName,
                fileSize: artifact.fileSize,
                sha256: artifact.sha256,
                url: sourceforgeDownloadUrl(
                  project,
                  remotePath,
                  artifact.fileName,
                ),
              }),
            ),
          }
          const verified = await verifySourceforgeMirror(
            [candidate],
            [target],
            context.channel,
          )
          sourceforgeSuccesses++
          sourceforgeMirror = {
            ...verified,
            assets: { ...sourceforgeMirror?.assets, ...verified.assets },
          }
          await writeFile(
            path.join(reports, 'sourceforge-verified.json'),
            JSON.stringify(verified, null, 2),
          )
          // Only preserve success after every public byte has passed verification.
          await writeFile(
            path.join(reports, 'sourceforge-report.json'),
            JSON.stringify(candidate, null, 2),
          )
        } catch (error) {
          console.error(error)
          await writeFile(
            path.join(reports, 'sourceforge-verification-error.json'),
            JSON.stringify(
              {
                target,
                error: error instanceof Error ? error.message : String(error),
              },
              null,
              2,
            ),
          )
          failures++
        }
      }
    },
  )
  for (const result of results) {
    if (result.status === 'rejected') {
      console.error(result.reason)
      failures++
    }
  }
  if (sourceforgeMirror && sourceforgeSuccesses === targets.length) {
    await writeFile(
      path.join(reportsDir, 'sourceforge-mirrors.json'),
      JSON.stringify(sourceforgeMirror, null, 2),
    )
  }
  if (args.backend !== 'sourceforge') {
    const result = await runCommand(process.execPath, {
      args: [
        '--run',
        'ops',
        '--',
        'storage',
        'telegram-publish',
        '--publication-dir',
        publicationDir,
        '--report',
        path.join(reportsDir, 'telegram-report.json'),
        '--target',
        args.target!,
        ...(args.mode === 'register' ? ['--register-only'] : []),
        ...(args.mode === 'verify' ? ['--verify-only'] : []),
      ],
      stdout: 'inherit',
      stderr: 'inherit',
    })
    if (!result.success) failures++
  }
  if (failures) {
    throw new Error(
      `${failures} storage operation(s) failed; inspect the retained reports`,
    )
  }
}
