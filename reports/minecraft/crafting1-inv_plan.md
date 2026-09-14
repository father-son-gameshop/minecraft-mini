# CRAFTING-1-INV — Recipe Table and Crafting UI Plan

Target module: `src/crafting/` (new files: `recipes.ts`, `crafting.ts`, `craftingUi.ts`, `index.ts`).
Builds against WORLD-1's `BlockType` (`src/world/types.ts`) as the item vocabulary and INVENTORY-1's
real API (`src/inventory/inventory.ts` / `index.ts`) — `addItem`, `getSlots`, `Slot`. One small new
function, `removeItemsOfType`, is added to `src/inventory/inventory.ts` (not `src/world/`,
`src/player/`, or `src/interact/` — those stay untouched per Out-of-Scope). No code is written in
this phase — plan only.

## 1. Recipes

Only 5 item types exist (AIR is not a real item — never a recipe input or output). There is no
separate "tool"/"item" tier in this MVP, so every recipe is block-to-block. Real Minecraft's
recipes (planks from logs, tools from planks+sticks) don't map cleanly onto 5 raw block types, so
these are a deliberately abstract "compress/convert" stand-in — the point is exercising the
match/consume/produce mechanic end-to-end, not simulating a crafting tree.

| # | Inputs | Output | Reasoning |
|---|--------|--------|-----------|
| 1 | 4× DIRT | 1× STONE | "Compress" recipe — trade 4 of the most abundant/least useful block for 1 of a more structurally useful one. Mirrors real Minecraft's "compress common resource into denser one" pattern (cobblestone → block, 9 items → 1 block), just cross-type instead of same-type since STONE isn't literally "compressed DIRT" thematically but abundance imbalance (dirt is everywhere from digging) makes this the one lopsided trade worth making. |
| 2 | 4× WOOD | 1× LEAVES | Inverse-abundance trade: WOOD is scarcer (only from trees) than LEAVES normally, but framed as a "grow foliage from timber" novelty craft — exists mainly to prove the mechanic works in the WOOD-consuming direction, not to be a real gameplay optimization. |
| 3 | 2× STONE, 2× WOOD | 1× GRASS | A "reclaim topsoil" recipe combining two different input types (exercises the multi-ingredient path of the matcher, not just single-type recipes like #1/#2). |
| 4 | 1× GRASS, 1× DIRT | 2× WOOD | Cheap high-yield recipe using the two most common blocks to produce the scarcer WOOD — gives the player a reason to craft when short on WOOD, and exercises a >1 output count. |
| 5 | 3× LEAVES | 1× DIRT | Closes the loop back to DIRT (LEAVES, from clearing trees, is otherwise a dead-end item with no other use) — makes every block type an input to at least one recipe and an output of at least one recipe. |

Deliberately not included: any "4x WOOD → 4x WOOD" or same-type 1:1 recipe (nonsensical — pure
no-op) and any recipe needing a 6th item type (out of scope; no new items beyond the 5 blocks).

## 2. Recipe data format

```ts
// src/crafting/recipes.ts
import { BlockType } from '../world'

export interface RecipeIngredient {
  type: BlockType
  count: number
}

export interface Recipe {
  id: string // stable key for UI list rendering, e.g. 'dirt-to-stone'
  inputs: RecipeIngredient[]
  output: RecipeIngredient
}

export const RECIPES: Recipe[] = [
  { id: 'dirt-to-stone', inputs: [{ type: BlockType.DIRT, count: 4 }], output: { type: BlockType.STONE, count: 1 } },
  { id: 'wood-to-leaves', inputs: [{ type: BlockType.WOOD, count: 4 }], output: { type: BlockType.LEAVES, count: 1 } },
  { id: 'stone-wood-to-grass', inputs: [{ type: BlockType.STONE, count: 2 }, { type: BlockType.WOOD, count: 2 }], output: { type: BlockType.GRASS, count: 1 } },
  { id: 'grass-dirt-to-wood', inputs: [{ type: BlockType.GRASS, count: 1 }, { type: BlockType.DIRT, count: 1 }], output: { type: BlockType.WOOD, count: 2 } },
  { id: 'leaves-to-dirt', inputs: [{ type: BlockType.LEAVES, count: 3 }], output: { type: BlockType.DIRT, count: 1 } },
]
```

A flat array, not a Map keyed by input signature — 5 fixed recipes, linear scan is O(5) per check,
no need for an index. `id` is a plain string, not an enum — one-off UI keys, not a value crossing
module boundaries.

## 3. Match/consume/produce algorithm

**New inventory function** (add to `src/inventory/inventory.ts`, export from `index.ts` alongside
the existing exports — mirrors `removeFromActiveSlot`'s pattern but generalized to "any slot, any
type, any count"):

```ts
/** Removes `count` total items of `type` from across all slots (not just the active one).
 *  Atomic: if the inventory doesn't hold at least `count` of `type` in total, no slots are
 *  mutated and this returns false. Otherwise consumes from slots front-to-back (lowest index
 *  first), emptying a slot (sets it to null) when its count reaches 0, and returns true. */
export function removeItemsOfType(type: BlockType, count: number): boolean {
  const total = slots.reduce((sum, s) => (s !== null && s.type === type ? sum + s.count : sum), 0)
  if (total < count) return false
  let remaining = count
  for (let i = 0; i < slots.length && remaining > 0; i++) {
    const slot = slots[i]
    if (slot === null || slot.type !== type) continue
    const take = Math.min(slot.count, remaining)
    slot.count -= take
    remaining -= take
    if (slot.count === 0) slots[i] = null
  }
  return true
}
```

Placed in `inventory.ts` (not duplicated in the crafting module) because it mutates the same
module-private `slots` array `addItem`/`removeFromActiveSlot` already close over — crafting has no
access to that state except through exported functions, which is the right boundary.

**Crafting module** (`src/crafting/crafting.ts`), built only on `getSlots`, `removeItemsOfType`,
`addItem` — no other inventory internals:

```ts
import { getSlots, removeItemsOfType, addItem } from '../inventory'
import { Recipe } from './recipes'

/** True if the inventory currently holds enough of every input ingredient (summed across all
 *  slots) to craft `recipe`. Used by the UI to enable/disable each recipe's craft button. */
export function canCraft(recipe: Recipe): boolean {
  return recipe.inputs.every((ing) => {
    const total = getSlots().reduce(
      (sum, s) => (s !== null && s.type === ing.type ? sum + s.count : sum),
      0,
    )
    return total >= ing.count
  })
}

/** Attempts to craft `recipe`: consumes all inputs, then adds the output. Returns false and
 *  mutates nothing if `canCraft` would be false, or if the output can't be added because the
 *  inventory is full (in which case inputs are NOT consumed — check output space before
 *  consuming inputs, not after, so a full inventory never destroys ingredients for nothing). */
export function craft(recipe: Recipe): boolean {
  if (!canCraft(recipe)) return false
  // Total placement capacity for the output type: leftover room in existing matching stacks, plus
  // a full 64 for every empty slot. Must cover the WHOLE `recipe.output.count`, not just "some slot
  // has room for 1" — recipe #4 outputs 2x WOOD, and a boolean "any room" check would let the first
  // addItem succeed while the second silently discards (addItem returns false, unread by the loop
  // below), consuming the GRASS+DIRT input for only 1 of the 2 promised WOOD. Compute before
  // consuming any input so a too-small inventory aborts cleanly instead of losing output.
  const matchingRoom = getSlots().reduce(
    (sum, s) => (s !== null && s.type === recipe.output.type ? sum + (64 - s.count) : sum),
    0,
  )
  const emptySlots = getSlots().filter((s) => s === null).length
  const outputCapacity = matchingRoom + emptySlots * 64
  if (outputCapacity < recipe.output.count) return false
  for (const ing of recipe.inputs) {
    removeItemsOfType(ing.type, ing.count) // safe: canCraft already verified totals
  }
  for (let i = 0; i < recipe.output.count; i++) {
    addItem(recipe.output.type)
  }
  return true
}
```

`64` (the stack limit) is inlined in the output-room check rather than importing a constant from
`inventory.ts`, because `STACK_LIMIT` is a module-private const, not exported — exporting it just
for this one check would widen inventory's public surface for a single number crafting can also
just hardcode (it's the same documented vanilla-Minecraft-style limit INVENTORY-1's plan already
fixed). `ponytail:` this duplicates the literal `64` in two files; upgrade path is exporting
`STACK_LIMIT` from `src/inventory/index.ts` if a third consumer ever needs it — not needed for one.

`craft`'s output-count loop calls `addItem` once per unit rather than a hypothetical
`addItem(type, count)` — `addItem`'s existing signature is `(type) => boolean` (1 unit at a time,
per INVENTORY-1's real API above), so looping `recipe.output.count` times reuses it as-is instead
of changing its signature for crafting's benefit alone. All 5 recipes here have `output.count` of 1
or 2, so this is at most 2 calls.

## 4. Crafting UI

**Fixed recipe list, not a 3×3 crafting grid** — this is the deliberate MVP simplification vs.
real Minecraft's crafting table: the player never arranges items into grid cells. Instead, a panel
lists the 5 fixed recipes from `RECIPES`, each with a "Craft" button. This is consistent with
`canCraft`/`craft` operating on named recipes rather than freeform grid contents — there is no
"grid → matched recipe" lookup step at all, because there is no grid.

**Open/close**: keybind `KeyC` toggles the panel (mirrors `hotbar.ts`'s `window.addEventListener
('keydown', ...)` pattern, checking `e.code === 'KeyC'`). `KeyC` is unused elsewhere (player
movement uses `KeyW/KeyS/KeyA/KeyD/Space`; hotbar uses digit keys `1`-`9`). Opening the panel does
not pause the game loop or release pointer lock — pressing `C` while pointer-locked exits pointer
lock implicitly the same way the browser normally handles it for showing a UI overlay; out of
scope for this plan to change pointer-lock behavior (INTERACT-1/PLAYER-1 own that).

**Structure** (`src/crafting/craftingUi.ts`), one `<div id="craftingPanel">` created once and
appended to the container, hidden by default (`display: none`), toggled by `KeyC`:

```ts
export function createCraftingPanel(container: HTMLElement): void {
  const panel = document.createElement('div')
  panel.id = 'craftingPanel'
  panel.style.cssText = `
    display: none; position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%);
    background: rgba(20,20,20,0.9); border: 2px solid #888; padding: 12px; z-index: 20;
    font: 14px monospace; color: #fff;
  `
  for (const recipe of RECIPES) {
    const row = document.createElement('div')
    row.dataset.recipeId = recipe.id
    row.style.cssText = 'display: flex; align-items: center; gap: 8px; margin-bottom: 6px;'
    const label = document.createElement('span')
    label.textContent = describeRecipe(recipe) // e.g. "4x DIRT -> 1x STONE"
    const button = document.createElement('button')
    button.textContent = 'Craft'
    button.addEventListener('click', () => {
      if (craft(recipe)) renderCraftingPanel()
    })
    row.append(label, button)
    panel.appendChild(row)
  }
  container.appendChild(panel)
}

export function renderCraftingPanel(): void {
  const panel = document.getElementById('craftingPanel')!
  for (const recipe of RECIPES) {
    const row = panel.querySelector<HTMLDivElement>(`[data-recipe-id="${recipe.id}"]`)!
    const button = row.querySelector('button')!
    button.disabled = !canCraft(recipe)
  }
}

export function toggleCraftingPanel(): void {
  const panel = document.getElementById('craftingPanel')!
  const opening = panel.style.display === 'none'
  panel.style.display = opening ? 'block' : 'none'
  if (opening) renderCraftingPanel() // refresh enabled/disabled state on every open
}

export function setupCraftingInput(): void {
  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyC') toggleCraftingPanel()
  })
}
```

`renderCraftingPanel` re-checks `canCraft` on every open (not continuously/on an interval) —
inventory only changes via user action (placing/breaking blocks, crafting itself), and the panel is
hidden the rest of the time, so a live-updating-while-closed loop would be wasted work. After a
successful craft, `renderCraftingPanel()` is called again immediately so the same button can go
from enabled→disabled (or a different recipe's button can flip) without closing/reopening.

## 5. "No recipe matches" behavior

There is no freeform grid to "fail to match" — each of the 5 recipes has its own dedicated button,
independently enabled/disabled via `canCraft(recipe)`. If the player lacks ingredients for a
recipe, that recipe's button is simply `disabled` (grayed out via the browser's default disabled
button styling — no custom CSS needed) and unclickable; there is no error message, toast, or
silent-failure path, because a disabled button can't be clicked to trigger a failed craft in the
first place. `craft()` itself still returns `false` defensively if called when `canCraft` is false
(e.g. a stale render), but the UI's job is to make that path unreachable via the disabled attribute,
not to handle a "craft failed" message after the fact.

This is the explicit simplification vs. real Minecraft: no 3×3 grid, no shaped/shapeless matching
against arbitrary grid contents, no "nothing happens, items stay in the grid" case — because
there's no grid contents to leave stranded. The tradeoff is a fixed, discoverable recipe list
instead of a "figure out the recipe yourself" crafting-table puzzle, which fits this MVP's scope
(5 known recipes, no recipe-discovery mechanic planned).

## 6. Module layout

```
src/crafting/
  recipes.ts      # RECIPES array, Recipe/RecipeIngredient types, describeRecipe() helper
  crafting.ts     # canCraft(), craft()
  craftingUi.ts   # createCraftingPanel(), renderCraftingPanel(), toggleCraftingPanel(), setupCraftingInput()
  index.ts        # re-exports the above, mirroring src/inventory/index.ts's pattern
```

`src/inventory/inventory.ts` gains one new export, `removeItemsOfType`, re-exported from
`src/inventory/index.ts`. No other file in `src/world/`, `src/player/`, or `src/interact/` changes.

## Challenge — 2026-09-14T02:47:42Z

Adversarial re-check against the real `src/inventory/inventory.ts` (`SLOT_COUNT = 9`,
`STACK_LIMIT = 64`, `addItem`/`removeFromActiveSlot`/`getSlots` as the only exports touched).

1. **Recipe counts vs. inventory constraints — OK.** The largest single-ingredient requirement
   across all 5 recipes is 4 (recipe #1's 4×DIRT, recipe #2's 4×WOOD). `removeItemsOfType`/`canCraft`
   sum a type's count across all 9 slots (not one slot), and max theoretical holding of one type is
   `9 × 64 = 576`, so 4 is trivially reachable and never the bottleneck. No recipe needs a 6th item
   type or an amount that could exceed stack/slot limits.

2. **Circular-economy dead loop — traced, not a real softlock.** Modeling the 5 recipes as
   single-type-in → single-type-in edges: DIRT→STONE, WOOD→LEAVES, {STONE,WOOD}→GRASS,
   {GRASS,DIRT}→WOOD, LEAVES→DIRT. Starting from an inventory of *only* DIRT: recipe #1 converts it
   down to STONE, and STONE alone cannot feed any recipe (#3 also needs WOOD) — same for an
   inventory of only GRASS (needs DIRT too, per #4). So STONE-only and GRASS-only ARE terminal
   states for crafting alone. However, this is not a permanent stuck state: blocks in this game come
   from mining/placing in the open world, not exclusively from crafting — the world remains an
   independent, un-gated supply of all 5 `BlockType`s regardless of current inventory contents. A
   player who craft-converted everything to STONE just goes and mines more WOOD/DIRT, identical to
   vanilla Minecraft's "go get more of X" loop. This isn't a fixable gap in the crafting code (no
   crafting-side check could rescue a genuinely closed economy differently, and the economy here
   isn't closed) — noted, not changed.

3. **`removeItemsOfType` atomicity — confirmed correct.** The function computes `total` by
   summing over `slots` first and returns `false` immediately if `total < count`, before the
   mutating loop runs. No slot is written to until after the sufficiency check passes. Matches the
   plan's own doc-comment claim.

4. **`craft()` output-room-before-consume sequencing — found and fixed a real gap.** The original
   algorithm computed `hasOutputRoom` as a *boolean* ("does at least one slot have room for one
   more?") rather than a *capacity* check. That's correct for the 4 recipes with `output.count === 1`,
   but recipe #4 (`grass-dirt-to-wood`) outputs **2× WOOD**. Trace: inventory has all 9 slots
   occupied (no null slots), one WOOD stack at `count: 63`, and the GRASS/DIRT ingredient slots have
   more than 1 of their type (so consuming 1 each does *not* empty/free those slots). Old
   `hasOutputRoom` sees the WOOD slot's `63 < 64` and returns `true`. `craft()` then consumes the
   GRASS+DIRT inputs via `removeItemsOfType`, and calls `addItem(WOOD)` twice: the first call fills
   the WOOD stack to 64; the second call finds no matching-slot room and no empty slot, so `addItem`
   returns `false` and the second WOOD unit is silently discarded per its own doc-comment
   ("returns false if discarded — inventory full"). Net effect: the recipe's inputs are destroyed but
   only half the promised output is granted — exactly the "full inventory destroys value" failure
   mode acceptance criterion #4 is meant to rule out, just triggered by output *count* rather than a
   flat-out-full inventory. Fixed in §3 above: `craft()` now sums total placement capacity
   (`64 - count` for every matching-type slot, plus `64` for every empty slot) and requires it to be
   `>= recipe.output.count` before consuming any input. This correctly generalizes to any
   `output.count`, not just 1, and was verified against the failing trace above (new check computes
   `matchingRoom = 1` (`64-63`), `emptySlots = 0`, `outputCapacity = 1 < 2` → `craft()` now returns
   `false` and consumes nothing, instead of destroying 1 WOOD's worth of value).

   Note: the fix computes capacity *before* consuming inputs, which is slightly conservative — if
   consuming an input happens to empty and free a slot, that freed capacity isn't credited toward
   the output check. This trades a rare false-negative (a technically-possible craft occasionally
   blocked) for the guarantee that inputs are never destroyed for a craft that can't fully complete;
   kept as the simpler, safe-by-default check rather than a two-pass simulation.
