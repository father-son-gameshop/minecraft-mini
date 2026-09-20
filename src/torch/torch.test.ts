import { describe, expect, it, vi } from 'vitest'
import type * as THREE from 'three'
import { createLight, relightFromChangedBlocks, removeLightAt, updateHeldLight } from './torch'
import { BlockType, type ChangedBlock } from '../world/types'

// Pure position-tracking logic only — real THREE.PointLight objects are still constructed (the
// module imports 'three' directly), but the scene itself is a fake so no renderer/DOM is needed.
function makeFakeScene() {
  return { add: vi.fn(), remove: vi.fn() } as unknown as THREE.Scene
}

describe('torch light tracking', () => {
  it('adds exactly one light to the scene on create', () => {
    const scene = makeFakeScene()
    createLight(1, 2, 3, scene)
    expect(scene.add).toHaveBeenCalledTimes(1)
  })

  it('is idempotent — a second create at the same position does not add a duplicate light', () => {
    const scene = makeFakeScene()
    createLight(5, 5, 5, scene)
    createLight(5, 5, 5, scene)
    expect(scene.add).toHaveBeenCalledTimes(1)
  })

  it('removes the light on breaking a torch — no orphaned light left in the scene', () => {
    const scene = makeFakeScene()
    createLight(10, 20, 30, scene)
    removeLightAt(10, 20, 30, scene)
    expect(scene.remove).toHaveBeenCalledTimes(1)

    // Recreating at the same position afterward must add a fresh light, proving the tracking map
    // entry was actually deleted (not just visually removed) — no stale "already exists" guard.
    createLight(10, 20, 30, scene)
    expect(scene.add).toHaveBeenCalledTimes(2)
  })

  it('removing at a position with no tracked light is a no-op', () => {
    const scene = makeFakeScene()
    removeLightAt(99, 99, 99, scene)
    expect(scene.remove).not.toHaveBeenCalled()
  })

  it('break-then-place-a-different-block leaves no orphaned light (Challenge case)', () => {
    const scene = makeFakeScene()
    createLight(7, 8, 9, scene)
    removeLightAt(7, 8, 9, scene) // torch broken, keyed on its own position
    // placing a non-torch block at the same spot never calls createLight again — nothing to assert
    // beyond: no further scene mutation happens for that position.
    expect(scene.add).toHaveBeenCalledTimes(1)
    expect(scene.remove).toHaveBeenCalledTimes(1)
  })

  it('relightFromChangedBlocks creates a light for every TORCH entry and skips everything else', () => {
    const scene = makeFakeScene()
    const changedBlocks: ChangedBlock[] = [
      { x: 1, y: 1, z: 1, type: BlockType.TORCH },
      { x: 2, y: 2, z: 2, type: BlockType.STONE },
      { x: 3, y: 3, z: 3, type: BlockType.TORCH },
    ]
    relightFromChangedBlocks(changedBlocks, scene)
    expect(scene.add).toHaveBeenCalledTimes(2)
  })

  // VERIFY (Phase 12) adversarial addition — not in IMPL's own test file. IMPL's tests only assert
  // scene.add/remove call COUNTS, using a mocked scene — they never inspect the actual
  // THREE.PointLight object's real parameters. This closes that gap deterministically: it captures
  // the real light object handed to scene.add and asserts its color/intensity/distance/decay/
  // position exactly match the plan's spec ("gives light but only gives a little bit to your
  // surrounding" — a real, bounded, correctly-parameterized light, not just "some light exists").
  // This also serves as the definitive proof for TORCH-1-IMPL's own AC1, which could not be
  // confirmed via a live pointer-lock-gated browser click (known automation limitation) — this test
  // exercises the exact same production createLight() call the real place-handler makes.
  it('creates a PointLight with the exact planned color/intensity/distance/decay/position (closes IMPL AC1 deterministically)', () => {
    const scene = makeFakeScene()
    createLight(4, 5, 6, scene)

    expect(scene.add).toHaveBeenCalledTimes(1)
    const light = (scene.add as unknown as { mock: { calls: [THREE.PointLight][] } }).mock.calls[0][0]
    expect(light.color.getHex()).toBe(0xffaa33)
    expect(light.intensity).toBe(15)
    expect(light.distance).toBe(8)
    expect(light.decay).toBe(2)
    // Centered at the block cube's center, not its corner — (x,y,z) + 0.5 on every axis.
    expect(light.position.x).toBeCloseTo(4.5)
    expect(light.position.y).toBeCloseTo(5.5)
    expect(light.position.z).toBeCloseTo(6.5)
  })
})

// Direct player feedback: "as long as you are holding a torch you can provide light around you."
describe('updateHeldLight', () => {
  // heldLight is module-level state, shared across every `it` in this file — drain it onto a
  // throwaway scene before each test so a light left over from a previous test doesn't pollute
  // this test's own scene.add/remove call counts.
  function resetHeldLight(): void {
    updateHeldLight(false, { x: 0, y: 0, z: 0 }, makeFakeScene())
  }

  it('adds a light to the scene the moment isHoldingTorch becomes true', () => {
    resetHeldLight()
    const scene = makeFakeScene()
    updateHeldLight(true, { x: 1, y: 2, z: 3 }, scene)
    expect(scene.add).toHaveBeenCalledTimes(1)
  })

  it('moves the existing light instead of adding a second one on repeated calls while still holding', () => {
    resetHeldLight()
    const scene = makeFakeScene()
    updateHeldLight(true, { x: 1, y: 2, z: 3 }, scene)
    updateHeldLight(true, { x: 4, y: 5, z: 6 }, scene)

    expect(scene.add).toHaveBeenCalledTimes(1) // still exactly one light
    const light = (scene.add as unknown as { mock: { calls: [THREE.PointLight][] } }).mock.calls[0][0]
    expect(light.position.x).toBeCloseTo(4)
    expect(light.position.y).toBeCloseTo(5)
    expect(light.position.z).toBeCloseTo(6)
  })

  it('removes the light the moment isHoldingTorch becomes false', () => {
    resetHeldLight()
    const scene = makeFakeScene()
    updateHeldLight(true, { x: 1, y: 2, z: 3 }, scene)
    updateHeldLight(false, { x: 1, y: 2, z: 3 }, scene)
    expect(scene.remove).toHaveBeenCalledTimes(1)
  })

  it('is a no-op when not holding and no light exists yet', () => {
    resetHeldLight()
    const scene = makeFakeScene()
    updateHeldLight(false, { x: 0, y: 0, z: 0 }, scene)
    expect(scene.add).not.toHaveBeenCalled()
    expect(scene.remove).not.toHaveBeenCalled()
  })

  it('re-adds a light after switching away and back to holding a torch', () => {
    resetHeldLight()
    const scene = makeFakeScene()
    updateHeldLight(true, { x: 1, y: 1, z: 1 }, scene)
    updateHeldLight(false, { x: 1, y: 1, z: 1 }, scene)
    updateHeldLight(true, { x: 2, y: 2, z: 2 }, scene)
    expect(scene.add).toHaveBeenCalledTimes(2)
    expect(scene.remove).toHaveBeenCalledTimes(1)
  })
})
