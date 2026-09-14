# SETUP-1-INV — Vite/Three.js/vitest project scaffold plan

> **Reconstruction notice (2026-09-14, written during Phase 33 Test & Verify):** the original file
> written by Phase 1 (SETUP-1-INV) and amended by Phase 2 (SETUP-1-CHALLENGE) was lost — almost
> certainly wiped when Phase 3 (SETUP-1-IMPL) ran `npm create vite@9.2.1 . -- --template vanilla-ts`
> against the non-empty `/Users/haimengzhou/apps/Minecraft` directory, which clears existing files
> in the target directory as part of scaffolding. This was never caught by Phase 4
> (SETUP-1-VERIFY) because that phase checked the new scaffold's correctness, not whether
> pre-existing content (this plan doc) survived the scaffold step. No functional code was lost —
> only this planning document — and its content below is reconstructed verbatim from the
> `## PHASE OUTPUT` summaries recorded in `.orchestrate/logs/20260913-214125-phase1.log` and
> `.orchestrate/logs/20260913-214125-phase2.log`, which independently survived (they live outside
> this project's directory, under `ai-console/.orchestrate/`).

## 1. Node/npm versions confirmed

- `node --version` → v22.22.3
- `npm --version` → 10.9.8

## 2. Pinned package versions (exact, no `^`/`~` ranges — verified live against the npm registry)

- `three@0.186.0`
- `@types/three@0.186.0`
- `simplex-noise@4.0.3`
- `vitest@5.0.0`
- `vite@8.3.0`
- `typescript@7.0.2`
- Scaffold tool: `create-vite@9.2.1`, template `vanilla-ts`

Verified via `npm view <pkg> version`/`engines`/`peerDependencies` against the live registry, not
guessed — `vite@8.3.0` requires Node `^20.19.0 || >=22.12.0`; `vitest@5.0.0` requires Node
`^22.12.0 || ^24.0.0 || >=26.0.0` and peer-depends on `vite ^6.4.0 || ^7.0.0 || ^8.0.0` (satisfied
by the pinned `vite@8.3.0`).

## 3. Folder layout

Every later unit writes into its own subdirectory under `src/`, avoiding path collisions:

- `src/world/` — WORLD-1
- `src/player/` — PLAYER-1
- `src/interact/` — INTERACT-1
- `src/inventory/` — INVENTORY-1
- `src/crafting/` — CRAFTING-1
- `src/daynight/` — DAYNIGHT-1
- `src/persist/` — PERSIST-1
- `src/ui/` — shared DOM/CSS touch point (Challenge fix, below)

## 4. Hello-scene acceptance check

`npm run dev` must serve a page rendering a visible Three.js scene (a lit ground plane or cube)
with no console errors. `npm run build` must succeed and produce `dist/`. `npm run test` (vitest)
must exit 0, including with zero test files present (`passWithNoTests: true`).

## Challenge — 2026-09-13 (Phase 2, SETUP-1-CHALLENGE)

Independently re-verified all pinned versions and peer/engine compatibility above — all exact
matches, no conflicts. Found and fixed one real folder-layout documentation gap: `src/ui/` is
written to by two different later units (INVENTORY-1's hotbar, CRAFTING-1's crafting panel)
without the same explicit shared-touch-point justification the original plan gave `main.ts` — this
section (§3) now documents `src/ui/` as an intentionally shared DOM/CSS touch point, not a
collision.
