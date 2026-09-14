// Pure, Three.js-free, DOM-free DDA voxel-step raycast (interact1-inv_plan.md §1). Kept standalone
// so it's unit-testable against a synthetic getBlock — same pattern as player/collision.ts.
import { BlockType } from '../world'

export interface Vec3 {
  x: number
  y: number
  z: number
}

/** Matches World.getBlock's shape. */
export type GetBlock = (x: number, y: number, z: number) => BlockType

export interface RaycastHit {
  /** The targeted (solid) block. */
  block: Vec3
  /** Last AIR cell stepped through before the hit — the face-adjacent placement position. */
  placeAt: Vec3
}

// Standard Minecraft-like reach distance (interact1-inv_plan.md §1).
export const MAX_REACH = 5
// Blocks per increment — small enough not to skip a 1-block-thick wall (plan §1).
const STEP = 0.05

/**
 * Walks from `origin` along `direction` (must be normalized) in small fixed steps, calling
 * `getBlock` at each sampled cell, stopping at the first non-AIR block or `maxDistance`. Returns
 * `null` if nothing solid is found within range.
 *
 * ponytail: fixed small-step linear march, not a proper Amanatides-Woo grid-traversal DDA that
 * jumps exactly one voxel boundary per iteration. Ceiling: ~100 getBlock calls per click instead of
 * ~15 — irrelevant at click-driven (not per-frame) call frequency. Upgrade path: swap in exact
 * voxel-boundary stepping if this is ever called per-frame. Not needed for this MVP.
 */
export function raycastBlock(
  origin: Vec3,
  direction: Vec3,
  getBlock: GetBlock,
  maxDistance: number = MAX_REACH,
): RaycastHit | null {
  let lastAir: Vec3 = { x: Math.floor(origin.x), y: Math.floor(origin.y), z: Math.floor(origin.z) }

  for (let t = 0; t <= maxDistance; t += STEP) {
    const px = origin.x + direction.x * t
    const py = origin.y + direction.y * t
    const pz = origin.z + direction.z * t
    const bx = Math.floor(px)
    const by = Math.floor(py)
    const bz = Math.floor(pz)

    const type = getBlock(bx, by, bz)
    if (type !== BlockType.AIR) {
      return { block: { x: bx, y: by, z: bz }, placeAt: lastAir }
    }
    lastAir = { x: bx, y: by, z: bz }
  }
  return null
}
