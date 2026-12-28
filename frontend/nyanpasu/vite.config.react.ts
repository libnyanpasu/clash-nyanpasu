import type { Options } from '@vitejs/plugin-react'

export const reactOptions = {
  // Transform workspace source, leaving test fixtures and benchmarks alone.
  include: /\/frontend\/[^/]+\/src\/.*\.[jt]sx?$/,
  compiler: {
    // A context tick can re-render a cell without changing its timestamp.
    // Caching Date.now() in that render would freeze the relative time.
    environment: { validateNoImpureFunctionsInRender: true },
  },
} satisfies Options
