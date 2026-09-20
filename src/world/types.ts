// Chunk dimensions (world1-inv_plan.md §1): 16x16 footprint, 64 tall.
export const CHUNK_SIZE_X = 16
export const CHUNK_SIZE_Z = 16
export const CHUNK_HEIGHT = 64

// Fixed, non-streaming grid of chunks (ponytail: no infinite/streaming world — see plan §1).
// Bumped 4x4 -> 8x8 per direct player feedback ("so tiny I fall off to the side").
export const GRID_SIZE = 8
export const WORLD_SIZE_X = CHUNK_SIZE_X * GRID_SIZE // 128
export const WORLD_SIZE_Z = CHUNK_SIZE_Z * GRID_SIZE // 128

// A plain TS `enum` is not usable here: the project's tsconfig sets `erasableSyntaxOnly`, which
// rejects enum declarations (they emit runtime code, so they aren't "erasable" syntax). This const
// object + derived union type is the erasable equivalent — same `BlockType.AIR` call-site syntax,
// same underlying numeric values (0-5, fits a Uint8Array byte).
export const BlockType = {
  AIR: 0,
  DIRT: 1,
  GRASS: 2,
  STONE: 3,
  WOOD: 4,
  LEAVES: 5,
  SAND: 6,
  COBBLESTONE: 7,
  GLASS: 8,
  TORCH: 9, // block-kind, placeable — see craft2-inv_plan.md §3
  STAIRS: 10, // block-kind, placeable — climbable via collision.ts's step-up assist; direct player
  // feedback: "make it so I can create something called stairs"
  DOOR: 11, // closed — solid, blocks movement/raycasts; see interact/raycast.ts's findDoor
  DOOR_OPEN: 12, // toggled via right-click on a DOOR/DOOR_OPEN (interact.ts) — a real stored block
  // (not AIR), so it round-trips through save/load and findDoor can always re-locate it to close
  // it again, but isPassable() below treats it as walk/see/shoot-through everywhere collision,
  // raycasting, and rendering care about solidity. Direct player feedback: "make doors so nobody
  // gets in your house too easily."
  OBSIDIAN: 13, // super-hard material — see interact.ts's BREAK_TIME (everything else breaks
  // instantly; this is the one block type that takes real time to mine). Direct player feedback:
  // "make a special type of material that is super strong and takes a long time to break."
} as const

export type BlockType = (typeof BlockType)[keyof typeof BlockType]

/** Whether `type` blocks movement/sight/shots — everything except AIR and an opened door. Single
 *  source of truth for "solid" shared by collision.ts, raycast.ts, projectile.ts, and chunk.ts's
 *  meshing, so a door that's walkable is also see-through and shootable-through, not just
 *  collision-passable. Takes a plain `number`, not the narrower BlockType union — several call
 *  sites (e.g. projectile.ts) only have a generic GetBlock's raw return value in hand, same
 *  decoupling precedent player/collision.ts's own GetBlock type already sets. */
export function isPassable(type: number): boolean {
  return type === BlockType.AIR || type === BlockType.DOOR_OPEN
}

export interface ChangedBlock {
  x: number
  y: number
  z: number
  type: BlockType
}
