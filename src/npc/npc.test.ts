import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  NpcKind,
  PERSON_COUNT,
  ANIMAL_COUNT,
  NPC_JUMP_VELOCITY,
  STUCK_RETARGET_THRESHOLD,
  pickTarget,
  spawnNpcs,
  updateNpcs,
  markNpcHurt,
} from './npc'
import type { GetBlock } from '../player/collision'
import { WORLD_SIZE_X, WORLD_SIZE_Z } from '../world/types'

const SOLID = 1
const AIR = 0
// Flat floor at y=0 so spawned NPCs land immediately instead of falling forever.
const flatFloor: GetBlock = (_x, y, _z) => (y === 0 ? SOLID : AIR)
// WANDER_MARGIN isn't exported from npc.ts — mirrored here, same precedent combat.test.ts's own
// CONTACT_DAMAGE constant already uses. Upper bound tracks WORLD_SIZE_X/Z so this test isn't tied
// to a fixed world size.
const WANDER_MARGIN = 4
const UPPER_X = WORLD_SIZE_X - WANDER_MARGIN
const UPPER_Z = WORLD_SIZE_Z - WANDER_MARGIN

describe('pickTarget', () => {
  it('always draws targets within the wander-margin-clamped range', () => {
    for (let i = 0; i < 10_000; i++) {
      const t = pickTarget()
      expect(t.x).toBeGreaterThanOrEqual(WANDER_MARGIN)
      expect(t.x).toBeLessThan(UPPER_X)
      expect(t.z).toBeGreaterThanOrEqual(WANDER_MARGIN)
      expect(t.z).toBeLessThan(UPPER_Z)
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

    it('stays strictly below the upper bound when Math.random() returns its maximum representable value', () => {
      vi.spyOn(Math, 'random').mockReturnValue(0.9999999999999999) // largest double < 1
      const t = pickTarget()
      expect(t.x).toBeGreaterThanOrEqual(WANDER_MARGIN)
      expect(t.x).toBeLessThan(UPPER_X)
      expect(t.z).toBeGreaterThanOrEqual(WANDER_MARGIN)
      expect(t.z).toBeLessThan(UPPER_Z)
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
    for (let i = 0; i < 30; i++) updateNpcs(dt, flatFloor, undefined, playerPos)

    const after = Math.hypot(hostile.position.x - playerPos.x, hostile.position.z - playerPos.z)
    expect(after).toBeLessThan(before)
  })

  it('a hostile person outside DETECTION_RANGE is unaffected by a distant player position', () => {
    const npcs = spawnNpcs(flatFloor)
    const hostile = npcs.find((n) => n.kind === NpcKind.PERSON && n.hostile)!
    const farPlayerPos = { x: hostile.position.x, y: hostile.position.y, z: hostile.position.z + 40 } // > DETECTION_RANGE
    hostile.target = { x: hostile.position.x, z: hostile.position.z } // parked, not mid-wander
    hostile.retargetTimer = 999 // won't naturally retarget during this short run

    updateNpcs(1 / 60, flatFloor, undefined, farPlayerPos)

    // Not chasing: velocity stays governed by the parked target, never jumps toward the far player.
    expect(hostile.velocity.x).toBe(0)
    expect(hostile.velocity.z).toBe(0)
  })

  // "They can also fight each other" + "not just follow me" — direct player feedback.
  it('a hostile person with no player nearby hunts a non-hostile NPC within DETECTION_RANGE instead of wandering off', () => {
    const npcs = spawnNpcs(flatFloor)
    const hostile = npcs.find((n) => n.kind === NpcKind.PERSON && n.hostile)!
    const prey = npcs.find((n) => !n.hostile)!
    prey.position = { x: hostile.position.x + 3, y: hostile.position.y, z: hostile.position.z } // well inside DETECTION_RANGE (10)
    const before = Math.hypot(hostile.position.x - prey.position.x, hostile.position.z - prey.position.z)

    const dt = 1 / 60
    for (let i = 0; i < 30; i++) updateNpcs(dt, flatFloor) // no playerPos at all — nothing to fall back to but prey

    const after = Math.hypot(hostile.position.x - prey.position.x, hostile.position.z - prey.position.z)
    expect(after).toBeLessThan(before)
  })

  it('a hostile person prefers the player over a farther non-hostile NPC when both are in range', () => {
    const npcs = spawnNpcs(flatFloor)
    const hostile = npcs.find((n) => n.kind === NpcKind.PERSON && n.hostile)!
    const prey = npcs.find((n) => !n.hostile)!
    const playerPos = { x: hostile.position.x + 2, y: hostile.position.y, z: hostile.position.z } // nearer than prey
    prey.position = { x: hostile.position.x + 8, y: hostile.position.y, z: hostile.position.z }

    updateNpcs(1 / 60, flatFloor, undefined, playerPos)

    expect(hostile.target).toEqual({ x: playerPos.x, z: playerPos.z })
  })

  // "Make them respond" — direct player feedback: a hurt NPC runs from what hurt it instead of
  // silently absorbing damage.
  it('markNpcHurt makes an NPC flee directly away from the hurt source for FLEE_DURATION', () => {
    const npcs = spawnNpcs(flatFloor)
    const npc = npcs.find((n) => !n.hostile)!
    npc.target = { x: npc.position.x, z: npc.position.z } // parked, not mid-wander
    npc.retargetTimer = 999
    const sourcePos = { x: npc.position.x - 5, z: npc.position.z } // hurt from the -x side

    markNpcHurt(npc, sourcePos)
    updateNpcs(1 / 60, flatFloor)

    // Fleeing +x, away from the source on the -x side.
    expect(npc.velocity.x).toBeGreaterThan(0)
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

  // "Too dumb, they get stuck in pits" — direct player feedback. These three cover the fix:
  // jump-when-blocked, give-up-and-retarget if jumping alone doesn't clear it, and the "get
  // blocks" mining behavior.
  it('queues a jump impulse (NPC_JUMP_VELOCITY) the moment it is grounded and blocked from moving toward its target', () => {
    const npcs = spawnNpcs(flatFloor)
    const npc = npcs[0]!
    npc.position = { x: 5.9, y: 1, z: 5.5 } // resting on the flat floor, right up against the wall below
    npc.velocity = { x: 0, y: 0, z: 0 }
    npc.target = { x: 20, z: 5.5 } // straight down +x, into the wall
    npc.retargetTimer = 999 // don't let a natural retarget interfere with this single-frame check

    // Flat floor at y=0, plus a 2-block-tall wall at x=6 directly in the npc's path — tall enough
    // that collision.ts's own auto-step (a single-block rise) can't clear it on its own, so this
    // still needs the jump-impulse fallback below, same as before auto-step existed.
    const wallGetBlock: GetBlock = (x, y, _z) => (y === 0 || (x === 6 && (y === 1 || y === 2)) ? SOLID : AIR)

    updateNpcs(1 / 60, wallGetBlock)

    expect(npc.velocity.y).toBe(NPC_JUMP_VELOCITY)
  })

  it('gives up and picks a fresh target after STUCK_RETARGET_THRESHOLD seconds against an unclimbable wall', () => {
    const npcs = spawnNpcs(flatFloor)
    const npc = npcs[0]!
    npc.position = { x: 5.9, y: 1, z: 5.5 }
    npc.velocity = { x: 0, y: 0, z: 0 }
    const originalTarget = { x: 20, z: 5.5 }
    npc.target = originalTarget
    npc.retargetTimer = 999

    // A wall far taller than any single jump can clear — repeated jumping never resolves this.
    const tallWallGetBlock: GetBlock = (x, y, _z) => (y === 0 || (x === 6 && y >= 1 && y <= 10) ? SOLID : AIR)

    const dt = 1 / 60
    const framesForThreeSeconds = Math.ceil(3 / dt)
    for (let i = 0; i < framesForThreeSeconds; i++) updateNpcs(dt, tallWallGetBlock)

    expect(npc.target).not.toEqual(originalTarget) // gave up on the unreachable target
    expect(npc.stuckTimer).toBeLessThan(STUCK_RETARGET_THRESHOLD) // reset once the fallback fired
  })

  it('breaks a nearby solid block when a person idles with a setBlock callback provided ("get blocks")', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0) // idle roll AND mine roll both succeed (0 < both chances)
    const npcs = spawnNpcs(flatFloor) // retargetTimer is also seeded via the same mock -> fires this frame
    const person = npcs.find((n) => n.kind === NpcKind.PERSON)!
    const px = Math.floor(person.position.x)
    const py = Math.floor(person.position.y)
    const pz = Math.floor(person.position.z)

    const brokenBlocks: Array<[number, number, number]> = []
    // Solid only immediately +x of this one person's own feet — isolates the assertion to exactly
    // this NPC's mining attempt, not a coincidental hit from another NPC's own neighbor check.
    const oneSolidNeighborGetBlock: GetBlock = (x, y, z) =>
      y === 0 || (x === px + 1 && y === py && z === pz) ? SOLID : AIR
    const setBlock = (x: number, y: number, z: number) => brokenBlocks.push([x, y, z])

    updateNpcs(1 / 60, oneSolidNeighborGetBlock, setBlock)

    expect(brokenBlocks).toEqual([[px + 1, py, pz]])
    vi.restoreAllMocks()
  })

  it('never mines as an animal, even when idle and mine rolls both succeed', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const npcs = spawnNpcs(flatFloor)
    const animal = npcs.find((n) => n.kind === NpcKind.ANIMAL)!
    const ax = Math.floor(animal.position.x)
    const ay = Math.floor(animal.position.y)
    const az = Math.floor(animal.position.z)

    const setBlock = vi.fn()
    // Solid on all 4 sides of this animal's feet — if animals mined, this would guarantee a hit.
    const allSidesSolidGetBlock: GetBlock = (x, y, z) => {
      if (y === 0) return SOLID
      const isNeighbor = y === ay && ((Math.abs(x - ax) === 1 && z === az) || (Math.abs(z - az) === 1 && x === ax))
      return isNeighbor ? SOLID : AIR
    }

    updateNpcs(1 / 60, allSidesSolidGetBlock, setBlock)

    expect(setBlock).not.toHaveBeenCalled()
    vi.restoreAllMocks()
  })
})
