import { describe, expect, it } from 'vitest'
import { resolveCollision, type GetBlock } from './collision'
import { BlockType } from '../world'

const HITBOX = { width: 0.6, height: 1.8 }
const SOLID = 1
const AIR = 0

describe('resolveCollision', () => {
  it('stops a falling player on top of a flat floor at y=0 instead of tunneling through it', () => {
    const flatFloor: GetBlock = (_x, y, _z) => (y === 0 ? SOLID : AIR)

    let position = { x: 0, y: 5, z: 0 }
    let velocity = { x: 0, y: 0, z: 0 }
    const dt = 1 / 60
    const GRAVITY = -24

    for (let i = 0; i < 300; i++) {
      velocity.y = Math.max(velocity.y + GRAVITY * dt, -50)
      const result = resolveCollision(position, velocity, dt, HITBOX, flatFloor)
      position = result.position
      velocity = result.velocity
      if (result.onGround) break
    }

    expect(position.y).toBeCloseTo(1, 10) // feet rest on top of the y=0 block
    expect(velocity.y).toBe(0)

    // One more step should keep the player resting on the floor, not falling through.
    velocity.y = Math.max(velocity.y + GRAVITY * dt, -50)
    const settled = resolveCollision(position, velocity, dt, HITBOX, flatFloor)
    expect(settled.onGround).toBe(true)
    expect(settled.position.y).toBeCloseTo(1, 10)
  })

  it('blocks horizontal movement into a wall instead of walking through it', () => {
    // Solid wall occupying the block column at x=5 (all y, z); floor at y=0 keeps the player grounded.
    const wallAndFloor: GetBlock = (x, y, _z) => (x === 5 || y === 0 ? SOLID : AIR)

    let position = { x: 4, y: 1, z: 0 } // standing on the floor, just short of the wall
    let velocity = { x: 4.3, y: 0, z: 0 }
    const dt = 1 / 60

    for (let i = 0; i < 120; i++) {
      const result = resolveCollision(position, velocity, dt, HITBOX, wallAndFloor)
      position = result.position
      velocity = result.velocity
    }

    // Player's hitbox (half-width 0.3) must never overlap the wall block starting at x=5.
    expect(position.x + HITBOX.width / 2).toBeLessThanOrEqual(5)
    expect(velocity.x).toBe(0)
  })

  // Direct player feedback: "make doors so nobody gets in your house too easily" implies the
  // reverse too — YOUR open door has to actually let you through, not just look open.
  it('walks straight through an open door (DOOR_OPEN) instead of being blocked like a solid wall', () => {
    const openDoorAndFloor: GetBlock = (x, y, _z) => (y === 0 ? SOLID : x === 5 ? BlockType.DOOR_OPEN : AIR)

    let position = { x: 4, y: 1, z: 0 }
    let velocity = { x: 4.3, y: 0, z: 0 }
    const dt = 1 / 60

    for (let i = 0; i < 120; i++) {
      const result = resolveCollision(position, velocity, dt, HITBOX, openDoorAndFloor)
      position = result.position
      velocity = result.velocity
    }

    expect(position.x).toBeGreaterThan(5) // walked straight past where the wall test stops dead
    expect(velocity.x).not.toBe(0)
  })

  it('blocks movement into a CLOSED door (DOOR) exactly like any other solid block', () => {
    const closedDoorAndFloor: GetBlock = (x, y, _z) => (y === 0 ? SOLID : x === 5 ? BlockType.DOOR : AIR)

    let position = { x: 4, y: 1, z: 0 }
    let velocity = { x: 4.3, y: 0, z: 0 }
    const dt = 1 / 60

    for (let i = 0; i < 120; i++) {
      const result = resolveCollision(position, velocity, dt, HITBOX, closedDoorAndFloor)
      position = result.position
      velocity = result.velocity
    }

    expect(position.x + HITBOX.width / 2).toBeLessThanOrEqual(5)
    expect(velocity.x).toBe(0)
  })

  // Direct player feedback: "how do I get up to a second layer... make it so I can create
  // something called stairs" — walking into a single-block-tall rise with clear headroom above it
  // (e.g. a STAIRS block) steps you up onto it instead of stopping, no jump needed.
  it('auto-steps up a single-block rise with clear headroom, instead of blocking horizontal movement', () => {
    // A 1-block step at x=5 (only y=1 is solid there — headroom above is clear), floor at y=0.
    const stepAndFloor: GetBlock = (x, y, _z) => (y === 0 || (x === 5 && y === 1) ? SOLID : AIR)

    let position = { x: 4, y: 1, z: 0 } // standing on the floor, just short of the step
    let velocity = { x: 4.3, y: 0, z: 0 }
    const dt = 1 / 60

    for (let i = 0; i < 120; i++) {
      const result = resolveCollision(position, velocity, dt, HITBOX, stepAndFloor)
      position = result.position
      velocity = result.velocity
    }

    // Climbed onto the step (feet at y=2, on top of the y=1 block) and kept moving past x=5.
    expect(position.y).toBeCloseTo(2, 10)
    expect(position.x).toBeGreaterThan(5)
    expect(velocity.x).not.toBe(0)
  })

  it('does NOT auto-step when there is no headroom above the obstruction (a genuine multi-block wall)', () => {
    // Same step at x=5, but now y=2 is ALSO solid there — no room to stand on top.
    const blockedStep: GetBlock = (x, y, _z) => (y === 0 || (x === 5 && (y === 1 || y === 2)) ? SOLID : AIR)

    let position = { x: 4, y: 1, z: 0 }
    let velocity = { x: 4.3, y: 0, z: 0 }
    const dt = 1 / 60

    for (let i = 0; i < 120; i++) {
      const result = resolveCollision(position, velocity, dt, HITBOX, blockedStep)
      position = result.position
      velocity = result.velocity
    }

    expect(position.x + HITBOX.width / 2).toBeLessThanOrEqual(5)
    expect(position.y).toBeCloseTo(1, 10) // never climbed
    expect(velocity.x).toBe(0)
  })

  // VERIFY (Phase 12) adversarial addition — not in PLAYER-1-IMPL's own test file. IMPL only
  // tested single-axis collision (straight fall, straight-line wall). Axis-separated resolvers are
  // a classic source of "diagonal corner clipping": resolving X against the pre-move Z (and vice
  // versa) can, in principle, let a diagonal approach slip past a single floating block's corner
  // without either axis ever registering the overlap. Checked here at realistic per-frame deltas
  // (dt=1/60, WALK_SPEED-scale velocity) across many small steps — the actual in-game scenario.
  it('never lets a diagonal approach interpenetrate a single floating block at its corner', () => {
    const block = { x: 5, y: 10, z: 5 }
    const singleBlock: GetBlock = (x, y, z) => (x === block.x && y === block.y && z === block.z ? SOLID : AIR)

    let position = { x: 3, y: 10, z: 3 }
    const velocity = { x: 4.3, y: 0, z: 4.3 } // 45-degree diagonal approach toward the block's corner
    const dt = 1 / 60
    const halfW = HITBOX.width / 2

    for (let i = 0; i < 120; i++) {
      const result = resolveCollision(position, velocity, dt, HITBOX, singleBlock)
      position = result.position

      const overlapsX = position.x + halfW > block.x && position.x - halfW < block.x + 1
      const overlapsZ = position.z + halfW > block.z && position.z - halfW < block.z + 1
      const overlapsY = position.y < block.y + 1 && position.y + HITBOX.height > block.y
      expect(overlapsX && overlapsZ && overlapsY).toBe(false)
    }
  })
})
