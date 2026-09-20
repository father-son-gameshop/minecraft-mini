import { beforeEach, describe, expect, it } from 'vitest'
import { BlockType } from '../world'
import { BLOCK_MAX_STACK, itemsEqual, maxStackFor } from '../items'
import { addItem, getSlots, removeFromActiveSlot, setActiveSlot, SLOT_COUNT } from '../inventory'
import { canCraft, craft } from './crafting'
import { RECIPES } from './recipes'

function block(type: BlockType) {
  return { kind: 'block' as const, blockType: type }
}
function isBlock(s: { item: { kind: string; blockType?: BlockType } } | null, type: BlockType): boolean {
  return s !== null && s.item.kind === 'block' && s.item.blockType === type
}

// Inventory state is module-level (inventory1-inv_plan.md §1) — reset it between tests, mirroring
// src/inventory/inventory.test.ts's own beforeEach.
beforeEach(() => {
  getSlots().forEach((_, i) => {
    setActiveSlot(i)
    while (removeFromActiveSlot()) {
      /* drain */
    }
  })
  setActiveSlot(0)
})

const dirtToStone = RECIPES.find((r) => r.id === 'dirt-to-stone')!
const grassDirtToWood = RECIPES.find((r) => r.id === 'grass-dirt-to-wood')!
const dirtToSand = RECIPES.find((r) => r.id === 'dirt-to-sand')!
const woodToBow = RECIPES.find((r) => r.id === 'wood-to-bow')!
const cobblestoneToStoneChest = RECIPES.find((r) => r.id === 'cobblestone-to-stone-chest')!

describe('canCraft / craft — matching case', () => {
  it('crafts when ingredients are sufficient, consuming exact inputs and producing exact output', () => {
    for (let i = 0; i < 2; i++) addItem(block(BlockType.DIRT))
    expect(canCraft(dirtToStone)).toBe(true)

    expect(craft(dirtToStone)).toBe(true)

    const slots = getSlots()
    expect(slots.some((s) => isBlock(s, BlockType.DIRT))).toBe(false)
    expect(slots.find((s) => isBlock(s, BlockType.STONE))).toEqual({
      item: block(BlockType.STONE),
      count: 1,
    })
  })
})

describe('canCraft / craft — non-matching case', () => {
  it('is a no-op when ingredients are only partially present', () => {
    // Only 1 of the required 2 DIRT.
    addItem(block(BlockType.DIRT))
    expect(canCraft(dirtToStone)).toBe(false)

    expect(craft(dirtToStone)).toBe(false)

    const slots = getSlots()
    expect(slots.filter((s) => isBlock(s, BlockType.DIRT)).reduce((n, s) => n + s!.count, 0)).toBe(1)
    expect(slots.some((s) => isBlock(s, BlockType.STONE))).toBe(false)
  })
})

// VERIFY (Phase 28) adversarial addition — not in IMPL's own test file. IMPL's non-matching case
// only tested a single-ingredient shortfall (2 of 4 DIRT). This checks a multi-ingredient recipe
// where ONE ingredient is fully present and the OTHER is entirely missing — a case where a buggy
// canCraft that short-circuits on the first satisfied ingredient (rather than checking `every`)
// would wrongly report craftable.
describe('canCraft / craft — multi-ingredient partial match (one satisfied, one entirely missing)', () => {
  it('refuses to craft and consumes nothing when only one of two required ingredients is present', () => {
    addItem(block(BlockType.GRASS)) // grass-dirt-to-wood's first ingredient: fully satisfied (needs 1)
    // No DIRT added at all — the second required ingredient is completely absent.

    expect(canCraft(grassDirtToWood)).toBe(false)
    expect(craft(grassDirtToWood)).toBe(false)

    const slots = getSlots()
    expect(slots.find((s) => isBlock(s, BlockType.GRASS))).toEqual({
      item: block(BlockType.GRASS),
      count: 1,
    })
    expect(slots.some((s) => isBlock(s, BlockType.WOOD))).toBe(false)
  })
})

describe('craft — output-capacity edge case (Challenge fix)', () => {
  it('refuses a 2x-output recipe when only 1 slot of room exists, and consumes nothing', () => {
    // Slot 0: WOOD at BLOCK_MAX_STACK-1 — room for exactly 1 more WOOD, not the 2 grass-dirt-to-wood produces.
    for (let c = 0; c < BLOCK_MAX_STACK - 1; c++) addItem(block(BlockType.WOOD))
    // Slot 1: 1x GRASS, slot 2: 1x DIRT — satisfies the recipe's inputs.
    addItem(block(BlockType.GRASS))
    addItem(block(BlockType.DIRT))
    // Remaining slots (SLOT_COUNT - 3 already used): pack full with STONE/LEAVES fillers (neither
    // is an input or the output type) so there is no empty slot left to absorb the second WOOD unit.
    const fillerSlots = SLOT_COUNT - 3
    for (let slot = 0; slot < Math.ceil(fillerSlots / 2); slot++) {
      for (let c = 0; c < BLOCK_MAX_STACK; c++) addItem(block(BlockType.STONE))
    }
    for (let slot = 0; slot < Math.floor(fillerSlots / 2); slot++) {
      for (let c = 0; c < BLOCK_MAX_STACK; c++) addItem(block(BlockType.LEAVES))
    }

    expect(getSlots().every((s) => s !== null)).toBe(true)
    expect(canCraft(grassDirtToWood)).toBe(true)

    const woodBefore = getSlots().find((s) => isBlock(s, BlockType.WOOD))!.count
    expect(woodBefore).toBe(BLOCK_MAX_STACK - 1)

    expect(craft(grassDirtToWood)).toBe(false)

    // Nothing was consumed: GRASS/DIRT still present, WOOD stack unchanged.
    expect(getSlots().find((s) => isBlock(s, BlockType.GRASS))).toEqual({
      item: block(BlockType.GRASS),
      count: 1,
    })
    expect(getSlots().find((s) => isBlock(s, BlockType.DIRT))).toEqual({
      item: block(BlockType.DIRT),
      count: 1,
    })
    expect(getSlots().find((s) => isBlock(s, BlockType.WOOD))!.count).toBe(BLOCK_MAX_STACK - 1)
  })
})

