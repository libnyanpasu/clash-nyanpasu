import path from 'node:path'
import { paraglideVitePlugin } from '@inlang/paraglide-js'

// Vite and Vitest write to the same directory. Keep the generated modules
// and declarations interchangeable, including after a cached compilation.
export function paraglidePlugins() {
  const plugins = paraglideVitePlugin({
    project: path.resolve(import.meta.dirname, 'project.inlang'),
    outdir: path.resolve(import.meta.dirname, 'src/paraglide'),
    outputStructure: 'message-modules',
    messageModuleSize: 50,
    emitTsDeclarations: true,
    // The custom strategy reads the previous locale. On first launch fall
    // back to the base locale until LanguageProvider applies the system one.
    strategy: ['custom-extension', 'baseLocale'],
  })

  // Paraglide still registers virtual resolution and import hooks for
  // physical output. Avoid crossing into JS for every module and import.
  return [plugins]
    .flat()
    .filter((plugin) => !plugin.name.startsWith('paraglide-virtual-'))
}
