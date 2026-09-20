import { describe, expect, it } from 'vitest'
import { BlockType } from '../world'
import { BLOCK_MAX_STACK, equipmentDef, itemsEqual, maxStackFor } from './types'
import type { EquipmentItem } from './types'

function equipment(id: string): EquipmentItem {
  return { kind: 'equipment', equipmentType: id as never }
}

describe('itemsEqual', () => {
  it('treats two block items with the same BlockType as equal', () => {
    expect(
      itemsEqual({ kind: 'block', blockType: BlockType.STONE }, { kind: 'block', blockType: BlockType.STONE }),
    ).toBe(true)
  })

  it('treats two block items with different BlockType as unequal', () => {
    expect(
      itemsEqual({ kind: 'block', blockType: BlockType.STONE }, { kind: 'block', blockType: BlockType.DIRT }),
    ).toBe(false)
  })

  it('treats a block item and an equipment item as unequal regardless of value', () => {
    expect(itemsEqual({ kind: 'block', blockType: BlockType.STONE }, equipment('shovel'))).toBe(false)
  })

  it('treats two equipment items with the same equipmentType as equal', () => {
    expect(itemsEqual(equipment('shovel'), equipment('shovel'))).toBe(true)
  })

  it('treats two equipment items with different equipmentType as unequal', () => {
    expect(itemsEqual(equipment('shovel'), equipment('bow'))).toBe(false)
  })
})

describe('maxStackFor', () => {
  it('returns BLOCK_MAX_STACK for every block item', () => {
    for (const blockType of Object.values(BlockType)) {
      expect(maxStackFor({ kind: 'block', blockType })).toBe(BLOCK_MAX_STACK)
    }
  })

  it('defaults an unregistered equipment item to a max stack of 1, not BLOCK_MAX_STACK', () => {
    expect(maxStackFor(equipment('unregistered-type'))).toBe(1)
  })

  it('returns a registered equipment item def\'s own maxStack (e.g. ARROW is stackable ammo, matching BLOCK_MAX_STACK)', () => {
    expect(maxStackFor(equipment('arrow'))).toBe(BLOCK_MAX_STACK)
  })
})

describe('equipmentDef', () => {
  it('returns undefined for an unregistered equipment type', () => {
    expect(equipmentDef('unregistered-type' as never)).toBeUndefined()
  })

  it('returns the registered def for a real equipment type (e.g. shovel)', () => {
    expect(equipmentDef('shovel' as never)).toEqual({
      id: 'shovel',
      kind: 'tool',
      name: 'Shovel',
      colorCss: '#a9a9a9',
      maxStack: BLOCK_MAX_STACK,
    })
  })
})
