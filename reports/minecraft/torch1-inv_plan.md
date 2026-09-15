# TORCH-1-INV — Functional Torch Lighting Plan

Target: new `src/torch/` module (sibling to `src/npc/`), plus additive changes to
`src/interact/interact.ts` and `src/main.ts`. **Lighting only** — `world.ts`'s block storage/meshing
is untouched; `BlockType.TORCH` (value `9`) and its placement already work via `CRAFT-2`'s generic
`world.setBlock(...)` path (confirmed by reading `src/interact/interact.ts` and
`craft2-inv_plan.md` §3/§7 directly — no interact.ts change was needed for placement itself).

## 1. Light parameters

`THREE.PointLight` — the natural choice for an omnidirectional local glow, matching the project's
`three@0.186.0` (physically-correct lighting is the *only* mode in this Three.js version — no
`physicallyCorrectLights` flag to set).

```ts
const LIGHT_COLOR = 0xffaa33     // warm torch-flame orange (distinct from, but close to, the
                                  // TORCH block's own vertex color 0xffcc33 from craft2-inv_plan.md §1)
const LIGHT_INTENSITY = 15       // candela-scale value tuned so the glow is clearly visible against
                                  // night ambientLight (intensity floors at 0.08 per daynight.ts)
                                  // within a few blocks, without washing out the scene
const LIGHT_DISTANCE = 8         // hard cutoff radius in blocks — this IS the "only a little bit to
                                  // your surrounding" behavior the human asked for; light contributes
                                  // exactly 0 beyond 8 blocks, not just a fading tail
const LIGHT_DECAY = 2            // physically-correct inverse-square falloff (THREE's default for
                                  // this render mode) — light is brightest at the torch, falls off
                                  // quickly, matching a torch rather than a floodlight
```

`new THREE.PointLight(LIGHT_COLOR, LIGHT_INTENSITY, LIGHT_DISTANCE, LIGHT_DECAY)`.

No shadow casting (`castShadow` left `false`, the default) — the sun (`DirectionalLight`) doesn't
cast shadows in the current `main.ts` either, so this stays consistent and cheap; not needed to
satisfy "gives a little bit of light."

**Position:** block `(x,y,z)`'s cube spans world coordinates `[x,x+1]×[y,y+1]×[z,z+1]` (confirmed by
reading `chunk.ts`'s geometry-building loop, which pushes `x + corner[0]` etc. with `corner` in
`{0,1}`, and the chunk mesh's own position offset already equals the chunk's world origin). So a
torch light is centered at `(x + 0.5, y + 0.5, z + 0.5)`.

