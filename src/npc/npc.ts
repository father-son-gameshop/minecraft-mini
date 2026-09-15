import * as THREE from 'three'
import { resolveCollision, type Vec3, type GetBlock } from '../player/collision'
import { WORLD_SIZE_X, WORLD_SIZE_Z, CHUNK_HEIGHT, BlockType } from '../world/types'

// Wandering NPC module (npc1-inv_plan.md, Challenge-amended; extended per direct player feedback
// for more/"smarter" NPCs and simple wildlife). Two kinds share one entity list and one physics/AI
// loop: 'person' (hostile or passive, blocky humanoid mesh) and 'animal' (always passive, blocky
// quadruped mesh, ambient wildlife) — reusing the whole existing wander/combat/projectile pipeline
// instead of building a parallel one, since neither combat.ts nor projectile.ts care about `kind`.

export const PERSON_COUNT = 8
export const ANIMAL_COUNT = 6
const NPC_WIDTH = 0.6
const NPC_HEIGHT = 1.6
const NPC_HITBOX = { width: NPC_WIDTH, height: NPC_HEIGHT }
const NPC_SPEED = 2.0
const CHASE_SPEED_MULTIPLIER = 1.4 // hostiles close in faster than they wander — reads as "alert"
const HOSTILE_COLOR = 0xb33a3a
const PASSIVE_COLOR = 0x3a6ea5
const ANIMAL_COLOR = 0xa0784a
const NPC_MAX_HEALTH = 20
const GRAVITY = -24
const TERMINAL_VELOCITY = -50
const MAX_DT = 0.033 // sec — same integration-step clamp as controller.ts:10 (Challenge finding)
const WANDER_MARGIN = 4
const WANDER_RETARGET_INTERVAL = 5 // seconds
const IDLE_CHANCE = 0.4 // fraction of retargets that pause in place instead of picking a new walk —
// "smarter", less relentless wandering, per direct player feedback.
const DETECTION_RANGE = 10 // blocks — hostiles within this of the player chase instead of wandering
const ARRIVAL_EPS = 0.3
const EDGE_EPS = 1e-3

const PERSON_SPAWN_COLUMNS: Array<{ x: number; z: number }> = [
  { x: 16, z: 16 },
  { x: 48, z: 16 },
  { x: 16, z: 48 },
  { x: 48, z: 48 },
  { x: 32, z: 16 },
  { x: 16, z: 32 },
  { x: 48, z: 32 },
  { x: 32, z: 48 },
]

const ANIMAL_SPAWN_COLUMNS: Array<{ x: number; z: number }> = [
  { x: 8, z: 8 },
  { x: 56, z: 8 },
  { x: 8, z: 56 },
  { x: 56, z: 56 },
  { x: 32, z: 8 },
  { x: 8, z: 32 },
]

export const NpcKind = { PERSON: 'person', ANIMAL: 'animal' } as const
export type NpcKind = (typeof NpcKind)[keyof typeof NpcKind]

/** One AI-controlled entity — a wandering/chasing person or a wandering animal. */
export interface Npc {
  readonly id: number
  readonly kind: NpcKind
  position: Vec3
  velocity: Vec3
  health: number
  readonly hostile: boolean // always false for animals; COMBAT-2 assigns this per-person at spawn
  readonly mesh: THREE.Object3D
  target: { x: number; z: number }
  retargetTimer: number
}

const npcs: Npc[] = []

/** Draws a random wander target uniformly from [WANDER_MARGIN, size - WANDER_MARGIN) on both
 *  axes — pure, Three.js/DOM-free, unit-tested directly in npc.test.ts. */
export function pickTarget(): { x: number; z: number } {
  return {
    x: WANDER_MARGIN + Math.random() * (WORLD_SIZE_X - 2 * WANDER_MARGIN),
    z: WANDER_MARGIN + Math.random() * (WORLD_SIZE_Z - 2 * WANDER_MARGIN),
  }
}

