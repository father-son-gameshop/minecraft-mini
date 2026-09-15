# TOOLS-1-INV — Shovel Yield Bonus Plan

## Goal
Breaking a block while the shovel (`EquipmentType.SHOVEL`) is the currently selected item yields
more of that block than breaking it bare-handed or with any other item selected.

## Grounded in real current code

**`src/interact/interact.ts`** (post-`ITEMS-1`) exports a module-level `selectedItem: Item`
binding plus `setSelectedItem()`. The break branch (`e.button === 0`) currently is:

```ts
if (e.button === 0) {
  const brokenType = world.getBlock(hit.block.x, hit.block.y, hit.block.z)
  world.setBlock(hit.block.x, hit.block.y, hit.block.z, BlockType.AIR)
  addItem({ kind: 'block', blockType: brokenType })
  const active = getActiveItem()
  if (active !== null) setSelectedItem(active)
  renderHotbar()
}
```

`addItem` is called exactly once, its boolean return value is ignored (already the case today —
this is pre-existing, unrelated to this plan).

**`src/items/types.ts`** defines the generalized `Item` union:
```ts
export interface BlockItem { kind: 'block'; blockType: BlockType }
export interface EquipmentItem { kind: 'equipment'; equipmentType: EquipmentType }
export type Item = BlockItem | EquipmentItem
```
and `EquipmentType.SHOVEL = 'shovel'` (a `const {...} as const` value, already built by `CRAFT-2`).
`EquipmentType` is a **value** export (not `type`-only) from `src/items/index.ts`, so it can be
imported directly into `interact.ts`.

**`src/inventory/inventory.ts`**'s `addItem(item: Item): boolean` adds one unit of `item` to the
first slot with room (existing stack or empty slot), or returns `false` if inventory is full — the
caller doesn't need to do anything with the `false` case; the item is simply discarded. This is the
exact semantics the yield-bonus loop relies on (see §4).

## 1. Exact yield bonus

**2x** — breaking a block with the shovel selected calls `addItem` **twice** for that block type
(vs. once bare-handed/other item). A named constant avoids a magic number:

```ts
const SHOVEL_YIELD_MULTIPLIER = 2
```

Placed as a module-level const in `interact.ts`, next to the existing `selectedItem` binding.
(2x satisfies "more blocks at a time" with the smallest, most obviously-correct multiplier; no
per-block-type table, no diminishing returns — YAGNI.)

## 2. Exact break-handler shovel-selected check

```ts
const isShovelSelected =
  selectedItem.kind === 'equipment' && selectedItem.equipmentType === EquipmentType.SHOVEL
```

This uses the real, current generalized `selectedItem: Item` binding and its discriminated-union
`kind` tag exactly as `ITEMS-1` designed it (mirrors the existing place-branch guard
`if (selectedItem.kind !== 'block') return`, which already narrows on `.kind` the same way).

Requires one new import in `interact.ts`:
```ts
import { addItem, removeFromActiveSlot, getActiveItem, renderHotbar } from '../inventory'
import { EquipmentType, type Item } from '../items'   // was: `import type { Item } from '../items'`
```

## 3. Exact break-handler change

```ts
if (e.button === 0) {
  const brokenType = world.getBlock(hit.block.x, hit.block.y, hit.block.z)
  world.setBlock(hit.block.x, hit.block.y, hit.block.z, BlockType.AIR)
  const isShovelSelected =
    selectedItem.kind === 'equipment' && selectedItem.equipmentType === EquipmentType.SHOVEL
  const yieldCount = isShovelSelected ? SHOVEL_YIELD_MULTIPLIER : 1
  for (let i = 0; i < yieldCount; i++) addItem({ kind: 'block', blockType: brokenType })
  const active = getActiveItem()
  if (active !== null) setSelectedItem(active)
  renderHotbar()
}
```

`world.setBlock`/`world.getBlock` are called exactly once each, unchanged — only the `addItem`
call count changes, per the Out of Scope constraint. `getActiveItem()`/`setSelectedItem(active)`
and `renderHotbar()` still run exactly once after the loop, unchanged from today.

