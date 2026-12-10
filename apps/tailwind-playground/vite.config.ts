import { fileURLToPath } from 'node:url'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [tailwindcss(), react()],
  // Mirrors the `paths` alias in tsconfig.json so examples import components as `@/ui`,
  // the same specifier the docs print in each component's import statement.
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
})
