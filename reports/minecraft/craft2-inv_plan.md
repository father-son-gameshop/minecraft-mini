# CRAFT-2-INV — New Block Types, Recipes, and Equipment Content Plan

Target: `src/world/types.ts`, `src/world/chunk.ts`, `src/inventory/hotbar.ts`, `src/crafting/recipes.ts`,
`src/items/types.ts`. **Content only** — no torch-lighting, shovel-yield, or combat behavior (that's
`TORCH-1`/`TOOLS-1`/`COMBAT-*`). Builds on `ITEMS-1`'s generalized `Item = BlockItem | EquipmentItem`
plumbing (`reports/minecraft/items1-inv_plan.md`), read in full before writing this plan, along with
the real current `src/items/types.ts`, `src/world/types.ts`, `src/world/chunk.ts`,
`src/inventory/hotbar.ts`, `src/crafting/recipes.ts`, and `src/crafting/crafting.ts`.

## 1. New `BlockType` values

Continuing the existing numeric sequence (`AIR:0, DIRT:1, GRASS:2, STONE:3, WOOD:4, LEAVES:5`):

```ts
// src/world/types.ts
export const BlockType = {
  AIR: 0,
  DIRT: 1,
  GRASS: 2,
  STONE: 3,
  WOOD: 4,
  LEAVES: 5,
  SAND: 6,
  COBBLESTONE: 7,
  GLASS: 8,
  TORCH: 9, // see §3 — torch is block-kind, not equipment-kind
} as const
export type BlockType = (typeof BlockType)[keyof typeof BlockType]
```

`ChangedBlock`/`Uint8Array` storage need no change — values 6-9 fit the same byte-sized array
(`Uint8Array` holds 0-255) that already stores 0-5.

**`chunk.ts` `BLOCK_COLORS`** (3D vertex colors), new entries added to the existing
`Partial<Record<BlockType, THREE.Color>>`:

```ts
[BlockType.SAND]: new THREE.Color(0xc2b280),        // tan
[BlockType.COBBLESTONE]: new THREE.Color(0x6e6e6e), // darker/cooler than STONE's 0x888888
[BlockType.GLASS]: new THREE.Color(0xb0e0e6),        // pale blue — no alpha/transparency support in this renderer, flat color only
[BlockType.TORCH]: new THREE.Color(0xffcc33),        // warm yellow-orange
```

**`hotbar.ts` `BLOCK_COLORS_CSS`** (hotbar swatch), same 4 entries as CSS hex, mirroring the existing
duplication pattern (`hotbar.ts` already duplicates `chunk.ts`'s palette rather than importing
`THREE.Color`):

```ts
[BT.SAND]: '#c2b280',
[BT.COBBLESTONE]: '#6e6e6e',
[BT.GLASS]: '#b0e0e6',
[BT.TORCH]: '#ffcc33',
```

**`recipes.ts` `BLOCK_NAMES`** — a full, non-partial `Record<BlockType, string>`, so all 4 new values
*must* get entries or the build fails to compile (the same discipline that already governs `AIR`..`LEAVES`):

```ts
const BLOCK_NAMES: Record<BlockType, string> = {
  [BlockType.AIR]: 'AIR',
  [BlockType.DIRT]: 'DIRT',
  [BlockType.GRASS]: 'GRASS',
  [BlockType.STONE]: 'STONE',
  [BlockType.WOOD]: 'WOOD',
  [BlockType.LEAVES]: 'LEAVES',
  [BlockType.SAND]: 'SAND',
  [BlockType.COBBLESTONE]: 'COBBLESTONE',
  [BlockType.GLASS]: 'GLASS',
  [BlockType.TORCH]: 'TORCH',
}
```

## 2. New block recipes (≥3, small 1-4 input counts matching the existing 5 recipes' scale)

Appended to `RECIPES` in `recipes.ts`:

