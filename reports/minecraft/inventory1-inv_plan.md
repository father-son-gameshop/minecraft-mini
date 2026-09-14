# INVENTORY-1-INV — Inventory Data Model, Hotbar UI, and INTERACT-1 Wiring Plan

Target module: `src/inventory/` (new files: `inventory.ts`, `hotbar.ts`, `index.ts`). Builds only
against WORLD-1's `BlockType` (`src/world/types.ts`) as the item vocabulary and INTERACT-1's already
-exposed hook pair (`selectedBlockType` / `setSelectedBlockType`, `src/interact/interact.ts`). No
code is written in this phase — plan only.

## 1. Data model

**9 hotbar slots, no separate backpack/storage grid** — Minecraft's hotbar-only subset is the
correct MVP scope; a full 27-slot inventory screen is CRAFTING-1/future scope, not this unit's.

**Stack limit: 64 per slot** — matches vanilla Minecraft, a well-understood default with no reason
to deviate.

**Slot shape:**

```ts
// src/inventory/inventory.ts
import { BlockType } from '../world'

export interface InventorySlot {
  type: BlockType   // never BlockType.AIR — an empty slot is `null`, not a zero-count slot
  count: number      // 1..64 inclusive
}

export type Slot = InventorySlot | null

const SLOT_COUNT = 9
const STACK_LIMIT = 64

const slots: Slot[] = new Array(SLOT_COUNT).fill(null)
let activeSlot = 0 // index 0-8, selected via number keys 1-9 (key "1" → index 0)
```

A plain module-level array + index, not a class — same rationale INTERACT-1 used for
`selectedBlockType`: single local player, no multiplayer state sync, no persistence across reloads
needed for this MVP.

> `ponytail:` no save/restore of inventory state across page reloads (resets to empty on refresh).
> Ceiling: acceptable for an MVP with no other persisted world state either (WORLD-1 doesn't persist
> block edits across reload). Upgrade path: add to whatever save-game mechanism eventually persists
> world edits, if one is ever built. Not needed now.

## 2. Core inventory functions

```ts
// src/inventory/inventory.ts (continued)

/** Adds one item of `type` to the first slot that already holds `type` with room, else the first
 *  empty slot. Returns true if added, false if discarded (inventory full — see §4). */
export function addItem(type: BlockType): boolean {
  const existing = slots.findIndex((s) => s !== null && s.type === type && s.count < STACK_LIMIT)
  if (existing !== -1) {
    slots[existing]!.count++
    return true
  }
  const empty = slots.findIndex((s) => s === null)
  if (empty !== -1) {
    slots[empty] = { type, count: 1 }
    return true
  }
  return false // full — caller discards, see §4
}

/** Removes one item from the active slot. No-ops (returns false) if the active slot is empty —
 *  the caller (interact.ts place-handler) uses this to skip world.setBlock on empty. */
export function removeFromActiveSlot(): boolean {
  const slot = slots[activeSlot]
  if (slot === null) return false
  slot.count--
  if (slot.count === 0) slots[activeSlot] = null
  return true
}

export function getActiveSlotType(): BlockType | null {
  const slot = slots[activeSlot]
  return slot === null ? null : slot.type
}

export function setActiveSlot(index: number): void {
  if (index < 0 || index >= SLOT_COUNT) return
  activeSlot = index
}

export function getSlots(): readonly Slot[] { return slots }
export function getActiveIndex(): number { return activeSlot }
```

## 3. Hotbar UI — plain HTML/CSS overlay

**Structure** (`src/inventory/hotbar.ts`), built and injected once at startup, absolutely positioned
over the canvas, updated by re-rendering slot contents whenever inventory state changes (after
`addItem`/`removeFromActiveSlot`/`setActiveSlot` — a simple `renderHotbar()` call after each, no
reactive framework needed for 9 static DOM nodes):

```ts
export function createHotbar(container: HTMLElement): void {
  const bar = document.createElement('div')
  bar.id = 'hotbar'
  bar.style.cssText = `
    position: absolute; bottom: 16px; left: 50%; transform: translateX(-50%);
    display: flex; gap: 4px; z-index: 10;
  `
  for (let i = 0; i < 9; i++) {
    const cell = document.createElement('div')
    cell.className = 'hotbar-slot'
    cell.style.cssText = `
      width: 48px; height: 48px; box-sizing: border-box;
      border: 2px solid #888; background: rgba(0,0,0,0.4);
      display: flex; align-items: center; justify-content: center;
      position: relative; font: 12px monospace; color: #fff;
    `
    bar.appendChild(cell)
  }
  container.appendChild(bar)
  renderHotbar()
}

export function renderHotbar(): void {
  const cells = document.querySelectorAll<HTMLDivElement>('#hotbar .hotbar-slot')
  getSlots().forEach((slot, i) => {
    const cell = cells[i]
    cell.style.borderColor = i === getActiveIndex() ? '#fff' : '#888'
    cell.style.borderWidth = i === getActiveIndex() ? '3px' : '2px'
    cell.innerHTML = ''
    if (slot === null) return
    const swatch = document.createElement('div')
    swatch.style.cssText = `width: 28px; height: 28px; background: ${blockColorCss(slot.type)};`
    cell.appendChild(swatch)
    const count = document.createElement('span')
    count.textContent = String(slot.count)
    count.style.cssText = 'position: absolute; bottom: 2px; right: 4px;'
    cell.appendChild(count)
  })
}
```