/** Blocky humanoid (head/torso/arms/legs) — more legible at a glance than a single flat box, and
 *  color-codes hostility (red vs blue) so a player can tell danger apart from a bystander before
 *  getting close. `mesh.position` stays the group's own origin, vertically centered on the
 *  character exactly like the old single-box mesh was, so npc.mesh.position.set(...) below needs
 *  no special-casing per kind. */
function buildPersonMesh(hostile: boolean): THREE.Group {
  const group = new THREE.Group()
  const material = new THREE.MeshStandardMaterial({ color: hostile ? HOSTILE_COLOR : PASSIVE_COLOR })

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.34), material)
  head.position.set(0, 0.56, 0)
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.7, 0.28), material)
  torso.position.set(0, 0.05, 0)
  const armL = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.58, 0.15), material)
  armL.position.set(-0.32, 0.05, 0)
  const armR = armL.clone()
  armR.position.set(0.32, 0.05, 0)
  const legL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.68, 0.18), material)
  legL.position.set(-0.13, -0.66, 0)
  const legR = legL.clone()
  legR.position.set(0.13, -0.66, 0)

  group.add(head, torso, armL, armR, legL, legR)
  return group
}

/** Blocky quadruped (body/head/4 legs) for ambient wildlife. Never rotates to face its travel
 *  direction — no heading is tracked anywhere in this module today.
 *  ponytail: static orientation, rotate-to-heading later if it's ever worth the extra state. */
function buildAnimalMesh(): THREE.Group {
  const group = new THREE.Group()
  const material = new THREE.MeshStandardMaterial({ color: ANIMAL_COLOR })

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.32, 0.34), material)
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.24), material)
  head.position.set(0, 0.05, 0.34)
  const legGeo = new THREE.BoxGeometry(0.1, 0.26, 0.1)
  const legPositions: Array<[number, number]> = [
    [-0.22, -0.15],
    [0.22, -0.15],
    [-0.22, 0.15],
    [0.22, 0.15],
  ]
  const legs = legPositions.map(([lx, lz]) => {
    const leg = new THREE.Mesh(legGeo, material)
    leg.position.set(lx, -0.29, lz)
    return leg
  })

  group.add(body, head, ...legs)
  return group
}

/** Spawns PERSON_COUNT people (half hostile) plus ANIMAL_COUNT animals at fixed spawn columns
 *  (highest-solid-block-in-column, same pattern as main.ts's player spawn) and returns the whole
 *  live list. Called once at startup; main.ts adds each npc.mesh to the scene itself (this module
 *  never touches THREE.Scene). */
export function spawnNpcs(getBlock: GetBlock): Npc[] {
  npcs.length = 0

  function spawnAt(id: number, col: { x: number; z: number }, kind: NpcKind, hostile: boolean): Npc {
    let spawnY = CHUNK_HEIGHT - 1
    while (spawnY > 0 && getBlock(col.x, spawnY, col.z) === BlockType.AIR) spawnY--

    const mesh = kind === NpcKind.PERSON ? buildPersonMesh(hostile) : buildAnimalMesh()
    const position: Vec3 = { x: col.x + 0.5, y: spawnY + 2, z: col.z + 0.5 }
    mesh.position.set(position.x, position.y + NPC_HEIGHT / 2, position.z)

    return {
      id,
      kind,
      position,
      velocity: { x: 0, y: 0, z: 0 },
      health: NPC_MAX_HEALTH,
      hostile,
      mesh,
      target: pickTarget(),
      retargetTimer: Math.random() * WANDER_RETARGET_INTERVAL,
    }
  }

  let id = 0
  for (const col of PERSON_SPAWN_COLUMNS.slice(0, PERSON_COUNT)) {
    npcs.push(spawnAt(id, col, NpcKind.PERSON, id % 2 === 0)) // half hostile, same alternating rule as before
    id++
  }
  for (const col of ANIMAL_SPAWN_COLUMNS.slice(0, ANIMAL_COUNT)) {
    npcs.push(spawnAt(id, col, NpcKind.ANIMAL, false))
    id++
  }
  return npcs
}

