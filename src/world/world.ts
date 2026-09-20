import * as THREE from 'three'
import {
  BlockType,
  type ChangedBlock,
  CHUNK_SIZE_X,
  CHUNK_SIZE_Z,
  CHUNK_HEIGHT,
  GRID_SIZE,
  WORLD_SIZE_X,
  WORLD_SIZE_Z,
} from './types'
import { Chunk } from './chunk'
import { createSeededNoise2D, createSeededRandom } from './noise'

// Heightmap noise parameters (world1-inv_plan.md §2) — fixed, not user-tunable for this MVP.
const BASE_HEIGHT = 32
const AMPLITUDE = 12
const FREQ_1 = 0.05
const FREQ_2 = 0.1
const OCTAVE_2_WEIGHT = 0.5
const DIRT_DEPTH = 4

// Tree placement: a coarse deterministic grid (not every column, so trees don't crowd out the
// whole map) with a per-cell chance roll from its own seeded stream — kept separate from the
// heightmap noise so tuning tree density never perturbs terrain shape.
const TREE_GRID_STRIDE = 6
const TREE_CHANCE = 0.5
const TREE_TRUNK_HEIGHT = 4

function chunkKey(cx: number, cz: number): string {
  return `${cx},${cz}`
}

function blockKey(x: number, y: number, z: number): string {
  return `${x},${y},${z}`
}

interface ChunkCoord {
  cx: number
  cz: number
  lx: number
  lz: number
}

/** Fixed 4x4 grid of 16x16x64 chunks (world1-inv_plan.md). Nothing is allocated until
 *  generateWorld() runs. */
export class World {
  private readonly chunks = new Map<string, Chunk>()
  private readonly changedBlocks = new Map<string, ChangedBlock>()

  /** Deterministically (re)generates the whole fixed-size world from a numeric seed via a seeded
   *  simplex-noise heightmap. Replaces all existing chunk data and clears the changed-blocks diff,
   *  then marks every chunk dirty so the next update() rebuilds all chunk meshes. */
  generateWorld(seed: number): void {
    this.chunks.clear()
    this.changedBlocks.clear()

    for (let cx = 0; cx < GRID_SIZE; cx++) {
      for (let cz = 0; cz < GRID_SIZE; cz++) {
        this.chunks.set(chunkKey(cx, cz), new Chunk(cx, cz))
      }
    }

    const noise2D = createSeededNoise2D(seed)

    for (let wx = 0; wx < WORLD_SIZE_X; wx++) {
      for (let wz = 0; wz < WORLD_SIZE_Z; wz++) {
        const height = this.columnHeight(noise2D, wx, wz)
        const cx = Math.floor(wx / CHUNK_SIZE_X)
        const cz = Math.floor(wz / CHUNK_SIZE_Z)
        const chunk = this.chunks.get(chunkKey(cx, cz))
        if (!chunk) continue
        const lx = wx - cx * CHUNK_SIZE_X
        const lz = wz - cz * CHUNK_SIZE_Z

        for (let y = 0; y <= height; y++) {
          let type: BlockType
          if (y === height) type = BlockType.GRASS
          else if (y >= height - DIRT_DEPTH) type = BlockType.DIRT
          else type = BlockType.STONE
          chunk.setLocal(lx, y, lz, type)
        }
        // y > height stays AIR — Uint8Array is zero-filled by default (types.ts: AIR = 0).
      }
    }

    this.generateTrees(seed, noise2D)

    for (const chunk of this.chunks.values()) chunk.dirty = true
  }

  /** Plants trees on a coarse grid, each cell independently rolled through its own seeded RNG
   *  stream (distinct from the heightmap noise) so the same world seed always grows the same
   *  trees. Writes straight to chunk data (setGenBlock), not the public setBlock — trees are part
   *  of the generated baseline, not a player edit, so they must not show up in getChangedBlocks(). */
  private generateTrees(seed: number, noise2D: (x: number, y: number) => number): void {
    const treeRandom = createSeededRandom(seed + 1)
    for (let wx = TREE_GRID_STRIDE; wx < WORLD_SIZE_X; wx += TREE_GRID_STRIDE) {
      for (let wz = TREE_GRID_STRIDE; wz < WORLD_SIZE_Z; wz += TREE_GRID_STRIDE) {
        const plant = treeRandom() < TREE_CHANCE // always draw, even on skip, so the RNG stream
        // (and therefore every later cell's roll) stays identical across regenerations.
        if (!plant) continue
        const groundY = this.columnHeight(noise2D, wx, wz)
        if (groundY + TREE_TRUNK_HEIGHT + 2 >= CHUNK_HEIGHT) continue // don't punch the world ceiling
        this.growTree(wx, groundY, wz)
      }
    }
  }

