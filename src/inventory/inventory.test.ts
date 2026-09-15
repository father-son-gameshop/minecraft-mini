import { beforeEach, describe, expect, it } from 'vitest'
import { BlockType } from '../world'
import { BLOCK_MAX_STACK } from '../items'
import {
  addItem,
  getActiveIndex,
  getActiveItem,
  getSlots,
  removeFromActiveSlot,
  setActiveSlot,
} from './inventory'

function block(type: BlockType) {
  return { kind: 'block' as const, blockType: type }
}

// Inventory state is module-level (inventory1-inv_plan.md §1) — reset it between tests by
// draining every slot back to null and resetting the active index.
beforeEach(() => {
  getSlots().forEach((_, i) => {
    setActiveSlot(i)
    while (removeFromActiveSlot()) {
      /* drain */
    }
  })
  setActiveSlot(0)
})

describe('addItem', () => {
  it('adds to the first empty slot when nothing of that type exists yet', () => {
    expect(addItem(block(BlockType.STONE))).toBe(true)
    expect(getSlots()[0]).toEqual({ item: block(BlockType.STONE), count: 1 })
  })

  it('stacks onto an existing partial stack of the same type instead of using a new slot', () => {
    addItem(block(BlockType.STONE))
    addItem(block(BlockType.STONE))
    expect(getSlots()[0]).toEqual({ item: block(BlockType.STONE), count: 2 })
    expect(getSlots()[1]).toBeNull()
  })

  it('discards the item once every slot is full (9 slots x BLOCK_MAX_STACK stack limit)', () => {
    // Fill all 9 slots to the stack limit with distinct types is unnecessary — 9 slots of
    // one maxed-out type each is enough to prove "no room anywhere" via 9 different types.
    const types = [
      BlockType.DIRT,
      BlockType.GRASS,
      BlockType.STONE,
      BlockType.WOOD,
      BlockType.LEAVES,
      BlockType.DIRT,
      BlockType.GRASS,
      BlockType.STONE,
      BlockType.WOOD,
    ]
    types.forEach((t, i) => {
      getSlots() // no-op read to keep intent obvious
      for (let c = 0; c < BLOCK_MAX_STACK; c++) addItem(block(t))
      expect(getSlots()[i]).toEqual({ item: block(t), count: BLOCK_MAX_STACK })
    })

    // Every slot is now full; a 10th item of a brand-new type has nowhere to go and is discarded.
    expect(addItem(block(BlockType.LEAVES))).toBe(false)
  })
})

describe('removeFromActiveSlot', () => {
  it('decrements the active slot and clears it back to null at zero', () => {
    addItem(block(BlockType.WOOD))
    expect(removeFromActiveSlot()).toBe(true)
    expect(getSlots()[getActiveIndex()]).toBeNull()
  })

  it('returns false and no-ops when the active slot is already empty', () => {
    expect(getActiveItem()).toBeNull()
    expect(removeFromActiveSlot()).toBe(false)
  })
})

describe('setActiveSlot / getActiveItem', () => {
  it('reads back the item of whatever the active slot holds', () => {
    addItem(block(BlockType.GRASS)) // lands in slot 0
    setActiveSlot(0)
    expect(getActiveItem()).toEqual(block(BlockType.GRASS))
  })

  it('ignores out-of-range indices', () => {
    setActiveSlot(0)
    setActiveSlot(99)
    expect(getActiveIndex()).toBe(0)
  })
})