**Icon color source**: a small `blockColorCss(type): string` lookup mirroring `src/world/chunk.ts`'s
`BLOCK_COLORS` hex values as CSS strings (`DIRT: '#8b5a2b'`, `GRASS: '#4caf50'`, `STONE: '#888888'`,
`WOOD: '#6b4423'`, `LEAVES: '#2e7d32'`) — duplicated as plain CSS hex, not imported from
`chunk.ts`, since that file exports `THREE.Color` objects (a 3D-rendering type) and `src/world/`'s
public API (`src/world/index.ts`) doesn't re-export chunk internals; re-deriving 5 flat hex strings
locally is simpler than adding a new public export to WORLD-1 for a DOM-only concern, and this
plan's Out-of-Scope explicitly forbids modifying `src/world/`.

**Number-key wiring** (registered once, alongside `createHotbar`):

```ts
export function setupHotbarInput(onSelect: (type: BlockType | null) => void): void {
  window.addEventListener('keydown', (e) => {
    const n = Number(e.key)
    if (n >= 1 && n <= 9) {
      setActiveSlot(n - 1)
      renderHotbar()
      onSelect(getActiveSlotType())
    }
  })
}
```

`onSelect` receives `getActiveSlotType()`'s result directly (`BlockType | null`); the caller wired
in `main.ts` (§5) only forwards it to `setSelectedBlockType` when non-null — see §5 for the exact
null-handling contract and why a stale `selectedBlockType` on an empty slot is harmless.

> `ponytail:` no scroll-wheel slot cycling, no drag-and-drop slot reordering — number keys 1-9 only.
> Ceiling: fewer input methods than vanilla Minecraft. Upgrade path: add a `wheel` listener calling
> `setActiveSlot` with wraparound, if playtesting wants it. Not needed for this MVP.

## 4. Full-inventory-on-break rule

**Explicit rule: if `addItem` finds no slot with room (no existing partial stack of that type, and
no empty slot), the broken block's item is silently discarded** — not queued, not dropped as a world
entity, no error/toast shown to the player. This matches `addItem`'s `return false` in §2: the
`interact.ts` break-handler calls `addItem(type)` and ignores the boolean return value entirely (no
handling needed — a discard is a no-op by construction, since nothing further happens whether it
returns `true` or `false`). This is the correct lazy MVP choice: a dropped-item-entity system does
not exist in this codebase (WORLD-1/PLAYER-1 have no physics-item concept), so "discard" is the only
option that doesn't require inventing new scope.

## 5. Exact `src/interact/interact.ts` integration

**File to edit:** `/Users/haimengzhou/apps/Minecraft/src/interact/interact.ts`. Both call-sites are
inside the existing `mousedown` handler (lines 27-39 as currently written) — no new event listeners,
no restructuring of `setupInteraction`'s signature.

**Break branch — `e.button === 0` (currently line 34-35):**

The block type must be read via `world.getBlock(hit.block.x, hit.block.y, hit.block.z)` **before**
`world.setBlock(..., BlockType.AIR)` overwrites it — the raycast hit only carries coordinates, not
the type at that cell. The edit:

```ts
if (e.button === 0) {
  const brokenType = world.getBlock(hit.block.x, hit.block.y, hit.block.z)
  world.setBlock(hit.block.x, hit.block.y, hit.block.z, BlockType.AIR)
  addItem(brokenType)
}
```

**Place branch — `e.button === 2` (currently line 36-37):**

```ts
} else if (e.button === 2) {
  if (!removeFromActiveSlot()) return // empty active slot — no-op, per §2/§4 contract
  world.setBlock(hit.placeAt.x, hit.placeAt.y, hit.placeAt.z, selectedBlockType)
}
```

`removeFromActiveSlot()` is called **before** `world.setBlock`, exactly as the task spec requires —
this both enforces "place fails if active slot empty" (the `if (!removeFromActiveSlot())` guard) and
keeps count bookkeeping correct (a placed block's count is decremented from the slot that was
selected at click time, not after the world mutation).

