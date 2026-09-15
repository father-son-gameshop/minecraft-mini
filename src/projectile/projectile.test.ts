import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import type { GetBlock } from '../player/collision'
import { spawnNpcs } from '../npc'
import { ARROW_DAMAGE, fireArrow, updateProjectiles } from './projectile'

const AIR = 0
const SOLID = 1

function fakeScene() {
  return { add: vi.fn(), remove: vi.fn() } as unknown as THREE.Scene
}

// Runs updateProjectiles enough frames (at the MAX_DT clamp, 0.033s/frame) to cover `blocks` of
// travel — ARROW_SPEED=20 -> ~0.66 blocks/frame, so a generous frame budget with margin is used.
function runFrames(getBlock: GetBlock, scene: THREE.Scene, blocks: number) {
  const frames = Math.ceil((blocks / 0.66) * 1.5) + 2
  for (let i = 0; i < frames; i++) updateProjectiles(0.033, getBlock, scene)
}

// VERIFY (Phase 32) fix: `projectiles` is module-level state with no public reset, and a prior
// test ("is still in flight...") deliberately leaves one in-flight — with no isolation, that
// survives into whichever test runs next and pollutes its scene.remove() call count. Flush
// anything left over (via a real MAX_TRAVEL_DISTANCE-exceeding run against a throwaway scene,
// same public API every other test already uses) before each test starts.
beforeEach(() => {
  runFrames(() => AIR, fakeScene(), 40)
})

describe('fireArrow / updateProjectiles', () => {
  const allAir: GetBlock = () => AIR

  it('hits an NPC within HIT_RADIUS and calls damageNpc, despawning the arrow', () => {
    const npcs = spawnNpcs((_x, y) => (y === 0 ? SOLID : AIR)) // flat floor so NPCs land
    const npc = npcs[0]
    const npcPos = npc.mesh.position.clone()
    const origin = { x: npcPos.x, y: npcPos.y, z: npcPos.z - 3 }
    const direction = { x: 0, y: 0, z: 1 } // straight at the NPC

    const scene = fakeScene()
    fireArrow(origin, direction, scene)
    expect(scene.add).toHaveBeenCalledTimes(1)

    const before = npc.health
    runFrames(allAir, scene, 3)

    expect(npc.health).toBe(before - ARROW_DAMAGE)
    expect(scene.remove).toHaveBeenCalledTimes(1) // arrow despawned on the hit frame
  })

  it('stops at solid terrain without damaging an NPC positioned beyond the wall', () => {
    // Solid wall filling the whole x=5 plane; NPC is spawned via a flat floor then repositioned
    // behind the wall so nothing here depends on wander behavior.
    const npcs = spawnNpcs((_x, y) => (y === 0 ? SOLID : AIR))
    const npc = npcs[0]
    npc.position = { x: 10, y: 0.8, z: 0.5 }
    npc.mesh.position.set(10, 0.8, 0.5)
    const before = npc.health

    const getBlock: GetBlock = (x) => (x === 5 ? SOLID : AIR)
    const origin = { x: 0.5, y: 0.8, z: 0.5 }
    const direction = { x: 1, y: 0, z: 0 } // straight down the x-axis, through the wall at x=5

    const scene = fakeScene()
    fireArrow(origin, direction, scene)
    runFrames(getBlock, scene, 10)

    expect(npc.health).toBe(before) // NPC behind the wall took no damage
    expect(scene.remove).toHaveBeenCalledTimes(1) // arrow despawned at the wall
  })

  it('travels the full MAX_TRAVEL_DISTANCE and despawns if nothing is hit', () => {
    spawnNpcs(() => AIR) // no floor — NPCs fall away from the arrow's path, keeps this isolated
    const scene = fakeScene()
    fireArrow({ x: 0.5, y: 50, z: 0.5 }, { x: 1, y: 0, z: 0 }, scene)

    runFrames(allAir, scene, 30)

    expect(scene.remove).toHaveBeenCalledTimes(1) // despawned once MAX_TRAVEL_DISTANCE is reached
  })

  it('is still in flight (not yet despawned) after a single frame — well short of MAX_TRAVEL_DISTANCE', () => {
    spawnNpcs(() => AIR)
    const scene = fakeScene()
    fireArrow({ x: 0.5, y: 50, z: 0.5 }, { x: 1, y: 0, z: 0 }, scene)

    updateProjectiles(0.033, allAir, scene)
    expect(scene.remove).not.toHaveBeenCalled()
  })

  // VERIFY (Phase 32) adversarial addition — not in IMPL's own test file. `projectiles` is an
  // array supporting multiple concurrent in-flight arrows (updateProjectiles iterates and splices
  // it), but no test ever fired more than one. This confirms two simultaneously in-flight arrows —
  // one that resolves (hits a wall) while the other is still traveling — are tracked and
  // despawned fully independently: the reverse-iteration splice in updateProjectiles must not skip
  // or misindex the survivor when an earlier array entry is removed mid-loop.
  it('tracks two simultaneously in-flight arrows independently — one resolving does not affect the other', () => {
    spawnNpcs(() => AIR) // no floor, no NPCs in this arrow's path — isolates terrain-only behavior
    const scene = fakeScene()

    // Arrow A: fired straight into a thin wall exactly 1 block away — resolves almost immediately.
    // The wall only occupies x===1, so it never intersects Arrow B's path (fixed x=20.5, traveling
    // straight up) — each arrow's fate is determined purely by its own trajectory.
    const wallGetBlock: GetBlock = (x) => (x === 1 ? SOLID : AIR)
    fireArrow({ x: 0.5, y: 10, z: 0.5 }, { x: 1, y: 0, z: 0 }, scene)
    // Arrow B: fired straight up into open air — nothing in its path, stays alive far longer.
    fireArrow({ x: 20.5, y: 10, z: 20.5 }, { x: 0, y: 1, z: 0 }, scene)

    updateProjectiles(0.033, wallGetBlock, scene) // A hits the wall this frame; B keeps flying
    expect(scene.remove).toHaveBeenCalledTimes(1) // only A despawned so far

    runFrames(wallGetBlock, scene, 30) // let B travel out to MAX_TRAVEL_DISTANCE
    expect(scene.remove).toHaveBeenCalledTimes(2) // both eventually despawned, independently
  })
})
