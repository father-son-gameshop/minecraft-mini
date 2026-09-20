import { BlockType, CHUNK_HEIGHT } from './types'
import type { World } from './world'

// A fixed hand-designed structure stamped onto the terrain at startup — not part of the
// procedural generator itself (world.ts's own tree placement stays separate; this always sits at
// the same spawn-relative spot regardless of seed). Direct player feedback: "build me a new big
// house... it needs to be beautiful," then "replace the walls and roof... with this one super
// strong material" — walls and roof are OBSIDIAN (interact.ts's slow-break material, ~4s per
// block), glass windows, real (closed-by-default) doors sealing the entrance, and torches
// flanking it.

const WIDTH = 9 // x extent (0..WIDTH-1)
const DEPTH = 7 // z extent (0..DEPTH-1)
const WALL_HEIGHT = 6
const DOOR_X0 = 3
const DOOR_X1 = 5 // doorway spans x = DOOR_X0..DOOR_X1 inclusive (3 wide)
const DOOR_HEIGHT = 3
const ROOF_LAYERS = Math.ceil(DEPTH / 2)

/** Finds the topmost solid block in column (x, z) and returns the Y just above it — same
 *  "scan down from CHUNK_HEIGHT-1" pattern main.ts's own player-spawn logic already uses. */
function surfaceY(world: World, x: number, z: number): number {
  let y = CHUNK_HEIGHT - 1
  while (y > 0 && world.getBlock(x, y, z) === BlockType.AIR) y--
  return y
}

/** Levels every column under the house's footprint (including the 1-block foundation overhang) to
 *  a single flat `groundY` so the build doesn't clip into a hill or float over a dip: fills any
 *  gap below with STONE, clears anything poking above with AIR.
 *  ponytail: a flat pad, not real terraforming (no slope blending into the surrounding land) —
 *  fine for a single fixed structure; revisit if more structures are added later. */
function levelFootprint(world: World, originX: number, groundY: number, originZ: number): void {
  for (let x = -1; x <= WIDTH; x++) {
    for (let z = -1; z <= DEPTH; z++) {
      const wx = originX + x
      const wz = originZ + z
      for (let y = groundY; y > groundY - 4; y--) world.setBlock(wx, y, wz, BlockType.STONE)
      for (let y = groundY + 1; y < CHUNK_HEIGHT; y++) {
        if (world.getBlock(wx, y, wz) === BlockType.AIR) break // nothing left to clear above
        world.setBlock(wx, y, wz, BlockType.AIR)
      }
    }
  }
}

/** Stamps the house with `originX`/`originZ` as its southwest (min-x, min-z) corner. Ground height
 *  is sampled at the footprint's center and the whole pad is leveled to it first (levelFootprint).
 *  Every block goes through world.setBlock, so the build is captured in getChangedBlocks() and
 *  persists exactly like a player-placed block — including torches, which the caller must still
 *  run through torch.ts's createLight/relightFromChangedBlocks to actually emit light, the same as
 *  any other TORCH placement. */
export function buildHouse(world: World, originX: number, originZ: number): void {
  const groundY = surfaceY(world, originX + Math.floor(WIDTH / 2), originZ + Math.floor(DEPTH / 2))
  levelFootprint(world, originX, groundY, originZ)
  const baseY = groundY + 1

  // Foundation ring, one block wider than the walls all around.
  for (let x = -1; x <= WIDTH; x++) {
    for (let z = -1; z <= DEPTH; z++) {
      world.setBlock(originX + x, baseY - 1, originZ + z, BlockType.COBBLESTONE)
    }
  }

  // Interior wood floor.
  for (let x = 1; x < WIDTH - 1; x++) {
    for (let z = 1; z < DEPTH - 1; z++) {
      world.setBlock(originX + x, baseY, originZ + z, BlockType.WOOD)
    }
  }

  // Walls: OBSIDIAN throughout (corners and beam rows no longer get a different material — with
  // everything the same super-strong block, there's nothing left to visually distinguish them by;
  // isCorner/isBeamRow below now exist only to keep windows off the corners and off the two beam
  // rows, same layout as before), glass windows on the non-door faces, and a gap on the south
  // (z=0) face for the doorway (filled in below with real DOOR blocks, not left open).
  for (let y = 0; y < WALL_HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      for (let z = 0; z < DEPTH; z++) {
        const onEdge = x === 0 || x === WIDTH - 1 || z === 0 || z === DEPTH - 1
        if (!onEdge) continue

        const isDoorway = z === 0 && y < DOOR_HEIGHT && x >= DOOR_X0 && x <= DOOR_X1
        if (isDoorway) continue

        const isCorner = (x === 0 || x === WIDTH - 1) && (z === 0 || z === DEPTH - 1)
        const isBeamRow = y === 2 || y === WALL_HEIGHT - 1
        const isWindow = !isCorner && !isBeamRow && (y === 3 || y === 4) && (x % 3 === 1 || z % 3 === 1)

        const block: BlockType = isWindow ? BlockType.GLASS : BlockType.OBSIDIAN

        world.setBlock(originX + x, baseY + y, originZ + z, block)
      }
    }
  }

  // Gabled OBSIDIAN roof — ridge along x, stepping inward in z each layer, 1-block eave overhang.
  for (let h = 0; h < ROOF_LAYERS; h++) {
    const zLo = -1 + h
    const zHi = DEPTH - h
    if (zLo > zHi) break
    for (let x = -1; x <= WIDTH; x++) {
      for (let z = zLo; z <= zHi; z++) {
        world.setBlock(originX + x, baseY + WALL_HEIGHT + h, originZ + z, BlockType.OBSIDIAN)
      }
    }
  }

  // Real doors sealing the entrance (closed by default) instead of an open gap — direct player
  // feedback: "make doors so nobody gets in your house too easily." Right-click toggles each one
  // (interact.ts's findDoor).
  for (let x = DOOR_X0; x <= DOOR_X1; x++) {
    for (let y = 0; y < DOOR_HEIGHT; y++) {
      world.setBlock(originX + x, baseY + y, originZ, BlockType.DOOR)
    }
  }

  // Torches flanking the doorway, mounted in the wall either side of it.
  world.setBlock(originX + DOOR_X0 - 1, baseY + 1, originZ, BlockType.TORCH)
  world.setBlock(originX + DOOR_X1 + 1, baseY + 1, originZ, BlockType.TORCH)
}