```ts
{
  id: 'dirt-to-sand',
  inputs: [{ item: { kind: 'block', blockType: BlockType.DIRT }, count: 3 }],
  output: { item: { kind: 'block', blockType: BlockType.SAND }, count: 2 },
},
{
  id: 'stone-to-cobblestone',
  inputs: [{ item: { kind: 'block', blockType: BlockType.STONE }, count: 2 }],
  output: { item: { kind: 'block', blockType: BlockType.COBBLESTONE }, count: 3 },
},
{
  id: 'sand-to-glass',
  inputs: [{ item: { kind: 'block', blockType: BlockType.SAND }, count: 4 }],
  output: { item: { kind: 'block', blockType: BlockType.GLASS }, count: 1 },
},
{
  id: 'wood-stone-to-torch',
  inputs: [
    { item: { kind: 'block', blockType: BlockType.WOOD }, count: 1 },
    { item: { kind: 'block', blockType: BlockType.STONE }, count: 1 },
  ],
  output: { item: { kind: 'block', blockType: BlockType.TORCH }, count: 4 },
},
```

That's 4 new recipes (≥3 satisfied); the 4th (`wood-stone-to-torch`) doubles as torch's own crafting
recipe per §3.

## 3. Torch: placeable-vs-equipment design question, resolved

**Resolved: torch is a `BlockType` (`BlockType.TORCH`), not an `EquipmentType`.** Reasoning, checked
directly against the real current code, not assumed:

- `Item` (`src/items/types.ts`) is a two-variant discriminated union: `BlockItem {kind:'block',
  blockType}` — placeable — vs. `EquipmentItem {kind:'equipment', equipmentType}` — not placeable.
  This isn't a soft convention; `src/interact/interact.ts`'s place handler (per
  `items1-inv_plan.md` §4, itself verified against the real file during `ITEMS-1`) gates placement
  with `if (selectedItem.kind !== 'block') return` **before** touching the world or inventory. There
  is no code path today, or planned by any `ITEMS-1` design, that lets an `EquipmentItem` reach
  `world.setBlock(...)` — TypeScript's narrowing makes `.blockType` structurally inaccessible on an
  `EquipmentItem` in that branch (`EquipmentItem` has no `blockType` field at all).
- Making torch placeable by "special-casing" one `EquipmentType` to bypass that guard would mean
  either (a) adding a second placeable path outside the `kind === 'block'` gate — a real, un-asked-for
  widening of `Item`'s contract that every other consumer (`hotbar.ts`, `persist.ts`'s validator,
  `crafting.ts`) would need to know about, or (b) giving `EquipmentItem` an optional `blockType` field
  it almost never uses — exactly the kind of ad hoc special-casing `items1-inv_plan.md` §1 explicitly
  rejected ("a richer per-equipment-kind union... would only pay off once tool/weapon/armor/ammo have
  field-level differences beyond `EquipmentType`+lookup — they don't yet").
- `BlockType`, by contrast, already *is* exactly "placeable world content with a color and a name" —
  torch fits that shape with zero new mechanism: it needs a `chunk.ts` color, a `hotbar.ts` CSS color,
  and a `BLOCK_NAMES` entry, the same three things every other block gets (§1). `world.setBlock(...,
  BlockType.TORCH)` places it exactly like dirt or stone; no interact.ts change is needed at all for
  this phase's scope. `TORCH-1-IMPL` (a later unit, out of scope here) can later special-case
  `BlockType.TORCH` specifically to emit light on placement/removal — a block-kind check
  (`type === BlockType.TORCH`) in world/lighting code, not a change to the `Item` union's shape.
- This also matches the task's own acceptance-criteria wording verbatim ("torch (block-kind,
  placeable)"), confirming the design intent already assumed block-kind — this section derives *why*
  that's correct from the real `Item`/interact.ts shape, rather than taking it on authority alone.

Torch's recipe is `wood-stone-to-torch` (§2): `1x WOOD + 1x STONE -> 4x TORCH`.

## 4. Equipment items (5 real `EquipmentType` values, plus torch as `BlockType` per §3)

New `src/items/types.ts` content (CRAFT-2-IMPL fills in the `EquipmentType`/`EQUIPMENT_DEFS`
placeholders `ITEMS-1` left empty):

