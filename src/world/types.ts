// Chunk dimensions (world1-inv_plan.md §1): 16x16 footprint, 64 tall.
export const CHUNK_SIZE_X = 16
export const CHUNK_SIZE_Z = 16
export const CHUNK_HEIGHT = 64

// Fixed, non-streaming 4x4 grid of chunks (ponytail: no infinite/streaming world — see plan §1).
export const GRID_SIZE = 4
export const WORLD_SIZE_X = CHUNK_SIZE_X * GRID_SIZE // 64
export const WORLD_SIZE_Z = CHUNK_SIZE_Z * GRID_SIZE // 64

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
} as const

export type BlockType = (typeof BlockType)[keyof typeof BlockType]

export interface ChangedBlock {
  x: number
  y: number
  z: number
  type: BlockType
}