**Non-misfire confirmation:** `isShovelSelected` is `false` whenever `selectedItem.kind === 'block'`
(no tool / any block selected) or `selectedItem.kind === 'equipment'` with any `equipmentType`
other than `'shovel'` (bow, arrow, spear, stone-chest) — `yieldCount` is then `1`, i.e. the current,
unchanged behavior. The check can only be `true` for the exact `{kind:'equipment', equipmentType:
'shovel'}` shape.

## 4. Near-full-inventory interaction

Each `addItem()` call in the loop is independent and already handles a full inventory correctly
today: it returns `true` if the unit was added (existing stack with room, or a new empty slot) and
`false` if there was no room, in which case that unit is simply not added — no exception, no
partial mutation, no duplication. Calling it twice is not a new code path; it is the same call
made an extra time.

Concretely, for a shovel break:
- **Room for both:** both `addItem` calls return `true`; the player nets 2 of the broken block
  type (in the same slot up to `maxStackFor` = 64 for blocks, or spilling into a second empty
  slot if the first is at/near the 64 cap).
- **Room for exactly one more:** the first `addItem` call succeeds (`true`), the second finds no
  slot with room and no empty slot (`false`) — the player nets 1, the extra unit is silently
  discarded. This matches "the extra should discard cleanly via the existing `addItem`
  return-value semantics, not crash or duplicate" exactly, with zero new logic needed.
- **Inventory completely full:** both calls return `false`; the player nets 0, same as today's
  bare-handed full-inventory case (already existing, unchanged behavior) — the block is still
  destroyed by `world.setBlock(..., AIR)` regardless, which is pre-existing behavior this plan
  does not change.

No new discard/room-checking logic is needed — looping the existing `addItem` call is sufficient
and correct as-is (rung 6 on the ladder: this is a one-line-loop problem, not a new function).

**Correction (TOOLS-1-CHALLENGE):** §4's "room for exactly one more" bullet is ambiguous about
*which* inventory configuration produces that state, and the two candidate configurations do NOT
behave the same — this matters for `TOOLS-1-IMPL`'s test setup.

`addItem`'s slot search (`src/inventory/inventory.ts` lines 23/28) re-scans live `slots` state on
*every* call — the two loop iterations are sequential, not parallel, so there is no race, but the
second call sees whatever the first call just mutated:

- **Config A — an existing stack at `count = 63` (`limit = 64`), all other 8 slots full (no empty
  slot anywhere):** 1st `addItem` finds the existing stack (`63 < 64`), increments to 64, returns
  `true`. 2nd `addItem` re-scans: that stack is now `64`, not `< 64`, so `existing` fails; no empty
  slot exists either, so `empty` also fails → returns `false`. **Net: +1, exactly as §4 claims.**
- **Config B — one empty slot, no existing stack of the broken block type (all *other* slots
  full):** 1st `addItem` finds no existing stack, falls through to the empty-slot branch, creates
  `{item, count: 1}` in that slot, returns `true`. 2nd `addItem` re-scans: that *same* slot now has
  `count = 1 < 64`, so the `existing` branch now succeeds and increments it to `2` — it does **not**
  fall through to "no empty slot" the way §4 implies. **Net: +2, not +1** — because a fresh stack
  has up to 64 units of headroom, "one empty slot" is never actually "room for exactly one more";
  it's room for up to 64 more. This is still correct, intended behavior (both units legitimately
  fit, nothing is lost or duplicated) — it just isn't the "nets 1" case §4's wording implies.

So "room for exactly one more of the broken block type" is achievable *only* via Config A (a
near-full existing stack with zero empty slots elsewhere) — not via "one empty slot with no
existing stack," which actually has room for both bonus units. **`TOOLS-1-IMPL`'s near-full-inventory
vitest case (Test Plan #3 below) must construct Config A specifically** (seed a stack at
`count = 63` for the broken block type and fill all 8 other slots) to exercise the "nets 1, discards
the extra" path — a test built around an empty last slot instead would incorrectly net 2 and give a
false read on the discard logic. The underlying `addItem` return-value discard semantics are still
sound and need no code change; this is a plan-precision fix only, so `TOOLS-1-IMPL`'s test doesn't
get built against the wrong inventory shape.

