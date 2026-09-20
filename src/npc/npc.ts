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
const WEAPON_COLOR = 0x333333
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

// "Too dumb, they get stuck in pits" — direct player feedback. NPC_JUMP_VELOCITY matches the
// player's own JUMP_VELOCITY (controller.ts) so a stuck NPC hops the same height a player would.
// STUCK_SPEED_RATIO/STUCK_RETARGET_THRESHOLD detect "tried to move, barely moved" (wall/pit lip)
// and escalate from "just jump" to "give up on this path, try somewhere else" if jumping alone
// isn't resolving it after a couple of seconds.
export const NPC_JUMP_VELOCITY = 8
const STUCK_SPEED_RATIO = 0.15
export const STUCK_RETARGET_THRESHOLD = 2 // seconds of near-zero progress before forcing a fresh target
const MINE_CHANCE = 0.5 // fraction of idle moments a person breaks a nearby block instead of just standing

// "They can fight each other" + "make them respond" — direct player feedback. A hostile person now
// hunts whichever is nearest, the player or a non-hostile NPC, instead of only ever caring about
// the player (combat.ts's applyHostileNpcContactDamage deals the actual damage once in range). Any
// NPC that takes damage — from the player or from another NPC — flees the hit's source for a bit
// instead of just silently absorbing it.
const FLEE_DURATION = 3 // seconds an NPC runs from whatever last hurt it
const FLEE_LOOKAHEAD = 6 // blocks — how far ahead (in the away direction) the flee target is set

// Spawn points as fractions of world size (not fixed block coordinates) so they stay spread across
// the map instead of clustering in one corner whenever WORLD_SIZE_X/Z changes (world1's GRID_SIZE).
function atFraction(fx: number, fz: number): { x: number; z: number } {
  return { x: Math.floor(WORLD_SIZE_X * fx), z: Math.floor(WORLD_SIZE_Z * fz) }
}

const PERSON_SPAWN_COLUMNS: Array<{ x: number; z: number }> = [
  atFraction(0.25, 0.25),
  atFraction(0.75, 0.25),
  atFraction(0.25, 0.75),
  atFraction(0.75, 0.75),
  atFraction(0.5, 0.25),
  atFraction(0.25, 0.5),
  atFraction(0.75, 0.5),
  atFraction(0.5, 0.75),
]

const ANIMAL_SPAWN_COLUMNS: Array<{ x: number; z: number }> = [
  atFraction(0.125, 0.125),
  atFraction(0.875, 0.125),
  atFraction(0.125, 0.875),
  atFraction(0.875, 0.875),
  atFraction(0.5, 0.125),
  atFraction(0.125, 0.5),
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
  stuckTimer: number // seconds of continuous near-zero progress toward `target` — see STUCK_RETARGET_THRESHOLD
  fleeTimer: number // seconds remaining fleeing `fleeFrom` — set by markNpcHurt, counts down in updateNpcs
  fleeFrom: { x: number; z: number } | null
}

/** Callback an NPC uses to break a block it's "mining" — always to AIR, same shape interact.ts's
 *  break path calls into on world.setBlock, just without the item-yield side effect (NPCs don't
 *  have an inventory to collect into; this is flavor, not a resource loop). */
export type SetBlock = (x: number, y: number, z: number) => void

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

  // "They can have weapons" — a visible held spear-like prop on hostiles, cosmetic only (their
  // actual attack is COMBAT-2's contact damage, not a swing animation this mesh would need).
  if (hostile) {
    const weapon = new THREE.Mesh(
      new THREE.BoxGeometry(0.06, 0.5, 0.06),
      new THREE.MeshStandardMaterial({ color: WEAPON_COLOR }),
    )
    weapon.position.set(0.42, 0.15, 0.1)
    weapon.rotation.z = 0.4
    group.add(weapon)
  }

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
      stuckTimer: 0,
      fleeTimer: 0,
      fleeFrom: null,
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

