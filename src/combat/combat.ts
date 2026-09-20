import type * as THREE from 'three'
import type { PlayerController, PlayerView } from '../player'
import { getSlots } from '../inventory'
import { EquipmentType, type Item } from '../items'
import { getNpcs, removeNpc, markNpcHurt, type Npc } from '../npc'

// Health/damage/armor model (combat1-inv_plan.md, Challenge-amended). Pure rules + player/NPC
// death handling. Does NOT deal damage anywhere — COMBAT-2/3 call applyDamage/damagePlayer/
// damageNpc from their own melee/ranged/contact-damage hooks.

export const PLAYER_MAX_HEALTH = 100
export const ARMOR_DAMAGE_REDUCTION = 4

/** Applies `amount` damage to `currentHealth`, after subtracting `armorReduction` (a flat point
 *  amount, default 0). Pure — takes and returns a plain health number; the caller is responsible
 *  for writing the result back onto whatever holds health (module state for the player,
 *  npc.health for NPCs). Floors at 0 in both directions: armorReduction can't push effective
 *  damage negative (which would heal), and the returned health can't go negative. */
export function applyDamage(currentHealth: number, amount: number, armorReduction = 0): number {
  const effectiveDamage = Math.max(0, amount - armorReduction)
  return Math.max(0, currentHealth - effectiveDamage)
}

/** Whether the player has armor: possession-based, not a dedicated equip slot — true whenever a
 *  STONE_CHEST item is anywhere in the 9 hotbar slots. */
export function hasArmorEquipped(): boolean {
  return getSlots().some(
    (s) => s !== null && s.item.kind === 'equipment' && s.item.equipmentType === EquipmentType.STONE_CHEST,
  )
}

let playerHealth = PLAYER_MAX_HEALTH

export function getPlayerHealth(): number {
  return playerHealth
}

/** Applies damage to the player, auto-computing armor reduction from current inventory contents.
 *  Returns the new health. Called by COMBAT-2/3 wherever player damage is dealt. */
export function damagePlayer(amount: number): number {
  playerHealth = applyDamage(playerHealth, amount, hasArmorEquipped() ? ARMOR_DAMAGE_REDUCTION : 0)
  return playerHealth
}

export interface SpawnPoint {
  x: number
  y: number
  z: number
}

/** Checked once per frame from main.ts's animate() loop. If health is 0, resets health to max and
 *  teleports the player back to `spawn` (yaw/pitch reset to 0). Returns true the one frame it
 *  fires. */
export function checkPlayerDeath(player: PlayerController, spawn: SpawnPoint): boolean {
  if (playerHealth > 0) return false
  playerHealth = PLAYER_MAX_HEALTH
  player.setState({ x: spawn.x, y: spawn.y, z: spawn.z, yaw: 0, pitch: 0 })
  return true
}

/** NPC-side counterpart to damagePlayer — NPCs carry no armor in this scope. `sourcePos` (the
 *  attacker's position — a spear swing, an arrow, or another hostile NPC) is optional so existing
 *  call sites keep working untouched; when given and the hit didn't kill, it marks the NPC as
 *  fleeing that point via markNpcHurt — "make them respond", per direct player feedback. */
export function damageNpc(npc: Npc, amount: number, sourcePos?: { x: number; z: number }): number {
  npc.health = applyDamage(npc.health, amount)
  if (npc.health > 0 && sourcePos) markNpcHurt(npc, sourcePos)
  return npc.health
}

// Passive health regen (direct player feedback: "make it so you can slowly gain health").
export const REGEN_INTERVAL = 4 // seconds per +1 HP — deliberately slow, not a fast-heal exploit
let regenTimer = 0

/** Checked once per frame from main.ts's animate(), after damage/death handling. Ticks +1 HP every
 *  REGEN_INTERVAL seconds while alive and below max; no-ops (and resets the timer, so regen always
 *  starts counting fresh from 0 rather than an accumulated fractional carry) once dead or full. */
export function regenPlayerHealth(dt: number): void {
  if (playerHealth <= 0 || playerHealth >= PLAYER_MAX_HEALTH) {
    regenTimer = 0
    return
  }
  regenTimer += dt
  while (regenTimer >= REGEN_INTERVAL && playerHealth < PLAYER_MAX_HEALTH) {
    playerHealth = Math.min(PLAYER_MAX_HEALTH, playerHealth + 1)
    regenTimer -= REGEN_INTERVAL
  }
}

/** Checked once per frame from main.ts's animate(), after updateNpcs(). Removes every NPC whose
 *  health has reached 0 from both the scene and NPC-1's live list. Iterates a snapshot, not the
 *  live array directly, since removeNpc() splices the live array in place. */
export function checkNpcDeaths(scene: THREE.Scene): void {
  for (const npc of [...getNpcs()]) {
    if (npc.health <= 0) {
      scene.remove(npc.mesh)
      removeNpc(npc.id)
    }
  }
}

// Melee (spear) + hostile-NPC contact damage (combat2-inv_plan.md, Challenge-confirmed). Both
// entry points below call straight into applyDamage/damagePlayer/damageNpc above — no new damage
// logic, just hit detection and range/cooldown gating.

const CONTACT_RANGE = 1.5 // blocks — feet-to-feet 3D distance
const CONTACT_DAMAGE = 5
const CONTACT_TICK_INTERVAL = 1 // seconds between hits from the same hostile NPC

