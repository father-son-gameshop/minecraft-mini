// Pure, Three.js-free, DOM-free DDA voxel-step raycast (interact1-inv_plan.md §1). Kept standalone
// so it's unit-testable against a synthetic getBlock — same pattern as player/collision.ts.
import { BlockType, isPassable } from '../world'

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
 * `getBlock` at each sampled cell, stopping at the first non-passable block (isPassable — see
 * world/types.ts: AIR or an opened door both let the ray straight through) or `maxDistance`.
 * Returns `null` if nothing solid is found within range.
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
  let lastPassable: Vec3 = { x: Math.floor(origin.x), y: Math.floor(origin.y), z: Math.floor(origin.z) }

  for (let t = 0; t <= maxDistance; t += STEP) {
    const px = origin.x + direction.x * t
    const py = origin.y + direction.y * t
    const pz = origin.z + direction.z * t
    const bx = Math.floor(px)
    const by = Math.floor(py)
    const bz = Math.floor(pz)

    const type = getBlock(bx, by, bz)
    if (!isPassable(type)) {
      return { block: { x: bx, y: by, z: bz }, placeAt: lastPassable }
    }
    lastPassable = { x: bx, y: by, z: bz }
  }
  return null
}

/**
 * Same walk as raycastBlock, but stops at the first DOOR or DOOR_OPEN cell specifically — used to
 * find a door to toggle even while it's open (an open door is passable, so plain raycastBlock
 * would walk straight through it to whatever's beyond, never letting you re-target it to close it
 * again). Still stops at a genuine solid non-door obstruction first (nothing to interact with if a
 * real wall is in the way). Direct player feedback: "make doors so nobody gets in your house too
 * easily."
 */
export function findDoor(
  origin: Vec3,
  direction: Vec3,
  getBlock: GetBlock,
  maxDistance: number = MAX_REACH,
): Vec3 | null {
  for (let t = 0; t <= maxDistance; t += STEP) {
    const bx = Math.floor(origin.x + direction.x * t)
    const by = Math.floor(origin.y + direction.y * t)
    const bz = Math.floor(origin.z + direction.z * t)

    const type = getBlock(bx, by, bz)
    if (type === BlockType.DOOR || type === BlockType.DOOR_OPEN) return { x: bx, y: by, z: bz }
    if (!isPassable(type)) return null // a real wall blocks the way before any door is reached
  }
  return null
}
