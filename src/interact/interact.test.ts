import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as THREE from 'three'
import { BlockType, type World } from '../world'
import type { PlayerController } from '../player'
import type { EquipmentItem } from '../items'
import { BLOCK_MAX_STACK } from '../items'
import { addItem, getSlots, removeFromActiveSlot, setActiveSlot, setSlots, SLOT_COUNT } from '../inventory'
import { spawnNpcs } from '../npc'
import {
  resolveHotbarSelection,
  selectedItem,
  setSelectedItem,
  setupInteraction,
  tickBreakProgress,
  getBreakProgress,
} from './interact'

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
    const cells = Array.from({ length: SLOT_COUNT }, () => makeFakeCell())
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
    // 0, and all other SLOT_COUNT-1 slots full (count=BLOCK_MAX_STACK, an unrelated item) so there
    // is zero empty-slot headroom. This is the ONLY configuration that nets +1 — a lone empty slot
    // instead nets +2 (a fresh stack has up to BLOCK_MAX_STACK units of room, so the 2nd addItem
    // call tops up the slot the 1st call just created). Built via setSlots directly — addItem
    // groups same-type units into one existing stack rather than spreading across slots, so a loop
    // of addItem calls can't construct "SLOT_COUNT-1 separate full slots" on its own.
    setSlots([
      { item: { kind: 'block', blockType: BlockType.STONE }, count: BLOCK_MAX_STACK - 1 },
      ...Array.from({ length: SLOT_COUNT - 1 }, () => ({ item: { kind: 'block' as const, blockType: BlockType.DIRT }, count: BLOCK_MAX_STACK })),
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
    const cells = Array.from({ length: SLOT_COUNT }, () => makeFakeCell())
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
    const cells = Array.from({ length: SLOT_COUNT }, () => makeFakeCell())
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

  function fireRightClick(scene: THREE.Scene, worldGetBlock: () => BlockType = () => BlockType.AIR) {
    const domElement = makeDomElement()
    const cells = Array.from({ length: SLOT_COUNT }, () => makeFakeCell())
    vi.stubGlobal('document', {
      pointerLockElement: domElement,
      querySelectorAll: () => cells,
      createElement: () => ({ style: {}, appendChild: vi.fn() }),
    })

    const setBlock = vi.fn()
    // Bow firing no longer routes through raycastBlock at all (Challenge fix: it used to require a
    // block within MAX_REACH just to fire, which silently broke shooting at open sky/a far NPC) —
    // AIR-everywhere is the default here specifically to prove that.
    const world = { getBlock: worldGetBlock, setBlock } as unknown as World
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

  // Challenge fix, direct player feedback ("how do you use the bow... they're not together" —
  // right-click was silently doing nothing unless aimed at solid terrain within the 5-block
  // block-reach distance, even though the arrow itself is a projectile meant to fly farther).
  it('fires even with no block anywhere within reach — an aimed shot is not a block-targeting action', () => {
    setSelectedItem(bow())
    addItem(arrow())

    const scene = { add: vi.fn() } as unknown as THREE.Scene
    const { setBlock } = fireRightClick(scene, () => BlockType.AIR) // nothing solid anywhere

    expect(countOfArrows()).toBe(0)
    expect(scene.add).toHaveBeenCalledTimes(1)
    expect(setBlock).not.toHaveBeenCalled()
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

// Direct player feedback: "make doors so nobody gets in your house too easily."
describe('setupInteraction — door toggle (right-click)', () => {
  function makeDoorWorld(initial: Map<string, BlockType>) {
    const key = (x: number, y: number, z: number) => `${x},${y},${z}`
    const setBlock = vi.fn((x: number, y: number, z: number, type: BlockType) => {
      initial.set(key(x, y, z), type)
    })
    return {
      getBlock: (x: number, y: number, z: number): BlockType => initial.get(key(x, y, z)) ?? BlockType.AIR,
      setBlock,
    } as unknown as World & { setBlock: typeof setBlock }
  }

  function rightClickAt(world: World, blocks: Map<string, BlockType>) {
    const domElement = makeDomElement()
    vi.stubGlobal('document', { pointerLockElement: domElement })
    const player = {
      getView: () => ({ position: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 0, z: 1 } }),
    } as unknown as PlayerController
    const scene = {} as unknown as THREE.Scene
    setupInteraction(domElement as unknown as HTMLElement, player, world, scene)
    domElement.dispatch('mousedown', { button: 2 })
    return blocks
  }

  it('opens a closed door on right-click', () => {
    const blocks = new Map([['0,0,3', BlockType.DOOR]])
    const world = makeDoorWorld(blocks)
    rightClickAt(world, blocks)
    expect(world.getBlock(0, 0, 3)).toBe(BlockType.DOOR_OPEN)
  })

  it('closes an already-open door on right-click again', () => {
    const blocks = new Map([['0,0,3', BlockType.DOOR_OPEN]])
    const world = makeDoorWorld(blocks)
    rightClickAt(world, blocks)
    expect(world.getBlock(0, 0, 3)).toBe(BlockType.DOOR)
  })

  it('toggling a door does not place the held block or consume it — the door interaction wins', () => {
    const blocks = new Map([['0,0,3', BlockType.DOOR]])
    const world = makeDoorWorld(blocks)
    addItem({ kind: 'block', blockType: BlockType.STONE })
    setSelectedItem({ kind: 'block', blockType: BlockType.STONE })

    rightClickAt(world, blocks)

    expect(world.getBlock(0, 0, 3)).toBe(BlockType.DOOR_OPEN) // toggled
    expect(getSlots()[0]).toEqual({ item: { kind: 'block', blockType: BlockType.STONE }, count: 1 }) // untouched
  })

  it('does nothing door-related when no door is anywhere in reach — falls through to normal placement', () => {
    const blocks = new Map<string, BlockType>() // empty world, no door
    const world = makeDoorWorld(blocks)
    const setBlockSpy = world.setBlock

    rightClickAt(world, blocks)

    // No door found: right-click with a STONE-default selectedItem would place onto whatever the
    // raycast hits — an all-AIR world means raycastBlock finds nothing, so it stays a total no-op.
    expect(setBlockSpy).not.toHaveBeenCalled()
  })
})

// Direct player feedback: "make a special type of material that is super strong and takes a long
// time to break."
describe('setupInteraction + tickBreakProgress — OBSIDIAN slow break', () => {
  // breakProgress/leftMouseDown are module-level state, shared across every `it` in this file — a
  // charge left running (no mouseup, no completion) at the end of one test would otherwise leak
  // into the next. Force a mouseup on a throwaway wiring before each test to drain it.
  beforeEach(() => {
    const throwaway = makeDomElement()
    vi.stubGlobal('document', { pointerLockElement: throwaway })
    const player = {
      getView: () => ({ position: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 0, z: 1 } }),
    } as unknown as PlayerController
    const world = { getBlock: () => BlockType.AIR, setBlock: vi.fn() } as unknown as World
    const scene = {} as unknown as THREE.Scene
    setupInteraction(throwaway as unknown as HTMLElement, player, world, scene)
    throwaway.dispatch('mouseup', { button: 0 })
  })

  function makeUniformWorld(type: BlockType) {
    const setBlock = vi.fn()
    return { getBlock: () => type, setBlock } as unknown as World & { setBlock: typeof setBlock }
  }

  function startCharging(world: World) {
    const domElement = makeDomElement()
    const cells = Array.from({ length: SLOT_COUNT }, () => makeFakeCell())
    vi.stubGlobal('document', {
      pointerLockElement: domElement,
      querySelectorAll: () => cells,
      createElement: () => ({ style: {}, appendChild: vi.fn() }),
    })
    const player = {
      getView: () => ({ position: { x: 0, y: 0, z: 0 }, direction: { x: 0, y: 0, z: 1 } }),
    } as unknown as PlayerController
    const scene = {} as unknown as THREE.Scene
    setupInteraction(domElement as unknown as HTMLElement, player, world, scene)
    domElement.dispatch('mousedown', { button: 0 })
    return { domElement, player }
  }

  it('does not break OBSIDIAN instantly on mousedown — starts a charge instead', () => {
    const world = makeUniformWorld(BlockType.OBSIDIAN)
    startCharging(world)

    expect(world.setBlock).not.toHaveBeenCalled()
    expect(getBreakProgress()).toBe(0)
  })

  it('breaks any other block type instantly, same as before — OBSIDIAN is the only exception', () => {
    const world = makeUniformWorld(BlockType.STONE)
    startCharging(world)

    expect(world.setBlock).toHaveBeenCalledWith(0, 0, 0, BlockType.AIR)
    expect(getBreakProgress()).toBeNull()
  })

  it('does not break OBSIDIAN before OBSIDIAN_BREAK_SECONDS of held+aimed time has accumulated', () => {
    const world = makeUniformWorld(BlockType.OBSIDIAN)
    const { player } = startCharging(world)

    tickBreakProgress(player, world, 3.9)

    expect(world.setBlock).not.toHaveBeenCalled()
    expect(getBreakProgress()).toBeCloseTo(3.9 / 4)
  })

  it('breaks OBSIDIAN the moment accumulated time crosses OBSIDIAN_BREAK_SECONDS', () => {
    const world = makeUniformWorld(BlockType.OBSIDIAN)
    const { player } = startCharging(world)

    tickBreakProgress(player, world, 3.9)
    tickBreakProgress(player, world, 0.2) // crosses the 4s threshold

    expect(world.setBlock).toHaveBeenCalledWith(0, 0, 0, BlockType.AIR)
    expect(getBreakProgress()).toBeNull()
  })

  it('loses all progress when the mouse button is released mid-charge', () => {
    const world = makeUniformWorld(BlockType.OBSIDIAN)
    const { domElement, player } = startCharging(world)

    tickBreakProgress(player, world, 3.9)
    domElement.dispatch('mouseup', { button: 0 })
    expect(getBreakProgress()).toBeNull()

    // Ticking further after release must not resume or complete the (now-abandoned) charge.
    tickBreakProgress(player, world, 1)
    expect(world.setBlock).not.toHaveBeenCalled()
  })

  it('loses all progress when the crosshair moves off the block mid-charge', () => {
    // Two separate OBSIDIAN blocks along different axes, AIR everywhere else, so switching facing
    // direction actually changes which block the raycast hits (a uniform world can't test this —
    // at t=0 every direction samples the same origin cell regardless of where it points).
    const setBlock = vi.fn()
    const world = {
      getBlock: (x: number, y: number, z: number) =>
        (x === 0 && y === 0 && z === 3) || (x === 3 && y === 0 && z === 0) ? BlockType.OBSIDIAN : BlockType.AIR,
      setBlock,
    } as unknown as World
    const domElement = makeDomElement()
    const cells = Array.from({ length: SLOT_COUNT }, () => makeFakeCell())
    vi.stubGlobal('document', {
      pointerLockElement: domElement,
      querySelectorAll: () => cells,
      createElement: () => ({ style: {}, appendChild: vi.fn() }),
    })
    let facing = { x: 0, y: 0, z: 1 } // aimed at the OBSIDIAN block at (0,0,3)
    const player = { getView: () => ({ position: { x: 0, y: 0, z: 0 }, direction: facing }) } as unknown as PlayerController
    const scene = {} as unknown as THREE.Scene
    setupInteraction(domElement as unknown as HTMLElement, player, world, scene)
    domElement.dispatch('mousedown', { button: 0 })

    tickBreakProgress(player, world, 3.9)
    expect(getBreakProgress()).toBeCloseTo(3.9 / 4)

    facing = { x: 1, y: 0, z: 0 } // looked away — now aimed at the OTHER OBSIDIAN block at (3,0,0)
    tickBreakProgress(player, world, 0.05)
    expect(getBreakProgress()).toBeNull() // progress on the FIRST block lost, must restart

    tickBreakProgress(player, world, 10) // even with plenty more time, nothing was ever restarted
    expect(setBlock).not.toHaveBeenCalled()
  })
})