**Import line addition** (top of `interact.ts`): add
`import { addItem, removeFromActiveSlot, getActiveSlotType } from '../inventory'` alongside the
existing `import { BlockType, type World } from '../world'`. (`getActiveSlotType` is required
because the final break-branch code below calls it directly inside `interact.ts` — omitting it
from this import would leave that call unresolved; `setSelectedBlockType` needs no import since
it's already defined locally in this file.)

**`setSelectedBlockType` call-sites (in `src/inventory/hotbar.ts` / `main.ts` wiring, not inside
`interact.ts` itself — interact.ts only ever reads `selectedBlockType`, never writes it, exactly as
INTERACT-1-INV §5 specified):**

**Decision: `setSelectedBlockType` is only ever called with a real, non-null `BlockType`.** When the
active slot is empty, `selectedBlockType` is left stale (still holding the last real type) rather
than reset to a fallback — this is harmless because the place branch's `removeFromActiveSlot()`
guard (§2/§5) already returns `false` and skips `world.setBlock` whenever the active slot is empty,
regardless of what `selectedBlockType` holds. So the sync rule is one line, reused at both
call-sites:

1. **On number-key slot switch** (`setupHotbarInput`'s `onSelect` callback, §3): after
   `setActiveSlot(n - 1)`, call `if (getActiveSlotType() !== null) setSelectedBlockType(getActiveSlotType())`.
2. **On block break** (`interact.ts`'s break branch): after `addItem(brokenType)`, call the same
   `if (getActiveSlotType() !== null) setSelectedBlockType(getActiveSlotType())` — this covers "pickup
   into a currently-empty active slot" without tracking which of the 9 slots `addItem` actually
   filled; it's a cheap unconditional refresh-from-active-slot after every mutation, not a targeted
   diff against what changed.

Final break-branch code (supersedes the intermediate sketch above):

```ts
if (e.button === 0) {
  const brokenType = world.getBlock(hit.block.x, hit.block.y, hit.block.z)
  world.setBlock(hit.block.x, hit.block.y, hit.block.z, BlockType.AIR)
  addItem(brokenType)
  const active = getActiveSlotType()
  if (active !== null) setSelectedBlockType(active)
}
```

This single `if (active !== null) setSelectedBlockType(active)` line, reused identically after both
`addItem` (break) and inside `setupHotbarInput`'s `onSelect` (slot switch), is the entire
synchronization mechanism — no event emitter, no reactive binding, just "recompute and push after
every mutation," consistent with the plain-`let`-binding style INTERACT-1-INV already chose for
`selectedBlockType` itself.

## Summary of files touched

- **New:** `src/inventory/inventory.ts`, `src/inventory/hotbar.ts`, `src/inventory/index.ts`
  (barrel export: `addItem`, `removeFromActiveSlot`, `getActiveSlotType`, `getSlots`,
  `getActiveIndex`, `createHotbar`, `renderHotbar`, `setupHotbarInput`).
- **Edited (targeted, ~6 lines):** `src/interact/interact.ts` — add one import line (`addItem`,
  `removeFromActiveSlot`, `getActiveSlotType`), read `brokenType` before `setBlock` in the break
  branch, call `addItem` + conditional `setSelectedBlockType` after it, and add the
  `removeFromActiveSlot()` guard before `setBlock` in the place branch.
- **Edited (wiring only):** `src/main.ts` — call `createHotbar(document.body)` and
  `setupHotbarInput(...)` once at startup, alongside the existing `setupInteraction(...)` call.
- **Not touched:** `src/world/`, `src/player/` (per this phase's Out-of-Scope).

## Challenge — 2026-09-14T01:59:58Z

Independent adversarial re-read against the current `src/interact/interact.ts` on disk (not the
plan's paraphrase of it):

1. **Integration point citation — CONFIRMED ACCURATE.** Current file: `mousedown` listener starts
   line 27, `if (e.button === 0) {` is line 34, its `world.setBlock(...)` is line 35,
   `} else if (e.button === 2) {` is line 36, its `world.setBlock(...)` is line 37. Matches the
   plan's "lines 27-39" / "34-35" / "36-37" citations exactly. `selectedBlockType` (line 7) and
   `setSelectedBlockType` (line 11) both exist and match the plan's described contract
   (module-level `let`, setter function, `interact.ts` only ever reads the binding).

2. **Full-inventory-on-break vs. world-block-removal — CONFIRMED CORRECT.** The plan's break
   branch calls `world.setBlock(..., BlockType.AIR)` unconditionally, before `addItem(brokenType)`
   is called and regardless of what `addItem` returns. The block is removed from the world whether
   or not the inventory has room for the item, so a full inventory cannot cause the world mutation
   to be skipped or throw. No bug.

3. **Place-with-empty-slot sequencing — CONFIRMED CORRECT.** The place branch calls
   `removeFromActiveSlot()` first and returns early (skipping `world.setBlock`) when it returns
   `false`, so an empty active slot can neither consume a phantom item nor place an unbacked block.
   No bug.

4. **Real bug found and fixed: missing import.** §5's final break-branch code sample
   (originally lines 240-248) calls `getActiveSlotType()` directly inside `interact.ts`, but the
   "Import line addition" instruction (originally lines 215-217) only specified
   `import { addItem, removeFromActiveSlot } from '../inventory'` — omitting `getActiveSlotType`.
   As written, following the plan literally would produce a `ReferenceError`/TS "cannot find name"
   compile failure on that line. Fixed by adding `getActiveSlotType` to the import list (and noting
   `setSelectedBlockType` needs no import since it's already local to `interact.ts`). Also updated
   the "Summary of files touched" bullet, which said "add one import line" without listing its
   contents, to enumerate the three imported names so it stays consistent with the corrected §5.

No other discrepancies found between the plan and the current `interact.ts`, and the two
sequencing properties the task flagged as highest-risk (world removal on full-inventory break,
guard-before-mutation on empty-slot place) both hold as designed.