// CRAFT-2-IMPL: at least one new block recipe, matching case.
describe('canCraft / craft — new block recipe (dirt-to-sand)', () => {
  it('crafts SAND from DIRT when ingredients are sufficient', () => {
    addItem(block(BlockType.DIRT))
    expect(canCraft(dirtToSand)).toBe(true)

    expect(craft(dirtToSand)).toBe(true)

    const slots = getSlots()
    expect(slots.some((s) => isBlock(s, BlockType.DIRT))).toBe(false)
    expect(slots.find((s) => isBlock(s, BlockType.SAND))).toEqual({
      item: block(BlockType.SAND),
      count: 2,
    })
  })
})

// CRAFT-2-IMPL: new equipment recipe crafts, and the resulting Item round-trips through the
// generalized Item type (kind: 'equipment', matching equipmentType, correct maxStack via its def).
describe('canCraft / craft — new equipment recipe (wood-to-bow)', () => {
  it('crafts a BOW equipment item that round-trips through Item/maxStackFor/itemsEqual', () => {
    addItem(block(BlockType.WOOD))
    expect(canCraft(woodToBow)).toBe(true)

    expect(craft(woodToBow)).toBe(true)

    const slots = getSlots()
    const bowSlot = slots.find((s) => s !== null && s.item.kind === 'equipment')
    expect(bowSlot).toEqual({ item: { kind: 'equipment', equipmentType: 'bow' }, count: 1 })
    expect(bowSlot && itemsEqual(bowSlot.item, { kind: 'equipment', equipmentType: 'bow' })).toBe(true)
    expect(bowSlot && maxStackFor(bowSlot.item)).toBe(1)
  })
})

// VERIFY (Phase 8) adversarial addition — not in IMPL's own test file. IMPL's crafting tests only
// exercised the basic matching case for new content. This exercises the output-capacity check
// (crafting.ts's Challenge-fixed generalization to per-type maxStackFor) specifically against a
// maxStack=1 equipment type: a player already holding one stone chest (maxStack=1 — armor doesn't
// stack even though tools/weapons now do, per direct player feedback) with no empty slot elsewhere
// must have the craft refused, not silently stack a 2nd chest into the same slot or discard it.
describe('craft — low-maxStack equipment output capacity (generalized Challenge-fix check)', () => {
  it('refuses a stone-chest recipe when the player already holds one (maxStack=1) and has no empty slot', () => {
    // Slot 0: one stone chest already held — maxStackFor(stone-chest) === 1, so this slot has zero room.
    addItem({ kind: 'equipment', equipmentType: 'stone-chest' })
    // Slot 1: exact ingredients for another stone chest (2x COBBLESTONE, one stack — one slot).
    addItem(block(BlockType.COBBLESTONE))
    addItem(block(BlockType.COBBLESTONE))
    // Remaining slots (SLOT_COUNT - 2 already used): pack full with LEAVES/GRASS fillers so no
    // empty slot remains.
    const fillerSlots = SLOT_COUNT - 2
    for (let slot = 0; slot < Math.ceil(fillerSlots / 2); slot++) {
      for (let c = 0; c < BLOCK_MAX_STACK; c++) addItem(block(BlockType.LEAVES))
    }
    for (let slot = 0; slot < Math.floor(fillerSlots / 2); slot++) {
      for (let c = 0; c < BLOCK_MAX_STACK; c++) addItem(block(BlockType.GRASS))
    }

    expect(getSlots().every((s) => s !== null)).toBe(true)
    expect(canCraft(cobblestoneToStoneChest)).toBe(true)

    expect(craft(cobblestoneToStoneChest)).toBe(false)

    // Nothing consumed: the ingredients are all still present, and there's still exactly one stone chest.
    const slots = getSlots()
    const chestSlots = slots.filter((s) => s !== null && s.item.kind === 'equipment' && s.item.equipmentType === 'stone-chest')
    expect(chestSlots).toHaveLength(1)
    expect(chestSlots[0]!.count).toBe(1)
    expect(slots.filter((s) => isBlock(s, BlockType.COBBLESTONE)).reduce((n, s) => n + s!.count, 0)).toBe(2)
  })
})
