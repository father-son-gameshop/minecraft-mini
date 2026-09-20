import * as THREE from 'three'
import { BlockType, CHUNK_SIZE_X, CHUNK_SIZE_Z, CHUNK_HEIGHT, isPassable } from './types'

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
  [BlockType.STAIRS]: new THREE.Color(0x9c7a4a),
  [BlockType.DOOR]: new THREE.Color(0x5a3a22),
  [BlockType.OBSIDIAN]: new THREE.Color(0x1c1626),
}
const FALLBACK_COLOR = new THREE.Color(0xff00ff)
const GLASS_OPACITY = 0.35 // direct player feedback: "make a glass transparent, you can't even see through it"

/** Whether a block fully hides whatever's behind it — everything except AIR, GLASS, and an opened
 *  door (isPassable — see world/types.ts). Used for face culling: none of these may hide a
 *  neighboring opaque block's face (GLASS's own faces render on a separate transparent
 *  mesh/material — see rebuildGeometry; DOOR_OPEN renders no faces at all — see rebuildGeometry's
 *  main loop). */
function isOccluding(type: BlockType): boolean {
  return !isPassable(type) && type !== BlockType.GLASS
}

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

interface MeshData {
  positions: number[]
  normals: number[]
  colors: number[]
  indices: number[]
}

function buildBufferGeometry(data: MeshData): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(data.positions, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(data.normals, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(data.colors, 3))
  geometry.setIndex(data.indices)
  return geometry
}

/** One 16x16x64 chunk: a flat Uint8Array block store plus the THREE.Mesh it meshes into
 *  (world1-inv_plan.md §1/§3). The Mesh object reference is stable for the chunk's lifetime —
 *  update() swaps its geometry in place, it is never replaced. */
export class Chunk {
  readonly cx: number
  readonly cz: number
  readonly blocks: Uint8Array
  dirty = true
  readonly mesh: THREE.Mesh
  /** Glass only, on its own transparent material — a single opaque-material mesh can't blend
   *  see-through faces without artifacting against the rest of the chunk. */
  readonly glassMesh: THREE.Mesh

  constructor(cx: number, cz: number) {
    this.cx = cx
    this.cz = cz
    this.blocks = new Uint8Array(CHUNK_SIZE_X * CHUNK_SIZE_Z * CHUNK_HEIGHT)
    this.mesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshStandardMaterial({ vertexColors: true }),
    )
    this.glassMesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        transparent: true,
        opacity: GLASS_OPACITY,
        depthWrite: false, // ponytail: no per-fragment transparency sort between glass panes —
        // fine at this game's scale (a handful of windows, not a glass-heavy scene); revisit with
        // depth-sorted or order-independent transparency if that ever changes.
      }),
    )
    this.mesh.position.set(cx * CHUNK_SIZE_X, 0, cz * CHUNK_SIZE_Z)
    this.glassMesh.position.set(cx * CHUNK_SIZE_X, 0, cz * CHUNK_SIZE_Z)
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
    const opaque = { positions: [] as number[], normals: [] as number[], colors: [] as number[], indices: [] as number[] }
    const glass = { positions: [] as number[], normals: [] as number[], colors: [] as number[], indices: [] as number[] }
    const originX = this.cx * CHUNK_SIZE_X
    const originZ = this.cz * CHUNK_SIZE_Z

    for (let y = 0; y < CHUNK_HEIGHT; y++) {
      for (let z = 0; z < CHUNK_SIZE_Z; z++) {
        for (let x = 0; x < CHUNK_SIZE_X; x++) {
          const type = this.getLocal(x, y, z)
          // An opened door renders nothing at all — the doorway just looks empty, matching that
          // it's fully walk/see/shoot-through (isPassable — world/types.ts).
          if (type === BlockType.AIR || type === BlockType.DOOR_OPEN) continue
          const isGlass = type === BlockType.GLASS
          const color = BLOCK_COLORS[type] ?? FALLBACK_COLOR
          const wx = originX + x
          const wz = originZ + z
          const target = isGlass ? glass : opaque

          for (const face of FACES) {
            const neighbor = getBlockWorld(wx + face.dir[0], y + face.dir[1], wz + face.dir[2])
            // Glass only shows a face against a passable neighbor (AIR or an open door) — it never
            // occludes anything, itself included, so a glass-vs-glass or glass-vs-opaque shared face
            // is skipped (nothing to see there). Opaque blocks skip a face only against another
            // occluding block — a face against GLASS or an open door is kept, since whatever's behind
            // a window or open doorway must stay visible.
            const skip = isGlass ? !isPassable(neighbor) : isOccluding(neighbor)
            if (skip) continue

            const startIndex = target.positions.length / 3
            for (const corner of face.corners) {
              target.positions.push(x + corner[0], y + corner[1], z + corner[2])
              target.normals.push(face.normal[0], face.normal[1], face.normal[2])
              target.colors.push(color.r, color.g, color.b)
            }
            target.indices.push(
              startIndex, startIndex + 1, startIndex + 2,
              startIndex, startIndex + 2, startIndex + 3,
            )
          }
        }
      }
    }

    this.mesh.geometry.dispose()
    this.mesh.geometry = buildBufferGeometry(opaque)
    this.glassMesh.geometry.dispose()
    this.glassMesh.geometry = buildBufferGeometry(glass)
    this.dirty = false
  }
}