```ts
export const EquipmentType = {
  SHOVEL: 'shovel',
  BOW: 'bow',
  ARROW: 'arrow',
  SPEAR: 'spear',
  STONE_CHEST: 'stone-chest',
} as const
export type EquipmentType = (typeof EquipmentType)[keyof typeof EquipmentType]

export const EQUIPMENT_DEFS: Record<EquipmentType, EquipmentDef> = {
  [EquipmentType.SHOVEL]: {
    id: EquipmentType.SHOVEL,
    kind: 'tool',
    name: 'Shovel',
    colorCss: '#a9a9a9',
    maxStack: 1,
  },
  [EquipmentType.BOW]: {
    id: EquipmentType.BOW,
    kind: 'weapon',
    name: 'Bow',
    colorCss: '#deb887',
    maxStack: 1,
  },
  [EquipmentType.ARROW]: {
    id: EquipmentType.ARROW,
    kind: 'ammo',
    name: 'Arrow',
    colorCss: '#cccccc',
    maxStack: 64, // stackable ammo, matches block STACK_LIMIT precedent
  },
  [EquipmentType.SPEAR]: {
    id: EquipmentType.SPEAR,
    kind: 'weapon',
    name: 'Spear',
    colorCss: '#8b6f47',
    maxStack: 1,
  },
  [EquipmentType.STONE_CHEST]: {
    id: EquipmentType.STONE_CHEST,
    kind: 'armor',
    name: 'Stone Chestplate',
    colorCss: '#9b9b9b',
    maxStack: 1,
  },
}
```

(`Record<EquipmentType, EquipmentDef>` stays a full, non-partial Record per `ITEMS-1`'s own design —
every `EquipmentType` value above has a matching entry, so this compiles.)

**Recipes** (appended to `RECIPES`, same `RecipeIngredient{item, count}` shape, block-only inputs,
1-4 counts):

```ts
{
  id: 'wood-stone-to-shovel',
  inputs: [
    { item: { kind: 'block', blockType: BlockType.WOOD }, count: 2 },
    { item: { kind: 'block', blockType: BlockType.STONE }, count: 1 },
  ],
  output: { item: { kind: 'equipment', equipmentType: EquipmentType.SHOVEL }, count: 1 },
},
{
  id: 'wood-to-bow',
  inputs: [{ item: { kind: 'block', blockType: BlockType.WOOD }, count: 3 }],
  output: { item: { kind: 'equipment', equipmentType: EquipmentType.BOW }, count: 1 },
},
{
  id: 'wood-stone-to-arrow',
  inputs: [
    { item: { kind: 'block', blockType: BlockType.WOOD }, count: 1 },
    { item: { kind: 'block', blockType: BlockType.STONE }, count: 1 },
  ],
  output: { item: { kind: 'equipment', equipmentType: EquipmentType.ARROW }, count: 4 },
},
{
  id: 'wood-stone-to-spear',
  inputs: [
    { item: { kind: 'block', blockType: BlockType.WOOD }, count: 2 },
    { item: { kind: 'block', blockType: BlockType.STONE }, count: 2 },
  ],
  output: { item: { kind: 'equipment', equipmentType: EquipmentType.SPEAR }, count: 1 },
},
{
  id: 'cobblestone-to-stone-chest',
  inputs: [{ item: { kind: 'block', blockType: BlockType.COBBLESTONE }, count: 4 }],
  output: { item: { kind: 'equipment', equipmentType: EquipmentType.STONE_CHEST }, count: 1 },
},
```

`recipes.ts`'s `describeItem`/`nameForEquipment` (already generic per `ITEMS-1` §3) need no change —
they already call `equipmentDef(item.equipmentType)?.name ?? item.equipmentType` for any equipment
item, so these 5 new entries render correctly with zero code change, only data.

## 5. Obtainability check — no dead-end inputs

