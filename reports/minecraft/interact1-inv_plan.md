# INTERACT-1-INV — Block Targeting & Break/Place Plan

Target module: `src/interact/` (new files: `raycast.ts`, `interact.ts`, `index.ts`). Builds only
against WORLD-1's public API (`World.getBlock`/`setBlock`/`update`, `BlockType` from `src/world/`)
and PLAYER-1's public API (`PlayerController.getView(): PlayerView` from `src/player/`) — no reach
into chunk internals or camera/yaw/pitch state. No code is written in this phase.

## 1. Raycasting approach — DDA voxel-stepping (chosen)

**Chosen approach: a hand-rolled DDA (digital differential analyzer) voxel-step raycast, not
`THREE.Raycaster.intersectObjects` against the chunk meshes.**

Rationale: WORLD-1's chunk meshes (`world.ts` `getSceneObjects()`) are merged `BufferGeometry` per
chunk, greedy/naively meshed with no per-face block-coordinate metadata attached to triangles —
recovering "which block, which face" from a mesh-intersection hit would require either walking back
from the hit point's world coordinates (fragile at face boundaries/epsilon cases) or attaching extra
per-triangle userData the mesher doesn't currently produce. A DDA walk directly against
`world.getBlock(x, y, z)` never touches geometry at all: it steps through the integer voxel grid the
world already speaks in, so "which block" is exact by construction, and it costs at most
`MAX_REACH / STEP` cheap `getBlock` calls (see below) — far cheaper than a mesh raycast against 16
chunk meshes. This is the simpler, more directly voxel-accurate option and is named as the chosen
approach per the task's own guidance.

**Algorithm** (`raycast.ts`, pure function, no THREE.Raycaster involved):

```ts
const MAX_REACH = 5 // blocks — standard Minecraft-like reach distance
const STEP = 0.05   // blocks per increment — small enough not to skip a 1-block-thick wall

interface RaycastHit {
  block: { x: number; y: number; z: number }      // the targeted (solid) block
  placeAt: { x: number; y: number; z: number }     // last AIR cell stepped through before the hit
}

function raycastBlock(
  origin: THREE.Vector3,
  direction: THREE.Vector3,     // must be normalized (PlayerView.direction already is)
  getBlock: (x: number, y: number, z: number) => BlockType,
): RaycastHit | null {
  let lastAir = { x: Math.floor(origin.x), y: Math.floor(origin.y), z: Math.floor(origin.z) }

  for (let t = 0; t <= MAX_REACH; t += STEP) {
    const px = origin.x + direction.x * t
    const py = origin.y + direction.y * t
    const pz = origin.z + direction.z * t
    const bx = Math.floor(px)
    const by = Math.floor(py)
    const bz = Math.floor(pz)

    const type = getBlock(bx, by, bz)
    if (type !== BlockType.AIR) {
      return { block: { x: bx, y: by, z: bz }, placeAt: lastAir }
    }
    lastAir = { x: bx, y: by, z: bz }
  }
  return null // nothing solid within reach
}
```

- **Max reach distance: 5 blocks** (`MAX_REACH = 5`), matching vanilla Minecraft's survival reach —
  a reasonable, standard default with no reason to deviate for this MVP.
- **Step size: 0.05 blocks** — small enough that the ray cannot skip over a 1-block-thick wall
  (worst case ~20 samples per traversed block), cheap enough that a full 5-block cast is at most
  100 `getBlock` calls, an O(1)-per-frame cost run only on click (not every frame).
- **Placement cell tracking**: `lastAir` is updated to the *previous* sampled cell every iteration
  before the AIR check fails, so by the time a solid block is hit, `lastAir` holds "the last AIR
  cell stepped through before hitting solid" exactly as specified — this is both the face-adjacent
  placement position and requires no separate face-normal computation.
- Returns `null` if no non-AIR block is found within `MAX_REACH` — the caller (interact.ts) treats
  this as "nothing targeted," disabling both break and place for that click.

> `ponytail:` fixed small-step linear march, not a proper amanatides-woo grid-traversal DDA that
> jumps exactly one voxel boundary per iteration. Ceiling: ~100 `getBlock` calls per click instead
> of ~15 (one per crossed voxel boundary) — irrelevant at click-driven (not per-frame) call
> frequency. Upgrade path: swap in exact voxel-boundary stepping if this is ever called per-frame
> (e.g. for a continuous block-outline highlight). Not needed for this MVP.

## 2. Break behavior — left-click

On `mousedown` with `button === 0` (left click), while pointer-locked:

1. Call `raycastBlock(view.position, view.direction, world.getBlock)` using
   `view = player.getView()`.
2. If the result is non-null: `world.setBlock(hit.block.x, hit.block.y, hit.block.z, BlockType.AIR)`.
3. If the result is null (nothing in reach): no-op.

