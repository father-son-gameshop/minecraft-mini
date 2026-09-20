import * as THREE from 'three'
import type { Vec3, GetBlock } from '../player/collision'
import { getNpcs } from '../npc'
import { damageNpc } from '../combat'
import { isPassable } from '../world'

// Ranged combat: bow + arrow projectile (combat3-inv_plan.md, Challenge-confirmed). Reuses
// COMBAT-1's damageNpc for all NPC damage — this module only decides *when* to call it.

export const ARROW_SPEED = 20 // units/sec — faster than NPC_SPEED (2.0) and player WALK_SPEED (4.3)
export const ARROW_DAMAGE = 10 // NPC_MAX_HEALTH is 20 (npc.ts) -> 2 solid hits kill an NPC
const HIT_RADIUS = 0.6 // ~NPC hitbox width (0.6) — generous enough for a point-sample check
const MAX_TRAVEL_DISTANCE = 30 // blocks — safety bound (world is 64x64; 30 is plenty of "real" reach)
const MAX_DT = 0.033 // sec — same integration-step clamp precedent as controller.ts/npc.ts
const SUBSTEP = 0.05 // blocks per hit-test sample — same magnitude as raycast.ts's STEP

export interface Projectile {
  readonly id: number
  position: Vec3
  direction: Vec3 // normalized, fixed for the projectile's lifetime
  distanceTraveled: number
  readonly mesh: THREE.Mesh
}

// Internal module state — a plain array, same "single local player, no multiplayer sync"
// rationale npc.ts's own npcs array already uses. Nothing outside this module reads it directly.
const projectiles: Projectile[] = []
let nextId = 0

/** Spawns one arrow at `origin` traveling along `direction` (must be normalized — matches
 *  PlayerController.getView().direction), adds its mesh to `scene`, and tracks it internally.
 *  Called from interact.ts's right-click bow-fire branch. */
export function fireArrow(origin: Vec3, direction: Vec3, scene: THREE.Scene): void {
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.08),
    new THREE.MeshStandardMaterial({ color: 0x4a3222 }),
  )
  mesh.position.set(origin.x, origin.y, origin.z)
  scene.add(mesh)
  projectiles.push({
    id: nextId++,
    position: { x: origin.x, y: origin.y, z: origin.z },
    direction,
    distanceTraveled: 0,
    mesh,
  })
}

/** Walks one projectile forward by `frameDistance` blocks in SUBSTEP increments, testing terrain
 *  and live NPCs at each sample so a thin wall or a fast-moving NPC can't be tunneled through.
 *  Returns 'hit' the moment terrain, an NPC (after calling damageNpc), or MAX_TRAVEL_DISTANCE is
 *  reached — otherwise 'alive'. */
function advanceProjectile(p: Projectile, frameDistance: number, getBlock: GetBlock): 'hit' | 'alive' {
  let traveled = 0
  while (traveled < frameDistance) {
    const step = Math.min(SUBSTEP, frameDistance - traveled)
    p.position.x += p.direction.x * step
    p.position.y += p.direction.y * step
    p.position.z += p.direction.z * step
    traveled += step
    p.distanceTraveled += step

    const bx = Math.floor(p.position.x)
    const by = Math.floor(p.position.y)
    const bz = Math.floor(p.position.z)
    if (!isPassable(getBlock(bx, by, bz))) return 'hit' // terrain — despawn, no damage (open doors don't stop arrows)

    for (const npc of getNpcs()) {
      const d = Math.hypot(
        p.position.x - npc.mesh.position.x,
        p.position.y - npc.mesh.position.y,
        p.position.z - npc.mesh.position.z,
      )
      if (d <= HIT_RADIUS) {
        damageNpc(npc, ARROW_DAMAGE, p.position) // COMBAT-1's real function — no separate damage logic
        return 'hit'
      }
    }
    if (p.distanceTraveled >= MAX_TRAVEL_DISTANCE) return 'hit' // safety bound, despawn no-damage
  }
  return 'alive'
}

/** Advances every in-flight projectile by dt seconds (MAX_DT-clamped, sub-stepped per SUBSTEP),
 *  testing terrain (via getBlock) and live NPCs (via getNpcs()) at each sample. On any hit —
 *  terrain, NPC (calls damageNpc first), or MAX_TRAVEL_DISTANCE reached — removes the projectile's
 *  mesh from `scene` and drops it from the internal list. Call once per frame from main.ts's
 *  animate(), same shape as npc.ts's updateNpcs(dt, getBlock). */
export function updateProjectiles(dt: number, getBlock: GetBlock, scene: THREE.Scene): void {
  const frameDistance = ARROW_SPEED * Math.min(dt, MAX_DT)
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const p = projectiles[i]
    const result = advanceProjectile(p, frameDistance, getBlock)
    if (result === 'hit') {
      scene.remove(p.mesh)
      projectiles.splice(i, 1)
    } else {
      p.mesh.position.set(p.position.x, p.position.y, p.position.z)
    }
  }
}
