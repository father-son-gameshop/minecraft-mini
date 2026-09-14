# WORLD-1-INV — Voxel World Data, Terrain Generation, and Mesh Rendering Plan

Target module: `src/world/` (new files: `types.ts`, `noise.ts`, `chunk.ts`, `world.ts`, `index.ts`).
No code is written in this phase — this is the design every later unit (`PLAYER-1`, `INTERACT-1`,
`PERSIST-1`) builds against.

## 1. Chunk dimensions, block-type enum, per-chunk data structure

**Chunk dimensions:** `16 × 16 × 64` (X × Z × Y). `CHUNK_SIZE_X = 16`, `CHUNK_SIZE_Z = 16`,
`CHUNK_HEIGHT = 64`.

**World size (fixed, non-streaming):** a fixed `4 × 4` grid of chunks → total world footprint
`64 × 64` blocks in X/Z, `64` blocks tall (max 262,144 blocks, most of which are AIR or buried
STONE and never meshed — see §3).

> `ponytail:` fixed 4×4 chunk grid, no infinite/streaming world, no chunk loading/unloading as the
> player moves. Ceiling: player can walk to the world edge and see nothing beyond it (or we clamp
> movement at the edge in PLAYER-1). Upgrade path: add a `loadChunk(cx, cz)`/`unloadChunk(cx, cz)`
> pair and generate chunks lazily around the player if an actually-infinite world is ever wanted.
> Not needed for this MVP.

**Block-type enum** (`src/world/types.ts`), minimal — just enough for `CRAFTING-1`'s recipes later:

```ts
export enum BlockType {
  AIR = 0,
  DIRT = 1,
  GRASS = 2,
  STONE = 3,
  WOOD = 4,
  LEAVES = 5,
}
```

`AIR = 0` is deliberate: a freshly-allocated `Uint8Array` is zero-filled, so "empty" is the default
without an explicit init pass.

**Per-chunk data structure:** a flat `Uint8Array` of length `CHUNK_SIZE_X * CHUNK_SIZE_Z *
CHUNK_HEIGHT` (16×16×64 = 16,384 bytes per chunk), indexed:

```ts
index = x + z * CHUNK_SIZE_X + y * CHUNK_SIZE_X * CHUNK_SIZE_Z
```

where `x, z ∈ [0, 16)` are block-local coordinates within the chunk and `y ∈ [0, 64)`. This is the
simple, cache-friendly choice: one `Uint8Array` per chunk (16 KB), O(1) read/write via arithmetic
index, no per-block object allocation, no hash map. `BlockType` fits in a single byte (values 0–5),
so `Uint8Array` (not `Uint16Array`) is sufficient.

The world holds its chunks in a `Map<string, Chunk>` keyed by `"${cx},${cz}"` (chunk grid
coordinates, `cx, cz ∈ [0, 4)`). A `Map` (not a 2D array) is used only because it is the more
idiomatic TS container for a small, sparse-by-construction key set — with a fixed 4×4 grid a plain
2D array would work identically; this is not a meaningful design decision either way.

## 2. Terrain generation algorithm

**Library:** `simplex-noise` v4.0.3 (already installed), via `createNoise2D(rng?)`.

