import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import zlib from 'node:zlib'
import { defineConfig, type Plugin, type UserConfig } from 'vite'
import tailwindPlugin from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import legacy from '@vitejs/plugin-legacy'
import react from '@vitejs/plugin-react'
import splitWhereCombinators from './postcss/split-where-combinators.js'
import { paraglidePlugins } from './vite-paraglide.ts'
import { appIcons, reactSvg } from './vite-svg.ts'
import { reactOptions } from './vite.config.react.ts'

const IS_NIGHTLY = process.env.NIGHTLY?.toLowerCase() === 'true'
const GZIP_MODE = process.env.NYANPASU_WEBUI_GZIP?.toLowerCase()
const gzip = promisify(zlib.gzip)

const COMPRESSIBLE_EXTENSIONS = new Set([
  '.html',
  '.js',
  '.mjs',
  '.css',
  '.json',
  '.svg',
  '.txt',
  '.xml',
  '.wasm',
])

function precompressGzipPlugin(mode: string | undefined): Plugin | null {
  if (mode !== 'true' && mode !== 'only') return null
  const deleteOriginal = mode === 'only'
  let resolvedOutDir = ''

  return {
    name: 'nyanpasu-precompress-gzip',
    apply: 'build',
    configResolved(config) {
      resolvedOutDir = path.resolve(config.root, config.build.outDir)
    },
    async closeBundle() {
      const walk = async (dir: string): Promise<void> => {
        const entries = await fs.readdir(dir, { withFileTypes: true })
        await Promise.all(
          entries.map(async (entry) => {
            const fullPath = path.join(dir, entry.name)
            if (entry.isDirectory()) {
              await walk(fullPath)
              return
            }
            if (!entry.isFile() || entry.name.endsWith('.gz')) return
            if (!COMPRESSIBLE_EXTENSIONS.has(path.extname(entry.name))) return
            const source = await fs.readFile(fullPath)
            const compressed = await gzip(source, { level: 9 })
            await fs.writeFile(`${fullPath}.gz`, compressed)
            // The LuCI document endpoint rewrites the uncompressed document,
            // and OpenWrt's ucode has no zlib to unpack the `.gz` copy.
            const isEntryDocument =
              fullPath === path.join(resolvedOutDir, 'index.html')
            if (deleteOriginal && !isEntryDocument) {
              await fs.unlink(fullPath)
            }
          }),
        )
      }
      await walk(resolvedOutDir)
    },
  }
}

