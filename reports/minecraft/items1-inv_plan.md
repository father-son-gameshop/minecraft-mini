# ITEMS-1-INV — Generalized Item System (blocks + equipment) Plan

Target: `src/inventory/inventory.ts`, `src/crafting/recipes.ts`/`crafting.ts`, `src/interact/interact.ts`,
`src/inventory/hotbar.ts`, `src/crafting/craftingUi.ts`, `src/persist/persist.ts`, plus a new sibling
module `src/items/`. **Pure architecture — zero new content** (no new `BlockType` values, no
torch/shovel/bow/etc., no new recipes). `CRAFT-2` populates real equipment entries on top of this.

All code below was checked against the real, current source (read in full before writing this plan),
not against the task brief's paraphrase — one factual correction to that paraphrase is called out
explicitly in §5.

## 1. Generalized item representation

New file `src/items/types.ts`. `BlockType` (`src/world/types.ts`) is untouched — it stays the
`const {...} as const` + derived-union pattern, numeric 0-5, `Uint8Array`-compatible, written
directly into chunk storage. Equipment gets its **own** string-id namespace (never written into
chunk storage, so no numeric-encoding constraint) using the same erasable-`const`-object pattern
(no real `enum` — `erasableSyntaxOnly` rejects those, already hit once in the original build):

```ts
// src/items/types.ts
import { BlockType } from '../world'

export type EquipmentKind = 'tool' | 'weapon' | 'armor' | 'ammo'

// Populated by CRAFT-2-IMPL (e.g. SHOVEL: 'shovel', BOW: 'bow', ARROW: 'arrow', SPEAR: 'spear',
// LEATHER_CHEST: 'leather-chest'). Empty here — ITEMS-1 adds zero content.
export const EquipmentType = {} as const
export type EquipmentType = (typeof EquipmentType)[keyof typeof EquipmentType]

export interface EquipmentDef {
  id: EquipmentType
  kind: EquipmentKind
  name: string // display name — CRAFT-2's equivalent of BLOCK_NAMES
  colorCss: string // hotbar swatch color — CRAFT-2's equivalent of BLOCK_COLORS_CSS
  maxStack: number // 1 for tools/weapons/armor, 64 for ammo (matches block STACK_LIMIT)
}

// Populated by CRAFT-2-IMPL; empty for now. `Record<EquipmentType, EquipmentDef>` is a FULL
// (non-partial) Record — same discipline recipes.ts's BLOCK_NAMES already uses for BlockType — so
// once CRAFT-2 adds an EquipmentType value, TS forces a matching EQUIPMENT_DEFS entry or the build
// fails to compile. With EquipmentType === never today, `{}` satisfies this trivially.
export const EQUIPMENT_DEFS: Record<EquipmentType, EquipmentDef> = {} as Record<
  EquipmentType,
  EquipmentDef
>

/** Defensive lookup — NOT used by isValidSaveData (see §5); used by rendering/naming code so a
 *  structurally-valid but unregistered equipment id (e.g. an old save referencing a since-removed
 *  item) degrades gracefully instead of throwing, mirroring hotbar.ts's existing
 *  `BLOCK_COLORS_CSS[type] ?? '#ff00ff'` fallback pattern for blocks. */
export function equipmentDef(type: EquipmentType): EquipmentDef | undefined {
  return EQUIPMENT_DEFS[type]
}

export interface BlockItem {
  kind: 'block'
  blockType: BlockType
}

export interface EquipmentItem {
  kind: 'equipment'
  equipmentType: EquipmentType
}

/** The generalized item vocabulary: a placeable world block, or non-placeable equipment. */
export type Item = BlockItem | EquipmentItem

/** Structural equality — Item is no longer a bare comparable primitive like BlockType, so every
 *  `s.type === type` comparison across inventory.ts/crafting.ts becomes a call to this instead. */
export function itemsEqual(a: Item, b: Item): boolean {
  if (a.kind === 'block') return b.kind === 'block' && a.blockType === b.blockType
  return b.kind === 'equipment' && a.equipmentType === b.equipmentType
}

/** Replaces the flat `STACK_LIMIT = 64` constant inventory.ts/crafting.ts use today — blocks keep
 *  64 (byte-identical to current behavior); equipment defaults to its EQUIPMENT_DEFS.maxStack, or 1
 *  if unregistered (armor/weapons/tools shouldn't silently stack past 1 just because a def is
 *  missing). `64` is duplicated here rather than imported from inventory.ts's private STACK_LIMIT —
 *  same precedent crafting.ts already set for its own STACK_LIMIT duplicate (see its own ponytail
 *  comment); not worth a shared export for one more use site. */
export function maxStackFor(item: Item): number {
  if (item.kind === 'block') return 64
  return equipmentDef(item.equipmentType)?.maxStack ?? 1
}
```

