import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as THREE from 'three'
import { BlockType, type World } from '../world'
import type { PlayerController } from '../player'
import type { EquipmentItem } from '../items'
import { BLOCK_MAX_STACK } from '../items'
import { addItem, getSlots, removeFromActiveSlot, setActiveSlot, setSlots } from '../inventory'
import { spawnNpcs } from '../npc'
import { resolveHotbarSelection, selectedItem, setSelectedItem, setupInteraction } from './interact'

// This project's vitest environment is 'node' (vite.config.ts: "pure-logic tests only ... no
// DOM/jsdom needed") — interact.ts's mousedown handler reads `document.pointerLockElement` and
// (on a state-mutating path) calls into DOM-touching `renderHotbar()`. The no-op rejection path
// this test exercises returns before either, so a minimal duck-typed `domElement` + a stubbed
// `document.pointerLockElement` is enough to drive it without jsdom.
const AIR = 0
const SOLID = 1

type Listener = (e: unknown) => void

function makeDomElement() {
  const listeners = new Map<string, Listener>()
  return {
    addEventListener: (type: string, cb: Listener) => {
      listeners.set(type, cb)
    },
    dispatch: (type: string, e: unknown) => {
      listeners.get(type)?.(e)
    },
  }
}

beforeEach(() => {
  getSlots().forEach((_s, i) => {
    setActiveSlot(i)
    while (removeFromActiveSlot()) {
      /* drain */
    }
  })
  setActiveSlot(0)
  setSelectedItem({ kind: 'block', blockType: BlockType.STONE })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('setupInteraction — place-action rejection for non-block items', () => {
  it('is a true no-op (world unchanged, item not consumed) when the selected item is equipment', () => {
    const domElement = makeDomElement()
    vi.stubGlobal('document', { pointerLockElement: domElement })

    const setBlock = vi.fn()
    const world = { getBlock: () => BlockType.STONE, setBlock } as unknown as World
    const player = {
      getView: () => ({ position: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 0, z: 1 } }),
    } as unknown as PlayerController

    // Rejection path returns before any createLight/removeLightAt call, so a stub is sufficient —
    // no real THREE.Scene needed (Challenge fix for the new required `scene` param).
    const scene = {} as unknown as THREE.Scene

    setupInteraction(domElement as unknown as HTMLElement, player, world, scene)

    const equipmentItem: EquipmentItem = { kind: 'equipment', equipmentType: 'shovel' as never }
    addItem(equipmentItem)
    setSelectedItem(equipmentItem)
    expect(selectedItem).toEqual(equipmentItem)

    domElement.dispatch('mousedown', { button: 2 })

    expect(setBlock).not.toHaveBeenCalled()
    expect(getSlots()[0]).toEqual({ item: equipmentItem, count: 1 }) // never consumed
  })
})

// The break path (unlike the place-rejection path above) runs to completion and calls
// renderHotbar(), which touches document.querySelectorAll/createElement — a minimal duck-typed
// fake DOM element (style/innerHTML/appendChild) is enough to satisfy it without jsdom.
function makeFakeCell() {
  return { style: {}, innerHTML: '', appendChild: vi.fn() }
}

describe('setupInteraction — break-action shovel yield bonus (TOOLS-1)', () => {
  function breakOneBlock() {
    const domElement = makeDomElement()
    const cells = Array.from({ length: 9 }, () => makeFakeCell())
    vi.stubGlobal('document', {
      pointerLockElement: domElement,
      querySelectorAll: () => cells,
      createElement: () => ({ style: {}, appendChild: vi.fn() }),
    })

    const world = { getBlock: () => BlockType.STONE, setBlock: vi.fn() } as unknown as World
    const player = {
      getView: () => ({ position: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 0, z: 1 } }),
    } as unknown as PlayerController
    const scene = {} as unknown as THREE.Scene

    setupInteraction(domElement as unknown as HTMLElement, player, world, scene)
    domElement.dispatch('mousedown', { button: 0 })
  }

  function countOf(blockType: BlockType): number {
    return getSlots().reduce((sum, s) => (s !== null && s.item.kind === 'block' && s.item.blockType === blockType ? sum + s.count : sum), 0)
  }

  it('yields 2x the broken block when the shovel is selected', () => {
    setSelectedItem({ kind: 'equipment', equipmentType: 'shovel' as never })
    breakOneBlock()
    expect(countOf(BlockType.STONE)).toBe(2)
  })

  it('yields the normal 1x when no tool (a block) is selected — regression', () => {
    setSelectedItem({ kind: 'block', blockType: BlockType.DIRT })
    breakOneBlock()
    expect(countOf(BlockType.STONE)).toBe(1)
  })

  it('yields the normal 1x when a non-shovel equipment item is selected — regression', () => {
    setSelectedItem({ kind: 'equipment', equipmentType: 'bow' as never })
    breakOneBlock()
    expect(countOf(BlockType.STONE)).toBe(1)
  })

  it('nets +1 (not +2) on a near-full inventory: existing stack at BLOCK_MAX_STACK-1 + zero empty slots (Config A)', () => {
    // Challenge-corrected config: the broken block's own stack at count=BLOCK_MAX_STACK-1 in slot
    // 0, and all other 8 slots full (count=BLOCK_MAX_STACK, an unrelated item) so there is zero
    // empty-slot headroom. This is the ONLY configuration that nets +1 — a lone empty slot instead
    // nets +2 (a fresh stack has up to BLOCK_MAX_STACK units of room, so the 2nd addItem call tops
    // up the slot the 1st call just created). Built via setSlots directly — addItem groups
    // same-type units into one existing stack rather than spreading across slots, so a loop of
    // addItem calls can't construct "8 separate full slots" on its own.
    setSlots([
      { item: { kind: 'block', blockType: BlockType.STONE }, count: BLOCK_MAX_STACK - 1 },
      ...Array.from({ length: 8 }, () => ({ item: { kind: 'block' as const, blockType: BlockType.DIRT }, count: BLOCK_MAX_STACK })),
    ])
    expect(countOf(BlockType.STONE)).toBe(BLOCK_MAX_STACK - 1)

    setSelectedItem({ kind: 'equipment', equipmentType: 'shovel' as never })
    breakOneBlock()

    expect(countOf(BlockType.STONE)).toBe(BLOCK_MAX_STACK) // +1, not +2 — the 2nd unit is discarded (addItem returns false)
  })

  // VERIFY (Phase 16) adversarial addition — not in IMPL's own test file. IMPL's cases each set
  // selectedItem once, then break once. This checks the bonus tracks LIVE selection across a
  // sequence of breaks (shovel -> no tool -> shovel again), guarding against a stale-cached-item
  // bug where the yield check might read a value captured at handler-setup time instead of the
  // current selectedItem at each individual break.
  it('tracks the currently-selected item independently at each break across a switching sequence', () => {
    setSelectedItem({ kind: 'equipment', equipmentType: 'shovel' as never })
    breakOneBlock() // +2 (shovel)
    expect(countOf(BlockType.STONE)).toBe(2)

    setSelectedItem({ kind: 'block', blockType: BlockType.DIRT })
    breakOneBlock() // +1 (no tool)
    expect(countOf(BlockType.STONE)).toBe(3)

    setSelectedItem({ kind: 'equipment', equipmentType: 'shovel' as never })
    breakOneBlock() // +2 (shovel again)
    expect(countOf(BlockType.STONE)).toBe(5)
  })
})

