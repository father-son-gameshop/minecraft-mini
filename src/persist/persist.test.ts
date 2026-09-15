import { afterEach, describe, expect, it, vi } from 'vitest'
import { BlockType, type World } from '../world'
import type { EquipmentItem } from '../items'
import type { PlayerController } from '../player'
import { deserialize, initPersistence, isValidSaveData, serialize, SAVE_KEY, SAVE_VERSION, type SaveData } from './persist'

function makeSaveData(): SaveData {
  return {
    version: SAVE_VERSION,
    seed: 1337,
    changedBlocks: [
      { x: 1, y: 2, z: 3, type: BlockType.STONE },
      { x: 4, y: 5, z: 6, type: BlockType.AIR },
    ],
    inventory: {
      slots: [
        { item: { kind: 'block', blockType: BlockType.DIRT }, count: 12 },
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
      ],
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

describe('persist — ITEMS-1 generalized-slot validation', () => {
  // EQUIPMENT_DEFS is genuinely empty until CRAFT-2 populates it (plan §5) — isValidItem validates
  // structural shape only, not registry membership, so a not-yet-registered equipmentType is still
  // a valid slot shape. Cast is needed since EquipmentType === never until CRAFT-2 adds real values.
  const equipmentItem: EquipmentItem = { kind: 'equipment', equipmentType: 'shovel' as never }

  it('round-trips an equipment-shaped slot through serialize/deserialize/isValidSaveData correctly', () => {
    const data = makeSaveData()
    data.inventory.slots[1] = { item: equipmentItem, count: 1 }

    expect(isValidSaveData(data)).toBe(true)
    const restored = deserialize(serialize(data))
    expect(restored).toEqual(data)
  })

  it('rejects a malformed equipment-shaped slot (missing equipmentType)', () => {
    const bad = makeSaveData() as unknown as { inventory: { slots: unknown[] } }
    bad.inventory.slots[1] = { item: { kind: 'equipment' }, count: 1 }

    expect(isValidSaveData(bad)).toBe(false)
    expect(deserialize(JSON.stringify(bad))).toBeNull()
  })

  it('rejects a malformed equipment-shaped slot (non-string equipmentType)', () => {
    const bad = makeSaveData() as unknown as { inventory: { slots: unknown[] } }
    bad.inventory.slots[1] = { item: { kind: 'equipment', equipmentType: 42 }, count: 1 }

    expect(isValidSaveData(bad)).toBe(false)
  })

  it('rejects a slot with a non-number count', () => {
    const bad = makeSaveData() as unknown as { inventory: { slots: unknown[] } }
    bad.inventory.slots[1] = { item: equipmentItem, count: 'lots' }

    expect(isValidSaveData(bad)).toBe(false)
  })

  // VERIFY (Phase 4) adversarial addition — not in IMPL's own test file. IMPL's cases all target
  // a malformed field *within* a chosen kind ('block' or 'equipment'). This targets the discriminant
  // itself: isValidItem's `kind` check is a strict whitelist (block/equipment then `return false`),
  // not a looser "anything not 'block' is equipment"-style check — a bogus third kind value must be
  // rejected outright, not misread as one of the two known variants.
  it('rejects a slot whose item has a kind value that is neither "block" nor "equipment"', () => {
    const bad = makeSaveData() as unknown as { inventory: { slots: unknown[] } }
    bad.inventory.slots[1] = { item: { kind: 'weapon', blockType: BlockType.STONE }, count: 1 }

    expect(isValidSaveData(bad)).toBe(false)
    expect(deserialize(JSON.stringify(bad))).toBeNull()
  })
})

// Found during manual playtest: clicking "Reset World" visibly did nothing — the game reloaded
// with the exact same save intact. Root cause: initPersistence() wires `save` to 'beforeunload' at
// startup for the normal "don't lose progress on tab close" case, but reset()'s own
// window.location.reload() call ALSO fires 'beforeunload' — re-persisting the just-removed save a
// moment before the reload actually happens. reset() must detach that listener first.
describe('initPersistence — reset()', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function fakeWorld(): World {
    return { getChangedBlocks: () => [] } as unknown as World
  }
  function fakePlayer(): PlayerController {
    return { getState: () => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0 }) } as unknown as PlayerController
  }

  it('detaches its own beforeunload save listener before reloading, so a real reload cannot resurrect the removed save', () => {
    const listeners = new Map<string, () => void>()
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      setItem: (k: string, v: string) => store.set(k, v),
      getItem: (k: string) => store.get(k) ?? null,
      removeItem: (k: string) => store.delete(k),
    })
    const reload = vi.fn()
    vi.stubGlobal('window', {
      addEventListener: (type: string, cb: () => void) => listeners.set(type, cb),
      removeEventListener: (type: string) => listeners.delete(type),
      location: { reload },
    })
    vi.stubGlobal('setInterval', vi.fn()) // don't let the real 5s autosave interval fire in-test

    const { reset } = initPersistence(fakeWorld(), fakePlayer())
    store.set(SAVE_KEY, 'stale-save') // simulate a save already present before reset

    reset()

    expect(store.has(SAVE_KEY)).toBe(false)
    expect(reload).toHaveBeenCalledOnce()

    // Simulate what a real reload() triggers in a browser — the beforeunload event firing. Before
    // the fix, this would call the still-attached save() and resurrect the just-removed key.
    listeners.get('beforeunload')?.()
    expect(store.has(SAVE_KEY)).toBe(false)
  })
})
