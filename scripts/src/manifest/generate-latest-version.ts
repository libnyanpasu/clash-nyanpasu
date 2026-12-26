import { execInherit } from '../shared/command.ts'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'

// Only the host tool reads and writes the transitional 2.0.x document.
await execInherit('cargo', {
  cwd: WORKSPACE_ROOT,
  args: [
    'run',
    '--locked',
    '--manifest-path',
    'backend/Cargo.toml',
    '-p',
    'nyanpasu-updater',
    '--features',
    'prepare-cli',
    '--bin',
    'nyanpasu-manifest-project',
    '--',
    '--cache',
    'backend/tauri/tmp/manifest/catalog.json',
    '--output',
    'manifest/version.json',
  ],
})