New `src/items/index.ts` barrel, matching the existing per-module barrel pattern
(`inventory/index.ts`, `crafting/index.ts`):

```ts
export {
  EquipmentType,
  EQUIPMENT_DEFS,
  equipmentDef,
  itemsEqual,
  maxStackFor,
  type Item,
  type BlockItem,
  type EquipmentItem,
  type EquipmentKind,
  type EquipmentDef,
} from './types'
```

**Why a single `Item` union (not "keep `BlockType` as one variant among several richer
`ItemKind`s")**: the union needs exactly two shapes today (placeable vs. not), and `kind` is the
one property every consumer (inventory, recipes, interact's place-check, hotbar's render, persist's
validator) actually branches on. A richer per-equipment-kind union (`ToolItem | WeaponItem | ...`)
would only pay off once tool/weapon/armor/ammo have field-level differences beyond `EquipmentType` +
`EquipmentDef` lookup — they don't yet, and `EquipmentKind` inside `EquipmentDef` already gives
`CRAFT-2`/`COMBAT-*` a way to distinguish "is this a weapon" without a deeper type hierarchy. Adding
that now would be exactly the premature abstraction this project's own conventions warn against.

## 2. `InventorySlot`/`Slot` change (`src/inventory/inventory.ts`)

```ts
import type { Item } from '../items'
import { itemsEqual, maxStackFor } from '../items'

export interface InventorySlot {
  item: Item // was `type: BlockType`
  count: number // 1..maxStackFor(item) inclusive — was hardcoded 1..64
}

export type Slot = InventorySlot | null
```

Function-by-function:

- **`addItem(type: BlockType): boolean` → `addItem(item: Item): boolean`.** Body: replace
  `s.type === type` with `itemsEqual(s.item, item)`, replace the hardcoded `STACK_LIMIT` comparison
  with `maxStackFor(item)`, and `{ type, count: 1 }` with `{ item, count: 1 }`. For the original 5
  block types `maxStackFor` always returns `64` — byte-identical stacking behavior (verified in §7).
- **`removeFromActiveSlot(): boolean`** — **no signature or logic change.** It only ever reads/writes
  `slot.count`, never `slot.type`/`slot.item` — fully item-shape-agnostic already.
- **`getActiveSlotType(): BlockType | null` → `getActiveItem(): Item | null`.** Rename (not just a
  return-type widen) because the old name is now actively misleading — it can return equipment. Body
  otherwise identical (`return slot === null ? null : slot.item`).
- **`setActiveSlot`, `getSlots`, `getActiveIndex`** — **no change.** None of the three ever inspects
  slot contents; they operate purely on the index/array.
- **`setSlots(newSlots: Slot[]): void`** — **no logic change**, only the `Slot` type it accepts is
  now generalized (picked up automatically via the type import). Its doc comment's existing caveat
  ("does not re-validate stack limits or item types since it's only ever fed data this same module
  produced via `getSlots()`") still holds for live gameplay call sites; persist.ts's load path is the
  one exception, covered by the new `isValidSaveData` deep validation in §5, not by `setSlots` itself
  — same division of responsibility as today.
- **`removeItemsOfType(type: BlockType, count: number): boolean` → `removeItemsOfItem(item: Item,
  count: number): boolean`.** Rename (mirrors `addItem`'s parameter generalization) + replace both
  `s.type === type` comparisons (in the `reduce` total and the per-slot loop) with
  `itemsEqual(s.item, item)`. Loop/branch structure is otherwise byte-identical.

## 3. `Recipe`/`RecipeIngredient` change (`src/crafting/recipes.ts`, `src/crafting/crafting.ts`)

```ts
// src/crafting/recipes.ts
import type { Item, EquipmentItem } from '../items' // EquipmentItem needed by nameForEquipment's param type below
import { equipmentDef } from '../items'
import { BlockType } from '../world'

export interface RecipeIngredient {
  item: Item // was `type: BlockType`
  count: number
}

export interface Recipe {
  id: string
  inputs: RecipeIngredient[]
  output: RecipeIngredient
}

export const RECIPES: Recipe[] = [
  {
    id: 'dirt-to-stone',
    inputs: [{ item: { kind: 'block', blockType: BlockType.DIRT }, count: 4 }],
    output: { item: { kind: 'block', blockType: BlockType.STONE }, count: 1 },
  },
  // ...the other 4 existing recipes rewritten the same way, values unchanged (see §7).
]

const BLOCK_NAMES: Record<BlockType, string> = {
  [BlockType.AIR]: 'AIR',
  [BlockType.DIRT]: 'DIRT',
  [BlockType.GRASS]: 'GRASS',
  [BlockType.STONE]: 'STONE',
  [BlockType.WOOD]: 'WOOD',
  [BlockType.LEAVES]: 'LEAVES',
} // unchanged — still a full, non-partial Record<BlockType, string>, blocks only.

function describeItem(item: Item): string {
  return item.kind === 'block' ? BLOCK_NAMES[item.blockType] : nameForEquipment(item)
}
function nameForEquipment(item: EquipmentItem): string {
  return equipmentDef(item.equipmentType)?.name ?? item.equipmentType // defensive fallback, §1
}

export function describeRecipe(recipe: Recipe): string {
  const inputs = recipe.inputs.map((i) => `${i.count}x ${describeItem(i.item)}`).join(', ')
  return `${inputs} -> ${recipe.output.count}x ${describeItem(recipe.output.item)}`
}
```

**On the task brief's claim that `canCraft`/`craft` "need zero logic changes"**: re-checked against
the real `src/crafting/crafting.ts` — this is **not quite accurate as stated**, and I'm correcting it
here rather than passing it through unverified. `canCraft`/`craft` are genuinely generic *over which
recipes exist* (no recipe is special-cased, confirmed) — but both functions currently do
`s.type === ing.type` / `s.type === recipe.output.type` comparisons and `addItem(recipe.output.type)`
/ `removeItemsOfType(ing.type, ing.count)` calls, all of which reference the field name `type` that
`§2`/this section rename to `item`, and the flat `STACK_LIMIT` constant this plan replaces with
`maxStackFor`. Those call sites need **mechanical edits** (field rename + `===` → `itemsEqual()` +
`STACK_LIMIT` → `maxStackFor(...)`) — but **zero changes to control flow, branching, or algorithm
shape**: same `every`/`reduce` structure, same output-capacity-computed-before-consuming-inputs
ordering, same atomic all-or-nothing consumption. Exact required edits to `crafting.ts`:

```ts
// src/crafting/crafting.ts
import { addItem, getSlots, removeItemsOfItem } from '../inventory' // removeItemsOfType -> removeItemsOfItem
import { itemsEqual, maxStackFor } from '../items'
import type { Recipe } from './recipes'

export function canCraft(recipe: Recipe): boolean {
  return recipe.inputs.every((ing) => {
    const total = getSlots().reduce(
      (sum, s) => (s !== null && itemsEqual(s.item, ing.item) ? sum + s.count : sum), // was s.type === ing.type
      0,
    )
    return total >= ing.count
  })
}

export function craft(recipe: Recipe): boolean {
  if (!canCraft(recipe)) return false

  const outLimit = maxStackFor(recipe.output.item) // was flat STACK_LIMIT
  const matchingRoom = getSlots().reduce(
    (sum, s) => (s !== null && itemsEqual(s.item, recipe.output.item) ? sum + (outLimit - s.count) : sum),
    0,
  )
  const emptySlots = getSlots().filter((s) => s === null).length
  const outputCapacity = matchingRoom + emptySlots * outLimit
  if (outputCapacity < recipe.output.count) return false

  for (const ing of recipe.inputs) {
    removeItemsOfItem(ing.item, ing.count) // was removeItemsOfType(ing.type, ing.count)
  }
  for (let i = 0; i < recipe.output.count; i++) {
    addItem(recipe.output.item) // was addItem(recipe.output.type)
  }
  return true
}
```

For the 5 existing block-only recipes, `maxStackFor(recipe.output.item)` always evaluates to `64`
(§1), so `outLimit` is numerically identical to the old hardcoded `STACK_LIMIT` in every existing
case — the capacity math produces the same numbers it does today.

## 4. `interact.ts` selected-item generalization + place-action rejection

```ts
// src/interact/interact.ts
import { BlockType, type World } from '../world'
import type { PlayerController } from '../player'
import { raycastBlock } from './raycast'
import { addItem, removeFromActiveSlot, getActiveItem, renderHotbar } from '../inventory'
import type { Item } from '../items'

export let selectedItem: Item = { kind: 'block', blockType: BlockType.STONE } // was selectedBlockType: BlockType

export function setSelectedItem(item: Item): void {
  // was setSelectedBlockType(type: BlockType)
  selectedItem = item
}

export function setupInteraction(
  domElement: HTMLElement,
  player: PlayerController,
  world: World,
): void {
  domElement.addEventListener('contextmenu', (e) => e.preventDefault())

  domElement.addEventListener('mousedown', (e) => {
    if (document.pointerLockElement !== domElement) return

    const view = player.getView()
    const hit = raycastBlock(view.position, view.direction, (x, y, z) => world.getBlock(x, y, z))
    if (!hit) return

    if (e.button === 0) {
      const brokenType = world.getBlock(hit.block.x, hit.block.y, hit.block.z)
      world.setBlock(hit.block.x, hit.block.y, hit.block.z, BlockType.AIR)
      addItem({ kind: 'block', blockType: brokenType }) // was addItem(brokenType)
      const active = getActiveItem() // was getActiveSlotType()
      if (active !== null) setSelectedItem(active) // was setSelectedBlockType(active)
      renderHotbar()
    } else if (e.button === 2) {
      // ITEMS-1: reject non-block-kind selections as a no-op BEFORE touching inventory — placing a
      // shovel must not consume it. Checked first so the rejection can never partially execute.
      if (selectedItem.kind !== 'block') return
      if (!removeFromActiveSlot()) return
      world.setBlock(hit.placeAt.x, hit.placeAt.y, hit.placeAt.z, selectedItem.blockType) // was selectedBlockType
      renderHotbar()
    }
  })
}
```

**The rejection is a real, exhaustive gate, not a partial check**: `selectedItem` is a discriminated
union on `kind` — TypeScript narrows `selectedItem.blockType` to only be accessible once
`selectedItem.kind !== 'block'` has returned, so there is no code path that reaches
`world.setBlock(...)` with a non-block `selectedItem` (a compile error would result if the guard were
removed and `.blockType` were accessed directly, since `EquipmentItem` has no `blockType` field) —
this is a structural guarantee from the type system, not just a runtime `if`. The guard also runs
**before** `removeFromActiveSlot()`, so a rejected place never consumes the equipment item from its
slot — the whole action is a true no-op (world unchanged, inventory unchanged, no render call either
since both statements after the guard are skipped by the early `return`).

`src/interact/index.ts` barrel updates: `selectedBlockType`/`setSelectedBlockType` →
`selectedItem`/`setSelectedItem`.

## 5. `isValidSaveData`/`SaveData` deep-validation change (`src/persist/persist.ts`)

**Correction to the task brief's premise**: I re-read the real `isValidSaveData` in full before
writing this (not from memory/paraphrase). The brief states it "already does deep per-field
validation for the current block-only [`Slot`] shape" — **this is not true of the real code.** The
real `isValidSaveData` only checks `Array.isArray((d.inventory as ...).slots)` — zero per-element
validation of `{type, count}`. Deep leaf-field validation exists **only** for `player` (`x/y/z/yaw/
pitch` each individually `typeof === 'number'`-checked) — that's the actual Challenge-fixed gap
referenced in `persist1-inv_plan.md`'s own Challenge section, which I also re-read. Per that same
section, `changedBlocks`/`inventory.slots` were **deliberately** left at array-level-only validation,
with a written rationale: malformed elements there only ever reach defensive, non-crashing code
(`BLOCK_COLORS[type] ?? fallback` in `chunk.ts`, `NaN`-key `Map` misses, coercing arithmetic) —
never a raw `undefined`-into-`THREE.Vector3` crash the way `player`'s fields did.

**Does that "safe by design" reasoning still hold for the generalized `Slot`?** No — and this is the
real, new risk this phase must close, independent of the brief's incorrect premise. A malformed
`Item` (e.g. `{ kind: 'equipment', equipmentType: 'bogus' }` with no matching `EQUIPMENT_DEFS`
entry) reaching rendering code that does a **direct, non-optional** property access (e.g.
`EQUIPMENT_DEFS[item.equipmentType].colorCss` without `?.`) would throw. I've deliberately designed
every such consumer in §1/§3/§7 to use the defensive `equipmentDef(...)?.x ?? fallback` pattern
instead — mirroring `hotbar.ts`'s existing `BLOCK_COLORS_CSS[type] ?? '#ff00ff'` fallback for blocks
— so a **structurally well-formed but unregistered** equipment id (e.g. an old save referencing an
item type later renamed/removed) still can't crash anything. That leaves exactly one class of input
`isValidSaveData` needs to newly reject: a slot whose `item`/`count` is **structurally malformed**
(missing fields, wrong primitive types) — because `slot.count--` on a non-number, or
`slot.item.kind` being some third string, are not defended against anywhere downstream and were
never defended against for the original shape either (the original validator simply never let such a
case get far enough to matter, by not validating it at all — now it must, since `setSlots` performs
no re-validation of its own, same as before).

Add these validators to `persist.ts` (co-located with `isValidSaveData`, importing the generalized
`Item` type):

```ts
import type { Slot } from '../inventory' // already imported today
import type { Item } from '../items' // NEW — Item lives in items/types.ts, not re-exported by inventory's barrel

function isValidItem(v: unknown): v is Item {
  if (typeof v !== 'object' || v === null) return false
  const it = v as Record<string, unknown>
  if (it.kind === 'block') return typeof it.blockType === 'number'
  if (it.kind === 'equipment') return typeof it.equipmentType === 'string' && it.equipmentType.length > 0
  return false
}

function isValidSlot(v: unknown): v is Slot {
  if (v === null) return true // an empty slot is valid Slot, not a validation failure
  if (typeof v !== 'object') return false
  const s = v as Record<string, unknown>
  return isValidItem(s.item) && typeof s.count === 'number' && s.count >= 1
}
```

Note `isValidItem`'s equipment branch does **not** check `it.equipmentType in EQUIPMENT_DEFS` — this
is deliberate, not an oversight, for two reasons: (1) it keeps the validator forward-compatible with
future `EQUIPMENT_DEFS` additions/removals rather than coupling save-file validity to the exact set
of equipment types that happen to be registered *today*; (2) it avoids a chicken-and-egg problem for
`ITEMS-1-IMPL`'s own round-trip test (AC: "a non-block equipment item can round-trip through
serialize/deserialize/isValidSaveData correctly") — `EQUIPMENT_DEFS` is genuinely empty until
`CRAFT-2` runs, so a registry-coupled validator would make that test unwritable in this phase.
Structural validation (right shape, right primitive types) is exactly the same bar `player`'s fields
are held to — it's not asked to know whether `'bogus'` is a *real* equipment id, only whether the
slot is safe to load into live state, which the §1 defensive-fallback rendering guarantees regardless
of registry membership.

Wire it into `isValidSaveData` by replacing the slots line:

```ts
export function isValidSaveData(v: unknown): v is SaveData {
  if (typeof v !== 'object' || v === null) return false
  const d = v as Record<string, unknown>
  if (
    d.version !== SAVE_VERSION ||
    typeof d.seed !== 'number' ||
    !Array.isArray(d.changedBlocks) ||
    typeof d.inventory !== 'object' ||
    d.inventory === null ||
    !Array.isArray((d.inventory as Record<string, unknown>).slots) ||
    !((d.inventory as Record<string, unknown>).slots as unknown[]).every(isValidSlot) || // NEW
    typeof (d.inventory as Record<string, unknown>).activeIndex !== 'number' ||
    typeof d.player !== 'object' ||
    d.player === null
  ) {
    return false
  }
  const p = d.player as Record<string, unknown>
  return (
    typeof p.x === 'number' &&
    typeof p.y === 'number' &&
    typeof p.z === 'number' &&
    typeof p.yaw === 'number' &&
    typeof p.pitch === 'number'
  )
}
```

`changedBlocks` is **unchanged** — out of this phase's scope (still block-only `{x,y,z,type:
BlockType}[]`, untouched by the item generalization) and its existing array-level-only validation was
already re-derived as safe in `persist1-inv_plan.md`'s Challenge section; nothing here disturbs that.

`SaveData`'s declared interface needs **no edit** — `inventory: { slots: Slot[]; activeIndex: number
}` already references `Slot` by import from `inventory.ts`, so it picks up the generalized shape
automatically once `inventory.ts` changes; only the runtime validator (above) needed new logic.

## 6. Hotbar/crafting UI rendering change

`src/inventory/hotbar.ts`:

```ts
import type { Item } from '../items'
import { equipmentDef } from '../items'
import type { BlockType } from '../world' // bare type name used below in the Record annotation
import { BlockType as BT } from '../world'
import { getActiveIndex, getActiveItem, getSlots, setActiveSlot } from './inventory'

const BLOCK_COLORS_CSS: Partial<Record<BlockType, string>> = {
  [BT.DIRT]: '#8b5a2b',
  [BT.GRASS]: '#4caf50',
  [BT.STONE]: '#888888',
  [BT.WOOD]: '#6b4423',
  [BT.LEAVES]: '#2e7d32',
} // unchanged

function itemColorCss(item: Item): string {
  // was blockColorCss(type: BlockType)
  return item.kind === 'block'
    ? (BLOCK_COLORS_CSS[item.blockType] ?? '#ff00ff')
    : (equipmentDef(item.equipmentType)?.colorCss ?? '#ff00ff') // same magenta fallback, §5
}
```

`renderHotbar()`: the only body change is `slot.type` → `slot.item` at both use sites
(`blockColorCss(slot.type)` → `itemColorCss(slot.item)`, and the count line is untouched since it
only reads `slot.count`). Rendering stays exactly the existing swatch-color + count-number pattern
for both blocks and equipment — no new DOM structure. (A `cell.title = describeItem(slot.item)`
tooltip would be a reasonable follow-on for equipment discoverability, but isn't required by this
phase's acceptance criteria and isn't added here — the "name" requirement is satisfied via
`describeRecipe`'s crafting-panel labels in §3, which already show a name for every ingredient/output,
block or equipment.)

`setupHotbarInput`'s callback type changes from `(type: BlockType | null) => void` to `(item: Item |
null) => void`, body otherwise unchanged (`onSelect(getActiveItem())` instead of
`onSelect(getActiveSlotType())`).

`src/crafting/craftingUi.ts`: **confirmed zero changes needed.** It calls `describeRecipe(recipe)` as
an opaque string-producing function and never inspects `recipe.inputs`/`recipe.output`'s internal
shape directly — `describeRecipe`'s signature (`(recipe: Recipe) => string`) is unchanged, only its
internal implementation (§3) changed. `canCraft`/`craft` are likewise called with unchanged signatures
(`(recipe: Recipe) => boolean`).

## 7. `main.ts` wiring changes

```ts
import { setupInteraction, setSelectedItem } from './interact' // was setSelectedBlockType
// ...
setupHotbarInput((item) => {
  if (item !== null) setSelectedItem(item) // was: (type) => { if (type !== null) setSelectedBlockType(type) }
})
```

`setSlots(saved.inventory.slots)` (load path) and `for (const b of saved.changedBlocks)
world.setBlock(b.x, b.y, b.z, b.type)` are both **unchanged** — `setSlots` already accepts `Slot[]`
by type (generalized automatically), and `changedBlocks` stays block-only (§5).

## 8. Existing tests requiring mechanical updates (IMPL's job, named here so nothing is missed)

- `src/inventory/inventory.test.ts` — every `{ type: BlockType.X, count: N }` literal becomes `{
  item: { kind: 'block', blockType: BlockType.X }, count: N }`; imports `getActiveSlotType` →
  `getActiveItem`; `addItem(BlockType.X)` calls become `addItem({ kind: 'block', blockType:
  BlockType.X })`.
- `src/crafting/crafting.test.ts` — same slot-literal rewrite; `s.type === BlockType.X` assertions
  become `s.item.kind === 'block' && s.item.blockType === BlockType.X` (or an `itemsEqual` helper
  import for brevity).
- `src/persist/persist.test.ts` — `makeSaveData()`'s `slots: [{ type: BlockType.DIRT, count: 12 },
  ...]` becomes `slots: [{ item: { kind: 'block', blockType: BlockType.DIRT }, count: 12 }, ...]`.
  This file's own test suite is where `ITEMS-1-IMPL`'s new round-trip/rejection/malformed-equipment
  tests belong, per the phase's acceptance criteria.

None of these are behavior changes — purely literal-shape updates tracking the renamed/nested field,
confirming the same values in, same values out.

## 9. Zero-behavior-change verification for the original 5 block types / 5 recipes

Hand-traced each, not just asserted:

- **The 5 `BlockType` values** (`AIR/DIRT/GRASS/STONE/WOOD/LEAVES`) — `src/world/types.ts` is not
  touched by this plan at all (out of scope per the phase spec; confirmed no edit proposed anywhere
  above). Their numeric values, `Uint8Array` storage, and chunk-mesh color lookup are fully
  unaffected — the generalization only adds a `{kind:'block', blockType}` *wrapper* around a
  `BlockType` value wherever it crosses the inventory/recipe/persistence boundary; the raw
  `BlockType` value inside that wrapper is identical to what was passed around unwrapped before.
- **Stacking**: `maxStackFor({kind:'block', blockType: X})` returns `64` for every `X` (§1) — same as
  the old hardcoded `STACK_LIMIT`. `addItem`'s existing-slot/empty-slot search logic is untouched
  (§2) — same slot chosen, same count increment.
  `stacks onto an existing partial stack`/`discards the item once every slot is full` test behaviors
  (`inventory.test.ts`) are reproduced identically once their literals are updated (§8).
- **The 5 recipes** (`dirt-to-stone`, `wood-to-leaves`, `stone-wood-to-grass`, `grass-dirt-to-wood`,
  `leaves-to-dirt`) — rewritten in §3 with identical `count`s and identical underlying `BlockType`
  values, just wrapped in `{kind:'block', blockType: ...}`. `canCraft`'s `total >= ing.count` check
  and `craft`'s consume-then-produce sequence are structurally unchanged (§3) — `itemsEqual(s.item,
  ing.item)` for two `{kind:'block', blockType: X}` values reduces to `a.blockType === b.blockType`,
  the same comparison `s.type === ing.type` performed before, just routed through one extra function
  call. The output-capacity Challenge-fix (`grass-dirt-to-wood`'s 2x-output edge case, covered by
  `crafting.test.ts`'s existing adversarial test) is preserved: `outLimit` is `64` for this recipe's
  `WOOD` output exactly as `STACK_LIMIT` was, so `matchingRoom`/`outputCapacity`'s arithmetic produces
  the same numbers.
- **Break/place**: the break branch's `addItem(brokenType)` → `addItem({kind:'block', blockType:
  brokenType})` is a value-preserving wrap, not a behavior change. The place branch's new
  `if (selectedItem.kind !== 'block') return` guard is a no-op for all 5 existing block types, since
  `selectedItem` starts as (and, with zero equipment items existing in the game yet, can only ever be
  set to) a `{kind:'block', ...}` value in this phase — the guard never fires today, only becomes
  live once `CRAFT-2` adds a real equipment item that can be selected.
- **Save/load**: `isValidSaveData`'s new `isValidSlot` check accepts every slot shape the original 5
  block types can legitimately produce (`{item: {kind:'block', blockType: 0-5}, count: 1-64}`) and
  rejects nothing that used to pass for them — it only adds rejection for inputs that were previously
  unchecked (and, per §5, genuinely unsafe once equipment exists), not for anything a real game state
  can produce today.

**Verdict: the original 5 block types and 5 recipes require zero behavior change under this design.**
Every difference is either (a) a value-preserving wrapper (`X` → `{kind:'block', blockType: X}`), (b)
a mechanical rename with an identical body (`addItem`/`removeItemsOfType`/`getActiveSlotType`), or (c)
new validation/rejection logic that is provably inert for existing content until `CRAFT-2` adds real
equipment.

## 10. Summary of files touched (this phase)

| File | Change |
|---|---|
| `src/items/types.ts` (new) | `Item`/`BlockItem`/`EquipmentItem`/`EquipmentType`/`EquipmentKind`/`EquipmentDef`/`EQUIPMENT_DEFS`/`equipmentDef`/`itemsEqual`/`maxStackFor` |
| `src/items/index.ts` (new) | barrel export |
| `src/inventory/inventory.ts` | `InventorySlot`/`Slot`; `addItem`; `getActiveSlotType`→`getActiveItem`; `removeItemsOfType`→`removeItemsOfItem`; `setActiveSlot`/`getSlots`/`getActiveIndex`/`setSlots`/`removeFromActiveSlot` unchanged |
| `src/inventory/index.ts` | export renames |
| `src/crafting/recipes.ts` | `RecipeIngredient`/`Recipe`; `RECIPES` literals rewrapped; `BLOCK_NAMES` unchanged; `describeRecipe`/`describeItem` |
| `src/crafting/crafting.ts` | mechanical field/comparison/constant edits only (§3) |
| `src/interact/interact.ts` | `selectedBlockType`→`selectedItem`; `setSelectedBlockType`→`setSelectedItem`; break/place handlers; place-action rejection |
| `src/interact/index.ts` | export renames |
| `src/inventory/hotbar.ts` | `blockColorCss`→`itemColorCss`; `renderHotbar`'s two `slot.type`→`slot.item` sites; `setupHotbarInput` callback type |
| `src/crafting/craftingUi.ts` | **no change** (confirmed §6) |
| `src/persist/persist.ts` | `isValidItem`/`isValidSlot` (new); `isValidSaveData`'s slots check; `SaveData` interface unchanged |
| `src/main.ts` | import + `setupHotbarInput` callback rename |
| `src/inventory/inventory.test.ts`, `src/crafting/crafting.test.ts`, `src/persist/persist.test.ts` | literal-shape updates only (§8), IMPL's job |

## Challenge — 2026-09-14

Independent adversarial re-review, re-reading the real current source (`src/persist/persist.ts`,
`src/inventory/inventory.ts`, `src/crafting/crafting.ts`, `src/crafting/recipes.ts`,
`src/inventory/hotbar.ts`, `src/interact/interact.ts`, `src/main.ts`, `src/crafting/craftingUi.ts`,
all three `index.ts` barrels, and `tsconfig.json`) rather than trusting the plan's paraphrase.

**Found and fixed: 3 missing-import compile bugs in the plan's literal code blocks.** All three
would fail to compile as written, given this repo's `tsconfig.json` has `verbatimModuleSyntax: true`
and `noUnusedLocals: true` (confirmed by reading it). Fixed in place above:

1. **§5 `persist.ts`** — `import type { Item, Slot } from '../inventory'`. `Item` is declared in
   `src/items/types.ts` and is **not** re-exported by `src/inventory/index.ts`'s barrel (confirmed:
   the barrel only re-exports `InventorySlot`/`Slot`, and §2's `inventory.ts` imports `Item` from
   `'../items'` without re-exporting it onward). This would fail with "Module '../inventory' has no
   exported member 'Item'" — breaking the very `isValidItem`/`isValidSlot` validators this phase's
   deep-validation design hinges on. **Fixed**: split into `import type { Slot } from '../inventory'`
   (unchanged, already correct) + `import type { Item } from '../items'` (new, correct source).
2. **§3 `recipes.ts`** — `nameForEquipment(item: EquipmentItem)` references `EquipmentItem` as a type
   annotation, but the file's import block only imported `Item` and `equipmentDef` from `'../items'`
   — `EquipmentItem` itself was never imported. Would fail with "Cannot find name 'EquipmentItem'".
   **Fixed**: import block now reads `import type { Item, EquipmentItem } from '../items'`.
3. **§6 `hotbar.ts`** — `const BLOCK_COLORS_CSS: Partial<Record<BlockType, string>>` uses the bare
   `BlockType` type name, but the plan's snippet only imported the value under the alias `BT`
   (`import { BlockType as BT } from '../world'`), silently dropping the real current file's second
   line (`import type { BlockType } from '../world'`, confirmed present in the actual file read at
   the top of this review). Would fail with "Cannot find name 'BlockType'". **Fixed**: restored the
   `import type { BlockType } from '../world'` line alongside the aliased value import, matching the
   real file's existing (compiling) pattern exactly.

**Re-verification of the 5 required checks, independent of the plan's own claims:**

1. **Deep-validation coverage for both `Item` variants** — traced `isValidItem`/`isValidSlot` by hand
   against every malformed-input class: non-object `v`, `null`, wrong-`kind` string, missing
   `blockType`/`equipmentType`, wrong-primitive-type leaf, empty-string `equipmentType`, `NaN` count,
   array-as-slot. Every case is caught by a `typeof`/`null`/equality check *before* any property
   access that could throw — confirmed no path reaches an uncaught throw. `equipmentType` is
   deliberately **not** cross-checked against `EQUIPMENT_DEFS` (structural validity only, per §5's own
   stated rationale) — re-derived as correct and consistent with the "safe by design" defensive-lookup
   pattern (`equipmentDef(...)?.x ?? fallback`) used everywhere `EQUIPMENT_DEFS` is actually read.
   Confirmed (once the §5 import bug above is fixed — this file would not have compiled at all
   otherwise, which is itself a coverage failure worth flagging as found).
2. **`crafting.ts`/`inventory.ts` call-site completeness** — grepped the real source
   (`getActiveSlotType`, `selectedBlockType`, `setSelectedBlockType`, `addItem(`,
   `removeItemsOfType(`, `.type ===`, `STACK_LIMIT`, `slot.type`, `s.type`, `ing.type`,
   `output.type`) across all of `src/`. Every non-test hit is accounted for in the plan's file list
   (§10): `inventory.ts`, `crafting.ts`, `recipes.ts`, `interact.ts`, `hotbar.ts`, `main.ts`. No missed
   production call site found. Test-file hits (`inventory.test.ts`, `crafting.test.ts`) are correctly
   named in §8 as IMPL's job, not silently missed.
3. **Place-action rejection path** — traced `selectedItem.kind !== 'block'` guard end-to-end: it's a
   discriminated-union narrow (compile-time guarantee, not just a runtime `if`), runs before
   `removeFromActiveSlot()`, so a non-block selection is a true no-op (nothing consumed, nothing
   placed, no render call). Also traced the `selectedItem`/active-slot desync question the plan
   doesn't explicitly address: `setupHotbarInput`'s `onSelect` only updates `selectedItem` when the
   newly active slot is non-empty (`if (item !== null) setSelectedItem(item)`), so switching to an
   empty slot leaves `selectedItem` stale — but `removeFromActiveSlot()` returns `false` for an empty
   active slot regardless, short-circuiting before `world.setBlock` either way. No path found where a
   stale `selectedItem` causes an incorrect placement or wrong-item consumption; this is pre-existing
   behavior, unaffected by this phase's generalization.
4. **Backward compatibility, 2 of 5 recipes hand-traced against the real `RECIPES` array** —
   `dirt-to-stone` (single input/output, simple case) and `grass-dirt-to-wood` (2x output, the
   Challenge-fixed output-capacity edge case from `persist1-inv_plan.md`'s sibling). Both produce
   numerically identical `canCraft`/`craft` arithmetic under the new `itemsEqual`/`maxStackFor`
   indirection — `maxStackFor` returns `64` for every block, `itemsEqual` on two `{kind:'block',...}`
   values reduces to the same `blockType ===` comparison performed today. Confirmed byte-identical
   behavior for both.

No other correctness gaps found beyond the 3 import bugs. The overall design (single `Item`
discriminated union, defensive-fallback rendering, structural-only save validation) holds up under
adversarial re-derivation.
