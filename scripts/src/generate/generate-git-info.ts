import { mkdir, writeFile } from 'node:fs/promises'
import * as path from 'node:path'
import { consola } from '../shared/logger.ts'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'
import { $ } from '../shared/shell.ts'

const TAURI_APP_DIR = path.join(WORKSPACE_ROOT, 'backend/tauri')
const TAURI_APP_TEMP_DIR = path.join(TAURI_APP_DIR, 'tmp')
const GIT_SUMMARY_INFO_PATH = path.join(TAURI_APP_TEMP_DIR, 'git-info.json')

async function main() {
  const output =
    await $`git show --pretty=format:%H,%an,%cI --no-patch --no-notes`
      .cwd(WORKSPACE_ROOT)
      .text()
  const [hash, author, time] = output.trim().split(',')

  const summary = { hash, author, time }
  consola.info(summary)

  await mkdir(TAURI_APP_TEMP_DIR, { recursive: true })
  await writeFile(GIT_SUMMARY_INFO_PATH, JSON.stringify(summary, null, 2))
  consola.success('Git summary info generated')
}

if (import.meta.main) {
  await main()
}