  private growTree(x: number, groundY: number, z: number): void {
    const trunkTop = groundY + TREE_TRUNK_HEIGHT
    for (let y = groundY + 1; y <= trunkTop; y++) this.setGenBlock(x, y, z, BlockType.WOOD)
    for (let ly = trunkTop - 1; ly <= trunkTop + 1; ly++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          if (ly === trunkTop + 1 && (dx !== 0 || dz !== 0)) continue // narrow single-block cap
          if (this.getGenBlock(x + dx, ly, z + dz) === BlockType.AIR) {
            this.setGenBlock(x + dx, ly, z + dz, BlockType.LEAVES)
          }
        }
      }
    }
  }

  /** Generation-time-only block accessors: same chunk-resolution as getBlock/setBlock, but skip
   *  changedBlocks/dirty bookkeeping since generateWorld() marks every chunk dirty at the end and
   *  trees are baseline terrain, not a diffable player edit. */
  private setGenBlock(x: number, y: number, z: number, type: BlockType): void {
    if (y < 0 || y >= CHUNK_HEIGHT) return
    const coord = this.worldToChunk(x, z)
    if (!coord) return
    const chunk = this.chunks.get(chunkKey(coord.cx, coord.cz))
    if (!chunk) return
    chunk.setLocal(coord.lx, y, coord.lz, type)
  }

  private getGenBlock(x: number, y: number, z: number): BlockType {
    if (y < 0 || y >= CHUNK_HEIGHT) return BlockType.AIR
    const coord = this.worldToChunk(x, z)
    if (!coord) return BlockType.AIR
    const chunk = this.chunks.get(chunkKey(coord.cx, coord.cz))
    if (!chunk) return BlockType.AIR
    return chunk.getLocal(coord.lx, y, coord.lz)
  }

  private columnHeight(noise2D: (x: number, y: number) => number, x: number, z: number): number {
    const n1 = noise2D(x * FREQ_1, z * FREQ_1)
    const n2 = noise2D(x * FREQ_2, z * FREQ_2) * OCTAVE_2_WEIGHT
    const combined = (n1 + n2) / (1 + OCTAVE_2_WEIGHT)
    const raw = Math.floor(BASE_HEIGHT + combined * AMPLITUDE)
    return Math.min(Math.max(raw, 1), CHUNK_HEIGHT - 1)
  }

  /** Internal only — none of PLAYER-1/INTERACT-1/PERSIST-1 need chunk coordinates directly, they
   *  operate in world block coordinates via getBlock/setBlock (world1-inv_plan.md §4). Returns
   *  null for any (x,z) outside the fixed world footprint. */
  private worldToChunk(x: number, z: number): ChunkCoord | null {
    if (x < 0 || z < 0 || x >= WORLD_SIZE_X || z >= WORLD_SIZE_Z) return null
    const cx = Math.floor(x / CHUNK_SIZE_X)
    const cz = Math.floor(z / CHUNK_SIZE_Z)
    return { cx, cz, lx: x - cx * CHUNK_SIZE_X, lz: z - cz * CHUNK_SIZE_Z }
  }

  /** O(1). Returns BlockType.AIR for any out-of-world-bounds coordinate — the safe default for
   *  raycasts/collision checks that probe past the world edge. */
  getBlock(x: number, y: number, z: number): BlockType {
    if (y < 0 || y >= CHUNK_HEIGHT) return BlockType.AIR
    const coord = this.worldToChunk(x, z)
    if (!coord) return BlockType.AIR
    const chunk = this.chunks.get(chunkKey(coord.cx, coord.cz))
    if (!chunk) return BlockType.AIR
    return chunk.getLocal(coord.lx, y, coord.lz)
  }

  /** O(1). Writes `type` at (x,y,z), records the write in the changed-blocks diff, and marks the
   *  target chunk (plus, on a chunk-boundary write, the affected neighbor chunk) dirty for the
   *  next update(). No-op if (x,y,z) is out of world bounds. */
  setBlock(x: number, y: number, z: number, type: BlockType): void {
    if (y < 0 || y >= CHUNK_HEIGHT) return
    const coord = this.worldToChunk(x, z)
    if (!coord) return
    const chunk = this.chunks.get(chunkKey(coord.cx, coord.cz))
    if (!chunk) return

    chunk.setLocal(coord.lx, y, coord.lz, type)
    this.changedBlocks.set(blockKey(x, y, z), { x, y, z, type })

    if (coord.lx === 0) this.markNeighborDirty(coord.cx - 1, coord.cz)
    if (coord.lx === CHUNK_SIZE_X - 1) this.markNeighborDirty(coord.cx + 1, coord.cz)
    if (coord.lz === 0) this.markNeighborDirty(coord.cx, coord.cz - 1)
    if (coord.lz === CHUNK_SIZE_Z - 1) this.markNeighborDirty(coord.cx, coord.cz + 1)
  }

  private markNeighborDirty(cx: number, cz: number): void {
    const neighbor = this.chunks.get(chunkKey(cx, cz))
    if (neighbor) neighbor.dirty = true
  }

  /** Every block written via setBlock() since the last generateWorld() call — a conservative
   *  superset of "differs from generated terrain" (see world1-inv_plan.md Challenge section),
   *  which is harmless for PERSIST-1's save/replay use case. */
  getChangedBlocks(): ChangedBlock[] {
    return Array.from(this.changedBlocks.values())
  }

  /** Rebuilds BufferGeometry only for chunks flagged dirty since the last call, then clears their
   *  dirty flags. Cheap no-op if nothing is dirty. */
  update(): void {
    for (const chunk of this.chunks.values()) {
      if (chunk.dirty) {
        chunk.rebuildGeometry((x, y, z) => this.getBlock(x, y, z))
      }
    }
  }

  /** Every chunk's opaque mesh, followed by every chunk's glass mesh — call once at startup and
   *  add each to the scene. Opaque meshes keep their original per-chunk order and come first (not
   *  interleaved with glass meshes), so index N still means "chunk N's opaque mesh", same as
   *  before glass got a mesh of its own — existing index-based lookups (e.g. world.test.ts's
   *  neighbor-chunk-mesh check) don't need to know glass meshes exist at all. The Mesh references
   *  are stable for the World's lifetime. */
  getSceneObjects(): THREE.Mesh[] {
    const chunks = Array.from(this.chunks.values())
    return [...chunks.map((c) => c.mesh), ...chunks.map((c) => c.glassMesh)]
  }
}