/** Marks `npc` as having just been hurt by whatever is at `sourcePos` — "make them respond" per
 *  direct player feedback. updateNpcs then has it run directly away from that point for
 *  FLEE_DURATION seconds, overriding whatever it was doing (wandering, hunting, mining). Called
 *  from combat.ts's damageNpc, the single choke point every damage source (spear, arrow, another
 *  hostile NPC) already routes through. */
export function markNpcHurt(npc: Npc, sourcePos: { x: number; z: number }): void {
  npc.fleeTimer = FLEE_DURATION
  npc.fleeFrom = { x: sourcePos.x, z: sourcePos.z }
}

/** Attempts to break one solid block horizontally adjacent to `npc`'s own feet level (never the
 *  block directly under it, so it can't dig out its own footing) — "they can get blocks", per
 *  direct player feedback. MINE_CHANCE-gated and only ever called once per idle decision (not
 *  per-frame), so this reads as an occasional flavor action, not constant landscape destruction. */
function tryMineNearby(npc: Npc, getBlock: GetBlock, setBlock: SetBlock): void {
  if (Math.random() >= MINE_CHANCE) return
  const bx = Math.floor(npc.position.x)
  const by = Math.floor(npc.position.y)
  const bz = Math.floor(npc.position.z)
  const neighbors: Array<[number, number, number]> = [
    [bx + 1, by, bz],
    [bx - 1, by, bz],
    [bx, by, bz + 1],
    [bx, by, bz - 1],
  ]
  for (const [nx, ny, nz] of neighbors) {
    if (getBlock(nx, ny, nz) !== BlockType.AIR) {
      setBlock(nx, ny, nz)
      return
    }
  }
}

/** Nearest thing a hostile `npc` should hunt — the player or a non-hostile NPC, whichever is
 *  closer, and only within DETECTION_RANGE. Hostiles no longer only ever care about the player —
 *  "not just follow me", per direct player feedback. */
function nearestHuntTarget(npc: Npc, playerPos: Vec3 | undefined): { x: number; z: number } | null {
  let best: { x: number; z: number } | null = null
  let bestDist = DETECTION_RANGE
  if (playerPos !== undefined) {
    const d = Math.hypot(npc.position.x - playerPos.x, npc.position.z - playerPos.z)
    if (d <= bestDist) {
      best = { x: playerPos.x, z: playerPos.z }
      bestDist = d
    }
  }
  for (const other of npcs) {
    if (other.id === npc.id || other.hostile) continue
    const d = Math.hypot(npc.position.x - other.position.x, npc.position.z - other.position.z)
    if (d <= bestDist) {
      best = { x: other.position.x, z: other.position.z }
      bestDist = d
    }
  }
  return best
}

/** Normal wander-with-pauses: on each retarget, IDLE_CHANCE of the time the NPC just stands where
 *  it is for one interval instead of picking a new destination — reads as more purposeful/alive
 *  than an NPC that never stops moving. A person (not an animal) that idles this way also gets one
 *  MINE_CHANCE roll at breaking a nearby block (`tryMineNearby`). */
function stepWander(npc: Npc, dt: number, getBlock: GetBlock, setBlock?: SetBlock): void {
  npc.retargetTimer -= dt
  if (npc.retargetTimer <= 0) {
    const idle = Math.random() < IDLE_CHANCE
    npc.target = idle ? { x: npc.position.x, z: npc.position.z } : pickTarget()
    npc.retargetTimer = WANDER_RETARGET_INTERVAL
    if (idle && npc.kind === NpcKind.PERSON && setBlock) tryMineNearby(npc, getBlock, setBlock)
  }
}

