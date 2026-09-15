# NPC-1-INV — Wandering NPCs Plan

Target module: `src/npc/` (new files: `npc.ts`, `index.ts`). Reuses `resolveCollision` from
`src/player/collision.ts` **unmodified** for gravity/collision physics — no new physics code. No
game code is written in this phase; NPC-1-IMPL (a later phase) implements this against `main.ts`'s
existing `world`, `scene`, and `animate()` loop (`src/main.ts`).

This unit is **passive wandering only** — no player interaction, no health/hostility logic. Its
API is shaped so `COMBAT-1/2/3` can extend it (read/write `health`, mark hostile, remove on death)
without a redesign, per the job's `## Context`.

## 1. Count, hitbox, render representation

- **`NPC_COUNT = 4`.** Small and cheap to eyeball-verify; matches the "3-5" range in the phase spec.
- **Hitbox:** `{ width: 0.6, height: 1.6 }` (`NPC_WIDTH`, `NPC_HEIGHT`) — same `Hitbox` shape
  `resolveCollision` expects. Same width as the player (`PLAYER_WIDTH = 0.6` in `controller.ts`) so
  it fits through the same 1-block-wide gaps; slightly shorter (1.6 vs. the player's 1.8) purely so
  an NPC reads as visually distinct from the player silhouette at a glance.
- **Render:** one `THREE.Mesh` per NPC — `THREE.BoxGeometry(NPC_WIDTH, NPC_HEIGHT, NPC_WIDTH)` +
  `THREE.MeshStandardMaterial({ color: 0x3a6ea5 })` (a solid steel-blue, matching the chunk mesh's
  `MeshStandardMaterial` family so NPCs shade correctly under the existing day/night
  `DirectionalLight`/`AmbientLight` instead of looking flat/unlit). No texture, no skinning, no
  animation — a static colored box that translates each frame.
  - Color chosen to not collide with any existing block color in `chunk.ts`'s `COLOR_MAP`
    (`0x8b5a2b` dirt, `0x4caf50` grass, `0x888888` stone, `0x6b4423` wood, `0x2e7d32` leaves,
    `0xff00ff` fallback).
  - Mesh position tracks the NPC's **feet** position + `NPC_HEIGHT / 2` on Y (Three.js box meshes
    are centered on their origin; `position` in `Npc`/`Vec3` is feet-based, matching the player's
    and `resolveCollision`'s convention).

> `ponytail:` box geometry, no capsule/humanoid mesh, no per-NPC color variation. Upgrade path: swap
> the geometry/material when a real asset or COMBAT's hostile/passive visual distinction is needed.
> Not needed for passive-wander MVP.

## 2. Spawn columns

Reuses `main.ts`'s existing "highest solid block in column" pattern exactly
(`src/main.ts:54-58`): scan down from the world ceiling until a non-AIR block is found, then place
2 above it (same `+2` buffer `main.ts` uses for the player, so an NPC never spawns embedded in
terrain on the first frame; gravity pulls it onto the ground within a frame or two via the same
`resolveCollision` call NPCs use every frame anyway).

**Four fixed, bounds-safe columns** — one per quadrant of the 64×64 world, each ≥16 blocks from
every edge and spread away from the player's own spawn column (`(32, 32)`, world center) so NPCs
don't all cluster on top of the player at game start:

```ts
const SPAWN_COLUMNS: Array<{ x: number; z: number }> = [
  { x: 16, z: 16 },
  { x: 48, z: 16 },
  { x: 16, z: 48 },
  { x: 48, z: 48 },
]
```

`SPAWN_COLUMNS.length === NPC_COUNT` by construction (4 columns, `NPC_COUNT = 4`) — if `NPC_COUNT`
ever changes, add/remove columns in lockstep (`spawnNpcs` will slice defensively, see §4).

Per-column spawn height (mirrors `main.ts`'s loop, using the already-exported `CHUNK_HEIGHT`
instead of hardcoding `63`):

```ts
let spawnY = CHUNK_HEIGHT - 1
while (spawnY > 0 && getBlock(col.x, spawnY, col.z) === AIR) spawnY--
// feet position: spawnY + 2, same buffer main.ts uses for the player
```

## 3. Wander algorithm (bounds-clamped)

**Periodic random *target* selection, not direction selection** — a target point is inherently
easier to keep in-bounds than a raw direction+distance, since the target itself is drawn from a
pre-clamped range and the NPC just steers toward it every frame.

- **`WANDER_RETARGET_INTERVAL = 5` seconds.** Each NPC gets its own countdown timer, **initialized
  to `Math.random() * WANDER_RETARGET_INTERVAL`** at spawn (not a shared `0`) so all 4 NPCs don't
  retarget on the same frame and move in visible lockstep.
- **New target formula, every time the timer elapses:**
  ```ts
  const WANDER_MARGIN = 4 // blocks kept clear from every world edge
  target.x = WANDER_MARGIN + Math.random() * (WORLD_SIZE_X - 2 * WANDER_MARGIN) // → [4, 60)
  target.z = WANDER_MARGIN + Math.random() * (WORLD_SIZE_Z - 2 * WANDER_MARGIN) // → [4, 60)
  ```
  With `WORLD_SIZE_X = WORLD_SIZE_Z = 64`, this draws `target.x`/`target.z` uniformly from
  `[4, 60)` — **strictly inside** `[0, WORLD_SIZE_X)` × `[0, WORLD_SIZE_Z)` with an 4-block margin
  on every side, by construction. An NPC steering toward such a target can only ever approach the
  edge to within `WANDER_MARGIN`, never reach or cross it.
- **Per-frame steering (every `updateNpcs` call, not just on retarget):**
  ```ts
  const dx = npc.target.x - npc.position.x
  const dz = npc.target.z - npc.position.z
  const dist = Math.hypot(dx, dz)
  if (dist > ARRIVAL_EPS) {          // ARRIVAL_EPS = 0.3
    npc.velocity.x = (dx / dist) * NPC_SPEED
    npc.velocity.z = (dz / dist) * NPC_SPEED
  } else {
    npc.velocity.x = 0
    npc.velocity.z = 0               // stands still until the next retarget tick
  }
  ```
  **`NPC_SPEED = 2.0`** units/sec — deliberately slower than the player's `WALK_SPEED = 4.3`
  (`controller.ts`), for a lazy ambient-wander feel distinct from player movement.
- **Vertical velocity + physics:** identical shape to `PlayerController.update()` —
  `npc.velocity.y = Math.max(npc.velocity.y + GRAVITY * dt, TERMINAL_VELOCITY)`, reusing the same
  `GRAVITY = -24` / `TERMINAL_VELOCITY = -50` values (redeclared locally in `npc.ts`; not imported
  from `controller.ts` since only `WALK_SPEED` is referenced as a comparison point, and importing
  private constants across an unrelated module isn't warranted for two numbers — `ponytail:`
  duplication, not abstraction, for two shared constants).
- **Movement + collision:** `resolveCollision(npc.position, npc.velocity, dt, NPC_HITBOX, getBlock)`
  — the exact same function, unmodified, that `PlayerController` calls. **`dt` must be locally
  clamped inside `updateNpcs`** (`const dt = Math.min(rawDt, MAX_DT)`, `MAX_DT = 0.033`, duplicated
  from `controller.ts:10` — same `ponytail:` "duplication, not abstraction, for two shared
  constants" call already made for `GRAVITY`/`TERMINAL_VELOCITY` above). **Correction (Challenge):**
  `main.ts` does **not** clamp `dt` before passing it to `player.update()` — it passes raw
  `clock.getDelta()`, and `PlayerController.update()` clamps internally
  (`controller.ts:106`, `const dt = Math.min(rawDt, MAX_DT)`), a clamp that never propagates back
  out to the caller. If `updateNpcs` used the same raw `dt` uncalmped, a large frame delta (tab
  backgrounded then refocused, a GC pause, devtools breakpoint) would let an NPC's per-frame step
  (`velocity * dt`) exceed a block width in one call; `resolveCollision`'s `aabbCollides` only
  checks the AABB at the *destination* position (no swept/intermediate check — see
  `collision.ts:79-118`), so a big enough step can tunnel straight through terrain or jump past the
  wander margin in a single frame — the exact tunneling class `MAX_DT` was introduced to fix for the
  player (`controller.ts:10`, "Challenge fix: clamp integration step, not just fall speed"). This
  also means the position clamp below is not merely defense-in-depth as originally claimed — without
  this local `MAX_DT` clamp it would be load-bearing, not redundant.
- **Defense-in-depth hard clamp (belt-and-suspenders against the known edge-of-map void bug):**
  after `resolveCollision` returns, unconditionally clamp the resulting position:
  ```ts
  npc.position.x = Math.min(Math.max(result.position.x, 0), WORLD_SIZE_X - 1e-3)
  npc.position.z = Math.min(Math.max(result.position.z, 0), WORLD_SIZE_Z - 1e-3)
  ```
  This should never actually trigger given the target-selection margin above, but the original
  game has a **real, confirmed bug** where a player can walk past the world edge into a permanent
  floorless void — an NPC hitting that same edge would fall forever with no way back. The two
  layers (margin-bounded targets + a hard per-frame position clamp) mean a single logic error in
  target selection can't silently reproduce that bug for NPCs. Y is intentionally *not* clamped —
  falling is normal physics (handled by `TERMINAL_VELOCITY` + `resolveCollision`'s ground snap).

> `ponytail:` no steering-around-obstacles / pathfinding — an NPC blocked by terrain on the way to
> its target just stops (via `resolveCollision`'s wall-slide-to-zero-velocity, same as the player
> pressing into a wall) until the next retarget picks a reachable-or-not target. Upgrade path: A*
> or flow-field pathfinding, if COMBAT's hostile NPCs ever need to chase around obstacles. Explicitly
> out of scope per the phase spec ("no pathfinding beyond the existing collision system").

## 4. Module API (`src/npc/`)

`src/npc/npc.ts`:

```ts
import * as THREE from 'three'
import { resolveCollision, type Vec3, type GetBlock } from '../player/collision'
import { WORLD_SIZE_X, WORLD_SIZE_Z, CHUNK_HEIGHT, BlockType } from '../world/types'

export const NPC_COUNT = 4
const NPC_WIDTH = 0.6
const NPC_HEIGHT = 1.6
const NPC_HITBOX = { width: NPC_WIDTH, height: NPC_HEIGHT }
const NPC_SPEED = 2.0
const NPC_COLOR = 0x3a6ea5
const NPC_MAX_HEALTH = 20          // placeholder value — COMBAT-1 defines actual damage/death rules
const GRAVITY = -24
const TERMINAL_VELOCITY = -50
const MAX_DT = 0.033 // sec — same integration-step clamp as controller.ts:10 (Challenge finding)
const WANDER_MARGIN = 4
const WANDER_RETARGET_INTERVAL = 5 // seconds
const ARRIVAL_EPS = 0.3
const EDGE_EPS = 1e-3

const SPAWN_COLUMNS: Array<{ x: number; z: number }> = [
  { x: 16, z: 16 },
  { x: 48, z: 16 },
  { x: 16, z: 48 },
  { x: 48, z: 48 },
]

/** One AI-controlled wandering NPC. `health`/`hostile` are forward-looking placeholders —
 *  nothing in this module reads or writes them; COMBAT-1/2/3 own that logic. */
export interface Npc {
  readonly id: number
  position: Vec3
  velocity: Vec3
  health: number            // placeholder — set to NPC_MAX_HEALTH at spawn, unused otherwise
  readonly mesh: THREE.Mesh
  target: { x: number; z: number }
  retargetTimer: number
}

const npcs: Npc[] = []

/** Spawns NPC_COUNT NPCs at the fixed spawn columns (highest-solid-block-in-column, same pattern
 *  as main.ts's player spawn) and returns the live list. Called once at startup; main.ts adds
 *  each npc.mesh to the scene itself (this module never touches THREE.Scene). */
export function spawnNpcs(getBlock: GetBlock): Npc[] {
  npcs.length = 0
  SPAWN_COLUMNS.slice(0, NPC_COUNT).forEach((col, i) => {
    let spawnY = CHUNK_HEIGHT - 1
    while (spawnY > 0 && getBlock(col.x, spawnY, col.z) === BlockType.AIR) spawnY--

    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(NPC_WIDTH, NPC_HEIGHT, NPC_WIDTH),
      new THREE.MeshStandardMaterial({ color: NPC_COLOR }),
    )
    const position: Vec3 = { x: col.x + 0.5, y: spawnY + 2, z: col.z + 0.5 }
    mesh.position.set(position.x, position.y + NPC_HEIGHT / 2, position.z)

    npcs.push({
      id: i,
      position,
      velocity: { x: 0, y: 0, z: 0 },
      health: NPC_MAX_HEALTH,
      mesh,
      target: pickTarget(),
      retargetTimer: Math.random() * WANDER_RETARGET_INTERVAL,
    })
  })
  return npcs
}

/** The live NPC list — COMBAT-1/2/3 iterate this to find/damage/hit-test NPCs. Read-only view;
 *  mutate fields on individual Npc objects (e.g. .health) directly, use removeNpc() to delete. */
export function getNpcs(): readonly Npc[] {
  return npcs
}

/** Removes one NPC by id (e.g. on death, once COMBAT-1 adds that) — splices it out of the live
 *  list and stops it being updated/rendered. Caller (main.ts or a future COMBAT module) is
 *  responsible for scene.remove(npc.mesh) before/after calling this, since this module never
 *  touches THREE.Scene. */
export function removeNpc(id: number): void {
  const idx = npcs.findIndex((n) => n.id === id)
  if (idx !== -1) npcs.splice(idx, 1)
}

/** Advances every live NPC by dt seconds: wander-target steering + gravity + resolveCollision
 *  (identical physics shape to PlayerController.update), then syncs npc.mesh.position. Call once
 *  per frame from main.ts's animate(), with the same dt already passed to player.update(). */
export function updateNpcs(rawDt: number, getBlock: GetBlock): void {
  const dt = Math.min(rawDt, MAX_DT) // Challenge fix: main.ts passes raw clock.getDelta(),
  // unclamped — clamp locally, same as controller.ts:106, so a large frame delta can't tunnel
  // an NPC through terrain (resolveCollision has no swept collision check).
  for (const npc of npcs) {
    npc.retargetTimer -= dt
    if (npc.retargetTimer <= 0) {
      npc.target = pickTarget()
      npc.retargetTimer = WANDER_RETARGET_INTERVAL
    }

    const dx = npc.target.x - npc.position.x
    const dz = npc.target.z - npc.position.z
    const dist = Math.hypot(dx, dz)
    if (dist > ARRIVAL_EPS) {
      npc.velocity.x = (dx / dist) * NPC_SPEED
      npc.velocity.z = (dz / dist) * NPC_SPEED
    } else {
      npc.velocity.x = 0
      npc.velocity.z = 0
    }
    npc.velocity.y = Math.max(npc.velocity.y + GRAVITY * dt, TERMINAL_VELOCITY)

    const result = resolveCollision(npc.position, npc.velocity, dt, NPC_HITBOX, getBlock)
    result.position.x = Math.min(Math.max(result.position.x, 0), WORLD_SIZE_X - EDGE_EPS)
    result.position.z = Math.min(Math.max(result.position.z, 0), WORLD_SIZE_Z - EDGE_EPS)
    npc.position = result.position
    npc.velocity = result.velocity

    npc.mesh.position.set(npc.position.x, npc.position.y + NPC_HEIGHT / 2, npc.position.z)
  }
}

function pickTarget(): { x: number; z: number } {
  return {
    x: WANDER_MARGIN + Math.random() * (WORLD_SIZE_X - 2 * WANDER_MARGIN),
    z: WANDER_MARGIN + Math.random() * (WORLD_SIZE_Z - 2 * WANDER_MARGIN),
  }
}
```

`src/npc/index.ts` — plain barrel, matching every other module's convention (`daynight/index.ts`,
`inventory/index.ts`, etc.):

```ts
export * from './npc'
```

**Forward-looking surface recap (for `COMBAT-1/2/3`, not built here):**
- `getNpcs()` — live list to hit-test against (e.g. raycast → `Npc.mesh` → linear search or a
  `mesh.uuid → Npc` map COMBAT can add) and iterate for hostile-contact-damage checks.
- `Npc.position` — read directly for distance-to-player checks (no accessor function needed; it's
  already a plain mutable field, consistent with `Vec3` elsewhere in this codebase).
- `Npc.health` — placeholder field, initialized to `NPC_MAX_HEALTH`, untouched by this module.
  COMBAT-1 reads/decrements it and calls `removeNpc(id)` at 0.
- `removeNpc(id)` — the exact deletion hook COMBAT needs for NPC death, already wired to keep
  `getNpcs()`/`updateNpcs()` consistent (a removed NPC stops being simulated immediately).
- Not added now (genuinely not needed until COMBAT): a `hostile: boolean` field, an `attack()`
  method, a `mesh.uuid → Npc` lookup map. Cheap to bolt onto the `Npc` interface later; adding them
  speculatively now would be exactly the kind of premature surface this plan should avoid.

## 5. `main.ts` integration points

Two call sites, both minimal:

1. **Startup — spawn + scene-add**, placed after `world.getSceneObjects()` is added to the scene
   (so NPCs spawn against fully-generated terrain) and before `animate()` starts:
   ```ts
   import { spawnNpcs, updateNpcs } from './npc'
   // ...
   for (const npc of spawnNpcs((x, y, z) => world.getBlock(x, y, z))) scene.add(npc.mesh)
   ```
2. **Per-frame — `update()` call inside `animate()`**, alongside the existing `player.update(dt)`
   call, reusing the *same* `dt` value (not a second `clock.getDelta()` call, which would return a
   near-zero second reading):
   ```ts
   function animate() {
     requestAnimationFrame(animate)
     const dt = clock.getDelta()
     player.update(dt)
     updateNpcs(dt, (x, y, z) => world.getBlock(x, y, z))
     updateDayNight(clock.getElapsedTime(), scene, sun, ambientLight)
     world.update()
     renderer.render(scene, camera)
   }
   ```
   (`animate()` currently calls `player.update(clock.getDelta())` inline — NPC-1-IMPL hoists that
   single `clock.getDelta()` call into a local `dt` so both `player.update` and `updateNpcs` see
   the identical frame delta.)

No other `main.ts` changes: NPCs are not added to `SaveData`/persistence (out of scope, confirmed
in the phase spec), and there's no NPC-specific UI.

## 6. Out of scope (confirmed, not re-litigated here)

No player-NPC interaction, no health/hostility/combat logic beyond the placeholder `health` field,
no persistence/save-load integration (NPCs always respawn fresh from `SPAWN_COLUMNS` on page
load), no pathfinding beyond `resolveCollision`'s wall-slide, no networking. `src/player/collision.ts`,
`src/player/controller.ts`, and `src/world/` are read-only references for this plan — nothing in
them changes.

## Challenge — 2026-09-14T22:42:33Z

Independently re-checked against real source (`collision.ts`, `world/types.ts`, `main.ts`,
`controller.ts`) rather than trusting the plan's paraphrase. One real, fixable gap found and fixed
in place (edits above); everything else confirmed accurate as written.

1. **Wander-target bounds arithmetic — confirmed correct.** `WORLD_SIZE_X = WORLD_SIZE_Z = 64`
   (`world/types.ts:8-9`), `WANDER_MARGIN = 4`. `target = 4 + Math.random() * (64 - 8)` →
   `Math.random() ∈ [0,1)` → `target ∈ [4, 60)`. Strictly inside `[0, 64)` with a 4-block margin on
   both sides; no off-by-one.
2. **Defense-in-depth clamp — necessity was misdescribed, now fixed.** The plan originally claimed
   `dt` reaching `updateNpcs` would already be `MAX_DT`-clamped by `main.ts`, so the clamp was pure
   belt-and-suspenders. **False**: `main.ts:90` passes raw `clock.getDelta()` straight to
   `player.update()`; the `Math.min(rawDt, MAX_DT)` clamp is internal to
   `PlayerController.update()` (`controller.ts:106`) and never propagates back to the caller.
   `updateNpcs` (as originally drafted) would have received the same unclamped `dt`. Since
   `resolveCollision`'s `aabbCollides` only tests the AABB at the destination position (no swept
   check — `collision.ts:79-118`), an unclamped large `dt` (backgrounded tab, GC pause) could tunnel
   an NPC through terrain or jump past the wander margin in one frame — precisely the bug class
   `MAX_DT` exists to prevent for the player. **Fixed**: added a local `MAX_DT = 0.033` constant and
   `const dt = Math.min(rawDt, MAX_DT)` at the top of `updateNpcs`, matching `controller.ts`'s own
   pattern and the plan's own precedent of duplicating `GRAVITY`/`TERMINAL_VELOCITY` rather than
   importing private constants. With this fix, the post-`resolveCollision` position clamp reverts to
   true defense-in-depth (should never trigger, matching the plan's original framing) rather than
   being silently load-bearing.
3. **Spawn-column safety — confirmed.** Columns at `x/z ∈ {16, 48}` are 12 blocks inside the
   wander bound `[4, 60)` on every axis; spawn feet position (`col + 0.5`) can't violate wander
   bounds before the first retarget.
4. **`resolveCollision` call shape — confirmed exact match.** Real signature:
   `resolveCollision(position: Vec3, velocity: Vec3, dt: number, hitbox: Hitbox, getBlock: GetBlock): CollisionResult`
   (`collision.ts:63-69`), `Vec3 { x, y, z }`, `Hitbox { width, height }`,
   `GetBlock = (x, y, z) => number`. Plan's `NPC_HITBOX = { width: NPC_WIDTH, height: NPC_HEIGHT }`
   and call site match structurally and positionally, field-for-field.
5. **`main.ts` hoisted-`dt` claim — confirmed necessary and accurate.** Real `animate()`
   (`main.ts:88-94`) currently calls `player.update(clock.getDelta())` inline, a single call site.
   Hoisting `clock.getDelta()` into a local `dt` and passing that same value to both
   `player.update(dt)` and `updateNpcs(dt, ...)` is required — `THREE.Clock.getDelta()` resets its
   internal timer on each call, so a second call in the same frame would return a near-zero delta,
   silently starving NPC movement/physics. Confirmed against the real loop, not just the plan's
   description of it.
