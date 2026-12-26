/**
 * Places mihomo in the Android app's native libraries. Android runs a packaged executable only
 * from there, and only extracts files named `lib*.so`.
 */

import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { downloadFile } from '../prepare/download.ts'
import { defineCommand, runCliCommand } from '../shared/cli.ts'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'
import { fetchCore, verifyAndroidElf } from './android-core.ts'

const JNI_LIBS_DIR = 'backend/mobile/gen/android/app/src/main/jniLibs/arm64-v8a'

export async function placeMobileCore(
  workspaceRoot: string,
  download: typeof downloadFile = downloadFile,
): Promise<string> {
  const core = await fetchCore(workspaceRoot, download)
  // Third-party release asset, which may be statically linked.
  verifyAndroidElf(core, 'mihomo', { allowStatic: true })

  const file = path.join(workspaceRoot, JNI_LIBS_DIR, 'libmihomo.so')
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, core, { mode: 0o755 })
  return file
}

export const mobileCoreCommand = defineCommand({
  name: 'pnpm run ops release android-mobile-core',
  summary: 'Place mihomo in the Android app as its bundled core',
  options: {},
  async run({ stdout }) {
    stdout(`Wrote ${await placeMobileCore(WORKSPACE_ROOT)}`)
  },
})

if (import.meta.main) {
  await runCliCommand(mobileCoreCommand)
}
