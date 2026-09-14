import { beforeEach, describe, expect, it } from 'vitest'
import { BlockType } from '../world'
import { addItem, getSlots, removeFromActiveSlot, setActiveSlot } from '../inventory'
import { canCraft, craft } from './crafting'
import { RECIPES } from './recipes'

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

describe('canCraft / craft — matching case', () => {
  it('crafts when ingredients are sufficient, consuming exact inputs and producing exact output', () => {
    for (let i = 0; i < 4; i++) addItem(BlockType.DIRT)
    expect(canCraft(dirtToStone)).toBe(true)

    expect(craft(dirtToStone)).toBe(true)

    const slots = getSlots()
    expect(slots.some((s) => s !== null && s.type === BlockType.DIRT)).toBe(false)
    expect(slots.find((s) => s !== null && s.type === BlockType.STONE)).toEqual({
      type: BlockType.STONE,
      count: 1,
    })
  })
})

describe('canCraft / craft — non-matching case', () => {
  it('is a no-op when ingredients are only partially present', () => {
    // Only 2 of the required 4 DIRT.
    addItem(BlockType.DIRT)
    addItem(BlockType.DIRT)
    expect(canCraft(dirtToStone)).toBe(false)

    expect(craft(dirtToStone)).toBe(false)

    const slots = getSlots()
    expect(slots.filter((s) => s !== null && s.type === BlockType.DIRT).reduce((n, s) => n + s!.count, 0)).toBe(2)
    expect(slots.some((s) => s !== null && s.type === BlockType.STONE)).toBe(false)
  })
})

// VERIFY (Phase 28) adversarial addition — not in IMPL's own test file. IMPL's non-matching case
// only tested a single-ingredient shortfall (2 of 4 DIRT). This checks a multi-ingredient recipe
// where ONE ingredient is fully present and the OTHER is entirely missing — a case where a buggy
// canCraft that short-circuits on the first satisfied ingredient (rather than checking `every`)
// would wrongly report craftable.
describe('canCraft / craft — multi-ingredient partial match (one satisfied, one entirely missing)', () => {
  it('refuses to craft and consumes nothing when only one of two required ingredients is present', () => {
    addItem(BlockType.GRASS) // grass-dirt-to-wood's first ingredient: fully satisfied (needs 1)
    // No DIRT added at all — the second required ingredient is completely absent.

    expect(canCraft(grassDirtToWood)).toBe(false)
    expect(craft(grassDirtToWood)).toBe(false)

    const slots = getSlots()
    expect(slots.find((s) => s !== null && s.type === BlockType.GRASS)).toEqual({
      type: BlockType.GRASS,
      count: 1,
    })
    expect(slots.some((s) => s !== null && s.type === BlockType.WOOD)).toBe(false)
  })
})

describe('craft — output-capacity edge case (Challenge fix)', () => {
  it('refuses a 2x-output recipe when only 1 slot of room exists, and consumes nothing', () => {
    // Slot 0: WOOD at 63/64 — room for exactly 1 more WOOD, not the 2 grass-dirt-to-wood produces.
    for (let c = 0; c < 63; c++) addItem(BlockType.WOOD)
    // Slot 1: 1x GRASS, slot 2: 1x DIRT — satisfies the recipe's inputs.
    addItem(BlockType.GRASS)
    addItem(BlockType.DIRT)
    // Slots 3-8 (6 remaining slots): pack full with STONE/LEAVES fillers (neither is an input or
    // the output type) so there is no empty slot left to absorb the second WOOD unit.
    for (let slot = 0; slot < 3; slot++) {
      for (let c = 0; c < 64; c++) addItem(BlockType.STONE)
    }
    for (let slot = 0; slot < 3; slot++) {
      for (let c = 0; c < 64; c++) addItem(BlockType.LEAVES)
    }

    expect(getSlots().every((s) => s !== null)).toBe(true)
    expect(canCraft(grassDirtToWood)).toBe(true)

    const woodBefore = getSlots().find((s) => s?.type === BlockType.WOOD)!.count
    expect(woodBefore).toBe(63)

    expect(craft(grassDirtToWood)).toBe(false)

    // Nothing was consumed: GRASS/DIRT still present, WOOD stack unchanged.
    expect(getSlots().find((s) => s?.type === BlockType.GRASS)).toEqual({
      type: BlockType.GRASS,
      count: 1,
    })
    expect(getSlots().find((s) => s?.type === BlockType.DIRT)).toEqual({
      type: BlockType.DIRT,
      count: 1,
    })
    expect(getSlots().find((s) => s?.type === BlockType.WOOD)!.count).toBe(63)
  })
})