/** The live NPC list — COMBAT-1/2/3 iterate this to find/damage/hit-test NPCs. Read-only view;
 *  mutate fields on individual Npc objects (e.g. .health) directly, use removeNpc() to delete. */
export function getNpcs(): readonly Npc[] {
  return npcs
}

/** Removes one NPC by id (e.g. on death) — splices it out of the live list and stops it being
 *  updated/rendered. Caller (main.ts or a combat module) is responsible for scene.remove(npc.mesh)
 *  before/after calling this, since this module never touches THREE.Scene. */
export function removeNpc(id: number): void {
  const idx = npcs.findIndex((n) => n.id === id)
  if (idx !== -1) npcs.splice(idx, 1)
}

/** Advances every live NPC by dt seconds: AI target selection + steering + gravity +
 *  resolveCollision (identical physics shape to PlayerController.update), then syncs
 *  npc.mesh.position. Call once per frame from main.ts's animate(), with the same dt already
 *  passed to player.update().
 *
 *  AI, in priority order:
 *  1. A hostile person within DETECTION_RANGE of `playerPos` (xz distance) chases it directly,
 *     re-evaluated every frame — no retarget-timer cooldown while in range, so it can't "lose"
 *     a moving player by clinging to a stale target point.
 *  2. Otherwise (any animal, any passive person, or a hostile person with the player out of
 *     range/unknown), normal wander-with-pauses: on each retarget, IDLE_CHANCE of the time it
 *     just stands where it is for one interval instead of picking a new destination — reads as
 *     more purposeful/alive than an NPC that never stops moving. */
export function updateNpcs(rawDt: number, getBlock: GetBlock, playerPos?: Vec3): void {
  const dt = Math.min(rawDt, MAX_DT) // Challenge fix: main.ts passes raw clock.getDelta(),
  // unclamped — clamp locally, same as controller.ts:106, so a large frame delta can't tunnel
  // an NPC through terrain (resolveCollision has no swept collision check).
  for (const npc of npcs) {
    const chasing =
      npc.hostile &&
      playerPos !== undefined &&
      Math.hypot(npc.position.x - playerPos.x, npc.position.z - playerPos.z) <= DETECTION_RANGE

    if (chasing) {
      npc.target = { x: playerPos!.x, z: playerPos!.z }
      npc.retargetTimer = 0 // re-evaluate chase-vs-lost-the-player fresh every frame
    } else {
      npc.retargetTimer -= dt
      if (npc.retargetTimer <= 0) {
        npc.target = Math.random() < IDLE_CHANCE ? { x: npc.position.x, z: npc.position.z } : pickTarget()
        npc.retargetTimer = WANDER_RETARGET_INTERVAL
      }
    }

    const dx = npc.target.x - npc.position.x
    const dz = npc.target.z - npc.position.z
    const dist = Math.hypot(dx, dz)
    const speed = chasing ? NPC_SPEED * CHASE_SPEED_MULTIPLIER : NPC_SPEED
    if (dist > ARRIVAL_EPS) {
      npc.velocity.x = (dx / dist) * speed
      npc.velocity.z = (dz / dist) * speed
    } else {
      npc.velocity.x = 0
      npc.velocity.z = 0
    }
    npc.velocity.y = Math.max(npc.velocity.y + GRAVITY * dt, TERMINAL_VELOCITY)

    const result = resolveCollision(npc.position, npc.velocity, dt, NPC_HITBOX, getBlock)
    result.position.x = Math.min(Math.max(result.position.x, 0), WORLD_SIZE_X - EDGE_EPS)
    result.position.z = Math.min(Math.max(result.position.z, 0), WORLD_SIZE_Z - EDGE_EPS)
    npc.position = result.position
    npc.velocity = result.velocity

    npc.mesh.position.set(npc.position.x, npc.position.y + NPC_HEIGHT / 2, npc.position.z)
  }
}
