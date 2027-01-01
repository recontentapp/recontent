import { fileURLToPath } from 'node:url'

import stylexPlugin from '@stylexjs/rollup-plugin'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  resolve: {
    alias: {
      '@stylex-playground/ui': fileURLToPath(new URL('./src/components/index.ts', import.meta.url)),
    },
  },
  plugins: [
    // `runtimeInjection` makes StyleX inject its collected rules into a
    // <style> tag at runtime, which keeps the dev server and build simple
    // (no separate CSS extraction/import step is needed).
    stylexPlugin({
      runtimeInjection: true,
      unstable_moduleResolution: { type: 'commonJS', rootDir: import.meta.dirname },
    }),
    react(),
  ],
  optimizeDeps: {
    include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'],
  },
})
