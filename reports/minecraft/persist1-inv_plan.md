# PERSIST-1-INV — localStorage Save/Load Plan

Target module: `src/persist/` (new files: `persist.ts`, `index.ts`). Reads/writes state that already
lives in `World` (`src/world/world.ts`), `src/inventory/inventory.ts`, and `PlayerController`
(`src/player/controller.ts`); wires save triggers and the load sequence into `src/main.ts`. No code
is written in this phase — plan only.

## 0. Ground rule: diff, not terrain

The generated terrain is fully deterministic from `seed` (`World.generateWorld(seed)`, same
seeded-noise heightmap every call). So the save file stores **only**:

- the seed (so the terrain can be regenerated identically), and
- `getChangedBlocks()` — every block the player has broken/placed since generation.

It does **not** store the full 64×64×64 block grid. `getChangedBlocks()` already exists on `World`
(`src/world/world.ts:139`) and returns `ChangedBlock[]` (`{x,y,z,type}[]`) — exactly the diff needed.
This keeps the save well under localStorage's ~5-10MB per-origin limit even in a heavily-modified
world (thousands of edits × ~40 bytes/entry as JSON is still only tens of KB).

## 1. localStorage key and JSON schema

**Key:** `"minecraft-mini-save-v1"` — versioned in the key name itself (not just the payload) so a
future incompatible schema change ships under a new key (`-v2`) and never has to reconcile mixed
old/new data under one key; the old key is simply abandoned (dead but harmless).

**Schema** (the `version` field is the payload-level check, redundant with the key's `-v1` suffix on
purpose — belt and suspenders, cheap):

```ts
// src/persist/persist.ts
export const SAVE_KEY = 'minecraft-mini-save-v1'
export const SAVE_VERSION = 1

export interface SaveData {
  version: number // must equal SAVE_VERSION to be trusted
  seed: number // passed to world.generateWorld() on load
  changedBlocks: ChangedBlock[] // from World.getChangedBlocks(); replayed via world.setBlock
  inventory: {
    slots: Slot[] // full 9-entry array from Inventory.getSlots(), as-is ([] entries are null)
    activeIndex: number // from Inventory.getActiveIndex()
  }
  player: {
    x: number
    y: number
    z: number
    yaw: number
    pitch: number
  }
}
```

`ChangedBlock` and `Slot` are imported from `../world` and `../inventory` respectively — no
duplicate type definitions.

## 2. New API surface needed (small, additive, no existing signatures touched)

**`src/inventory/inventory.ts`** — add one bulk-restore function, export it alongside the rest in
`src/inventory/index.ts`:

```ts
/** Bulk-replaces all slot contents (load-time restore only). `newSlots` must be exactly
 *  SLOT_COUNT entries — the caller (persist.ts) is responsible for producing a well-formed array;
 *  this does not re-validate stack limits or block types since it's only ever fed data this same
 *  module produced via getSlots(). */
export function setSlots(newSlots: Slot[]): void {
  for (let i = 0; i < SLOT_COUNT; i++) slots[i] = newSlots[i] ?? null
}
```

`setActiveSlot(activeIndex)` (already exported) covers restoring the active index — no new function
needed there.

**`src/player/controller.ts`** — add a `getState()`/`setState()` pair. `getView()` stays untouched
(INTERACT-1 still uses it for raycasting); these are new, separate accessors for raw physics state:

```ts
export interface PlayerState {
  x: number
  y: number
  z: number
  yaw: number
  pitch: number
}

// on PlayerController:

/** Raw feet-position + look angles — the actual physics/persistence state, distinct from
 *  getView()'s derived eye-height camera snapshot used for raycasting. */
getState(): PlayerState {
  return { x: this.position.x, y: this.position.y, z: this.position.z, yaw: this.yaw, pitch: this.pitch }
}

/** Restores feet-position + look angles (load-time only) and immediately re-applies them to the
 *  camera so the first rendered frame already reflects the restored state. */
setState(state: PlayerState): void {
  this.position = { x: state.x, y: state.y, z: state.z }
  this.yaw = state.yaw
  this.pitch = state.pitch
  this.applyLook()
  this.applyCameraPosition()
}
```

`applyLook`/`applyCameraPosition` are already `private` methods on the class — `setState` calls them
from inside the class body, so no visibility change needed there.

## 3. Save triggers

Two triggers, both calling one shared `save()` function (`src/persist/persist.ts`):

1. **Interval** — `setInterval(save, 5000)` (every 5 seconds), started once in `main.ts` alongside
   the other startup wiring. 5s bounds worst-case data loss (a crash/power-loss) without noticeable
   perf cost — `save()` is a handful of `getX()` calls + one `JSON.stringify` + one
   `localStorage.setItem`, all cheap relative to a 5s cadence.
