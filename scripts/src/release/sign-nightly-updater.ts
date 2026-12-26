import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import * as path from 'node:path'
import { globby } from 'globby'
import { runCommand } from '../shared/command.ts'

async function main() {
  const workspaceRoot = process.cwd()
  const { version } = JSON.parse(
    await readFile(path.join(workspaceRoot, 'package.json'), 'utf8'),
  )
  const archives = await globby(
    [
      'backend/target/**/bundle/**/*.nsis.zip',
      'backend/target/**/bundle/**/*.AppImage.tar.gz',
    ],
    { cwd: workspaceRoot, absolute: true },
  )
  if (archives.length === 0) {
    throw new Error('No nightly updater archives found')
  }

  // Installer versions differ from the release version for Windows and RPM/DEB.
  // Bind updater signatures to the version compiled as NYANPASU_VERSION instead.
  for (const archive of archives) {
    await signFile(archive, version)
  }
}

export async function signFile(archive: string, version: string) {
  const tauriCli = createRequire(import.meta.url).resolve(
    '@tauri-apps/cli/tauri.js',
  )
  const result = await runCommand('node', {
    args: [tauriCli, 'signer', 'sign', '--app-version', version, archive],
    cwd: process.cwd(),
    stdout: 'null',
    stderr: 'inherit',
  })
  if (!result.success) throw new Error(`Failed to sign ${archive}`)
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}
