import { afterEach, describe, expect, it, vi } from 'vitest'
import { NpcKind, PERSON_COUNT, ANIMAL_COUNT, pickTarget, spawnNpcs, updateNpcs } from './npc'
import type { GetBlock } from '../player/collision'
import { WORLD_SIZE_X, WORLD_SIZE_Z } from '../world/types'

const SOLID = 1
const AIR = 0
// Flat floor at y=0 so spawned NPCs land immediately instead of falling forever.
const flatFloor: GetBlock = (_x, y, _z) => (y === 0 ? SOLID : AIR)

describe('pickTarget', () => {
  it('always draws targets within the wander-margin-clamped [4, 60) x [4, 60) range', () => {
    for (let i = 0; i < 10_000; i++) {
      const t = pickTarget()
      expect(t.x).toBeGreaterThanOrEqual(4)
      expect(t.x).toBeLessThan(60)
      expect(t.z).toBeGreaterThanOrEqual(4)
      expect(t.z).toBeLessThan(60)
    }
  })

  // VERIFY (Phase 20) adversarial addition — not in IMPL's own test file. IMPL's 10,000-sample test
  // is statistical (likely to hit near-boundary values, not guaranteed to hit the exact extremes).
  // This deterministically forces Math.random() to its two boundary values (0 and just-under-1) to
  // prove the [4, 60) clamp holds by construction, not by chance sampling.
  describe('at the exact Math.random() boundary values', () => {
    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('returns exactly the lower margin (4) when Math.random() returns 0', () => {
      vi.spyOn(Math, 'random').mockReturnValue(0)
      const t = pickTarget()
      expect(t.x).toBe(4)
      expect(t.z).toBe(4)
    })

    it('stays strictly below 60 when Math.random() returns its maximum representable value', () => {
      vi.spyOn(Math, 'random').mockReturnValue(0.9999999999999999) // largest double < 1
      const t = pickTarget()
      expect(t.x).toBeGreaterThanOrEqual(4)
      expect(t.x).toBeLessThan(60)
      expect(t.z).toBeGreaterThanOrEqual(4)
      expect(t.z).toBeLessThan(60)
    })
  })
})

describe('updateNpcs', () => {
  it('never lets an NPC leave world bounds even with a single huge dt (Challenge MAX_DT clamp)', () => {
    const npcs = spawnNpcs(flatFloor)
    expect(npcs.length).toBeGreaterThan(0)

    // A tab-backgrounded/GC-pause style huge delta — without the internal MAX_DT clamp this would
    // let velocity * dt exceed a block width (and even the whole world) in a single step.
    updateNpcs(10, flatFloor)

    for (const npc of npcs) {
      expect(npc.position.x).toBeGreaterThanOrEqual(0)
      expect(npc.position.x).toBeLessThan(WORLD_SIZE_X)
      expect(npc.position.z).toBeGreaterThanOrEqual(0)
      expect(npc.position.z).toBeLessThan(WORLD_SIZE_Z)
    }
  })

  it('never lets an NPC leave world bounds across many normal-sized frames', () => {
    const npcs = spawnNpcs(flatFloor)
    const dt = 1 / 60
    for (let i = 0; i < 600; i++) {
      updateNpcs(dt, flatFloor)
    }
    for (const npc of npcs) {
      expect(npc.position.x).toBeGreaterThanOrEqual(0)
      expect(npc.position.x).toBeLessThan(WORLD_SIZE_X)
      expect(npc.position.z).toBeGreaterThanOrEqual(0)
      expect(npc.position.z).toBeLessThan(WORLD_SIZE_Z)
    }
  })

  it('a hostile person within DETECTION_RANGE closes the distance to the player instead of wandering off', () => {
    const npcs = spawnNpcs(flatFloor)
    const hostile = npcs.find((n) => n.kind === NpcKind.PERSON && n.hostile)!
    // Player planted 3 blocks away on the x-axis — well inside DETECTION_RANGE (10).
    const playerPos = { x: hostile.position.x + 3, y: hostile.position.y, z: hostile.position.z }
    const before = Math.hypot(hostile.position.x - playerPos.x, hostile.position.z - playerPos.z)

    const dt = 1 / 60
    for (let i = 0; i < 30; i++) updateNpcs(dt, flatFloor, playerPos)

    const after = Math.hypot(hostile.position.x - playerPos.x, hostile.position.z - playerPos.z)
    expect(after).toBeLessThan(before)
  })

  it('a hostile person outside DETECTION_RANGE is unaffected by a distant player position', () => {
    const npcs = spawnNpcs(flatFloor)
    const hostile = npcs.find((n) => n.kind === NpcKind.PERSON && n.hostile)!
    const farPlayerPos = { x: hostile.position.x, y: hostile.position.y, z: hostile.position.z + 40 } // > DETECTION_RANGE
    hostile.target = { x: hostile.position.x, z: hostile.position.z } // parked, not mid-wander
    hostile.retargetTimer = 999 // won't naturally retarget during this short run

    updateNpcs(1 / 60, flatFloor, farPlayerPos)

    // Not chasing: velocity stays governed by the parked target, never jumps toward the far player.
    expect(hostile.velocity.x).toBe(0)
    expect(hostile.velocity.z).toBe(0)
  })

  it('idles in place (zero xz velocity) on a retarget that rolls below IDLE_CHANCE', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0) // always below IDLE_CHANCE — every retarget idles
    const npcs = spawnNpcs(flatFloor) // retargetTimer is also seeded via Math.random() -> 0
    const npc = npcs[0]!

    updateNpcs(1 / 60, flatFloor) // no playerPos — pure wander/idle path

    expect(npc.velocity.x).toBe(0)
    expect(npc.velocity.z).toBe(0)
    vi.restoreAllMocks()
  })

  it('spawns PERSON_COUNT people (half hostile) and ANIMAL_COUNT animals, with animals never hostile', () => {
    const npcs = spawnNpcs(flatFloor)
    const people = npcs.filter((n) => n.kind === NpcKind.PERSON)
    const animals = npcs.filter((n) => n.kind === NpcKind.ANIMAL)

    expect(people).toHaveLength(PERSON_COUNT)
    expect(animals).toHaveLength(ANIMAL_COUNT)
    expect(animals.every((a) => !a.hostile)).toBe(true)
    expect(people.filter((p) => p.hostile)).toHaveLength(PERSON_COUNT / 2)
  })
})