## Test plan (for TOOLS-1-IMPL, not built by this phase)
A vitest test with a synthetic selection/inventory state should cover:
1. Shovel selected → breaking a block yields 2 of that block type.
2. No item / a non-shovel item (block, bow, arrow, spear, armor) selected → yields 1 (regression).
3. Near-full inventory (room for exactly 1 more) + shovel selected → nets 1, no crash/duplication.
   Must be built as **Config A** (see Challenge correction above): seed the broken block type's
   stack at `count = 63` and fill all other 8 slots, not a lone empty slot — an empty-slot setup
   nets 2 (both units legitimately fit) and does not exercise the discard path.

## Challenge — 2026-09-14T22:59:42Z

Independently re-verified against real source (not the plan's paraphrase), not just the plan text:

1. **`EquipmentType` value-import claim — confirmed correct.** `src/items/types.ts` declares
   `export const EquipmentType = {...} as const` (a real value) plus a same-named
   `export type EquipmentType = ...` (declaration merging, standard TS pattern). `src/items/
   index.ts`'s re-export list has `EquipmentType,` with **no** `type` keyword on that line (only
   `Item`/`BlockItem`/`EquipmentItem`/`EquipmentKind`/`EquipmentDef` are re-exported `type`-only).
   The plan's proposed `import { EquipmentType, type Item } from '../items'` therefore imports
   `EquipmentType` as a real value — `EquipmentType.SHOVEL` compiles and evaluates correctly, it is
   not a type-only import that would fail at that usage.

2. **Near-full-inventory two-call sequence — re-derived in more detail; found and fixed a real gap
   in the plan's own §4 narrative** (not a code bug — `addItem`'s existing discard semantics are
   sound in every case). `addItem` re-scans live `slots` state fresh on each call (no shared
   mutable loop state, no race — calls are synchronous/sequential). Hand-traced both ways
   "room for exactly one more" could arise: (Config A) a near-full existing stack at `count=63`
   with zero empty slots elsewhere nets exactly +1 as §4 claimed; (Config B) a single empty slot
   with no existing stack of that type actually nets +2, not +1, because a freshly-created stack
   has up to 64 units of headroom — the second `addItem` call finds and tops up the very slot the
   first call just created, rather than failing. §4 didn't disambiguate these, which risked
   `TOOLS-1-IMPL` building its "nets 1" test against Config B and getting a false read. Fixed by
   adding a "Correction (TOOLS-1-CHALLENGE)" block above spelling out both configs and mandating
   Config A for the Test Plan's item 3, and annotating Test Plan item 3 itself.

3. **`selectedItem` initial-value misfire risk — checked, none exists.** `src/interact/interact.ts`
   line 9: `export let selectedItem: Item = { kind: 'block', blockType: BlockType.STONE }` — always
   a well-formed `Item` from module load, never `undefined`/uninitialized. At game start
   `selectedItem.kind === 'block'`, so `isShovelSelected` evaluates to `false` (short-circuits on
   the `kind === 'equipment'` check) before the player ever selects anything — no misfire is
   possible even on the very first break.

4. **`renderHotbar()` interaction — confirmed correct.** `src/inventory/hotbar.ts`'s
   `renderHotbar()` calls `getSlots()` (live state accessor, `src/inventory/inventory.ts:56-58`) at
   render time — it holds no stale cached snapshot. In the plan's proposed break-handler ordering
   (§3), the `addItem` loop runs to completion (1 or 2 calls) *before* `renderHotbar()` is invoked
   once at the end, exactly matching the current (pre-plan) call order — so the hotbar always
   repaints from the final post-loop slot state, correctly showing the bonus quantity in every case
   (Config A's +1, Config B's +2, or the ordinary 1x path), never a stale count.

Net: one real plan-precision gap found and fixed (§4's near-full-inventory example was ambiguous
and would have misled `TOOLS-1-IMPL`'s test construction); all other claims (value-import,
non-misfire, hotbar repaint) independently re-verified as accurate.
