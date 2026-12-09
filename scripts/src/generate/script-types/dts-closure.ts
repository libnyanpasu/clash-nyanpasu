import { readFile } from 'node:fs/promises'
import { posix } from 'node:path'

interface PackageManifest {
  name: string
  version: string
  types?: string
  typings?: string
  exports?: unknown
}

/** The first `types` condition of the package root export, which may be nested. */
function typesFromExports(exported: unknown): string | undefined {
  if (typeof exported !== 'object' || exported === null) {
    return undefined
  }
  const conditions = exported as Record<string, unknown>
  const root = '.' in conditions ? conditions['.'] : conditions
  if (typeof root !== 'object' || root === null) {
    return undefined
  }
  for (const [condition, value] of Object.entries(root)) {
    const found =
      condition === 'types' && typeof value === 'string'
        ? value
        : typesFromExports(value)
    if (found !== undefined) {
      return found
    }
  }
  return undefined
}

const RELATIVE_SPECIFIER =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s*|<reference\s+path=)['"]([^'"]+)['"]/g

/** Comments hold example imports that are not dependencies; `///` references stay. */
const stripComments = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/(?!\/).*$/gm, '')

const DECLARATION_SUFFIXES = ['.d.ts', '.d.mts', '.d.cts']

/** Candidate declaration files for a relative `specifier`, in resolution order. */
export function declarationCandidates(from: string, specifier: string) {
  const target = posix.join(posix.dirname(from), specifier)
  const withoutExtension = target.replace(/\.(?:[cm]?js)$/, '')
  return [
    ...(DECLARATION_SUFFIXES.some((suffix) => target.endsWith(suffix))
      ? [target]
      : []),
    ...DECLARATION_SUFFIXES.map((suffix) => `${withoutExtension}${suffix}`),
    ...DECLARATION_SUFFIXES.map((suffix) => `${target}/index${suffix}`),
  ]
}

/**
 * The declaration files a package's entry reaches through relative imports,
 * keyed `<package>/<path>`, plus a minimal `package.json` that names the entry.
 * A bare import would need a second package, so it fails the collection.
 */
export async function collectDeclarations(packageDir: string) {
  const manifest = JSON.parse(
    await readFile(posix.join(packageDir, 'package.json'), 'utf8'),
  ) as PackageManifest
  const entry =
    manifest.types ?? manifest.typings ?? typesFromExports(manifest.exports)
  if (!entry) {
    throw new Error(`${manifest.name} declares no types entry`)
  }

  const read = async (file: string) =>
    await readFile(posix.join(packageDir, file), 'utf8').catch(() => undefined)

  const files = new Map<string, string>()
  const queue = [posix.normalize(entry)]
  while (queue.length > 0) {
    const file = queue.shift()!
    if (files.has(file)) {
      continue
    }
    const content = await read(file)
    if (content === undefined) {
      throw new Error(`${manifest.name}: ${file} does not exist`)
    }
    files.set(file, content)

    for (const [, specifier] of stripComments(content).matchAll(
      RELATIVE_SPECIFIER,
    )) {
      if (!specifier.startsWith('.')) {
        throw new Error(
          `${manifest.name}: ${file} imports the bare specifier '${specifier}'`,
        )
      }
      let resolved: string | undefined
      for (const candidate of declarationCandidates(file, specifier)) {
        if ((await read(candidate)) !== undefined) {
          resolved = candidate
          break
        }
      }
      if (resolved === undefined) {
        throw new Error(
          `${manifest.name}: cannot resolve '${specifier}' from ${file}`,
        )
      }
      queue.push(resolved)
    }
  }

  const declarations: Record<string, string> = {
    [`${manifest.name}/package.json`]: JSON.stringify({
      name: manifest.name,
      version: manifest.version,
      types: posix.normalize(entry),
    }),
  }
  for (const [file, content] of [...files].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    declarations[`${manifest.name}/${file}`] = content
  }
  return declarations
}
