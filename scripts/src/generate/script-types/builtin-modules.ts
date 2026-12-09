import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { WORKSPACE_ROOT } from '../../shared/repo-paths.ts'

const BUILTIN_RS = join(
  WORKSPACE_ROOT,
  'backend/boa_utils/src/module/builtin.rs',
)

const REMOTE_MODULE =
  /"([\w-]+)"\s*=>\s*include_url_bytes_with_brotli!\("https:\/\/[^"/]+\/npm\/((?:@[^/@"]+\/)?[^/@"]+)@([^/"]+)\/\+esm"\)/g

export interface BuiltinModule {
  /** The specifier after the `nyan:` prefix. */
  specifier: string
  /** The npm package that provides it. */
  package: string
  version: string
}

/** The remote modules the Boa engine embeds, read from its source table. */
export async function readBuiltinModules(
  source?: string,
): Promise<BuiltinModule[]> {
  const text = source ?? (await readFile(BUILTIN_RS, 'utf8'))
  const modules = [...text.matchAll(REMOTE_MODULE)].map(
    ([, specifier, name, version]) => ({ specifier, package: name, version }),
  )
  if (modules.length === 0) {
    throw new Error('No remote builtin modules found in builtin.rs')
  }
  return modules
}

/** The devDependency under which `scripts/package.json` pins a module's types. */
export const typesDependencyName = (specifier: string) =>
  `nyan-builtin-${specifier}`

/**
 * Reports each builtin module whose type package is not pinned, at the version
 * the engine embeds, in `scripts/package.json`.
 */
export function findVersionMismatches(
  modules: readonly BuiltinModule[],
  devDependencies: Record<string, string>,
) {
  return modules.flatMap((module) => {
    const expected = `npm:${module.package}@${module.version}`
    const actual = devDependencies[typesDependencyName(module.specifier)]
    return actual === expected
      ? []
      : [
          `nyan:${module.specifier} embeds ${module.package}@${module.version}, but ${typesDependencyName(module.specifier)} is ${actual ?? 'missing'} (expected ${expected})`,
        ]
  })
}
