/**
 * Places mihomo in the Android app's native libraries. Android runs a packaged executable only
 * from there, and only extracts files named `lib*.so`.
 */

import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { downloadFile } from '../prepare/download.ts'
import { defineCommand, runCliCommand } from '../shared/cli.ts'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'
import { fetchCore, verifyAndroidElf } from './package-module.ts'

export const mobileCoreCommand = defineCommand({
  name: 'pnpm run ops release android-mobile-core',
  summary: 'Place mihomo in the Android app as its bundled core',
  options: {},
  async run({ stdout }) {
    const core = await fetchCore(WORKSPACE_ROOT, downloadFile)
    // Third-party release asset, which may be statically linked.
    verifyAndroidElf(core, 'mihomo', { allowStatic: true })
    const out = path.join(
      WORKSPACE_ROOT,
      'backend/mobile/gen/android/app/src/main/jniLibs/arm64-v8a/libmihomo.so',
    )
    await mkdir(path.dirname(out), { recursive: true })
    await writeFile(out, core, { mode: 0o755 })
    stdout(`Wrote ${out}`)
  },
})

if (import.meta.main) {
  await runCliCommand(mobileCoreCommand)
}