**Determinism / seed source:** `simplex-noise` v4's `createNoise2D()` uses `Math.random` internally
if no RNG is passed, which is **not** deterministic. To get "same seed → identical terrain" (needed
by `WORLD-1-IMPL`'s acceptance criteria), `generateWorld(seed: number)` seeds a small
[mulberry32](https://github.com/cprosche/mulberry32)-style PRNG (a ~4-line seeded RNG returning
`() => number` in `[0,1)`, hand-rolled — no new dependency, `stdlib`/`crypto` don't offer a seedable
PRNG) from the numeric `seed`, and passes that RNG function into `createNoise2D(seededRng)`. Same
`seed` → same RNG stream → same noise function → same terrain, every time.

> `ponytail:` a single fixed numeric seed constant (e.g. `1337`) is what the app passes to
> `generateWorld()` for this MVP — no seed-picker UI, no `Math.random()`-sourced random world on
> each load. Ceiling: every playthrough starts on the identical map. Upgrade path: pass
> `Date.now()` or a UI-entered seed into `generateWorld()` instead of the constant — the function
> signature already supports it, nothing else changes.

**Heightmap → block-type-per-column mapping**, per world-space `(x, z)` column:

```ts
const BASE_HEIGHT = 32   // mid-height of the 64-tall world
const AMPLITUDE = 12     // max deviation from BASE_HEIGHT
const FREQ_1 = 0.05      // base low-frequency shape (~20-block features)
const FREQ_2 = 0.1       // octave 2, finer detail
const OCTAVE_2_WEIGHT = 0.5

const n1 = noise2D(x * FREQ_1, z * FREQ_1)                 // range [-1, 1]
const n2 = noise2D(x * FREQ_2, z * FREQ_2) * OCTAVE_2_WEIGHT
const combined = (n1 + n2) / (1 + OCTAVE_2_WEIGHT)         // renormalized to ~[-1, 1]
const height = clamp(
  Math.floor(BASE_HEIGHT + combined * AMPLITUDE),
  1,
  CHUNK_HEIGHT - 1,
)
```

Two octaves only (not more) — enough visible variation for an MVP walk-around world without tuning
a full fractal-noise stack. Column fill, `y` from `0` to `CHUNK_HEIGHT - 1`:

- `y > height` → `AIR`
- `y === height` → `GRASS` (topmost solid block)
- `height - 4 <= y < height` → `DIRT`
- `y < height - 4` → `STONE`

> `ponytail:` no trees (no `WOOD`/`LEAVES` placed by terrain gen) — those block types exist in the
> enum solely so `CRAFTING-1` has recipe inputs/outputs to work with; a player never obtains them
> from breaking generated terrain in this MVP. Ceiling: world looks bare (grass/dirt/stone only).
> Upgrade path: a simple post-pass that stamps a fixed WOOD-trunk + LEAVES-canopy pattern at a few
> noise-selected columns, if trees are ever wanted — out of scope here per the task's own
> Out-of-Scope note (world data + rendering only).

## 3. Meshing strategy

**Face-culled per-block quads, merged into one `THREE.BufferGeometry` per chunk, rebuilt only when
that chunk's data changes** — not greedy meshing, and not rebuilt every frame.

- For every non-`AIR` block in a chunk, check each of its 6 neighbors (via `world.getBlock` in
  world coordinates, so this correctly looks across chunk boundaries too). Emit a quad (2
  triangles) for a face only if that neighbor is `AIR` or out of world bounds. Skip the face
  entirely if the neighbor is solid — this is the "face-culled" part, and it alone eliminates the
  overwhelming majority of faces in a solid terrain block (all fully-buried STONE contributes zero
  triangles).
- All emitted quads for a chunk are appended into one flat position/normal/color/index buffer set
  and assigned to a single `THREE.BufferGeometry` — one `THREE.Mesh` per chunk (16 meshes total for
  the 4×4 grid), not one mesh per block (which would be tens of thousands of draw calls) and not
  one mesh for the whole world (which would force a full-world rebuild on every single-block edit).
- Materials: flat **per-face vertex colors** keyed by `BlockType` (a 6-entry color lookup table),
  using `MeshStandardMaterial({ vertexColors: true })`. No texture atlas, no UV mapping — this is
  the deliberate simplification: block appearance is a flat color per type, not a textured surface.
- Rebuild trigger: each `Chunk` carries a `dirty: boolean` flag, set `true` by `setBlock`. A single
  `World.update()` call (invoked once per animation frame from `main.ts`, or immediately after a
  `setBlock` if the caller wants instant feedback) walks the chunk map and rebuilds geometry only
  for chunks where `dirty === true`, then clears the flag. Rebuilding a chunk **replaces** its
  existing `THREE.Mesh`'s geometry in place (old geometry `.dispose()`d, new one assigned) — the
  `Mesh` object reference itself, and therefore the scene graph, never changes, so callers add each
  chunk's mesh to the scene exactly once via `getSceneObjects()`.

**Why face-culled, not greedy meshing:** greedy meshing (merging adjacent coplanar same-type faces
into fewer, larger quads) produces meaningfully fewer triangles, but is materially more code (scan
each of 6 face directions per Y-slice, build and merge rectangles) for a bounded, non-streaming
64×64×64-block world where even the naive face-culled triangle count is small enough for
interactive framerate on any machine that can run WebGL at all (see the complexity argument
below — this is exactly the kind of thing `WORLD-1-CHALLENGE` should independently sanity-check).
Face-culling is the simple, sufficient choice for this MVP; greedy meshing is a pure performance
upgrade with no API-shape impact, deferred until profiling says otherwise.

**Rough complexity/cost check** (for `WORLD-1-CHALLENGE` to verify, not re-derive from scratch):
worst case is a checkerboard world with every solid block fully exposed, at
`64 × 64 × 64 = 262,144` blocks × 6 faces × 2 triangles = ~3.1M triangles — an unrealistic upper
bound. A real heightmap-generated surface exposes only the top layer plus any exposed
cliff/side faces: for a `64 × 64` footprint that's on the order of `64 × 64 ≈ 4,096` visible top
faces plus a similar order of side faces from height variation, i.e. low tens of thousands of
triangles total across all 16 chunk meshes — trivially within interactive-framerate budget for
WebGL, and `getBlock`/`setBlock` are O(1) array-index operations regardless (see §4).

## 4. Public API (`src/world/index.ts` re-exports from `world.ts` / `types.ts`)

```ts
// types.ts
export enum BlockType { AIR = 0, DIRT = 1, GRASS = 2, STONE = 3, WOOD = 4, LEAVES = 5 }

export interface ChangedBlock {
  x: number
  y: number
  z: number
  type: BlockType
}

// world.ts
export class World {
  /** Fixed 4x4 grid of 16x16x64 chunks; nothing is allocated until generateWorld() runs. */
  constructor()

  /** Deterministically (re)generates the whole fixed-size world from a numeric seed via a
   *  seeded simplex-noise heightmap (see §2). Replaces all existing chunk data and clears the
   *  changed-blocks diff (this call defines the new baseline, not a "change" against it).
   *  Marks every chunk dirty so the next update() rebuilds all chunk meshes. */
  generateWorld(seed: number): void

  /** O(1): resolves (x,y,z) world coordinates to their chunk + in-chunk Uint8Array index and
   *  returns the stored BlockType. Returns BlockType.AIR for any out-of-world-bounds coordinate
   *  (safe default for raycasts and collision checks that probe past the world edge). */
  getBlock(x: number, y: number, z: number): BlockType

  /** O(1): writes `type` into the target chunk's Uint8Array at (x,y,z), records the write in the
   *  changed-blocks diff (see getChangedBlocks), and marks that chunk (and, if (x,y,z) sits on a
   *  chunk boundary, its affected neighbor chunk) dirty for the next update(). No-op if (x,y,z)
   *  is out of world bounds. Does not immediately rebuild geometry — call update() to flush. */
  setBlock(x: number, y: number, z: number, type: BlockType): void

  /** Diff-tracking mechanism for PERSIST-1: returns every block that has been written via
   *  setBlock() since the last generateWorld() call, NOT the whole generated terrain. Internally
   *  backed by a Map<"x,y,z", ChangedBlock> that setBlock unconditionally records into (any
   *  setBlock call adds/overwrites its entry, even if the written type happens to match what
   *  generateWorld() originally placed there — e.g. break-then-replace-with-the-same-type still
   *  appears once). This is a conservative superset of "truly differs from original", not an exact
   *  diff: harmless for PERSIST-1 (replaying a same-value entry via setBlock on load is a no-op),
   *  just slightly larger than the theoretical minimum save. Map is cleared by generateWorld();
   *  this returns Array.from(that map's values()). To restore a saved world,
   *  PERSIST-1 calls generateWorld(seed) to rebuild the deterministic baseline, then replays each
   *  entry through setBlock(x, y, z, type) — no separate "apply diff" method is needed since
   *  setBlock already is that operation. */
  getChangedBlocks(): ChangedBlock[]

  /** Mesh-rebuild trigger: rebuilds BufferGeometry only for chunks flagged dirty since the last
   *  call (see §3), then clears their dirty flags. Call once per animation frame from main.ts
   *  (cheap no-op if nothing is dirty), or immediately after a setBlock for instant visual
   *  feedback. */
  update(): void

  /** Mesh-rebuild accessor for wiring into the Three.js scene: returns the 16 chunk THREE.Mesh
   *  objects (one per chunk in the fixed 4x4 grid). Call once at startup and add each to the
   *  scene — the Mesh references are stable for the World's lifetime; update() swaps their
   *  geometry in place, it never replaces the Mesh objects themselves, so callers never need to
   *  re-add/remove anything from the scene after the initial call. */
  getSceneObjects(): THREE.Mesh[]
}
```

`worldToChunk(x, z)` (mapping world block coords → `{ cx, cz }` chunk-grid coords) is an internal
helper in `world.ts`, not exposed publicly — none of `PLAYER-1`/`INTERACT-1`/`PERSIST-1` need chunk
coordinates directly; they only ever operate in world block coordinates via `getBlock`/`setBlock`.

**Who calls what:**
- `PLAYER-1` (AABB collision): `getBlock(x,y,z)` for the handful of blocks around the player's
  bounding box, every frame — O(1) each, cheap.
- `INTERACT-1` (raycast break/place): steps a ray through world coordinates calling `getBlock` per
  step to find the first solid hit, then `setBlock` to mutate, then relies on `World.update()`
  (already running per-frame) to refresh the mesh — no direct mesh/geometry access needed.
- `PERSIST-1` (save/load diffs): `getChangedBlocks()` to serialize only the edits; on load,
  `generateWorld(seed)` + a `setBlock` replay loop to restore, as described above.

## Known simplifications (explicit, intentional, MVP-scoped)

- Fixed 4×4 chunk grid, no streaming/infinite world (§1).
- Fixed hardcoded seed constant, no seed UI (§2).
- No procedural trees; `WOOD`/`LEAVES` exist only for `CRAFTING-1` (§2).
- Face-culled meshing, not greedy meshing (§3).
- Flat per-block-type vertex colors, no texture atlas (§3).

None of these affect the public API shape — they are all internal implementation choices that
`PLAYER-1`, `INTERACT-1`, and `PERSIST-1` are insulated from by `getBlock`/`setBlock`/
`generateWorld`/`getChangedBlocks`/`update`/`getSceneObjects`.

## Challenge — 2026-09-13T22:09:07Z

**O(1) `getBlock`/`setBlock` claim — independently re-derived, not trusted:** per-chunk storage is
a 16,384-byte `Uint8Array` (16×16×64), index formula `x + z*16 + y*256` verified to max out at
16383 (fits exactly, no off-by-one). A call resolves world coords → `{cx,cz}` via integer division
(O(1)), looks up the chunk via `Map.get("${cx},${cz}")` (hashmap lookup on a short string, O(1)
amortized, independent of the 16-chunk world size), computes the in-chunk index (O(1) arithmetic),
and reads/writes the typed array (O(1)). No step scales with world size, chunk count, or block
count — **the O(1) claim holds**, independently confirmed. The triangle-budget math was also
independently checked: worst case `64×64×64×6×2 = 3,145,728`, matching the plan's "~3.1M" exactly;
the real-terrain top-face floor (`64×64 = 4,096`) is a sound order-of-magnitude estimate for a
single-height-per-column heightmap.

**API sufficiency vs. PLAYER-1/INTERACT-1/PERSIST-1 — confirmed, one gap found and fixed:**
- PLAYER-1 (per-frame AABB queries): `getBlock` covers this; O(1) makes repeated per-frame calls cheap. No gap.
- INTERACT-1 (raycast hit + mutate + per-chunk mesh-rebuild trigger): `getBlock`/`setBlock`/`update()`
  cover this — `setBlock` flags the touched chunk (and boundary neighbor) dirty, and `update()`
  rebuilds only dirty chunks, satisfying the "per-chunk" rebuild need without exposing mesh
  internals. No gap.
- PERSIST-1 (enumerate only changed blocks): checked specifically whether `getChangedBlocks()` is
  actually wired to update on every `setBlock` call rather than being a declared-but-unimplemented
  signature — **it is wired**: `setBlock`'s own doc explicitly states it records the write into the
  diff map. However, the `getChangedBlocks()` docstring's stated contract ("differs from the type
  generateWorld() originally placed there") did not match the described mechanism, which never
  removes an entry when a block is broken and later replaced with its original type — the map only
  grows until the next `generateWorld()`. This does not break PERSIST-1 (replaying a same-value
  entry via `setBlock` on load is a no-op, so save/restore is still correct), but the contract as
  written was inaccurate and could mislead PERSIST-1-IMPL into assuming exact-diff minimality.
  **Fixed** by correcting the `getChangedBlocks()` docstring in §4 to describe it as "every block
  written via `setBlock` since the last `generateWorld()`" (a conservative superset, explicitly
  noted as harmless-but-imprecise) rather than adding baseline-comparison logic to `setBlock` — the
  lazy fix is documentation accuracy, not new runtime computation for zero functional benefit.

No other gaps found. Fixed-world-size, fixed-seed, no-trees, and face-culled-not-greedy
simplifications were not relitigated — they're explicit MVP ceilings, not API gaps, and do not
block any of PLAYER-1/INTERACT-1/PERSIST-1's stated needs.
