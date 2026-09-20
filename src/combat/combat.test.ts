import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import type { PlayerController, PlayerView } from '../player'
import type { Npc } from '../npc'
import { spawnNpcs, getNpcs } from '../npc'
import type { GetBlock } from '../player/collision'
import { EquipmentType, type Item } from '../items'
import { addItem, getSlots, removeFromActiveSlot, setActiveSlot } from '../inventory'
import {
  applyDamage,
  applyHostileContactDamage,
  applyHostileNpcContactDamage,
  ARMOR_DAMAGE_REDUCTION,
  checkNpcDeaths,
  checkPlayerDeath,
  damageNpc,
  damagePlayer,
  getPlayerHealth,
  hasArmorEquipped,
  PLAYER_MAX_HEALTH,
  REGEN_INTERVAL,
  regenPlayerHealth,
  tryMeleeHit,
} from './combat'

function armor() {
  return { kind: 'equipment' as const, equipmentType: EquipmentType.STONE_CHEST }
}

function fakePlayer() {
  const state = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 }
  return { setState: (s: typeof state) => Object.assign(state, s), _state: state } as unknown as PlayerController & {
    _state: typeof state
  }
}

// Inventory and playerHealth are module-level state — drain both between tests, same precedent
// inventory.test.ts already uses for slots.
beforeEach(() => {
  getSlots().forEach((_, i) => {
    setActiveSlot(i)
    while (removeFromActiveSlot()) {
      /* drain */
    }
  })
  setActiveSlot(0)
  // Force playerHealth back to PLAYER_MAX_HEALTH via the public API (no dedicated reset export —
  // damagePlayer with overkill zeroes it, then checkPlayerDeath's death rule resets to max).
  damagePlayer(Number.POSITIVE_INFINITY)
  checkPlayerDeath(fakePlayer(), { x: 0, y: 0, z: 0 })
  // regenTimer is also module-level state with no dedicated reset export — regenPlayerHealth's own
  // "full health" branch resets it as a side effect, so one no-op call while health is at max
  // (just set above) flushes any accumulated timer left over from a previous test.
  regenPlayerHealth(0)
})

describe('applyDamage', () => {
  it('floors at 0 when currentHealth is already 0 — never goes negative', () => {
    expect(applyDamage(0, 5, 0)).toBe(0)
  })

  it('floors at 0 on massive overkill damage, not a large negative number', () => {
    expect(applyDamage(20, 100, 0)).toBe(0)
  })

  it('floors effective damage at 0 when armorReduction exceeds the raw hit — armor cannot heal', () => {
    expect(applyDamage(50, 2, 4)).toBe(50)
  })

  it('is idempotent on repeated calls with currentHealth already at 0', () => {
    let health = 0
    health = applyDamage(health, 7)
    health = applyDamage(health, 7)
    health = applyDamage(health, 7)
    expect(health).toBe(0)
  })

  it('subtracts a normal hit correctly with no armor', () => {
    expect(applyDamage(20, 5, 0)).toBe(15)
  })

  it('subtracts a reduced hit correctly when armor is smaller than the raw damage', () => {
    expect(applyDamage(20, 10, 4)).toBe(14)
  })
})

describe('hasArmorEquipped', () => {
  it('is false when the inventory holds no STONE_CHEST item', () => {
    expect(hasArmorEquipped()).toBe(false)
  })

  it('is true when a STONE_CHEST item is anywhere in the hotbar slots', () => {
    addItem(armor())
    expect(hasArmorEquipped()).toBe(true)
  })
})

describe('damagePlayer', () => {
  it('applies full damage (no reduction) when no armor is in the inventory', () => {
    const before = getPlayerHealth()
    const after = damagePlayer(10)
    expect(after).toBe(before - 10)
  })

  it('applies armor-reduced damage when a STONE_CHEST item is in the inventory', () => {
    addItem(armor())
    const before = getPlayerHealth()
    const after = damagePlayer(10)
    expect(after).toBe(before - (10 - ARMOR_DAMAGE_REDUCTION))
  })
})

