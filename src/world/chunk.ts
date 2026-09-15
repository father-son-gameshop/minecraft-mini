import * as THREE from 'three'
import { BlockType, CHUNK_SIZE_X, CHUNK_SIZE_Z, CHUNK_HEIGHT } from './types'

/** Flat per-face vertex colors keyed by BlockType (world1-inv_plan.md §3) — no texture atlas. */
const BLOCK_COLORS: Partial<Record<BlockType, THREE.Color>> = {
  [BlockType.DIRT]: new THREE.Color(0x8b5a2b),
  [BlockType.GRASS]: new THREE.Color(0x4caf50),
  [BlockType.STONE]: new THREE.Color(0x888888),
  [BlockType.WOOD]: new THREE.Color(0x6b4423),
  [BlockType.LEAVES]: new THREE.Color(0x2e7d32),
  [BlockType.SAND]: new THREE.Color(0xc2b280),
  [BlockType.COBBLESTONE]: new THREE.Color(0x6e6e6e),
  [BlockType.GLASS]: new THREE.Color(0xb0e0e6),
  [BlockType.TORCH]: new THREE.Color(0xffcc33),
}
const FALLBACK_COLOR = new THREE.Color(0xff00ff)

interface FaceDef {
  dir: readonly [number, number, number]
  normal: readonly [number, number, number]
  corners: readonly (readonly [number, number, number])[]
}

// Each face is defined by its 4 corner offsets (unit cube, block's min corner at local x,y,z),
// wound counter-clockwise when viewed from outside the cube along `normal`.
const FACES: readonly FaceDef[] = [
  { dir: [1, 0, 0], normal: [1, 0, 0], corners: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]] },
  { dir: [-1, 0, 0], normal: [-1, 0, 0], corners: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]] },
  { dir: [0, 1, 0], normal: [0, 1, 0], corners: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]] },
  { dir: [0, -1, 0], normal: [0, -1, 0], corners: [[0, 0, 1], [0, 0, 0], [1, 0, 0], [1, 0, 1]] },
  { dir: [0, 0, 1], normal: [0, 0, 1], corners: [[1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]] },
  { dir: [0, 0, -1], normal: [0, 0, -1], corners: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]] },
]

/** One 16x16x64 chunk: a flat Uint8Array block store plus the THREE.Mesh it meshes into
 *  (world1-inv_plan.md §1/§3). The Mesh object reference is stable for the chunk's lifetime —
 *  update() swaps its geometry in place, it is never replaced. */
export class Chunk {
  readonly cx: number
  readonly cz: number
  readonly blocks: Uint8Array
  dirty = true
  readonly mesh: THREE.Mesh

  constructor(cx: number, cz: number) {
    this.cx = cx
    this.cz = cz
    this.blocks = new Uint8Array(CHUNK_SIZE_X * CHUNK_SIZE_Z * CHUNK_HEIGHT)
    this.mesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshStandardMaterial({ vertexColors: true }),
    )
    this.mesh.position.set(cx * CHUNK_SIZE_X, 0, cz * CHUNK_SIZE_Z)
  }

  private static localIndex(x: number, y: number, z: number): number {
    return x + z * CHUNK_SIZE_X + y * CHUNK_SIZE_X * CHUNK_SIZE_Z
  }

  getLocal(x: number, y: number, z: number): BlockType {
    return this.blocks[Chunk.localIndex(x, y, z)] as BlockType
  }

  setLocal(x: number, y: number, z: number, type: BlockType): void {
    this.blocks[Chunk.localIndex(x, y, z)] = type
    this.dirty = true
  }

  /** Face-culled mesh rebuild (world1-inv_plan.md §3). `getBlockWorld` resolves world-space
   *  coordinates (not just this chunk's own array) so faces are culled correctly across chunk
   *  boundaries too. */
  rebuildGeometry(getBlockWorld: (x: number, y: number, z: number) => BlockType): void {
    const positions: number[] = []
    const normals: number[] = []
    const colors: number[] = []
    const indices: number[] = []
    const originX = this.cx * CHUNK_SIZE_X
    const originZ = this.cz * CHUNK_SIZE_Z

    for (let y = 0; y < CHUNK_HEIGHT; y++) {
      for (let z = 0; z < CHUNK_SIZE_Z; z++) {
        for (let x = 0; x < CHUNK_SIZE_X; x++) {
          const type = this.getLocal(x, y, z)
          if (type === BlockType.AIR) continue
          const color = BLOCK_COLORS[type] ?? FALLBACK_COLOR
          const wx = originX + x
          const wz = originZ + z

          for (const face of FACES) {
            const neighbor = getBlockWorld(wx + face.dir[0], y + face.dir[1], wz + face.dir[2])
            if (neighbor !== BlockType.AIR) continue // skip faces between two solid blocks

            const startIndex = positions.length / 3
            for (const corner of face.corners) {
              positions.push(x + corner[0], y + corner[1], z + corner[2])
              normals.push(face.normal[0], face.normal[1], face.normal[2])
              colors.push(color.r, color.g, color.b)
            }
            indices.push(
              startIndex, startIndex + 1, startIndex + 2,
              startIndex, startIndex + 2, startIndex + 3,
            )
          }
        }
      }
    }

    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
    geometry.setIndex(indices)

    this.mesh.geometry.dispose()
    this.mesh.geometry = geometry
    this.dirty = false
  }
}
