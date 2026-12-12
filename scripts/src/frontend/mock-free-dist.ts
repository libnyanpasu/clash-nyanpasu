import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'

/** `MOCK_BUILD_MARKER` in `frontend/mock/src/backend.ts`; only the mock backend contains it. */
export const MOCK_BUILD_MARKER = '__nyanpasu_mock__'

/** The application build that desktop and WebUI releases ship. */
export const APP_DIST = path.join(WORKSPACE_ROOT, 'backend/tauri/tmp/dist')

/** Returns the names of the files that contain the mock backend. */
export function findMockFiles(
  files: Iterable<{ name: string; content: string }>,
): string[] {
  return [...files]
    .filter((file) => file.content.includes(MOCK_BUILD_MARKER))
    .map((file) => file.name)
}

/** Reads every script of a build output, relative to `dist`. */
export async function readScripts(
  dist: string,
): Promise<{ name: string; content: string }[]> {
  const entries = await readdir(dist, { recursive: true, withFileTypes: true })
  return Promise.all(
    entries
      .filter((entry) => entry.isFile() && /\.m?js$/.test(entry.name))
      .map(async (entry) => {
        const file = path.join(entry.parentPath, entry.name)
        return {
          name: path.relative(dist, file),
          content: await readFile(file, 'utf8'),
        }
      }),
  )
}

/** Fails when the application build contains the web demo's mock backend. */
export async function main(dist = APP_DIST): Promise<number> {
  const scripts = await readScripts(dist)
  if (scripts.length === 0) {
    console.error(`No scripts in ${dist}; build the frontend first.`)
    return 1
  }
  const offending = findMockFiles(scripts)
  if (offending.length > 0) {
    console.error('The application build contains the mock backend:')
    for (const name of offending) console.error(`- ${name}`)
    return 1
  }
  console.log(`No mock backend in ${scripts.length} application scripts.`)
  return 0
}

if (import.meta.main) {
  main(process.argv[2])
    .then((status) => process.exit(status))
    .catch((error) => {
      console.error(error)
      process.exit(1)
    })
}