describe('checkPlayerDeath / respawn', () => {
  it('does nothing while health is above 0', () => {
    const player = fakePlayer()
    const fired = checkPlayerDeath(player, { x: 1, y: 2, z: 3 })
    expect(fired).toBe(false)
    expect(player._state).toEqual({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0 })
  })

  it('resets health to PLAYER_MAX_HEALTH and teleports to spawn once health hits 0', () => {
    damagePlayer(Number.POSITIVE_INFINITY)
    expect(getPlayerHealth()).toBe(0)

    const player = fakePlayer()
    const fired = checkPlayerDeath(player, { x: 5, y: 6, z: 7 })

    expect(fired).toBe(true)
    expect(getPlayerHealth()).toBe(PLAYER_MAX_HEALTH)
    expect(player._state).toEqual({ x: 5, y: 6, z: 7, yaw: 0, pitch: 0 })
  })
})

// Direct player feedback: "make it so you can slowly gain health."
describe('regenPlayerHealth', () => {
  it('does not add any health before a full REGEN_INTERVAL has accumulated', () => {
    damagePlayer(10)
    const before = getPlayerHealth()

    regenPlayerHealth(REGEN_INTERVAL - 0.01)

    expect(getPlayerHealth()).toBe(before)
  })

  it('adds exactly +1 HP once REGEN_INTERVAL seconds accumulate, carrying the remainder', () => {
    damagePlayer(10)
    const before = getPlayerHealth()

    regenPlayerHealth(REGEN_INTERVAL * 0.6)
    expect(getPlayerHealth()).toBe(before) // not yet — under one full interval

    regenPlayerHealth(REGEN_INTERVAL * 0.4) // completes the interval (0.6 + 0.4 = 1.0x)
    expect(getPlayerHealth()).toBe(before + 1)
  })

  it('never regenerates past PLAYER_MAX_HEALTH even with a huge accumulated dt', () => {
    damagePlayer(1) // one point below max
    expect(getPlayerHealth()).toBe(PLAYER_MAX_HEALTH - 1)

    regenPlayerHealth(REGEN_INTERVAL * 50) // far more ticks' worth of time than needed

    expect(getPlayerHealth()).toBe(PLAYER_MAX_HEALTH)
  })

  it('does not regenerate a dead player (health 0)', () => {
    damagePlayer(Number.POSITIVE_INFINITY) // zeroes health; deliberately not calling checkPlayerDeath
    expect(getPlayerHealth()).toBe(0)

    regenPlayerHealth(REGEN_INTERVAL * 10)

    expect(getPlayerHealth()).toBe(0)
  })
})

describe('damageNpc', () => {
  it('applies unarmored damage directly to npc.health, floored at 0', () => {
    const npc = { health: 20 } as unknown as Npc
    expect(damageNpc(npc, 5)).toBe(15)
    expect(damageNpc(npc, 100)).toBe(0)
    expect(damageNpc(npc, 5)).toBe(0) // idempotent once dead
  })

  // "Make them respond" — direct player feedback: a hit that doesn't kill marks the NPC as
  // fleeing the source (npc.ts's markNpcHurt/updateNpcs actually does the running).
  it('marks a surviving NPC as fleeing the given sourcePos', () => {
    const npc = { health: 20, fleeTimer: 0, fleeFrom: null } as unknown as Npc
    damageNpc(npc, 5, { x: 3, z: 4 })
    expect(npc.fleeTimer).toBeGreaterThan(0)
    expect(npc.fleeFrom).toEqual({ x: 3, z: 4 })
  })

  it('does not mark a killed NPC as fleeing', () => {
    const npc = { health: 5, fleeTimer: 0, fleeFrom: null } as unknown as Npc
    damageNpc(npc, 100, { x: 3, z: 4 })
    expect(npc.fleeTimer).toBe(0)
    expect(npc.fleeFrom).toBeNull()
  })
})

