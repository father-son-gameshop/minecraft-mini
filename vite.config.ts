import { defineConfig } from 'vite'
import { saveServerPlugin } from './save-server-plugin.ts'

export default defineConfig({
  plugins: [saveServerPlugin()],
  test: {
    environment: 'node', // pure-logic tests only (collision math, meshing, recipes, save/load) — no DOM/jsdom needed
    include: ['src/**/*.test.ts'],
    passWithNoTests: true,
  },
})