// §6b-direct Completion review (COMBAT expansion job) found a test-coverage gap: tryMeleeHit
// itself is well-covered in combat.test.ts, but nothing drove the actual `mousedown` wiring line
// in interact.ts's handler (`if (e.button === 0 && tryMeleeHit(view, selectedItem)) return`) —
// the bow-fire path already has this kind of real-event integration test, melee didn't.
describe('setupInteraction — melee hit via left-click (COMBAT-2)', () => {
  function spear(): EquipmentItem {
    return { kind: 'equipment', equipmentType: 'spear' as never }
  }

  it('damages the nearest in-range NPC and short-circuits before block-break', () => {
    const npcs = spawnNpcs((_x, y) => (y === 0 ? SOLID : AIR)) // flat floor so NPCs land
    const npc = npcs[0]
    const npcPos = npc.mesh.position.clone()
    const before = npc.health

    const domElement = makeDomElement()
    const cells = Array.from({ length: 9 }, () => makeFakeCell())
    vi.stubGlobal('document', {
      pointerLockElement: domElement,
      querySelectorAll: () => cells,
      createElement: () => ({ style: {}, appendChild: vi.fn() }),
    })

    const setBlock = vi.fn()
    const world = { getBlock: () => BlockType.STONE, setBlock } as unknown as World
    const player = {
      getView: () => ({
        position: { x: npcPos.x, y: npcPos.y, z: npcPos.z - 1 }, // 1 block away, well within MELEE_RANGE
        direction: { x: 0, y: 0, z: 1 }, // looking straight at the NPC
      }),
    } as unknown as PlayerController
    const scene = {} as unknown as THREE.Scene

    setSelectedItem(spear())
    setupInteraction(domElement as unknown as HTMLElement, player, world, scene)
    domElement.dispatch('mousedown', { button: 0 })

    expect(npc.health).toBeLessThan(before)
    expect(setBlock).not.toHaveBeenCalled() // melee hit returns before the break path ever runs
  })

  it('falls through to block-break when no NPC is in range', () => {
    spawnNpcs(() => AIR) // no floor — NPCs fall far away, out of MELEE_RANGE of the origin below

    const domElement = makeDomElement()
    const cells = Array.from({ length: 9 }, () => makeFakeCell())
    vi.stubGlobal('document', {
      pointerLockElement: domElement,
      querySelectorAll: () => cells,
      createElement: () => ({ style: {}, appendChild: vi.fn() }),
    })

    const setBlock = vi.fn()
    const world = { getBlock: () => BlockType.STONE, setBlock } as unknown as World
    const player = {
      getView: () => ({ position: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 0, z: 1 } }),
    } as unknown as PlayerController
    const scene = {} as unknown as THREE.Scene

    setSelectedItem(spear())
    setupInteraction(domElement as unknown as HTMLElement, player, world, scene)
    domElement.dispatch('mousedown', { button: 0 })

    expect(setBlock).toHaveBeenCalled() // no melee target — falls through to the normal break path
  })
})

