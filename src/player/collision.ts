// Pure, Three.js-free, DOM-free collision resolution (player1-inv_plan.md §3). Kept standalone so
// it's unit-testable without a renderer/canvas — see collision.test.ts.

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
        if (getBlock(x, y, z) !== AIR) return true
      }
    }
  }
  return false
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
      vx = 0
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
      vz = 0
    } else {
      z = newZ
    }
  }

  return { position: { x, y, z }, velocity: { x: vx, y: vy, z: vz }, onGround }
}
