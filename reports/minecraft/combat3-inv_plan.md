# COMBAT-3-INV — Ranged Combat (Bow + Arrow Projectile) Plan

Target module: `src/projectile/` (new files: `projectile.ts`, `index.ts`), plus additive edits to
`src/interact/interact.ts` (right-click branch) and `src/main.ts` (`animate()`). Reuses
`COMBAT-1`'s `applyDamage`-derived `damageNpc` for all NPC damage — no separate damage logic. No
game code is written in this phase; `COMBAT-3-IMPL` implements this later.

Out of scope (per the phase spec): melee/spear (`COMBAT-2`'s job, already built independently),
`COMBAT-1`'s `applyDamage`/health model itself, and persisting in-flight projectiles across reload.

## 1. Firing trigger, arrow consumption, no-ammo no-op

Right-click (`e.button === 2` in `interact.ts`) while `selectedItem` is `{ kind: 'equipment',
equipmentType: EquipmentType.BOW }`. Checked with the exact same pattern the break handler already
uses for `EquipmentType.SHOVEL` (`interact.ts:48-49`) — no new selection-concept needed.

Arrow consumption reuses `inventory.ts`'s real `removeItemsOfItem(item, count)` (not a new
count-then-remove pair): it is already atomic — it sums the total held across all slots, returns
`false` and mutates nothing if that total is below `count`, otherwise consumes front-to-back and
returns `true`. Calling it once with `count = 1` **is** the arrow-count check; there is no separate
"do I have ≥1 arrow" query to write or race against.

```ts
} else if (e.button === 2) {
  if (selectedItem.kind === 'equipment' && selectedItem.equipmentType === EquipmentType.BOW) {
    const arrow: Item = { kind: 'equipment', equipmentType: EquipmentType.ARROW }
    if (removeItemsOfItem(arrow, 1)) {
      fireArrow(view.position, view.direction, scene)
      renderHotbar() // arrow count in the hotbar changed
    }
    return // bow selected → never fall through to block placement, ammo or not
  }
  // ...existing place logic, unchanged, below...
}
```

- **0 arrows held:** `removeItemsOfItem` returns `false` → the `if` body is skipped (no
  `fireArrow`, no `renderHotbar`) → falls straight to `return`. No block is placed. This is the
  exact "no-op, does not also fall through to placement" behavior the phase spec requires, and it
  holds regardless of ammo count because the `return` is unconditional once the bow is selected —
  not nested inside the ammo check.
- **Bow not selected:** the `if` is false, execution falls through unchanged to the existing
  `selectedItem.kind !== 'block'` / `removeFromActiveSlot()` / `world.setBlock(...)` place logic —
  zero behavior change for every other selected item, including the shovel/spear/armor cases.
- `view.position`/`view.direction` are already available in the handler (`raycastBlock`'s inputs,
  `interact.ts:38`); `view.direction` comes from `THREE.Camera.getWorldDirection()`
  (`controller.ts:150-154`), which is unit-normalized — no extra normalization needed for the
  projectile's travel direction.

## 2. Projectile travel model

New small `THREE.Mesh` per arrow: `new THREE.SphereGeometry(0.08)` +
`new THREE.MeshStandardMaterial({ color: 0x4a3222 })` (a brown "wood/shaft" tone, `MeshStandard`
matches the material family `npc.ts`'s own mesh uses, so arrows shade correctly under the existing
day/night lights — same rationale `npc1-inv_plan.md` §1 already used for NPCs).

```ts
export const ARROW_SPEED = 20      // units/sec — faster than NPC_SPEED (2.0) and player WALK_SPEED (4.3)
export const ARROW_DAMAGE = 10     // NPC_MAX_HEALTH is 20 (npc.ts) → 2 solid hits kill an NPC
const HIT_RADIUS = 0.6             // ~NPC hitbox width (0.6) — generous enough for a point-sample check
const MAX_TRAVEL_DISTANCE = 30     // blocks — safety bound (world is 64×64; 30 is plenty of "real" reach)
const MAX_DT = 0.033               // sec — same integration-step clamp precedent as controller.ts/npc.ts
const SUBSTEP = 0.05               // blocks per hit-test sample — same magnitude as raycast.ts's STEP
```

