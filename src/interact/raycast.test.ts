import { describe, expect, it } from 'vitest'
import { BlockType } from '../world'
import { raycastBlock, findDoor } from './raycast'

describe('raycastBlock', () => {
  it('hits a solid block a known distance away and reports the adjacent air cell for placement', () => {
    // A single STONE block at (0, 0, 3); ray looks straight down +z from the origin.
    const getBlock = (x: number, y: number, z: number): BlockType =>
      x === 0 && y === 0 && z === 3 ? BlockType.STONE : BlockType.AIR

    const hit = raycastBlock({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, getBlock)

    expect(hit).not.toBeNull()
    expect(hit!.block).toEqual({ x: 0, y: 0, z: 3 })
    expect(hit!.placeAt).toEqual({ x: 0, y: 0, z: 2 })
  })

  it('returns null when nothing is within max reach', () => {
    const getBlock = (): BlockType => BlockType.AIR // an all-air world

    const hit = raycastBlock({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, getBlock)

    expect(hit).toBeNull()
  })

  it('returns null when the only solid block is past maxDistance', () => {
    const getBlock = (x: number, y: number, z: number): BlockType =>
      x === 0 && y === 0 && z === 10 ? BlockType.STONE : BlockType.AIR

    const hit = raycastBlock({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, getBlock, 5)

    expect(hit).toBeNull()
  })

  // VERIFY (Phase 20) adversarial addition — not in INTERACT-1-IMPL's own test file. IMPL only
  // tested a ray that travels straight through a block's cell. This checks the DDA doesn't have an
  // off-by-one that reports a false hit on a block one cell away from the ray's actual path.
  it('reports a clean miss for a block that sits one cell beside the ray path (no false hit)', () => {
    // Block at (0, 1, 3) — one unit above the ray, which travels along z at a fixed y=0.
    const getBlock = (x: number, y: number, z: number): BlockType =>
      x === 0 && y === 1 && z === 3 ? BlockType.STONE : BlockType.AIR

    const hit = raycastBlock({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, getBlock)

    expect(hit).toBeNull()
  })

  // Direct player feedback: "make doors so nobody gets in your house too easily" — an open door is
  // a real stored block (DOOR_OPEN), not AIR, but must not block sight/reach any more than AIR does.
  it('passes straight through an open door to hit the solid block behind it', () => {
    const getBlock = (x: number, y: number, z: number): BlockType => {
      if (x === 0 && y === 0 && z === 2) return BlockType.DOOR_OPEN
      if (x === 0 && y === 0 && z === 5) return BlockType.STONE
      return BlockType.AIR
    }

    const hit = raycastBlock({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, getBlock, 10)

    expect(hit).not.toBeNull()
    expect(hit!.block).toEqual({ x: 0, y: 0, z: 5 })
  })

  it('still stops at a closed door, exactly like any other solid block', () => {
    const getBlock = (x: number, y: number, z: number): BlockType =>
      x === 0 && y === 0 && z === 3 ? BlockType.DOOR : BlockType.AIR

    const hit = raycastBlock({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, getBlock)

    expect(hit).not.toBeNull()
    expect(hit!.block).toEqual({ x: 0, y: 0, z: 3 })
  })
})

describe('findDoor', () => {
  it('finds a closed door and reports its position', () => {
    const getBlock = (x: number, y: number, z: number): BlockType =>
      x === 0 && y === 0 && z === 3 ? BlockType.DOOR : BlockType.AIR

    expect(findDoor({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, getBlock)).toEqual({ x: 0, y: 0, z: 3 })
  })

  it('finds an OPEN door too — unlike raycastBlock, which would see straight through it', () => {
    const getBlock = (x: number, y: number, z: number): BlockType =>
      x === 0 && y === 0 && z === 3 ? BlockType.DOOR_OPEN : BlockType.AIR

    expect(findDoor({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, getBlock)).toEqual({ x: 0, y: 0, z: 3 })
  })

  it('returns null when a genuine wall blocks the way before any door is reached', () => {
    const getBlock = (x: number, y: number, z: number): BlockType => {
      if (x === 0 && y === 0 && z === 2) return BlockType.STONE // wall first
      if (x === 0 && y === 0 && z === 3) return BlockType.DOOR // door is behind it — unreachable
      return BlockType.AIR
    }

    expect(findDoor({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, getBlock)).toBeNull()
  })

  it('returns null when nothing within reach is a door', () => {
    const getBlock = (): BlockType => BlockType.AIR

    expect(findDoor({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, getBlock)).toBeNull()
  })
})