2. **`window.addEventListener('beforeunload', save)`** — catches the common case (tab close/reload)
   the interval might just barely miss.

```ts
// src/persist/persist.ts
function save(): void {
  const data: SaveData = {
    version: SAVE_VERSION,
    seed: CURRENT_SEED, // module-level constant, see §4 — the same 1337 passed to generateWorld
    changedBlocks: world.getChangedBlocks(),
    inventory: { slots: [...getSlots()], activeIndex: getActiveIndex() },
    player: player.getState(),
  }
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(data))
  } catch {
    // ponytail: localStorage can throw (quota exceeded, private-browsing mode). Save silently
    // no-ops on failure — a dropped save is not worth surfacing UI for in this MVP. Upgrade path:
    // a one-line toast if this ever gets reported as confusing in practice.
  }
}
```

`save()` needs `world`/`player` references, so it's a factory/closure set up once in `main.ts`
(`initPersistence(world, player)` returning `{ save, load, reset }`) rather than a bare module
importing `main.ts`'s locals — keeps `persist.ts` free of import-cycle risk back into `main.ts`.

## 4. Load sequence (runs once at startup, before the render loop starts)

```ts
// src/persist/persist.ts
const DEFAULT_SEED = 1337 // same hardcoded value main.ts already uses

function load(): SaveData | null {
  let raw: string | null
  try {
    raw = localStorage.getItem(SAVE_KEY)
  } catch {
    return null // localStorage inaccessible (rare: privacy mode) — fall back to fresh start
  }
  if (raw === null) return null // no save — fresh start

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null // corrupt JSON — fall back to fresh start
  }

  if (!isValidSaveData(parsed)) return null // wrong shape/version — fall back to fresh start
  return parsed
}

function isValidSaveData(v: unknown): v is SaveData {
  if (typeof v !== 'object' || v === null) return false
  const d = v as Record<string, unknown>
  if (
    d.version !== SAVE_VERSION ||
    typeof d.seed !== 'number' ||
    !Array.isArray(d.changedBlocks) ||
    typeof d.inventory !== 'object' ||
    d.inventory === null ||
    !Array.isArray((d.inventory as Record<string, unknown>).slots) ||
    typeof (d.inventory as Record<string, unknown>).activeIndex !== 'number' ||
    typeof d.player !== 'object' ||
    d.player === null
  ) {
    return false
  }
  // CHALLENGE fix: `player` was only checked for object-ness, not its leaf fields. A save with
  // `player: {}` (or missing yaw/pitch) passed this check and reached PlayerController.setState(),
  // where `this.camera.position.set(state.x, state.y + EYE_HEIGHT, state.z)` assigns `undefined`
  // straight into THREE.Vector3 fields (Vector3.set has no default-parameter coercion, unlike the
  // Euler constructor used for yaw/pitch) — no exception is thrown, but the camera silently goes to
  // an undefined/NaN position and the game is unplayable with no visible error. Every leaf field
  // must be checked before setState() is ever called.
  const p = d.player as Record<string, unknown>
  return (
    typeof p.x === 'number' &&
    typeof p.y === 'number' &&
    typeof p.z === 'number' &&
    typeof p.yaw === 'number' &&
    typeof p.pitch === 'number'
  )
  // ponytail: `changedBlocks`/`inventory.slots` are still only checked for array-ness, not
  // per-element shape — re-derived (CHALLENGE phase) that this is safe, not just assumed:
  // - changedBlocks: setBlock() looks up chunks via a Map keyed by chunkKey(cx,cz); garbage/string
  //   coordinates make cx/cz compute to NaN, "NaN,NaN" is never a real key, so the Map lookup
  //   returns undefined and setBlock no-ops (world.ts:117-120) — never reaches an array index.
  //   A garbage `type` value is rendered via `BLOCK_COLORS[type] ?? FALLBACK_COLOR` (chunk.ts:81),
  //   which falls back to magenta instead of throwing.
  // - inventory.slots: a malformed element (wrong `type`/non-numeric `count`) flows into arithmetic
  //   (`slot.count--`) or a Uint8Array write (`chunk.setLocal`), both of which coerce to NaN/0
  //   instead of throwing. Worst case is a visibly-wrong stack count or a magenta block, never a
  //   crash — the same "silently dropped edit, not a crash" ceiling already accepted below.
  // Upgrade path: per-element validation (and `type` value whitelisting against `BlockType`) if
  // this ever needs to tolerate untrusted/shared save files; not needed for a single local player's
  // own localStorage. `player`'s leaf fields are the one place this reasoning didn't hold, because
  // they're consumed as raw numbers with no defensive lookup/coercion in between — fixed above.
}
```

