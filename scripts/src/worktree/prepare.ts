import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { $ } from '../shared/shell.ts'

async function git(cwd: string, args: string[]): Promise<string> {
  return (await $`git ${args}`.cwd(cwd).text()).trim()
}

export async function initializeSubmodules(
  destination: string,
  source: string,
): Promise<void> {
  const modules = join(destination, '.gitmodules')
  if (!existsSync(modules)) return

  const result =
    await $`git config --null --file ${modules} --get-regexp ${'^submodule\\..*\\.path$'}`
      .cwd(destination)
      .stdout('piped')
      .stderr('piped')
      .noThrow()
  if (result.code === 1) return
  if (result.code !== 0) {
    throw new Error(result.stderr || 'Cannot read .gitmodules')
  }

  for (const entry of result.stdout.split('\0').filter(Boolean)) {
    const separator = entry.indexOf('\n')
    const key = entry.slice(0, separator)
    const submodulePath = entry.slice(separator + 1)
    const url = await git(destination, [
      'config',
      '--file',
      modules,
      '--get',
      `${key.slice(0, -5)}.url`,
    ])
    const sourcePath = resolve(source, submodulePath)
    const destinationPath = resolve(destination, submodulePath)
    let sourceGitDir: string | undefined
    try {
      if ((await git(sourcePath, ['rev-parse', '--show-prefix'])) === '') {
        sourceGitDir = await git(sourcePath, [
          'rev-parse',
          '--absolute-git-dir',
        ])
      }
    } catch {
      // An uninitialized source submodule has no local object database to reuse.
    }

    const update = ['submodule', 'update', '--init', '--', submodulePath]
    if (sourceGitDir) {
      console.log(`Preparing ${destinationPath} from ${sourceGitDir}`)
      const localUrl = pathToFileURL(sourceGitDir).href
      const local =
        await $`git -c protocol.file.allow=always -c ${`url.${localUrl}.insteadOf=${url}`} ${update}`
          .cwd(destination)
          .noThrow()
      if (local.code !== 0) {
        console.warn(
          `Local objects unavailable for ${submodulePath}; trying its configured remote.`,
        )
        await $`git ${update}`.cwd(destination)
      }
    } else {
      console.log(
        `No initialized local source for ${submodulePath}; using its configured remote.`,
      )
      await $`git ${update}`.cwd(destination)
    }
    await initializeSubmodules(destinationPath, sourcePath)
  }
}
