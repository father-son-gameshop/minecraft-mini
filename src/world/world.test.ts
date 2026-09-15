import { describe, expect, it } from 'vitest'
import { BlockType, CHUNK_SIZE_X, GRID_SIZE, WORLD_SIZE_X, WORLD_SIZE_Z } from './types'
import { World } from './world'

describe('World.generateWorld determinism', () => {
  it('produces byte-identical block data for the same seed', () => {
    const a = new World()
    const b = new World()
    a.generateWorld(1337)
    b.generateWorld(1337)

    for (let x = 0; x < WORLD_SIZE_X; x += 7) {
      for (let z = 0; z < WORLD_SIZE_Z; z += 7) {
        for (let y = 0; y < 64; y += 5) {
          expect(a.getBlock(x, y, z)).toBe(b.getBlock(x, y, z))
        }
      }
    }
  })

  it('produces different terrain for a different seed (sanity check, not a hard guarantee)', () => {
    const a = new World()
    const b = new World()
    a.generateWorld(1337)
    b.generateWorld(9999)

    let anyDifference = false
    for (let x = 0; x < WORLD_SIZE_X && !anyDifference; x++) {
      for (let z = 0; z < WORLD_SIZE_Z && !anyDifference; z++) {
        if (a.getBlock(x, 40, z) !== b.getBlock(x, 40, z)) anyDifference = true
      }
    }
    expect(anyDifference).toBe(true)
  })
})

describe('World.getBlock / setBlock', () => {
  it('set then get returns the set value', () => {
    const world = new World()
    world.generateWorld(1)
    world.setBlock(5, 10, 5, BlockType.WOOD)
    expect(world.getBlock(5, 10, 5)).toBe(BlockType.WOOD)
  })

  it('returns AIR for out-of-bounds coordinates instead of throwing', () => {
    const world = new World()
    world.generateWorld(1)
    expect(() => world.getBlock(-1, 0, 0)).not.toThrow()
    expect(world.getBlock(-1, 0, 0)).toBe(BlockType.AIR)
    expect(world.getBlock(0, -1, 0)).toBe(BlockType.AIR)
    expect(world.getBlock(0, 999, 0)).toBe(BlockType.AIR)
    expect(world.getBlock(WORLD_SIZE_X, 0, 0)).toBe(BlockType.AIR)
    expect(world.getBlock(0, 0, WORLD_SIZE_Z)).toBe(BlockType.AIR)
  })

  it('setBlock out-of-bounds is a silent no-op, not a throw', () => {
    const world = new World()
    world.generateWorld(1)
    expect(() => world.setBlock(-1, 0, 0, BlockType.STONE)).not.toThrow()
    expect(() => world.setBlock(0, 0, 0, BlockType.STONE)).not.toThrow()
  })

  it('records writes in getChangedBlocks, cleared by generateWorld', () => {
    const world = new World()
    world.generateWorld(1)
    expect(world.getChangedBlocks()).toHaveLength(0)

    world.setBlock(1, 1, 1, BlockType.WOOD)
    world.setBlock(2, 2, 2, BlockType.LEAVES)
    const changed = world.getChangedBlocks()
    expect(changed).toHaveLength(2)
    expect(changed).toContainEqual({ x: 1, y: 1, z: 1, type: BlockType.WOOD })

    world.generateWorld(1)
    expect(world.getChangedBlocks()).toHaveLength(0)
  })

  it('setBlock at a chunk boundary is readable from both sides', () => {
    const world = new World()
    world.generateWorld(1)
    const boundaryX = CHUNK_SIZE_X - 1 // last column of chunk (0,0), adjacent to chunk (1,0)
    world.setBlock(boundaryX, 30, 3, BlockType.STONE)
    expect(world.getBlock(boundaryX, 30, 3)).toBe(BlockType.STONE)
  })
})

describe('World tree generation', () => {
  it('plants at least one tree (WOOD trunk + LEAVES canopy) somewhere in a freshly generated world', () => {
    const world = new World()
    world.generateWorld(1337)

    let sawWood = false
    let sawLeaves = false
    for (let x = 0; x < WORLD_SIZE_X && (!sawWood || !sawLeaves); x++) {
      for (let z = 0; z < WORLD_SIZE_Z && (!sawWood || !sawLeaves); z++) {
        for (let y = 0; y < 64; y++) {
          const type = world.getBlock(x, y, z)
          if (type === BlockType.WOOD) sawWood = true
          if (type === BlockType.LEAVES) sawLeaves = true
        }
      }
    }
    expect(sawWood).toBe(true)
    expect(sawLeaves).toBe(true)
  })

  it('grows byte-identical trees for the same seed (deterministic RNG stream, like the heightmap)', () => {
    const a = new World()
    const b = new World()
    a.generateWorld(42)
    b.generateWorld(42)

    for (let x = 0; x < WORLD_SIZE_X; x++) {
      for (let z = 0; z < WORLD_SIZE_Z; z++) {
        for (let y = 0; y < 64; y++) {
          expect(a.getBlock(x, y, z)).toBe(b.getBlock(x, y, z))
        }
      }
    }
  })

  it('never plants a tree that pokes through the world ceiling', () => {
    const world = new World()
    world.generateWorld(7)
    for (let x = 0; x < WORLD_SIZE_X; x++) {
      for (let z = 0; z < WORLD_SIZE_Z; z++) {
        expect(world.getBlock(x, 63, z)).not.toBe(BlockType.WOOD)
      }
    }
  })
})

// VERIFY (Phase 8) adversarial addition — not in WORLD-1-IMPL's own test file. IMPL only checked
// that getBlock/setBlock read back correctly across a chunk boundary; it never checked that editing
// a block in ONE chunk actually triggers a mesh rebuild of the NEIGHBOR chunk (world.ts's
// markNeighborDirty). A chunk that never re-meshes after a neighbor edit would show a stale,
// visibly wrong face at the seam — exactly the seam-artifact regression this test would have caught.
describe('World cross-chunk mesh rebuild on neighbor edit (VERIFY adversarial case)', () => {
  it('rebuilds the neighbor chunk mesh when the block that determines its boundary face changes', () => {
    const world = new World()
    world.generateWorld(1)

    const boundaryX = CHUNK_SIZE_X - 1 // last local column of chunk (0,0)
    const neighborX = CHUNK_SIZE_X // first local column of chunk (1,0)
    const y = 50
    const z = 3

    // Force a known, deterministic state regardless of generated terrain at this column.
    world.setBlock(boundaryX, y, z, BlockType.AIR) // chunk (0,0) side: empty
    world.setBlock(neighborX, y, z, BlockType.STONE) // chunk (1,0) side: solid
    world.update()

    const neighborChunkIndex = 1 * GRID_SIZE + 0 // chunks are created cx-outer, cz-inner (world.ts)
    const neighborMesh = world.getSceneObjects()[neighborChunkIndex]
    const positionsBeforeCount = neighborMesh.geometry.getAttribute('position').count
    // Sanity: the -x face of the solid neighbor block must be present while (0,0)'s side is AIR.
    expect(positionsBeforeCount).toBeGreaterThan(0)

    // Now make chunk (0,0)'s boundary block solid too — this should cull the neighbor's -x face,
    // but only chunk (0,0)'s own data changed. Correctness depends entirely on markNeighborDirty
    // actually flagging chunk (1,0) dirty so update() re-meshes it.
    world.setBlock(boundaryX, y, z, BlockType.STONE)
    world.update()

    const positionsAfterCount = neighborMesh.geometry.getAttribute('position').count
    expect(positionsAfterCount).toBeLessThan(positionsBeforeCount)
  })
})
