import path from 'node:path'
import Icons from 'unplugin-icons/vite'
import { defineConfig } from 'vite'
import tailwindPlugin from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { iconCompiler } from '../svg-compiler.ts'

export default defineConfig({
  clearScreen: false,
  server: {
    port: 3001,
  },
  plugins: [
    tailwindPlugin(),
    react(),
    Icons({
      compiler: iconCompiler,
    }),
  ],
  resolve: {
    alias: [{ find: '@', replacement: path.resolve('./src') }],
    dedupe: ['react', 'react-dom'],
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
})
