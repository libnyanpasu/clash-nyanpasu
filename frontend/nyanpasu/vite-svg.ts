import { readFile } from 'node:fs/promises'
import Icons from 'unplugin-icons/vite'
import { transformWithOxc, type Plugin } from 'vite'
import { iconCompiler, svgComponent } from '../svg-compiler.ts'

export function appIcons() {
  return Icons({
    compiler: iconCompiler,
    collectionsNodeResolvePath: import.meta.dirname,
  })
}

export function reactSvg(): Plugin {
  return {
    name: 'nyanpasu-react-svg',
    enforce: 'pre',
    load: {
      filter: { id: /\.svg\?react$/ },
      async handler(id) {
        const svg = await readFile(id.slice(0, -'?react'.length), 'utf8')

        return transformWithOxc(svgComponent(svg), id, {
          lang: 'jsx',
          jsx: { runtime: 'automatic' },
        })
      },
    },
  }
}