Each frame, a projectile's total travel distance for that frame is `ARROW_SPEED * min(dt, MAX_DT)`
(same `MAX_DT`-clamp precedent `controller.ts`/`npc.ts` already use). Rather than moving the whole
distance in one jump and testing only the endpoint (which risks skipping clean over a thin wall or
an NPC at high enough speed — the exact tunneling class `PLAYER-1-CHALLENGE` already caught once in
this project), the frame's travel is walked in small `SUBSTEP` increments — directly reusing
`raycast.ts`'s "small fixed-step march" pattern, just spread across frames instead of one call:

```ts
function advanceProjectile(p: Projectile, frameDistance: number, getBlock: GetBlock): 'hit' | 'alive' {
  let traveled = 0
  while (traveled < frameDistance) {
    const step = Math.min(SUBSTEP, frameDistance - traveled)
    p.position.x += p.direction.x * step
    p.position.y += p.direction.y * step
    p.position.z += p.direction.z * step
    traveled += step
    p.distanceTraveled += step

    const bx = Math.floor(p.position.x), by = Math.floor(p.position.y), bz = Math.floor(p.position.z)
    if (getBlock(bx, by, bz) !== BlockType.AIR) return 'hit' // terrain — despawn, no damage

    for (const npc of getNpcs()) {
      const d = Math.hypot(p.position.x - npc.mesh.position.x, p.position.y - npc.mesh.position.y, p.position.z - npc.mesh.position.z)
      if (d <= HIT_RADIUS) {
        damageNpc(npc, ARROW_DAMAGE) // COMBAT-1's real function — no separate damage logic
        return 'hit'
      }
    }
    if (p.distanceTraveled >= MAX_TRAVEL_DISTANCE) return 'hit' // safety bound, despawn no-damage
  }
  return 'alive'
}
```