Same circular-economy check `CRAFTING-1-CHALLENGE` originally used: every recipe input must resolve,
transitively, to a world-minable block (the 5 minable originals: `DIRT, GRASS, STONE, WOOD, LEAVES` —
`AIR` isn't minable) or another recipe's own output.

| New type/item | Recipe | Inputs | Resolves to |
|---|---|---|---|
| `SAND` | `dirt-to-sand` | 3x `DIRT` | minable ✓ |
| `COBBLESTONE` | `stone-to-cobblestone` | 2x `STONE` | minable ✓ |
| `GLASS` | `sand-to-glass` | 4x `SAND` | `SAND` ← `DIRT` (minable) ✓ |
| `TORCH` | `wood-stone-to-torch` | 1x `WOOD` + 1x `STONE` | both minable ✓ |
| `SHOVEL` | `wood-stone-to-shovel` | 2x `WOOD` + 1x `STONE` | both minable ✓ |
| `BOW` | `wood-to-bow` | 3x `WOOD` | minable ✓ |
| `ARROW` | `wood-stone-to-arrow` | 1x `WOOD` + 1x `STONE` | both minable ✓ |
| `SPEAR` | `wood-stone-to-spear` | 2x `WOOD` + 2x `STONE` | both minable ✓ |
| `STONE_CHEST` (armor) | `cobblestone-to-stone-chest` | 4x `COBBLESTONE` | `COBBLESTONE` ← `STONE` (minable) ✓ |

No input type is unobtainable — every chain bottoms out at `DIRT`, `STONE`, or `WOOD`, all of which
are world-minable today (confirmed by the 5 original recipes already relying on the same 5 minable
types). No cycle is required to reach any new type — every new recipe's inputs are either minable
directly or one recipe-hop away from minable (`SAND`→`DIRT`, `GLASS`→`SAND`→`DIRT`,
`COBBLESTONE`→`STONE`, `STONE_CHEST`→`COBBLESTONE`→`STONE`).

## 6. `canCraft`/`craft` — verified, zero further changes needed

Re-read the real current `src/crafting/crafting.ts` (not assumed from the task brief) — reproduced
here to confirm:

```ts
export function canCraft(recipe: Recipe): boolean {
  return recipe.inputs.every((ing) => {
    const total = getSlots().reduce(
      (sum, s) => (s !== null && itemsEqual(s.item, ing.item) ? sum + s.count : sum),
      0,
    )
    return total >= ing.count
  })
}

export function craft(recipe: Recipe): boolean {
  if (!canCraft(recipe)) return false
  const outLimit = maxStackFor(recipe.output.item)
  const matchingRoom = getSlots().reduce(
    (sum, s) => (s !== null && itemsEqual(s.item, recipe.output.item) ? sum + (outLimit - s.count) : sum),
    0,
  )
  const emptySlots = getSlots().filter((s) => s === null).length
  const outputCapacity = matchingRoom + emptySlots * outLimit
  if (outputCapacity < recipe.output.count) return false
  for (const ing of recipe.inputs) removeItemsOfItem(ing.item, ing.count)
  for (let i = 0; i < recipe.output.count; i++) addItem(recipe.output.item)
  return true
}
```

Both functions operate purely on `Recipe.inputs`/`Recipe.output`, which are already `Item`-typed
(`RecipeIngredient.item: Item`, generalized by `ITEMS-1`), and on `itemsEqual`/`maxStackFor`, which
already branch on `Item.kind` generically (block vs. equipment) — confirmed in `src/items/types.ts`.
Neither `BlockType` nor `EquipmentType` is referenced by name anywhere in `crafting.ts`; nothing here
is special-cased per recipe, block, or equipment id. Adding 9 new `RECIPES` entries (4 block + 5
equipment) whose `input`/`output` `Item`s use the new `BlockType`/`EquipmentType` values requires
**zero code changes** to `canCraft` or `craft` — purely additive data, exactly as `ITEMS-1-INV` §3
predicted and as this phase's own Out-of-Scope note ("do not modify `crafting.ts`'s
`canCraft`/`craft` logic") requires. `craftingUi.ts` likewise needs no change (confirmed unchanged by
`ITEMS-1-INV` §6 — it only calls `describeRecipe`/`canCraft`/`craft` by their unchanged signatures).

