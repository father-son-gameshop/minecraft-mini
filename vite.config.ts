import { defineConfig } from 'vite'

export default defineConfig({
  test: {
    environment: 'node', // pure-logic tests only (collision math, meshing, recipes, save/load) — no DOM/jsdom needed
    include: ['src/**/*.test.ts'],
    passWithNoTests: true,
  },
})