**Startup call site** (`main.ts`, replacing the current unconditional `world.generateWorld(1337)`):

```ts
const persistence = initPersistence(world, player) // wires save/load/reset, holds CURRENT_SEED
const saved = persistence.load()

if (saved !== null) {
  world.generateWorld(saved.seed)
  for (const b of saved.changedBlocks) world.setBlock(b.x, b.y, b.z, b.type)
  setSlots(saved.inventory.slots)
  setActiveSlot(saved.inventory.activeIndex)
  player.setState(saved.player)
} else {
  world.generateWorld(DEFAULT_SEED) // exactly today's fresh-start path — unchanged
  // inventory already starts empty (module-level init); player already starts at spawnPosition
  // (constructor arg) — both need no explicit action here.
}
world.update()
```

Ordering matters: `world.generateWorld(seed)` must run **before** replaying `changedBlocks` (it
clears the diff map and rebuilds terrain — `world.ts:47-49`), and **before** `world.update()`/adding
meshes to the scene, matching the existing unconditional flow today. This satisfies the CHALLENGE
phase's round-trip requirement: same seed → same generated terrain, then replaying the exact same
`changedBlocks` list reproduces the exact pre-save block state, because `setBlock` is idempotent
per-coordinate (last write wins, same as it did pre-save).

The player must already be constructed (with its default spawn position) before `player.setState()`
is called, since `PlayerController`'s constructor takes a required `spawnPosition` — `initPersistence`
and the load-sequence call happen after `new PlayerController(...)` in `main.ts`, and `setState()`
simply overwrites that initial position/look when a save exists.

**Failure modes never throw uncaught:** every step that can fail — `localStorage.getItem`,
`JSON.parse`, shape validation — is wrapped in try/catch or an explicit boolean check, and `load()`
returns `null` (never throws) on any of them. The caller's `if (saved !== null) ... else ...` branch
is the single fallback path, identical in both the "no save" and "corrupt save" cases: fresh
`generateWorld(1337)`, empty inventory (default module state), default spawn (constructor arg) —
exactly today's behavior.

## 5. Reset / new-game mechanism

A keybind, `KeyR` held with a modifier isn't discoverable — instead: **a "Reset World" button** in
the existing hotbar/crafting UI area (`document.body`, same pattern `createHotbar`/
`createCraftingPanel` already use), wired in `main.ts`:

```ts
// src/persist/persist.ts
function reset(): void {
  try {
    localStorage.removeItem(SAVE_KEY)
  } catch {
    // ponytail: same rare-failure case as save() — nothing to clean up if this throws, ignore.
  }
  window.location.reload()
}
```

```ts
// main.ts, alongside createHotbar/createCraftingPanel calls
const resetButton = document.createElement('button')
resetButton.textContent = 'Reset World'
resetButton.id = 'reset-world-button'
resetButton.addEventListener('click', () => persistence.reset())
document.body.appendChild(resetButton)
```

Clicking it clears the save key and reloads the page — the reload re-runs the load sequence above,
which now finds no save and falls back to the fresh-start path (§4), giving a clean new game with no
separate "reset" code path in the load logic itself to keep in sync.

## 6. File layout