## 7. Summary of files touched (CRAFT-2-IMPL's job — this phase is plan-only)

| File | Change |
|---|---|
| `src/world/types.ts` | Add `SAND:6, COBBLESTONE:7, GLASS:8, TORCH:9` to `BlockType` |
| `src/world/chunk.ts` | 4 new `BLOCK_COLORS` entries |
| `src/inventory/hotbar.ts` | 4 new `BLOCK_COLORS_CSS` entries |
| `src/crafting/recipes.ts` | 4 new `BLOCK_NAMES` entries; 9 new `RECIPES` entries (4 block, 5 equipment) |
| `src/items/types.ts` | Populate `EquipmentType` (5 values) and `EQUIPMENT_DEFS` (5 defs) |
| `src/crafting/crafting.ts` | **No change** (verified §6) |
| `src/crafting/craftingUi.ts` | **No change** (verified §6, inherited from `ITEMS-1-INV`) |
| `src/interact/interact.ts` | **No change this phase** — torch places via the existing block-kind path (§3); lighting behavior is `TORCH-1`'s job |

## Challenge — 2026-09-14: no issues found, plan confirmed as written.

Independent adversarial re-check against the real source (not the plan's paraphrase):

- **Obtainability graph re-derived from scratch** off the plan's own 9 new recipes: `SAND` ←(3x)
  `DIRT`; `COBBLESTONE` ←(2x) `STONE`; `GLASS` ←(4x) `SAND` ←(3x) `DIRT`; `TORCH`/`SHOVEL`/`ARROW`/
  `SPEAR` ←(`WOOD`+`STONE` combos); `BOW` ←(3x) `WOOD`; `STONE_CHEST` ←(4x) `COBBLESTONE` ←(2x)
  `STONE`. Every leaf bottoms out at `DIRT`/`STONE`/`WOOD` — the pre-existing minable set. No dead
  end. Matches the plan's §5 table exactly.
- **Shape conformance re-checked against the real `src/items/types.ts`**: `BlockItem
  {kind:'block', blockType: BlockType}` and `EquipmentItem {kind:'equipment', equipmentType:
  EquipmentType}` are exactly what the plan's new recipe/def literals produce. All 5
  `EQUIPMENT_DEFS` entries use `kind` values (`'tool'|'weapon'|'armor'|'ammo'`) that are exactly
  the real `EquipmentKind` union — no typos, no invented kinds.
- **`canCraft`/`craft` re-read directly from the real `src/crafting/crafting.ts`**: confirmed
  neither function names `BlockType` or `EquipmentType` anywhere — both operate purely through
  `recipe.inputs`/`recipe.output` (`Item`-typed) plus `itemsEqual`/`maxStackFor`. The plan's
  "zero further code changes" claim holds.
- **Torch block-kind treatment re-verified across all 3 maps**: `chunk.ts`'s `BLOCK_COLORS`
  (`Partial<Record<BlockType, THREE.Color>>`), `hotbar.ts`'s `BLOCK_COLORS_CSS` (also `Partial`),
  and `recipes.ts`'s `BLOCK_NAMES` (the one **full, non-partial** `Record<BlockType, string>`,
  where a missing entry is a compile error, not just a cosmetic magenta fallback) all get a
  `TORCH` entry in the plan's §1 listing. Confirmed complete.
- **Bonus check (not in the required 4, but adjacent)**: read `src/interact/interact.ts` directly
  — the place handler really does `if (selectedItem.kind !== 'block') return` before touching
  inventory or world, exactly as the plan's §3 reasoning claims; no equipment item can reach
  `world.setBlock`. Also confirmed `persist.ts`'s `isValidItem` only checks `typeof blockType ===
  'number'` (no range/enum check), so the new `BlockType` values 6-9 can't break save-file
  validation.

No fixable gap found. Plan confirmed as written — no edits needed beyond this Challenge section.