const contactCooldowns = new Map<number, number>() // npc id -> seconds remaining until next tick

/** Checked once per frame from main.ts's animate(), BEFORE checkPlayerDeath/checkNpcDeaths (same
 *  ordering requirement COMBAT-1's own Challenge noted for any future damage-dealing hook).
 *  Every hostile NPC within CONTACT_RANGE of the player deals CONTACT_DAMAGE once per
 *  CONTACT_TICK_INTERVAL seconds — ticks per-NPC, so two hostile NPCs in range both hit on their
 *  own independent 1s cadence, not gated on each other. */
export function applyHostileContactDamage(player: PlayerController, dt: number): void {
  const { x, y, z } = player.getState() // feet position — matches npc.position (also feet-based)
  for (const npc of getNpcs()) {
    if (!npc.hostile) continue
    const remaining = (contactCooldowns.get(npc.id) ?? 0) - dt
    if (remaining > 0) {
      contactCooldowns.set(npc.id, remaining)
      continue
    }
    const dist = Math.hypot(npc.position.x - x, npc.position.y - y, npc.position.z - z)
    if (dist <= CONTACT_RANGE) {
      damagePlayer(CONTACT_DAMAGE)
      contactCooldowns.set(npc.id, CONTACT_TICK_INTERVAL)
    } else {
      contactCooldowns.set(npc.id, 0) // out of range — next entry into range ticks immediately
    }
  }
}

// "They can also fight each other" — direct player feedback. Same shape as
// applyHostileContactDamage above, just NPC-vs-NPC: every hostile person within CONTACT_RANGE of a
// non-hostile NPC (person or animal) deals CONTACT_DAMAGE on the same per-pair 1s cadence. npc.ts's
// updateNpcs (nearestHuntTarget) is what actually walks hostiles into range of prey.
const npcContactCooldowns = new Map<string, number>() // `${attackerId}:${targetId}` -> seconds remaining

/** Checked once per frame from main.ts's animate(), same ordering requirement as
 *  applyHostileContactDamage (must run before checkNpcDeaths). */
export function applyHostileNpcContactDamage(dt: number): void {
  const npcs = getNpcs()
  for (const attacker of npcs) {
    if (!attacker.hostile) continue
    for (const target of npcs) {
      if (target.hostile || target.id === attacker.id) continue
      const key = `${attacker.id}:${target.id}`
      const remaining = (npcContactCooldowns.get(key) ?? 0) - dt
      if (remaining > 0) {
        npcContactCooldowns.set(key, remaining)
        continue
      }
      const dist = Math.hypot(
        attacker.position.x - target.position.x,
        attacker.position.y - target.position.y,
        attacker.position.z - target.position.z,
      )
      if (dist <= CONTACT_RANGE) {
        damageNpc(target, CONTACT_DAMAGE, attacker.position)
        npcContactCooldowns.set(key, CONTACT_TICK_INTERVAL)
      } else {
        npcContactCooldowns.set(key, 0) // out of range — next entry into range ticks immediately
      }
    }
  }
}

const MELEE_RANGE = 3 // blocks, eye-position to NPC-center 3D distance
const MELEE_ANGLE_COS = Math.cos((30 * Math.PI) / 180) // 30° half-angle reach cone
const SPEAR_DAMAGE = 25 // one-shots a full-health NPC (NPC_MAX_HEALTH = 20)
// Sword: a cheaper, weaker melee alternative to the spear — 2 hits kill instead of 1. Per direct
// player feedback, "make it so you can create more things."
const SWORD_DAMAGE = 12
const MELEE_DAMAGE: Partial<Record<EquipmentType, number>> = {
  [EquipmentType.SPEAR]: SPEAR_DAMAGE,
  [EquipmentType.SWORD]: SWORD_DAMAGE,
}

/** Melee hit test: is a melee weapon (spear or sword) selected, and is there an NPC within
 *  MELEE_RANGE along roughly where the player is looking? No block-DDA raycast reuse needed — a
 *  flat distance+angle check against every live NPC is cheap at NPC_COUNT = 4. Picks the nearest
 *  qualifying NPC if more than one is in the cone. Returns true (and applies damage) iff a hit
 *  landed, so the caller (interact.ts) can skip block-breaking on a hit. */
export function tryMeleeHit(view: PlayerView, selectedItem: Item): boolean {
  if (selectedItem.kind !== 'equipment') return false
  const damage = MELEE_DAMAGE[selectedItem.equipmentType]
  if (damage === undefined) return false
  let target: Npc | null = null
  let targetDist = Infinity
  for (const npc of getNpcs()) {
    const dx = npc.mesh.position.x - view.position.x
    const dy = npc.mesh.position.y - view.position.y
    const dz = npc.mesh.position.z - view.position.z
    const dist = Math.hypot(dx, dy, dz)
    if (dist === 0 || dist > MELEE_RANGE) continue
    const dot = (dx * view.direction.x + dy * view.direction.y + dz * view.direction.z) / dist
    if (dot < MELEE_ANGLE_COS) continue // outside the 30° reach cone
    if (dist < targetDist) {
      target = npc
      targetDist = dist
    }
  }
  if (target === null) return false
  damageNpc(target, damage, view.position)
  return true
}
