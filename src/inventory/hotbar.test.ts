import { describe, expect, it } from 'vitest'
import { BlockType } from '../world'
import { itemLabel } from './hotbar'

// itemLabel is pure (no DOM) despite living in hotbar.ts alongside the DOM-rendering code, so it's
// unit-tested directly without any of interact.test.ts's duck-typed document stubbing.
describe('itemLabel', () => {
  it('returns a short readable label for every block type', () => {
    expect(itemLabel({ kind: 'block', blockType: BlockType.DIRT })).toBe('Dirt')
    expect(itemLabel({ kind: 'block', blockType: BlockType.WOOD })).toBe('Wood')
    expect(itemLabel({ kind: 'block', blockType: BlockType.TORCH })).toBe('Torch')
  })

  it('returns the registered equipment name for every equipment type', () => {
    expect(itemLabel({ kind: 'equipment', equipmentType: 'shovel' as never })).toBe('Shovel')
    expect(itemLabel({ kind: 'equipment', equipmentType: 'bow' as never })).toBe('Bow')
    expect(itemLabel({ kind: 'equipment', equipmentType: 'spear' as never })).toBe('Spear')
  })

  it('falls back to "?" for an unregistered equipment type instead of throwing', () => {
    expect(() => itemLabel({ kind: 'equipment', equipmentType: 'not-a-real-type' as never })).not.toThrow()
    expect(itemLabel({ kind: 'equipment', equipmentType: 'not-a-real-type' as never })).toBe('?')
  })
})
