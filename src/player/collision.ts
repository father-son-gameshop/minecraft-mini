// Pure, Three.js-free, DOM-free collision resolution (player1-inv_plan.md §3). Kept standalone so
// it's unit-testable without a renderer/canvas — see collision.test.ts.
import { BlockType } from '../world/types'

export interface Vec3 {
  x: number
  y: number
  z: number
}

export interface Hitbox {
  /** AABB footprint width in X/Z, centered on position.x/z. */
  width: number
  /** AABB height, spanning from position.y (feet) to position.y + height. */
  height: number
}

/** Matches World.getBlock's shape — BlockType.AIR === 0, any other value is solid. */
export type GetBlock = (x: number, y: number, z: number) => number

export interface CollisionResult {
  position: Vec3
  velocity: Vec3
  onGround: boolean
}

const AIR = 0
// Shrinks the max edge of an AABB range by a hair so a boundary that sits exactly on an integer
// grid line (e.g. maxX === 5.0) doesn't spuriously pull in the next cell (block 5).
const EPS = 1e-7
// Auto-step: walking horizontally into a single block-tall obstruction with clear headroom above
// it lifts you onto it instead of just stopping — this (not stair-shaped block geometry, which
// this engine's full-cube-only mesher doesn't support) is what actually makes a STAIRS block
// (world/types.ts) — or any stacked single-block rise — climbable on foot instead of needing to
// jump onto every step. Direct player feedback: "how do I get up to a second layer... make it so
// I can create something called stairs." Shared by the player and every NPC (both route through
// resolveCollision), so NPCs benefit too — one less case for npc.ts's own stuck/jump handling to
// cover. ponytail: an instant snap-up, not a smoothed step animation — fine at this game's scale.
const STEP_HEIGHT = 1

// An opened door (world/types.ts's isPassable) is a real stored block, not AIR, but must not
// block movement — direct player feedback: "make doors so nobody gets in your house too easily"
// implies the reverse is also true: your OWN open door has to let you through. GetBlock returns a
// raw number (this module stays decoupled from BlockType's full union), so this compares against
// the plain numeric value rather than importing isPassable itself.
function isSolid(value: number): boolean {
  return value !== AIR && value !== BlockType.DOOR_OPEN
}

/** True if the axis-aligned box spanned by the given ranges overlaps any solid block. */
function aabbCollides(
  getBlock: GetBlock,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number,
): boolean {
  const x0 = Math.floor(minX)
  const x1 = Math.floor(maxX - EPS)
  const y0 = Math.floor(minY)
  const y1 = Math.floor(maxY - EPS)
  const z0 = Math.floor(minZ)
  const z1 = Math.floor(maxZ - EPS)
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) {
        if (isSolid(getBlock(x, y, z))) return true
      }
    }
  }
  return false
}

/** Whether standing at `steppedY` (one block above the current floor) is clear at the given
 *  footprint — the "is there room to stand on top of this?" half of auto-step. Returns `steppedY`
 *  if clear, `null` if something's still in the way up there too (e.g. a genuine multi-block wall,
 *  which must keep blocking movement like it always has). */
function stepUpClearance(
  getBlock: GetBlock,
  minX: number,
  maxX: number,
  y: number,
  height: number,
  minZ: number,
  maxZ: number,
): number | null {
  const steppedY = Math.floor(y) + STEP_HEIGHT
  if (aabbCollides(getBlock, minX, maxX, steppedY, steppedY + height, minZ, maxZ)) return null
  return steppedY
}

/**
 * Axis-separated discrete AABB collision resolution (player1-inv_plan.md §3): resolves X, then Y,
 * then Z against the already-resolved position from the previous axis, so a player can slide along
 * a wall instead of stopping dead on contact. `position` is the player's feet position; `dt` is
 * already MAX_DT-clamped by the caller (player1-inv_plan.md §2 Challenge fix).
 */
export function resolveCollision(
  position: Vec3,
  velocity: Vec3,
  dt: number,
  hitbox: Hitbox,
  getBlock: GetBlock,
): CollisionResult {
  const halfW = hitbox.width / 2
  let x = position.x
  let y = position.y
  let z = position.z
  let vx = velocity.x
  let vy = velocity.y
  let vz = velocity.z
  let onGround = false

  // X
  const dx = vx * dt
  if (dx !== 0) {
    const newX = x + dx
    if (aabbCollides(getBlock, newX - halfW, newX + halfW, y, y + hitbox.height, z - halfW, z + halfW)) {
      const steppedY = stepUpClearance(getBlock, newX - halfW, newX + halfW, y, hitbox.height, z - halfW, z + halfW)
      if (steppedY !== null) {
        x = newX
        y = steppedY
      } else {
        vx = 0
      }
    } else {
      x = newX
    }
  }

  // Y
  const dy = vy * dt
  if (dy !== 0) {
    const newY = y + dy
    if (aabbCollides(getBlock, x - halfW, x + halfW, newY, newY + hitbox.height, z - halfW, z + halfW)) {
      if (dy < 0) {
        // Falling into a block: snap feet onto its top face.
        y = Math.floor(newY) + 1
        onGround = true
      } else {
        // Rising into a block: snap head just under its bottom face.
        y = Math.floor(newY + hitbox.height) - hitbox.height
      }
      vy = 0
    } else {
      y = newY
    }
  }

  // Z
  const dz = vz * dt
  if (dz !== 0) {
    const newZ = z + dz
    if (aabbCollides(getBlock, x - halfW, x + halfW, y, y + hitbox.height, newZ - halfW, newZ + halfW)) {
      const steppedY = stepUpClearance(getBlock, x - halfW, x + halfW, y, hitbox.height, newZ - halfW, newZ + halfW)
      if (steppedY !== null) {
        z = newZ
        y = steppedY
      } else {
        vz = 0
      }
    } else {
      z = newZ
    }
  }

  return { position: { x, y, z }, velocity: { x: vx, y: vy, z: vz }, onGround }
}