/** Advances every live NPC by dt seconds: AI target selection + steering + gravity +
 *  resolveCollision (identical physics shape to PlayerController.update), then syncs
 *  npc.mesh.position. Call once per frame from main.ts's animate(), with the same dt already
 *  passed to player.update().
 *
 *  AI, in priority order:
 *  1. Fleeing (fleeTimer > 0, set by markNpcHurt when this NPC just took damage): runs directly
 *     away from fleeFrom, re-evaluated every frame, overriding hunting/wandering entirely.
 *  2. A hostile person hunts the nearest thing within DETECTION_RANGE — the player or any
 *     non-hostile NPC (`nearestHuntTarget`) — re-evaluated every frame while a target's in range,
 *     so it can't "lose" a moving target by clinging to a stale point. combat.ts's
 *     applyHostileContactDamage/applyHostileNpcContactDamage deal the actual damage once in reach.
 *  3. Otherwise (any animal, any passive person, or a hostile person with nothing in range),
 *     `stepWander`.
 *  4. Stuck detection, every frame it's trying to move: if actual post-collision speed collapses
 *     to well under what it asked for (a wall or pit lip blocked it), it jumps — same impulse the
 *     player's own jump uses. If that hasn't resolved things within STUCK_RETARGET_THRESHOLD
 *     seconds (a jump alone can't clear it — a deeper hole, a boxed-in corner), it gives up on the
 *     current target and picks a fresh one instead of grinding against the same obstacle forever. */
export function updateNpcs(rawDt: number, getBlock: GetBlock, setBlock?: SetBlock, playerPos?: Vec3): void {
  const dt = Math.min(rawDt, MAX_DT) // Challenge fix: main.ts passes raw clock.getDelta(),
  // unclamped — clamp locally, same as controller.ts:106, so a large frame delta can't tunnel
  // an NPC through terrain (resolveCollision has no swept collision check).
  for (const npc of npcs) {
    const fleeing = npc.fleeTimer > 0
    let chasing = false

    if (fleeing) {
      npc.fleeTimer = Math.max(0, npc.fleeTimer - dt)
      if (npc.fleeFrom) {
        const awayX = npc.position.x - npc.fleeFrom.x
        const awayZ = npc.position.z - npc.fleeFrom.z
        const awayDist = Math.hypot(awayX, awayZ) || 1 // guard: source and npc exactly overlapping
        npc.target = {
          x: npc.position.x + (awayX / awayDist) * FLEE_LOOKAHEAD,
          z: npc.position.z + (awayZ / awayDist) * FLEE_LOOKAHEAD,
        }
      }
      npc.retargetTimer = 0
    } else if (npc.hostile) {
      const hunted = nearestHuntTarget(npc, playerPos)
      if (hunted) {
        npc.target = hunted
        npc.retargetTimer = 0 // re-evaluate hunt-vs-lost-the-target fresh every frame
        chasing = true
      } else {
        stepWander(npc, dt, getBlock, setBlock)
      }
    } else {
      stepWander(npc, dt, getBlock, setBlock)
    }

    const dx = npc.target.x - npc.position.x
    const dz = npc.target.z - npc.position.z
    const dist = Math.hypot(dx, dz)
    const speed = chasing || fleeing ? NPC_SPEED * CHASE_SPEED_MULTIPLIER : NPC_SPEED
    const wantsToMove = dist > ARRIVAL_EPS
    if (wantsToMove) {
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

    if (wantsToMove && Math.hypot(npc.velocity.x, npc.velocity.z) < speed * STUCK_SPEED_RATIO) {
      npc.stuckTimer += dt
      if (result.onGround) npc.velocity.y = NPC_JUMP_VELOCITY // takes effect next frame's resolve, same as the player's own jump
      if (npc.stuckTimer > STUCK_RETARGET_THRESHOLD) {
        npc.target = pickTarget() // jumping alone isn't clearing it — try somewhere else instead
        npc.retargetTimer = WANDER_RETARGET_INTERVAL
        npc.stuckTimer = 0
      }
    } else {
      npc.stuckTimer = 0
    }

    npc.mesh.position.set(npc.position.x, npc.position.y + NPC_HEIGHT / 2, npc.position.z)
  }
}
