import path from 'node:path'
import svgr from 'vite-plugin-svgr'
import { defineConfig } from 'vitest/config'
import { paraglideVitePlugin } from '@inlang/paraglide-js'
import react from '@vitejs/plugin-react'
import { playwright } from '@vitest/browser-playwright'
import { reactOptions } from './frontend/nyanpasu/vite.config.react.ts'

const nyanpasuRoot = path.resolve('frontend/nyanpasu')
const browserTests = ['frontend/*/tests/**/*.browser.test.{ts,tsx}']
const alias = [
  { find: '@', replacement: path.resolve(nyanpasuRoot, 'src') },
  { find: '@root', replacement: path.resolve('.') },
  {
    // The app build rewrites these too (frontend/nyanpasu/vite.config.ts):
    // monaco-worker-manager, a monaco-yaml dependency, imports the old paths.
    find: /^monaco-editor\/esm\/vs\//,
    replacement: 'monaco-editor/',
  },
  {
    find: /^~icons\/.*$/,
    replacement: path.resolve(nyanpasuRoot, 'tests/icon-stub.tsx'),
  },
]

export default defineConfig({
  define: {
    IS_NIGHTLY: false,
  },
  plugins: [
    svgr({
      svgrOptions: { jsxRuntime: 'automatic', prettier: false },
      oxcOptions: {
        jsx: { runtime: 'automatic' },
      },
    }),
    paraglideVitePlugin({
      project: path.resolve(nyanpasuRoot, 'project.inlang'),
      outdir: path.resolve(nyanpasuRoot, 'src/paraglide'),
      strategy: ['custom-extension', 'baseLocale'],
    }),
  ],
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: 'unit',
          environment: 'node',
          include: ['frontend/*/tests/**/*.test.{ts,tsx}'],
          exclude: browserTests,
          // The package publishes relative imports without extensions, which
          // Node cannot load unless Vite bundles it.
          server: { deps: { inline: [/material-color-utilities/] } },
        },
      },
      {
        plugins: [react(reactOptions)],
        css: { postcss: nyanpasuRoot },
        resolve: {
          alias,
          dedupe: ['react', 'react-dom', '@tanstack/react-query'],
        },
        optimizeDeps: {
          // A barrel loads every re-export in native ESM, including unused controls.
          // The tests do not import the workers, so a dependency only a worker
          // has would be found mid-run, and optimizing it reloads the tests.
          entries: [
            ...browserTests,
            'frontend/ui/src/index.ts',
            'frontend/nyanpasu/src/**/*.worker.ts',
          ],
          include: [
            'react',
            'react-dom',
            'react-dom/client',
            'react/jsx-runtime',
            'react/jsx-dev-runtime',
            '@tanstack/react-query',
            '@tauri-apps/api/core',
            '@tauri-apps/api/event',
            '@tauri-apps/api/webviewWindow',
            'clsx',
            'react-use/esm/factory/createBreakpoint',
            'react-use/esm/useUpdateEffect',
            'tailwind-merge',
            'vitest-browser-react',
          ],
        },
        test: {
          name: 'browser',
          include: browserTests,
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
  },
})