**Tunability note (ponytail):** `LIGHT_INTENSITY`/`LIGHT_DISTANCE` are a reasonable first pass, not
photometrically calibrated — if a live visual check in `TORCH-1-VERIFY` shows the glow is too
subtle or too bright, bump `LIGHT_INTENSITY` (not `LIGHT_DISTANCE`, which is the scope-defining "a
little bit" radius) — this is the tuning knob, not a redesign.

## 2. Module location and public API

New sibling module `src/torch/` (mirrors `src/npc/`'s `npc.ts` + `index.ts` + `npc.test.ts` split):

- `src/torch/torch.ts` — implementation
- `src/torch/index.ts` — `export * from './torch'` (exact `src/npc/index.ts` pattern)
- `src/torch/torch.test.ts` — pure-logic vitest test (position-tracking map, no Three.js rendering
  needed to test it — a fake/mock `scene.add`/`scene.remove` object is enough)

```ts
// src/torch/torch.ts
import * as THREE from 'three'
import { BlockType, type ChangedBlock } from '../world/types'

const LIGHT_COLOR = 0xffaa33
const LIGHT_INTENSITY = 15
const LIGHT_DISTANCE = 8
const LIGHT_DECAY = 2

// Module-level position -> light map, same pattern as world.ts's own changedBlocks Map<string,_>.
const lights = new Map<string, THREE.PointLight>()

function key(x: number, y: number, z: number): string {
  return `${x},${y},${z}`
}

/** Adds a torch light at (x,y,z) if one doesn't already exist there (idempotent — guards against a
 *  duplicate add ever leaking a second light at the same position). */
export function createLight(x: number, y: number, z: number, scene: THREE.Scene): void {
  const k = key(x, y, z)
  if (lights.has(k)) return
  const light = new THREE.PointLight(LIGHT_COLOR, LIGHT_INTENSITY, LIGHT_DISTANCE, LIGHT_DECAY)
  light.position.set(x + 0.5, y + 0.5, z + 0.5)
  scene.add(light)
  lights.set(k, light)
}

/** Removes the torch light at (x,y,z) if one exists; no-op otherwise (e.g. breaking a non-torch
 *  block, or a position with no tracked light). */
export function removeLightAt(x: number, y: number, z: number, scene: THREE.Scene): void {
  const k = key(x, y, z)
  const light = lights.get(k)
  if (!light) return
  scene.remove(light)
  lights.delete(k)
}

/** Startup replay: scans a loaded save's changedBlocks for TORCH entries and creates a light for
 *  each — the load-time equivalent of every live createLight() call this session never made. */
export function relightFromChangedBlocks(changedBlocks: ChangedBlock[], scene: THREE.Scene): void {
  for (const b of changedBlocks) {
    if (b.type === BlockType.TORCH) createLight(b.x, b.y, b.z, scene)
  }
}
```

`lights` is module-level state (matching `selectedItem` in `interact.ts` and the live-NPC list in
`src/npc/npc.ts` — this codebase's established pattern for single-player, no-reactive-store module
state, not a fresh abstraction).

## 3. Add-on-place / remove-on-break hooks (`interact.ts`)

`interact.ts` currently has no `THREE`/`scene` reference at all — `setupInteraction` needs a new
4th parameter so the break/place handlers can call `createLight`/`removeLightAt`:

```ts
// src/interact/interact.ts — additive changes only
import type * as THREE from 'three'
import { createLight, removeLightAt } from '../torch'

export function setupInteraction(
  domElement: HTMLElement,
  player: PlayerController,
  world: World,
  scene: THREE.Scene,          // NEW param
): void {
  ...
    if (e.button === 0) {
      const brokenType = world.getBlock(hit.block.x, hit.block.y, hit.block.z)
      world.setBlock(hit.block.x, hit.block.y, hit.block.z, BlockType.AIR)
      if (brokenType === BlockType.TORCH) {
        removeLightAt(hit.block.x, hit.block.y, hit.block.z, scene)   // NEW — side effect only
      }
      addItem({ kind: 'block', blockType: brokenType })
      ...
    } else if (e.button === 2) {
      if (selectedItem.kind !== 'block') return
      if (!removeFromActiveSlot()) return
      world.setBlock(hit.placeAt.x, hit.placeAt.y, hit.placeAt.z, selectedItem.blockType)
      if (selectedItem.blockType === BlockType.TORCH) {
        createLight(hit.placeAt.x, hit.placeAt.y, hit.placeAt.z, scene) // NEW — side effect only
      }
      renderHotbar()
    }
  ...
}
```

Both checks read the already-computed `brokenType` / `selectedItem.blockType` — no new raycasts, no
change to the existing break/place logic itself, exactly the "reacts to placement as a side effect"
scope this unit is limited to. `removeLightAt` is called with the *broken block's own position*
(`hit.block`, not `hit.placeAt`), which is what makes the break-then-place-different-block-at-the-
same-spot case safe: the light tied to that exact position is deleted from `lights` the instant the
torch is broken, regardless of what (if anything) gets placed there afterward — there is no way for
a stale light entry to survive a break.

## 4. Load-replay hook (`main.ts`)

`main.ts`'s load branch (lines 44-49) already replays every `saved.changedBlocks` entry through
`world.setBlock`; `relightFromChangedBlocks` piggybacks on the exact same array right after that
loop, using the `scene` that already exists at module scope by this point in the file:

```ts
// src/main.ts — additive changes only
import { relightFromChangedBlocks } from './torch'

if (saved !== null) {
  world.generateWorld(saved.seed)
  for (const b of saved.changedBlocks) world.setBlock(b.x, b.y, b.z, b.type)
  relightFromChangedBlocks(saved.changedBlocks, scene)   // NEW — one call, runs once at startup
  setSlots(saved.inventory.slots)
  setActiveSlot(saved.inventory.activeIndex)
  player.setState(saved.player)
} else {
  ... // fresh-start branch: nothing to relight, no change needed
}
```

`getChangedBlocks()` (on `World`) is never called directly by this unit — `saved.changedBlocks` (the
array persisted into `SaveData` by `PERSIST-1`, itself originally sourced from
`world.getChangedBlocks()` at save time) is the loaded, already-in-memory equivalent, and is what the
load branch actually iterates. This covers **every** torch placed in any prior session, not just the
current one, because `changedBlocks` is a cumulative diff (per `world.ts`'s own doc comment: "Every
block written via setBlock() since the last generateWorld() call").

**No no-save-case needed:** on a fresh world (`saved === null`), `generateWorld` produces zero
torches (terrain generation never emits `BlockType.TORCH` — only player placement does), so there is
nothing to relight in that branch.

## 5. Exact `main.ts` integration points (additive only)

1. `import { relightFromChangedBlocks } from './torch'` — new import line.
2. One new call: `relightFromChangedBlocks(saved.changedBlocks, scene)`, immediately after the
   existing `for (const b of saved.changedBlocks) world.setBlock(...)` loop, inside the
   `if (saved !== null)` branch only (§4).
3. `setupInteraction(renderer.domElement, player, world)` (line 68) becomes
   `setupInteraction(renderer.domElement, player, world, scene)` — `scene` already exists at that
   point in the file (declared line 14), so this is a pure argument addition, no new state.
4. No `animate()` loop change — `THREE.PointLight` requires no per-frame update to render (unlike
   `sun`/`ambientLight`, which `updateDayNight` animates every frame for day/night color; torches
   stay lit at a constant intensity regardless of time of day, which is a deliberate simplification,
   not an oversight — see below).

**Day/night interaction (deliberate, not a gap):** torch lights are always-on once placed, not
gated to nighttime. This is the simplest correct behavior: the human's requirement is "gives light
... at night" as the *visible proof* (a constant small light is most noticeable when ambient light
is low), not a requirement that torches literally switch on/off with the clock — real torches don't
turn off at dawn either. Gating light creation/removal to `updateDayNight`'s `dayFactor` would add a
new coupling between `src/torch/` and `src/daynight/` for zero behavioral gain (the AC is satisfied
either way, since night is when the manual check happens) — skipped; revisit only if the human
explicitly asks for day/night-gated torches later.

## 6. Files touched (CHALLENGE/IMPL's job — this phase is plan-only)

| File | Change |
|---|---|
| `src/torch/torch.ts` | New — `createLight`/`removeLightAt`/`relightFromChangedBlocks`, module-level `lights` map |
| `src/torch/index.ts` | New — `export * from './torch'` |
| `src/torch/torch.test.ts` | New — pure-logic vitest test (position tracking, idempotent create, no-op remove, replay scan) using a fake `scene` object (`{add: vi.fn(), remove: vi.fn()}`), no real Three.js/DOM needed |
| `src/interact/interact.ts` | Additive: new `scene` param on `setupInteraction`; 2 new conditional calls (break → `removeLightAt`, place → `createLight`) |
| `src/main.ts` | Additive: 1 new import, 1 new call (`relightFromChangedBlocks`) in the `saved !== null` branch, 1 new argument on the existing `setupInteraction(...)` call |
| `src/world/world.ts` | **No change** — out of scope, confirmed unnecessary (§4) |
| `src/interact/interact.test.ts` | **Additive fix (found in Challenge, see below):** line 53's existing `setupInteraction(domElement, player, world)` call must gain a 4th arg (a stub `{} as unknown as THREE.Scene` is sufficient — that test's path returns before any `createLight`/`removeLightAt` call, so a real scene is never needed) or the signature change breaks this call site |

## Challenge — 2026-09-14

Independently re-traced against real source (not the plan's paraphrase), not the plan author's context.

**1. Break-then-place-different-block orphan case — CONFIRMED, no bug.** Hand-traced: place torch at
(5,10,5) via right-click → `hit.placeAt = (5,10,5)` → `world.setBlock(...,TORCH)` →
`createLight(5,10,5,...)`, key `"5,10,5"` stored. Later aim directly at that block and left-click →
`raycastBlock` (`src/interact/raycast.ts`) walks the DDA march and returns `hit.block = {x:Math.floor(px),...}`
at the first non-AIR cell — this is always the block's *true* integer coordinate regardless of which
direction the player approaches from (it's derived from `getBlock(bx,by,bz)` returning non-AIR, not
from the direction of approach), so `hit.block` here is exactly `(5,10,5)` again → `brokenType = TORCH`
→ `removeLightAt(5,10,5,...)` deletes the map entry and calls `scene.remove(light)`. Then placing a
different (non-torch) block at the same `placeAt = (5,10,5)` never calls `createLight` (guarded on
`selectedItem.blockType === BlockType.TORCH`). No light survives. Plan's claim holds.

**2. Rapid break+replace at the same position — CONFIRMED, no double-light/leak.** Because `world.setBlock`
is synchronous and DOM `mousedown` events are handled one at a time (no reentrancy), break always fully
completes (`removeLightAt` → `lights.delete(k)`) before a subsequent place can run. A second `createLight`
call at the same key therefore always sees `lights.has(k) === false` and creates a fresh `PointLight`,
correctly overwriting the map entry (delete-then-set, not append). Also verified it's structurally
impossible to fire two consecutive *place* events at the same cell without an intervening break: `placeAt`
is only ever the last-AIR cell before a solid hit, and once a block is placed there `world.getBlock`
returns non-AIR, so a second raycast immediately treats that cell as `hit.block` (a break target), not
`placeAt` — never double-invokes `createLight` for the same key.

**3. Load-replay data source and ordering — CONFIRMED.** Read `src/world/world.ts` directly:
`changedBlocks` is `Map<string, ChangedBlock>` keyed by position (`world.ts:42`, `setBlock` at
`world.ts:123` does `this.changedBlocks.set(blockKey(x,y,z), {x,y,z,type})`) — i.e. **last-write-wins per
position**, not an append log. `getChangedBlocks()` (`world.ts:139-141`) returns `Array.from(...values())`.
Read `src/persist/persist.ts:114`: `save()` populates `SaveData.changedBlocks` from exactly
`world.getChangedBlocks()`. Net effect: if a torch was placed then broken before saving, the map entry for
that position was overwritten to `{type: AIR}` — the TORCH entry is gone, not merely stale — so
`relightFromChangedBlocks` naturally skips it. This is *better* than the plan's own phrasing ("a
cumulative diff... every block written since generateWorld") suggests — it's not a raw append log, it's a
de-duped current-state-per-position snapshot, which is exactly the correct semantics for a relight replay
and requires no additional filtering. Ordering in `main.ts` re-confirmed: `generateWorld` → `setBlock` loop
→ (proposed) `relightFromChangedBlocks` call — light creation is correctly placed after blocks are set,
though note `createLight` doesn't actually depend on world state, so ordering is cosmetic-correct rather
than load-bearing.

**4. Light-radius reasonableness — CONFIRMED via three.js's actual falloff formula.** `three@0.186.0`
(confirmed in `package.json`) is well past the `useLegacyLights` removal (~r155), so physically-correct
lighting is indeed the only mode, matching the plan's claim. Three's real distance-attenuation shader
(`getDistanceAttenuation`) is `1/max(pow(d,decay),0.01)`, additionally windowed by
`pow2(saturate(1 - pow4(d/cutoffDistance)))` when `cutoffDistance > 0`. At `d = cutoffDistance` (8), the
`1 - pow4(1)` term is 0, so attenuation is exactly 0 — confirming the plan's "contributes exactly 0 beyond
8 blocks" claim is literally correct, not approximate. With `decay=2`, falloff inside that radius is
inverse-square (steep, torch-like) rather than flat — reasoned through sample points (d=1: full window,
atten=1; d=4: window≈0.88, inverse-square≈0.0625, combined≈0.055) confirms a light that's bright at the
torch and drops off quickly, consistent with "a little bit to your surroundings" rather than a floodlight.

**Real gap found (fixed in this plan):** `src/interact/interact.test.ts:53` calls
`setupInteraction(domElement, player, world)` with only 3 args — the plan's proposed 4th required `scene`
param breaks this existing call site (TypeScript compile error on the missing argument; the plan's §6
files-touched table never mentioned this file). Confirmed via
`grep -rn "setupInteraction(" src/` that there are exactly two call sites in the whole codebase
(`main.ts:68` and this test) — the plan updated the first, missed the second. Added a row to §6 above;
IMPL must pass a stub scene object at that call site (the test's rejection path never reaches
`createLight`/`removeLightAt`, so a real `THREE.Scene` is not required there, just a type-satisfying stub).

No other issues found — the core design (position-keyed map, break-keyed-on-broken-position removal,
type-gated create/remove, additive-only main.ts/interact.ts changes) is sound as written.