// VERIFY (Phase 24) adversarial addition — not in IMPL's own test file. checkNpcDeaths had ZERO
// test coverage: no test constructed real NPCs, killed a subset, and confirmed only the dead ones
// are removed from both the scene and NPC-1's live list, or that repeated-rapid-fire damage across
// overlapping frames (multiple checkNpcDeaths calls, matching the Challenge's stated overlap
// concern) doesn't double-remove or throw on an already-gone NPC.
describe('checkNpcDeaths', () => {
  const flatFloor: GetBlock = (_x, y, _z) => (y === 0 ? 1 : 0)

  function fakeScene() {
    return { remove: vi.fn() } as unknown as THREE.Scene
  }

  it('removes only the NPCs at 0 health, from both the scene and the live list, leaving survivors untouched', () => {
    const npcs = spawnNpcs(flatFloor)
    expect(npcs.length).toBeGreaterThanOrEqual(2)

    // Capture identity BEFORE calling checkNpcDeaths — `npcs` is the live mutable array (same
    // reference getNpcs() returns), and removeNpc() splices it in place, so indexing into `npcs`
    // AFTER the call would silently read whatever shifted into that slot, not the removed NPC.
    const deadId = npcs[0].id
    const deadMesh = npcs[0].mesh
    const aliveId = npcs[1].id
    npcs[0].health = 0 // dead
    npcs[1].health = 5 // alive

    const scene = fakeScene()
    checkNpcDeaths(scene)

    expect(scene.remove).toHaveBeenCalledTimes(1)
    expect(scene.remove).toHaveBeenCalledWith(deadMesh)
    const remainingIds = getNpcs().map((n) => n.id)
    expect(remainingIds).not.toContain(deadId)
    expect(remainingIds).toContain(aliveId)
  })

  it('is safe to call again after removal — no double-removal, no throw, on an already-gone NPC', () => {
    const npcs = spawnNpcs(flatFloor)
    npcs[0].health = 0

    const scene = fakeScene()
    checkNpcDeaths(scene) // removes the dead NPC
    expect(scene.remove).toHaveBeenCalledTimes(1)

    expect(() => checkNpcDeaths(scene)).not.toThrow()
    expect(scene.remove).toHaveBeenCalledTimes(1) // no second removal attempt — already gone
  })
})

// COMBAT-2 (combat2-inv_plan.md) — melee (spear) hit detection + hostile-NPC contact damage.

describe('tryMeleeHit', () => {
  const flatFloor: GetBlock = (_x, y, _z) => (y === 0 ? 1 : 0)

  function spear(): Item {
    return { kind: 'equipment', equipmentType: EquipmentType.SPEAR }
  }
  function shovel(): Item {
    return { kind: 'equipment', equipmentType: EquipmentType.SHOVEL }
  }

  /** A PlayerView positioned at `pos`, looking exactly at `target` (dot === 1, dead center of the
   *  reach cone) — isolates the range/item checks from the angle check in most tests. */
  function viewAt(pos: THREE.Vector3, target: THREE.Vector3): PlayerView {
    return { position: pos, direction: target.clone().sub(pos).normalize() }
  }

  it('hits an in-range, in-cone SPEAR target and one-shots a 20-HP NPC (SPEAR_DAMAGE=25)', () => {
    const npcs = spawnNpcs(flatFloor)
    const npc = npcs[0]
    const npcPos = npc.mesh.position.clone()
    const eye = npcPos.clone().add(new THREE.Vector3(0, 0, -2)) // 2 blocks away, within MELEE_RANGE=3

    expect(tryMeleeHit(viewAt(eye, npcPos), spear())).toBe(true)
    expect(npc.health).toBe(0) // 20 - 25, floored at 0
  })

  it('misses when the target is beyond MELEE_RANGE (3 blocks)', () => {
    const npcs = spawnNpcs(flatFloor)
    const npc = npcs[0]
    const npcPos = npc.mesh.position.clone()
    const eye = npcPos.clone().add(new THREE.Vector3(0, 0, -5)) // out of range

    expect(tryMeleeHit(viewAt(eye, npcPos), spear())).toBe(false)
    expect(npc.health).toBe(20)
  })

  it('misses when the target is in range but outside the 30° reach cone', () => {
    const npcs = spawnNpcs(flatFloor)
    const npc = npcs[0]
    const npcPos = npc.mesh.position.clone()
    const eye = npcPos.clone().add(new THREE.Vector3(0, 0, -2))
    const view: PlayerView = { position: eye, direction: new THREE.Vector3(1, 0, 0) } // looking sideways, ~90° off

    expect(tryMeleeHit(view, spear())).toBe(false)
    expect(npc.health).toBe(20)
  })

  it('misses when a non-SPEAR item is selected, even directly facing an in-range NPC', () => {
    const npcs = spawnNpcs(flatFloor)
    const npc = npcs[0]
    const npcPos = npc.mesh.position.clone()
    const eye = npcPos.clone().add(new THREE.Vector3(0, 0, -2))

    expect(tryMeleeHit(viewAt(eye, npcPos), shovel())).toBe(false)
    expect(npc.health).toBe(20)
  })
})

