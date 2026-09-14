import { describe, expect, it } from 'vitest'
import { BlockType } from '../world'
import { deserialize, isValidSaveData, serialize, SAVE_VERSION, type SaveData } from './persist'

function makeSaveData(): SaveData {
  return {
    version: SAVE_VERSION,
    seed: 1337,
    changedBlocks: [
      { x: 1, y: 2, z: 3, type: BlockType.STONE },
      { x: 4, y: 5, z: 6, type: BlockType.AIR },
    ],
    inventory: {
      slots: [{ type: BlockType.DIRT, count: 12 }, null, null, null, null, null, null, null, null],
      activeIndex: 2,
    },
    player: { x: 10.5, y: 40, z: -3.25, yaw: 1.2, pitch: -0.3 },
  }
}

describe('persist serialize/deserialize round-trip', () => {
  it('round-trips a synthetic SaveData through serialize -> deserialize unchanged', () => {
    const original = makeSaveData()
    const restored = deserialize(serialize(original))
    expect(restored).toEqual(original)
  })

  it('returns null for corrupt (unparseable) JSON without throwing', () => {
    expect(() => deserialize('{not valid json')).not.toThrow()
    expect(deserialize('{not valid json')).toBeNull()
  })

  it('returns null when changedBlocks is not an array', () => {
    const bad = { ...makeSaveData(), changedBlocks: 'nope' }
    const json = JSON.stringify(bad)
    expect(() => deserialize(json)).not.toThrow()
    expect(deserialize(json)).toBeNull()
  })

  it('returns null when player.yaw is not a number (Challenge fix)', () => {
    const bad = { ...makeSaveData(), player: { ...makeSaveData().player, yaw: 'not a number' } }
    const json = JSON.stringify(bad)
    expect(() => deserialize(json)).not.toThrow()
    expect(deserialize(json)).toBeNull()
  })

  it('returns null when player is present but missing leaf fields (Challenge fix)', () => {
    const bad = { ...makeSaveData(), player: {} }
    const json = JSON.stringify(bad)
    expect(isValidSaveData(bad)).toBe(false)
    expect(deserialize(json)).toBeNull()
  })

  it('returns null for the wrong version', () => {
    const bad = { ...makeSaveData(), version: SAVE_VERSION + 1 }
    expect(isValidSaveData(bad)).toBe(false)
  })

  it('accepts well-formed data via isValidSaveData', () => {
    expect(isValidSaveData(makeSaveData())).toBe(true)
  })
})