describe('setupInteraction — bow firing (COMBAT-3)', () => {
  function bow(): EquipmentItem {
    return { kind: 'equipment', equipmentType: 'bow' as never }
  }
  function arrow(): EquipmentItem {
    return { kind: 'equipment', equipmentType: 'arrow' as never }
  }

  function fireRightClick(scene: THREE.Scene) {
    const domElement = makeDomElement()
    const cells = Array.from({ length: 9 }, () => makeFakeCell())
    vi.stubGlobal('document', {
      pointerLockElement: domElement,
      querySelectorAll: () => cells,
      createElement: () => ({ style: {}, appendChild: vi.fn() }),
    })

    const setBlock = vi.fn()
    // raycastBlock (shared by both mouse buttons, ahead of the bow branch) needs a target within
    // reach — same STONE-everywhere stub the place-rejection test above already uses.
    const world = { getBlock: () => BlockType.STONE, setBlock } as unknown as World
    const player = {
      getView: () => ({ position: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 0, z: 1 } }),
    } as unknown as PlayerController

    setupInteraction(domElement as unknown as HTMLElement, player, world, scene)
    domElement.dispatch('mousedown', { button: 2 })
    return { setBlock }
  }

  it('consumes exactly 1 arrow and spawns a projectile when the bow is selected with ammo held', () => {
    setSelectedItem(bow())
    addItem(arrow())
    addItem(arrow())
    expect(countOfArrows()).toBe(2)

    const scene = { add: vi.fn() } as unknown as THREE.Scene
    const { setBlock } = fireRightClick(scene)

    expect(countOfArrows()).toBe(1) // exactly 1 consumed
    expect(scene.add).toHaveBeenCalledTimes(1) // projectile mesh spawned
    expect(setBlock).not.toHaveBeenCalled() // never falls through to block placement
  })

  it('is a no-op with 0 arrows held — arrow count unchanged, no projectile spawned', () => {
    setSelectedItem(bow())
    expect(countOfArrows()).toBe(0)

    const scene = { add: vi.fn() } as unknown as THREE.Scene
    const { setBlock } = fireRightClick(scene)

    expect(countOfArrows()).toBe(0)
    expect(scene.add).not.toHaveBeenCalled()
    expect(setBlock).not.toHaveBeenCalled()
  })

  function countOfArrows(): number {
    return getSlots().reduce(
      (sum, s) => (s !== null && s.item.kind === 'equipment' && s.item.equipmentType === ('arrow' as never) ? sum + s.count : sum),
      0,
    )
  }
})

// §6b-direct Completion review (COMBAT expansion job) found: main.ts's hotbar-select callback
// only called setSelectedItem when the newly-active slot was non-empty, so switching to an empty
// slot left `selectedItem` stuck on whatever equipment was selected before — the shovel-yield,
// bow-fire, and melee checks in the mousedown handler above all read `selectedItem` directly, so
// a phantom shovel/bow/spear stayed "active" with nothing shown selected in the hotbar. Fixed by
// having main.ts route every hotbar-select event through this pure resolver instead of a bare
// `item !== null` guard.
describe('resolveHotbarSelection — empty-slot selection must not leave a stale equipment item active', () => {
  it('passes a non-null item through unchanged', () => {
    const shovel: EquipmentItem = { kind: 'equipment', equipmentType: 'shovel' as never }
    expect(resolveHotbarSelection(shovel)).toEqual(shovel)
  })

  it('resolves an empty slot (null) to the inert block default, never leaving equipment selected', () => {
    const resolved = resolveHotbarSelection(null)
    expect(resolved).toEqual({ kind: 'block', blockType: BlockType.STONE })
  })
})