`SUBSTEP < 1` (a block's width) guarantees no tunneling by construction: for any single-axis
component, if the projectile starts strictly before a solid cell's near face and never advances a
full block-width in one sample, it cannot land strictly past the cell's far face without first
landing inside the cell — so the terrain check always catches it before it can pass through. At
`ARROW_SPEED=20` and `MAX_DT=0.033`, a frame's total travel is `0.66` blocks — well under a block
width even without sub-stepping — but sub-stepping at `0.05` is kept anyway since it is what
directly reuses the existing raycast pattern and gives NPC hit-detection the same fine-grained
sampling (a `HIT_RADIUS=0.6` check done only once per frame at 0.66-block jumps could otherwise
miss a fast-moving NPC standing squarely in the arrow's path).

NPC hit-test reuses `npc.mesh.position` (already the rendered **center** point — `updateNpcs` sets
`mesh.position.set(x, y + NPC_HEIGHT/2, z)` every frame, `npc.ts:129`) rather than `npc.position`
(feet), so no `NPC_HEIGHT` re-export from `npc.ts` is needed for this module.

`ponytail:` point-sample vs. proper swept-capsule collision; `HIT_RADIUS` is a flat constant, not
derived from the NPC's real hitbox dimensions. Ceiling: a fast arrow could in principle skim past
an NPC's true AABB edge at extreme angles. Upgrade path: swept-sphere-vs-AABB if this is ever a
real gameplay complaint. Not needed for this MVP — `SUBSTEP=0.05` sampling density already makes it
very unlikely at these speeds/sizes.

**Max lifetime:** `MAX_TRAVEL_DISTANCE` alone is a sufficient safety bound — at a fixed
`ARROW_SPEED`, distance traveled and time-in-flight are directly proportional (`30 / 20 = 1.5s`
max), so a separate wall-clock lifetime field would just be a redundant second cap on the same
thing. Skipped; add a real `lifetime` field only if `ARROW_SPEED` ever becomes variable per-shot.

## 3. New module API (`src/projectile/`)

```ts
// src/projectile/projectile.ts
import * as THREE from 'three'
import type { Vec3, GetBlock } from '../player/collision'
import { getNpcs } from '../npc'
import { damageNpc } from '../combat'
import { BlockType } from '../world'

export interface Projectile {
  readonly id: number
  position: Vec3
  direction: Vec3        // normalized, fixed for the projectile's lifetime
  distanceTraveled: number
  readonly mesh: THREE.Mesh
}

/** Spawns one arrow at `origin` traveling along `direction` (must be normalized — matches
 *  PlayerController.getView().direction), adds its mesh to `scene`, and tracks it internally.
 *  Called from interact.ts's right-click bow-fire branch. */
export function fireArrow(origin: Vec3, direction: Vec3, scene: THREE.Scene): void { /* ... */ }

/** Advances every in-flight projectile by dt seconds (MAX_DT-clamped, sub-stepped per SUBSTEP),
 *  testing terrain (via getBlock) and live NPCs (via getNpcs()) at each sample. On any hit —
 *  terrain, NPC (calls damageNpc first), or MAX_TRAVEL_DISTANCE reached — removes the projectile's
 *  mesh from `scene` and drops it from the internal list. Call once per frame from main.ts's
 *  animate(), same shape as npc.ts's updateNpcs(dt, getBlock). */
export function updateProjectiles(dt: number, getBlock: GetBlock, scene: THREE.Scene): void { /* ... */ }
```

`src/projectile/index.ts` re-exports `fireArrow`/`updateProjectiles`/`Projectile`, matching the
existing `npc/`/`torch/` module-folder convention (a single-file module plus a barrel `index.ts`).
The active-projectiles list is internal module state (a plain array, same "single local player, no
multiplayer sync" rationale `npc.ts`'s `npcs` array and `interact.ts`'s `selectedItem` already use)
— no export of the raw list is needed since nothing outside this module reads individual in-flight
projectiles.

## 4. `interact.ts` integration

Additive only, per §1's code block: one new `if` branch at the top of the `e.button === 2` case,
before the existing block-place logic, with an unconditional `return` once the bow is the selected
item. Requires two new imports in `interact.ts`: `fireArrow` from `'../projectile'` and
`removeItemsOfItem` from `'../inventory'` (already exports it — `inventory.ts:76`). No change to
`setupInteraction`'s signature — `scene` is already a parameter (added by `TORCH-1`).

## 5. `main.ts` integration

One new import (`import { updateProjectiles } from './projectile'`) and one new call in
`animate()`, placed **after** `updateNpcs()` (so NPC positions are current for this frame's
hit-test, same reasoning `checkNpcDeaths()` already runs after `updateNpcs()`) and **before**
`checkPlayerDeath`/`checkNpcDeaths` (per `COMBAT-1-CHALLENGE`'s established ordering requirement —
any damage-dealing hook must run before the per-frame death checks, so a killing arrow's NPC death
is caught the same frame, not one frame late):

```ts
function animate() {
  requestAnimationFrame(animate)
  const dt = clock.getDelta()
  player.update(dt)
  updateNpcs(dt, (x, y, z) => world.getBlock(x, y, z))
  updateProjectiles(dt, (x, y, z) => world.getBlock(x, y, z), scene) // NEW — before death checks
  checkPlayerDeath(player, respawnPoint)
  checkNpcDeaths(scene)
  renderHealthHud()
  updateDayNight(clock.getElapsedTime(), scene, sun, ambientLight)
  world.update()
  renderer.render(scene, camera)
}
```

**Sequencing note for IMPL dispatch (not a hard `depends_on:`):** `COMBAT-2-IMPL` also edits
`interact.ts` (left-click branch) and `main.ts` (`animate()`); this unit edits `interact.ts`'s
right-click branch and a different `animate()` line. Per the job's own file-overlap warning, do not
run `COMBAT-2-IMPL` and `COMBAT-3-IMPL` concurrently — sequential dispatch avoids a lost-update race
on either shared file.

## 6. Confirmed: reuses `COMBAT-1`'s `applyDamage` chain

`damageNpc(npc, amount)` (`src/combat/combat.ts:62-65`) is called directly for every NPC hit — it
already wraps `applyDamage` with NPC-appropriate zero-armor semantics. No new damage-calculation
logic is introduced anywhere in this plan; `updateProjectiles` only decides *when* to call it.

## Challenge — 2026-09-14T00:00:00Z

Independent adversarial re-verification against the real, current source (not the plan's paraphrase):

1. **Tunneling arithmetic, redone from scratch.** `SUBSTEP=0.05` is a *spatial* quantity — "blocks
   per hit-test sample" (§2, matching `raycast.ts`'s `STEP`) — never a time slice multiplied by
   `ARROW_SPEED`. The code's `step = Math.min(SUBSTEP, frameDistance - traveled)` bounds each
   `while`-iteration's displacement to ≤0.05 blocks directly; `ARROW_SPEED` only sets the *frame's
   total* travel budget (`frameDistance = ARROW_SPEED * min(dt, MAX_DT)` = `20 * 0.033 = 0.66`
   blocks/frame), which the substep loop then walks in 0.05-block increments (~14 iterations/frame,
   consistent with `raycast.ts`'s own "~100 calls per 5-block click at STEP=0.05" precedent: `5 /
   0.05 = 100`). So `ARROW_SPEED * SUBSTEP = 1.0` is not a quantity the algorithm ever computes —
   that framing only applies if SUBSTEP were a time delta multiplied by speed, which it explicitly
   isn't, by both the doc comment and the code trace. Actual max per-substep 3D displacement (unit
   direction × step) = 0.05 blocks, safely <1 block width regardless of `ARROW_SPEED`. **Confirmed
   correct — no fix needed.**
2. **`removeItemsOfItem` re-traced against `inventory.ts:76-89`.** With 0 arrows held:
   `total = 0`, `0 < 1` → returns `false` before the mutation loop runs — zero slots touched, no
   throw, no negative count. Matches the plan's claim exactly.
3. **`interact.ts` additive placement re-checked against the file as it exists now** (post
   TORCH-1/TOOLS-1, read in full). The bow branch is proposed as the first statement inside the
   `e.button === 2` handler, before the existing `if (selectedItem.kind !== 'block') return`
   (ITEMS-1 guard, current line 58) and therefore before `removeFromActiveSlot`/`world.setBlock`/the
   torch `createLight` hook (current lines 59-63). The bow branch always `return`s; every non-bow
   selection (including torch placement) falls through completely untouched. No skip, no
   duplication of the torch hook.
4. **Per-substep terrain-vs-NPC ordering re-traced.** Each `while` iteration advances by ≤0.05
   blocks, then checks terrain, then — only if terrain is AIR — checks NPC distances, before the
   next iteration. Since a substep can't cross a full block width and terrain is re-checked every
   iteration, an arrow cannot skip through a ≥1-block-thick wall to hit an NPC on the far side in the
   same substep: the terrain check trips at the substep that lands inside the wall cell, before the
   loop ever reaches a position past it.
5. **World-edge behavior re-checked against `world.ts:94-110`.** `worldToChunk` returns `null` for
   any out-of-`[0, WORLD_SIZE)` `(x,z)`, and `getBlock` also short-circuits to AIR for any
   out-of-`[0, CHUNK_HEIGHT)` `y` — both paths return `BlockType.AIR`, never throw/crash. An arrow
   fired near an edge just keeps sampling AIR past the boundary and flies until
   `MAX_TRAVEL_DISTANCE=30` (1.5s at `ARROW_SPEED=20`) triggers a no-damage despawn.
6. **Bonus check (not in the original 5):** the planned `import type { Vec3, GetBlock } from
   '../player/collision'` and the `getBlock(...) !== BlockType.AIR` comparison were verified against
   an already-compiling identical pattern in `npc.ts:60` (`getBlock(...) === BlockType.AIR` using the
   same `GetBlock` type, which returns plain `number`) — no new TypeScript friction introduced.

No issues found — plan confirmed as written.