describe('applyHostileContactDamage', () => {
  const flatFloor: GetBlock = (_x, y, _z) => (y === 0 ? 1 : 0)
  const CONTACT_DAMAGE = 5 // combat2-inv_plan.md §2 — not exported, mirrored here for assertions

  function fakePlayerAt(x: number, y: number, z: number): PlayerController {
    return {
      getState: () => ({ x, y, z, yaw: 0, pitch: 0 }),
      setState: () => {},
    } as unknown as PlayerController
  }

  let npcs: Npc[]

  beforeEach(() => {
    npcs = spawnNpcs(flatFloor)
    // contactCooldowns is a module-level Map keyed by npc.id, and ids are stable (0..NPC_COUNT-1)
    // across every spawnNpcs() call — so a prior test's cooldown state would otherwise leak in.
    // Force every hostile NPC's cooldown to 0 via a huge dt against a far-away player (takes the
    // "out of range" branch, which resets the entry to 0) before each test.
    applyHostileContactDamage(fakePlayerAt(9999, 9999, 9999), 1_000_000)
    damagePlayer(Number.POSITIVE_INFINITY)
    checkPlayerDeath(fakePlayerAt(0, 0, 0), { x: 0, y: 0, z: 0 })
  })

  it('damages the player from a nearby hostile NPC once its cooldown has expired', () => {
    const hostile = npcs.find((n) => n.hostile)!
    const player = fakePlayerAt(hostile.position.x, hostile.position.y, hostile.position.z + 0.5)

    const before = getPlayerHealth()
    applyHostileContactDamage(player, 0)
    expect(getPlayerHealth()).toBe(before - CONTACT_DAMAGE)
  })

  it('does not re-damage the player again before the 1s cooldown expires', () => {
    const hostile = npcs.find((n) => n.hostile)!
    const player = fakePlayerAt(hostile.position.x, hostile.position.y, hostile.position.z + 0.5)

    applyHostileContactDamage(player, 0) // first tick fires (cooldown was pre-reset to 0)
    const afterFirstHit = getPlayerHealth()
    applyHostileContactDamage(player, 0.1) // well inside the 1s cooldown window
    expect(getPlayerHealth()).toBe(afterFirstHit)
  })

  it('never damages the player from a non-hostile NPC even standing at contact range', () => {
    const passive = npcs.find((n) => !n.hostile)!
    const player = fakePlayerAt(passive.position.x, passive.position.y, passive.position.z + 0.5)

    const before = getPlayerHealth()
    applyHostileContactDamage(player, 0)
    expect(getPlayerHealth()).toBe(before)
  })

  it('does not damage the player when the hostile NPC is outside CONTACT_RANGE (1.5 blocks)', () => {
    const hostile = npcs.find((n) => n.hostile)!
    const player = fakePlayerAt(hostile.position.x, hostile.position.y, hostile.position.z + 5)

    const before = getPlayerHealth()
    applyHostileContactDamage(player, 0)
    expect(getPlayerHealth()).toBe(before)
  })

  // VERIFY (Phase 28) adversarial addition — not in IMPL's own test file. Initial hypothesis (an
  // oscillation exploit: stepping out of range early-resets an active cooldown, allowing ticks
  // faster than once per second) was tested and found FALSE — the "out of range" reset branch in
  // combat.ts is only reached once `remaining > 0` is false, i.e. only when the cooldown has
  // ALREADY naturally counted down to 0. An active (still-counting-down) cooldown is untouched by
  // range transitions; two calls at dt=0.1 each while still within the 1s window produced only the
  // original single tick (confirmed empirically below), not two. This test instead verifies the
  // real, correct behavior the reset branch exists for: if the cooldown expires WHILE the player is
  // out of range, it's left "ready" (0) rather than starting a fresh full-interval wait, so the very
  // next time the player re-enters range it ticks immediately — not delayed by however long they
  // happened to be out of range.
  it('does not stack extra delay: a cooldown that expires while out of range ticks immediately on the next re-entry', () => {
    const hostile = npcs.find((n) => n.hostile)!
    const inRange = fakePlayerAt(hostile.position.x, hostile.position.y, hostile.position.z + 0.5)
    const outOfRange = fakePlayerAt(hostile.position.x, hostile.position.y, hostile.position.z + 5)

    const before = getPlayerHealth()
    applyHostileContactDamage(inRange, 0) // tick 1 — cooldown starts at CONTACT_TICK_INTERVAL (1s)
    applyHostileContactDamage(outOfRange, 1) // out of range for exactly the full cooldown window —
    // remaining hits exactly 0 while out of range, taking the reset-to-0 branch (not a fresh wait)
    applyHostileContactDamage(inRange, 0) // re-enter immediately — must tick right away, no extra delay
    expect(getPlayerHealth()).toBe(before - CONTACT_DAMAGE * 2)
  })

  it('an ACTIVE (not-yet-expired) cooldown is unaffected by stepping out of range mid-countdown — no early reset, no double-tick', () => {
    const hostile = npcs.find((n) => n.hostile)!
    const inRange = fakePlayerAt(hostile.position.x, hostile.position.y, hostile.position.z + 0.5)
    const outOfRange = fakePlayerAt(hostile.position.x, hostile.position.y, hostile.position.z + 5)

    const before = getPlayerHealth()
    applyHostileContactDamage(inRange, 0) // tick 1 — cooldown starts at 1s
    applyHostileContactDamage(outOfRange, 0.1) // still 0.9s of active cooldown left — no reset
    applyHostileContactDamage(inRange, 0.1) // still within the original 1s window — must NOT tick again
    expect(getPlayerHealth()).toBe(before - CONTACT_DAMAGE) // exactly one tick, not two
  })
})

