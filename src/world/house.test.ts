import { describe, expect, it } from 'vitest'
import { World } from './world'
import { BlockType } from './types'
import { buildHouse } from './house'

// Structural geometry only — three.js scene/light wiring (torch.ts's createLight) is out of scope
// here, same precedent world.test.ts already sets for testing World in isolation.

const ORIGIN_X = 20
const ORIGIN_Z = 20
const WIDTH = 9
const DEPTH = 7
const WALL_HEIGHT = 6

describe('buildHouse', () => {
  it('levels the footprint, then builds a foundation, floor, walls, doorway, roof, and torches', () => {
    const world = new World()
    world.generateWorld(1337) // real (bumpy) terrain — proves levelFootprint actually flattens it

    // Sampled BEFORE buildHouse runs, from the exact same column house.ts's own surfaceY() uses
    // (the footprint center) — sampling any other column, or sampling after the build has already
    // covered the terrain with floor/roof, would read the wrong height.
    const centerX = ORIGIN_X + Math.floor(WIDTH / 2)
    const centerZ = ORIGIN_Z + Math.floor(DEPTH / 2)
    let groundY = 63
    while (groundY > 0 && world.getBlock(centerX, groundY, centerZ) === BlockType.AIR) groundY--
    const baseY = groundY + 1

    buildHouse(world, ORIGIN_X, ORIGIN_Z)

    // Foundation: the whole footprint (plus 1-block overhang) is COBBLESTONE at baseY-1.
    for (let x = -1; x <= WIDTH; x++) {
      for (let z = -1; z <= DEPTH; z++) {
        expect(world.getBlock(ORIGIN_X + x, baseY - 1, ORIGIN_Z + z)).toBe(BlockType.COBBLESTONE)
      }
    }

    // Interior wood floor.
    expect(world.getBlock(ORIGIN_X + 4, baseY, ORIGIN_Z + 3)).toBe(BlockType.WOOD)

    // Walls (including corners) are OBSIDIAN for the full wall height — super-strong material per
    // direct player feedback: "replace the walls and roof... with this one super strong material."
    for (let y = 0; y < WALL_HEIGHT; y++) {
      expect(world.getBlock(ORIGIN_X, baseY + y, ORIGIN_Z)).toBe(BlockType.OBSIDIAN)
      expect(world.getBlock(ORIGIN_X + WIDTH - 1, baseY + y, ORIGIN_Z + DEPTH - 1)).toBe(BlockType.OBSIDIAN)
    }

    // Doorway (x=3..5, y=0..2, z=0) is sealed with real (closed) DOOR blocks, not walled, not open.
    for (let x = 3; x <= 5; x++) {
      for (let y = 0; y < 3; y++) {
        expect(world.getBlock(ORIGIN_X + x, baseY + y, ORIGIN_Z)).toBe(BlockType.DOOR)
      }
    }

    // Torches flank the doorway.
    expect(world.getBlock(ORIGIN_X + 2, baseY + 1, ORIGIN_Z)).toBe(BlockType.TORCH)
    expect(world.getBlock(ORIGIN_X + 6, baseY + 1, ORIGIN_Z)).toBe(BlockType.TORCH)

    // At least one glass window exists somewhere in the walls.
    let sawGlass = false
    for (let y = 0; y < WALL_HEIGHT; y++) {
      for (let x = 0; x < WIDTH; x++) {
        for (let z = 0; z < DEPTH; z++) {
          if (world.getBlock(ORIGIN_X + x, baseY + y, ORIGIN_Z + z) === BlockType.GLASS) sawGlass = true
        }
      }
    }
    expect(sawGlass).toBe(true)

    // The roof has an obsidian ridge line directly above the building's center.
    expect(world.getBlock(ORIGIN_X + 4, baseY + WALL_HEIGHT + 3, ORIGIN_Z + 3)).toBe(BlockType.OBSIDIAN)
  })

  it('clears a tall obstruction inside the footprint before building (levelFootprint)', () => {
    const world = new World()
    world.generateWorld(1337)

    // A column away from buildHouse's own ground-height reference column (the footprint center),
    // so planting this doesn't perturb what groundY buildHouse computes for the whole pad.
    const spikeX = ORIGIN_X + 1
    const spikeZ = ORIGIN_Z + 1
    let naturalTop = 63
    while (naturalTop > 0 && world.getBlock(spikeX, naturalTop, spikeZ) === BlockType.AIR) naturalTop--
    const spikeTop = Math.min(naturalTop + 20, 63)
    for (let y = naturalTop + 1; y <= spikeTop; y++) world.setBlock(spikeX, y, spikeZ, BlockType.STONE)

    buildHouse(world, ORIGIN_X, ORIGIN_Z)

    // WALL_HEIGHT + ROOF_LAYERS = 6 + 4 = 10 blocks above baseY is the highest any explicit
    // structure block could ever land — the spike's top 5 blocks are unambiguously above that.
    for (let y = spikeTop; y > spikeTop - 5; y--) {
      expect(world.getBlock(spikeX, y, spikeZ)).toBe(BlockType.AIR)
    }
  })
})