// https://vitejs.dev/config/
export default defineConfig(({ command, mode }) => {
  const isDev = command === 'serve'
  const isDemo = mode === 'demo'
  const demoAppOnly = process.env.NYANPASU_DEMO_APP_ONLY === 'true'
  const studioHtmlPath = path.resolve('studio/index.html')
  const includeStudio = isDemo && !demoAppOnly && existsSync(studioHtmlPath)

  const config = {
    // HTML entry links stay root-absolute (`/assets/...`) so Tauri `/editor`,
    // `/tray-menu`, and standalone deep-route refreshes work without `<base>`,
    // avoiding WebKit SVG `url(#id)` resolution issues. JS/CSS sub-resources
    // stay relative so the LuCI document endpoint only rewrites `index.html` to
    // `/cgi-bin/nyanpasu-ui/assets/...` and chunks/workers follow automatically.
    // Static demo builds use relative `./` paths without `renderBuiltUrl` so
    // `./assets/...` resolves under `/clash-nyanpasu/` and `/v/<tag>/`.
    ...(isDemo
      ? { base: './' }
      : {
          base: '/',
          experimental: {
            renderBuiltUrl(filename, { hostType }) {
              return hostType === 'html' ? `/${filename}` : { relative: true }
            },
          },
        }),
    clearScreen: false,
    // Tailwind already runs through its Vite plugin.
    css: { postcss: { plugins: [splitWhereCombinators()] } },
    server: {
      port: 3000,
    },
    plugins: [
      tailwindPlugin(),
      legacy({
        renderLegacyChunks: false,
        modernTargets: ['edge>=109', 'safari>=15'],
        // Keep the external polyfill chunk without scanning every output
        // chunk with Babel. Update this list when using newer built-ins.
        modernPolyfills: [
          'es.object.has-own',
          'web.structured-clone',
          'es.array.at',
          'es.string.at-alternative',
          'es.typed-array.at',
          'es.array.find-last',
          'es.array.find-last-index',
          'es.array.to-sorted',
          'es.array.with',
          'es.object.group-by',
          'es.map.group-by',
          'web.url.can-parse',
        ],
      }),
      isDev &&
        mode === 'development' && {
          name: 'nyanpasu-react-scan',
          transformIndexHtml() {
            return [
              {
                tag: 'script',
                attrs: {
                  src: 'https://unpkg.com/react-scan/dist/auto.global.js',
                },
                injectTo: 'head',
              },
            ]
          },
        },
      tanstackRouter({
        target: 'react',
        autoCodeSplitting: true,
        routesDirectory: `src/pages`,
        generatedRouteTree: `src/route-tree.gen.ts`,
        routeFileIgnorePattern: '_modules',
      }),
      reactSvg(),
      react(reactOptions),
      appIcons(),
      paraglidePlugins(),
      ...(precompressGzipPlugin(GZIP_MODE)
        ? [precompressGzipPlugin(GZIP_MODE)!]
        : []),
    ],
    resolve: {
      alias: [
        { find: '@root', replacement: path.resolve('../../') },
        { find: '@repo', replacement: path.resolve('../../') },
        { find: '@', replacement: path.resolve('./src') },
        { find: '~', replacement: path.resolve('.') },
        {
          // monaco-worker-manager (monaco-yaml dep) still imports the pre-0.56
          // deep `monaco-editor/esm/vs/*` paths; rewrite them to specifiers the
          // new exports map resolves to the same files.
          find: /^monaco-editor\/esm\/vs\//,
          replacement: 'monaco-editor/',
        },
      ],
      dedupe: ['react', 'react-dom', '@tanstack/react-query'],
    },
    optimizeDeps: {
      entries: includeStudio
        ? ['./src/main.tsx', './src/studio/main.tsx']
        : ['./src/main.tsx'],
      include: ['@tauri-apps/api', 'clsx', 'react', 'react-dom'],
    },
    // esbuild: {
    //   drop: isDev ? undefined : ['debugger'],
    //   pure: isDev || IS_NIGHTLY ? [] : ['console.log'],
    // },
    worker: {
      format: 'es',
      rolldownOptions: {
        output: {
          manualChunks: (id) => {
            if (id.includes('monaco-editor/esm/vs/language/css/css.worker')) {
              return 'css-worker'
            }

            if (id.includes('monaco-editor/esm/vs/language/json/json.worker')) {
              return 'json-worker'
            }

            if (
              id.includes('monaco-editor/esm/vs/language/typescript/ts.worker')
            ) {
              return 'ts-worker'
            }

            if (id.includes('monaco-editor/esm/vs/editor/editor.worker')) {
              return 'editor-worker'
            }

            if (id.includes('monaco-yaml/yaml.worker')) {
              return 'yaml-worker'
            }
          },
        },
      },
    },
    build: {
      outDir: isDemo ? 'dist-demo' : '../../backend/tauri/tmp/dist',
      emptyOutDir: true,
      sourcemap: isDev || IS_NIGHTLY ? 'inline' : false,
      ...(isDemo
        ? {
            rolldownOptions: {
              input: {
                main: path.resolve('index.html'),
                ...(includeStudio ? { studio: studioHtmlPath } : {}),
              },
            },
          }
        : {}),
    },
    define: {
      IS_NIGHTLY: IS_NIGHTLY,
      DEMO_VERSION_ID: JSON.stringify(
        process.env.NYANPASU_DEMO_VERSION_ID || 'nightly',
      ),
    },
    html: {},
  } satisfies UserConfig
  return config
})