// "They can also fight each other" — direct player feedback. Same cooldown/range shape as
// applyHostileContactDamage above, just hostile-NPC-vs-non-hostile-NPC instead of vs. the player.
describe('applyHostileNpcContactDamage', () => {
  const flatFloor: GetBlock = (_x, y, _z) => (y === 0 ? 1 : 0)
  const CONTACT_DAMAGE = 5 // mirrored from combat.ts, same as the block above

  it('damages a nearby non-hostile NPC from a hostile NPC once in contact range', () => {
    const npcs = spawnNpcs(flatFloor)
    const hostile = npcs.find((n) => n.hostile)!
    const prey = npcs.find((n) => !n.hostile)!
    prey.position = { x: hostile.position.x, y: hostile.position.y, z: hostile.position.z + 0.5 }

    applyHostileNpcContactDamage(0)
    expect(prey.health).toBe(20 - CONTACT_DAMAGE)
  })

  it('never damages another hostile NPC standing at contact range (hostiles only prey on non-hostiles)', () => {
    const npcs = spawnNpcs(flatFloor)
    const [a, b] = npcs.filter((n) => n.hostile)
    b.position = { x: a.position.x, y: a.position.y, z: a.position.z + 0.5 }

    applyHostileNpcContactDamage(0)
    expect(a.health).toBe(20)
    expect(b.health).toBe(20)
  })

  it('does not damage a non-hostile NPC outside CONTACT_RANGE', () => {
    const npcs = spawnNpcs(flatFloor)
    const hostile = npcs.find((n) => n.hostile)!
    const prey = npcs.find((n) => !n.hostile)!
    prey.position = { x: hostile.position.x, y: hostile.position.y, z: hostile.position.z + 5 }

    applyHostileNpcContactDamage(0)
    expect(prey.health).toBe(20)
  })
})