- `src/persist/persist.ts` — `SAVE_KEY`, `SAVE_VERSION`, `SaveData`, `isValidSaveData`,
  `initPersistence(world, player)` returning `{ save, load, reset }` (closures over `world`/
  `player`/`CURRENT_SEED`, plus the `setInterval`/`beforeunload` wiring done once inside
  `initPersistence` itself so `main.ts` only calls it once and doesn't manage timers directly).
- `src/persist/index.ts` — re-exports `initPersistence` and the `SaveData` type, same barrel-file
  convention every other `src/*/index.ts` in this repo already follows.

## 7. What's explicitly out of scope (per the task ticket)

- No backend/server, no IndexedDB — localStorage only.
- No persistence of crafting recipe definitions — they're static code (`src/crafting/`), not player
  state; nothing to save.
- No multi-save-slot UI, no save-file export/import — single implicit save, matching the single
  local player this whole game already assumes (same rationale `inventory.ts` and `interact.ts` use
  for their module-level singleton state).

## Challenge — 2026-09-14T03:01:51Z

Independent adversarial pass against the plan's actual algorithm and the real source
(`src/world/world.ts`, `src/world/chunk.ts`, `src/inventory/inventory.ts`, `src/player/controller.ts`
as they exist today, post WORLD-1/PLAYER-1/INVENTORY-1). One real gap found and fixed; everything
else re-derived and confirmed as written.

1. **Round-trip correctness** — traced the exact call sequence: `generateWorld(seed)` clears
   `chunks`/`changedBlocks` and rebuilds terrain purely from `seed` via `createSeededNoise2D` (no
   other input), so identical `seed` ⇒ identical terrain (already independently verified
   byte-for-byte in WORLD-1-VERIFY). `getChangedBlocks()` returns `Array.from(this.changedBlocks
   .values())` — a `Map` keyed by `"x,y,z"`, so it holds at most one (final) entry per coordinate,
   already deduplicated/last-write-wins. Replaying `for (const b of saved.changedBlocks)
   world.setBlock(...)` against a *fresh* `generateWorld(seed)` therefore reconstructs exactly the
   pre-save state regardless of replay order, because each replayed write targets a distinct
   coordinate and `setBlock` is a direct overwrite (`chunk.setLocal`), not an increment. Confirmed
   by construction, not just "it should work."
2. **Crash-safety of every JSON.parse/localStorage site** — re-checked all four: `localStorage
   .getItem` (try/catch → null), `JSON.parse` (try/catch → null), `localStorage.setItem` in `save()`
   (try/catch, silent no-op), `localStorage.removeItem` in `reset()` (try/catch, silent no-op).
   `isValidSaveData` itself does only `typeof`/`Array.isArray`/`===` checks, none of which can throw.
   No JSON/storage access point can produce an uncaught exception. Confirmed.
3. **Deep shape/type validation — real gap found and fixed.** The original `isValidSaveData` checked
   `typeof d.player === 'object' && d.player !== null` but never validated `player.x/y/z/yaw/pitch`
   are numbers. A save file with `player: {}` (or any missing/wrong-typed leaf field) passed
   validation and reached `PlayerController.setState()`, where `this.camera.position.set(state.x,
   state.y + EYE_HEIGHT, state.z)` assigns raw `undefined` into `THREE.Vector3` fields (`Vector3.set`
   has no default-parameter fallback, unlike the `Euler` constructor used for yaw/pitch, which
   happens to coerce a passed `undefined` back to `0` via JS default parameters). No exception is
   thrown, but the camera silently goes to an undefined/NaN position — the game loads into a
   blank/broken screen with no visible error, which is arguably worse than a crash because there's
   nothing to debug from. **Fixed** by adding explicit `typeof p.x/y/z/yaw/pitch === 'number'` checks
   to `isValidSaveData` (see §4 above) before `player` is trusted.
   - By contrast, `changedBlocks` and `inventory.slots` were re-checked and are genuinely safe with
     only array-level validation: garbage/string coordinates make `worldToChunk`'s `cx`/`cz` compute
     to `NaN`, and `"NaN,NaN"` is never a real key in the chunks `Map`, so `setBlock` no-ops
     (`world.ts` chunk-lookup miss) rather than reaching an out-of-bounds array write. A garbage
     block `type` renders via `BLOCK_COLORS[type] ?? FALLBACK_COLOR` (`chunk.ts:81`) — magenta
     fallback, not a throw. A malformed inventory slot (`count` non-numeric, `type` not in the enum)
     only ever feeds arithmetic (`slot.count--`) or a `Uint8Array` write, both of which coerce to
     NaN/0 instead of throwing. These are left as documented, non-crashing data-integrity ceilings
     (per the plan's existing ponytail note) — `player`'s leaf fields were the one place this
     "safe by downstream design" reasoning didn't hold, because they're consumed as raw numbers with
     no defensive Map-lookup/array-index/coercion step in between.
4. **`setSlots`/`setState` own validation** — re-confirmed neither needs additional bounds/type
   checks *beyond* the `isValidSaveData` fix above: `setSlots` already tolerates a short/long array
   (`newSlots[i] ?? null`) and a malformed element only causes the data-integrity ceiling in point 3
   (never a crash); `setState`'s own body has no branches that could throw given numeric inputs — the
   crash-relevant gap was entirely upstream in validation, not in `setSlots`/`setState` themselves,
   so no changes were made to §2's `setSlots`/`setState` code.
5. **Save-trigger timing** — confirmed explicitly, not assumed: JS is single-threaded with a single
   call stack; `setInterval`'s callback (and the `beforeunload` listener) can only run once the
   current synchronous task has fully returned to the event loop. `world.update()` (chunk mesh
   rebuild), and `save()`'s own reads (`getChangedBlocks()`, `getSlots()`, `player.getState()`) are
   all fully synchronous with no `await`/microtask yield inside them, so a `save()` firing mid-way
   through a mesh rebuild is not possible — one or the other runs to completion first. `getSlots()`
   returns the live mutable `slots` array (not a copy), but `save()` immediately spreads it
   (`[...getSlots()]`) and hands the whole `SaveData` to a synchronous `JSON.stringify` before
   control returns to the event loop, so no other code can mutate `slots` in between. No race is
   possible.

**Verdict: one real, fixed gap (player leaf-field validation); everything else confirmed as written.**