No confirmation, no break-time/durability — instant break, matching creative-mode Minecraft, which
is the appropriate default for this MVP (no tool/durability system exists yet).

## 3. Place behavior — right-click

On `mousedown` with `button === 2` (right click), while pointer-locked (and with the browser's
default context menu suppressed via `contextmenu` → `preventDefault()`, or clicks never register):

1. Call `raycastBlock(view.position, view.direction, world.getBlock)`.
2. If the result is non-null: `world.setBlock(hit.placeAt.x, hit.placeAt.y, hit.placeAt.z, selectedBlockType)`
   — `hit.placeAt` is the last-AIR cell the DDA walk recorded (§1), i.e. the face-adjacent empty
   cell next to the targeted block.
3. If the result is null: no-op.

For this phase, `selectedBlockType` is a hardcoded placeholder — always `BlockType.STONE` — since
INVENTORY-1 (a later unit) replaces it with real hotbar selection (see §5).

> `ponytail:` no check that `placeAt` isn't inside the player's own hitbox (you can place a block
> where you're standing/overlapping). Ceiling: cosmetic clipping, not a game-breaking bug — vanilla
> Minecraft has similar edge-case behavior. Upgrade path: reuse PLAYER-1's AABB check against
> `placeAt` before placing, if it turns out to feel bad in playtesting. Not needed for this MVP.

## 4. Mesh-rebuild trigger after mutation

**Confirmed from `world.ts`: no extra call needed.** `World.setBlock()` (world.ts lines 115–129)
already marks the target chunk's `dirty` flag (and the neighbor chunk's, on a boundary write) as
part of its own body — this module never touches `chunk.dirty` directly. The existing per-frame
`world.update()` call already present in `main.ts`'s `animate()` loop... **correction, verified
directly**: `main.ts`'s current `animate()` loop does *not* call `world.update()` per frame (only
once at startup, before the render loop begins) — see `src/main.ts` lines 27–29 vs. 46–51. So
INTERACT-1-IMPL must add one line to `main.ts`'s `animate()` loop: `world.update()`, called once
per frame (cheap no-op per `world.ts`'s own doc comment when nothing is dirty), immediately after
`player.update(...)` and before `renderer.render(...)`. This is a one-line addition to `main.ts`,
not a new responsibility for `src/interact/` itself — the interact module only ever calls
`world.setBlock(...)`, never `world.update()` or chunk internals directly.

## 5. Placeholder interface for INVENTORY-1

`src/interact/index.ts` exports a single mutable module-level binding that INVENTORY-1-IMPL will
later replace call-sites of, without INTERACT-1 depending on INVENTORY-1's code:

```ts
// src/interact/interact.ts
export let selectedBlockType: BlockType = BlockType.STONE

/** INVENTORY-1 calls this (from its hotbar-selection handler) instead of reassigning the binding
 *  directly, so the integration point is one function call, not a mutable-export import. */
export function setSelectedBlockType(type: BlockType): void {
  selectedBlockType = type
}
```

- **Exported name**: `selectedBlockType` (current value, read by the place-handler in §3) plus
  `setSelectedBlockType(type: BlockType)` (setter, called by whatever hotbar UI INVENTORY-1 builds).
- INTERACT-1-IMPL hardcodes nothing else about inventory — the place-handler in §3 always reads
  `selectedBlockType` at click time, so once INVENTORY-1-IMPL calls `setSelectedBlockType(...)` on
  hotbar-slot change, placement automatically reflects the real selection with **zero changes**
  needed inside `src/interact/`.
- INVENTORY-1-INV (Phase 21) targets exactly this exported pair — the contract both units build to
  without a code dependency in either direction.

> `ponytail:` a plain module-level `let` + setter, not a reactive store/event emitter. Ceiling: only
> works because this game has a single local player (no multiplayer state sync needed). Upgrade
> path: move to a shared game-state object if multiplayer or save/restore of "currently selected
> slot" is ever added. Not needed for this MVP.

## Challenge — 2026-09-14T01:40:06Z

Independently re-derived the DDA algorithm's edge cases against the pseudocode in §1, and
independently re-read `src/world/world.ts` and `src/world/chunk.ts` (not just the plan's paraphrase
of them) to confirm the `world.update()` fix in §4. No code exists yet (INTERACT-1-IMPL hasn't run)
so this is algorithm/source analysis, not test execution.

**DDA edge case (a) — ray origin exactly on a grid boundary/integer coordinate.** No issue. The
algorithm is a fixed-step linear march (`t += STEP`) that samples `Math.floor(origin + direction*t)`
directly — it never divides by a direction component or computes a "distance to next voxel
boundary" the way a classic Amanatides–Woo DDA does. `Math.floor(5.0) === 5` is unambiguous, so an
origin sitting exactly on an integer lattice point (or a direction with a zero component, e.g.
looking straight up/down) produces no division-by-zero or off-by-one ambiguity. This is a genuine
advantage of the "not a proper DDA" simplification already called out in the §1 `ponytail:` note —
worth noting explicitly since it's the reason boundary-start is a non-issue here.

**DDA edge case (b) — ray origin already inside a solid block.** Re-derived by hand: `lastAir` is
initialized to `floor(origin)` *before* the loop runs. At `t=0`, `bx,by,bz` also equal `floor(origin)`
(same cell). If `getBlock` at that cell is already non-AIR, the loop returns immediately on its first
iteration with `{ block: <starting cell>, placeAt: lastAir }` — and `lastAir` still equals that same
starting cell (it hasn't been advanced yet). Confirmed: **no infinite loop** (the `for` loop is
bounded by `t <= MAX_REACH` regardless of what `getBlock` returns, so it always terminates in at most
`MAX_REACH/STEP + 1 ≈ 101` iterations) and **no undefined behavior** (deterministic return value, no
NaN/exception paths — `Math.floor` and the `getBlock` callback are both total functions here). The
one real consequence, not previously documented in this plan: `placeAt` degenerates to being equal
to `block` itself, so a place-click in this scenario would call `setBlock` on the same solid cell
the raycast just "hit" (silently overwriting it) rather than a proper adjacent-air placement. This
is bounded/non-crashing, and per PLAYER-1's AABB collision (PLAYER-1-IMPL, phase 11) the player's
camera origin is never inside a solid block during normal play, so this path is unreachable in
practice — documenting it here as an accepted, unreachable-in-practice edge case rather than a fix
that needs code, since no interact code exists yet to change.

**DDA edge case (c) — ray exits the fixed world bounds before hitting anything.** Verified directly
against `src/world/world.ts`: `getBlock(x,y,z)` (lines 103–110) explicitly returns `BlockType.AIR`
for `y` outside `[0, CHUNK_HEIGHT)` and for any `(x,z)` where `worldToChunk` returns `null` (i.e.
outside `[0, WORLD_SIZE_X)` / `[0, WORLD_SIZE_Z)`) — it never throws or returns `undefined` for an
out-of-bounds query. So a ray marching past the world edge keeps sampling `AIR` every step, the loop
runs to completion at `t > MAX_REACH`, and `raycastBlock` returns `null` cleanly, exactly as §1
states ("Returns `null` if no non-AIR block is found within `MAX_REACH`"). Confirmed correct, no
change needed.

**`world.update()` fix (§4) — independently re-verified against the real source, not just trusted.**
Read `src/world/chunk.ts` and `src/world/world.ts` directly:
- `Chunk.setLocal()` (chunk.ts line 60–63) sets `this.dirty = true` on every write.
- `World.setBlock()` (world.ts line 115–129) calls `chunk.setLocal(...)` and additionally marks
  neighbor chunks dirty on a boundary write (lines 125–128) — confirms the plan's §4 claim.
- `World.update()` (world.ts lines 145–151) loops every chunk and calls `chunk.rebuildGeometry(...)`
  **only** for chunks where `chunk.dirty` is true — a cheap boolean check for the 15 non-dirty
  chunks, full rebuild only for the (typically 1, or 2 on a boundary write) dirty ones. This also
  independently confirms this phase's other acceptance criterion ("breaking then re-rendering only
  rebuilds the affected chunk's mesh, not the entire world").
- `Chunk.rebuildGeometry()` (chunk.ts line 112) sets `this.dirty = false` at the end of the rebuild,
  so a chunk that's already in sync costs only the `if (chunk.dirty)` check on every subsequent
  frame — confirms the plan's "cheap no-op when nothing is dirty" claim.
Conclusion: calling `world.update()` once per frame in `animate()` (after `player.update(...)`,
before `renderer.render(...)`) is both correct (every `setBlock` eventually gets its chunk's mesh
rebuilt on the very next frame) and sufficient (no additional per-block or per-mutation call is
needed beyond the one per-frame `world.update()` — the dirty-flag bookkeeping already lives entirely
inside `setBlock`/`setLocal`). The plan's §4 fix is confirmed correct as written.

**Placement no-op on ray-miss (§3).** Confirmed: §3 step 3 states "If the result is null: no-op,"
and `raycastBlock` only returns `null` (never a default/fallback `placeAt`) when nothing is found
within `MAX_REACH` (§1, and edge case (c) above). There is no code path that falls through to a
default placement location on a miss. Confirmed correct as written.

**Verdict: no code changes to the plan's algorithm or mutation logic were needed.** One
documentation gap was found and fixed above (edge case (b)'s degenerate `placeAt === block` outcome
was previously unaddressed in the plan) — added as an explicit accepted-edge-case note rather than a
code fix, since no `src/interact/` code exists yet for this phase to modify (INTERACT-1-IMPL runs
next, at Phase 19). Everything else re-derives to correct as written.
