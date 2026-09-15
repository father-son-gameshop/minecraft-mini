import type { ChangedBlock } from '../world'
import { World } from '../world'
import { getSlots, getActiveIndex, type Slot } from '../inventory'
import type { Item } from '../items'
import { PlayerController, type PlayerState } from '../player'

// persist1-inv_plan.md §1: versioned in the key name itself so a future incompatible schema
// change ships under a new key (-v2) rather than reconciling mixed old/new data under one key.
export const SAVE_KEY = 'minecraft-mini-save-v1'
export const SAVE_VERSION = 1

export interface SaveData {
  version: number
  seed: number
  changedBlocks: ChangedBlock[]
  inventory: {
    slots: Slot[]
    activeIndex: number
  }
  player: PlayerState
}

/** Structural item validator — checks shape/primitive-types only, not registry membership. An
 *  equipment id not present in EQUIPMENT_DEFS is still "valid" here (§5 of the ITEMS-1 plan):
 *  every read site defensively falls back (`equipmentDef(...)?.x ?? fallback`), so a structurally
 *  well-formed but unregistered item can't crash anything downstream. */
function isValidItem(v: unknown): v is Item {
  if (typeof v !== 'object' || v === null) return false
  const it = v as Record<string, unknown>
  if (it.kind === 'block') return typeof it.blockType === 'number'
  if (it.kind === 'equipment') return typeof it.equipmentType === 'string' && it.equipmentType.length > 0
  return false
}

/** An empty slot (`null`) is valid; a non-null slot must have a structurally valid `item` and a
 *  numeric `count` of at least 1. */
function isValidSlot(v: unknown): v is Slot {
  if (v === null) return true
  if (typeof v !== 'object') return false
  const s = v as Record<string, unknown>
  return isValidItem(s.item) && typeof s.count === 'number' && s.count >= 1
}

/** Pure shape/type validation — never throws. Deep-checks every leaf field consumed as a raw
 *  number downstream (player1-inv_plan.md Challenge fix: a save with `player: {}` used to pass
 *  this check and reach PlayerController.setState(), silently assigning `undefined` into
 *  THREE.Vector3 fields with no visible error). `inventory.slots` is now deep-validated too (ITEMS-1:
 *  a malformed generalized Item can no longer be assumed safe — see isValidItem/isValidSlot above).
 *  `changedBlocks` is left at array-level validation only — re-derived in persist1-inv_plan.md's
 *  Challenge section as safe because malformed elements there flow into defensive Map-lookups/
 *  coercing arithmetic, never a crash; unaffected by the item generalization (still block-only). */
export function isValidSaveData(v: unknown): v is SaveData {
  if (typeof v !== 'object' || v === null) return false
  const d = v as Record<string, unknown>
  if (
    d.version !== SAVE_VERSION ||
    typeof d.seed !== 'number' ||
    !Array.isArray(d.changedBlocks) ||
    typeof d.inventory !== 'object' ||
    d.inventory === null ||
    !Array.isArray((d.inventory as Record<string, unknown>).slots) ||
    !((d.inventory as Record<string, unknown>).slots as unknown[]).every(isValidSlot) ||
    typeof (d.inventory as Record<string, unknown>).activeIndex !== 'number' ||
    typeof d.player !== 'object' ||
    d.player === null
  ) {
    return false
  }
  const p = d.player as Record<string, unknown>
  return (
    typeof p.x === 'number' &&
    typeof p.y === 'number' &&
    typeof p.z === 'number' &&
    typeof p.yaw === 'number' &&
    typeof p.pitch === 'number'
  )
}

/** Pure: JSON string -> validated SaveData, or null on any parse/shape failure. Never throws. */
export function deserialize(json: string): SaveData | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    return null
  }
  return isValidSaveData(parsed) ? parsed : null
}

/** Pure: SaveData -> JSON string. */
export function serialize(data: SaveData): string {
  return JSON.stringify(data)
}

export interface Persistence {
  save(): void
  load(): SaveData | null
  reset(): void
}

const DEFAULT_SEED = 1337
const SAVE_INTERVAL_MS = 5000

/** Wires save/load/reset for one World + PlayerController pair, plus the interval/beforeunload
 *  save triggers (started once, here) — kept as a closure factory (not a bare module importing
 *  main.ts's locals) so persist.ts has no import-cycle risk back into main.ts. */
export function initPersistence(world: World, player: PlayerController): Persistence {
  let currentSeed = DEFAULT_SEED

  function save(): void {
    const data: SaveData = {
      version: SAVE_VERSION,
      seed: currentSeed,
      changedBlocks: world.getChangedBlocks(),
      inventory: { slots: [...getSlots()], activeIndex: getActiveIndex() },
      player: player.getState(),
    }
    try {
      localStorage.setItem(SAVE_KEY, serialize(data))
    } catch {
      // ponytail: localStorage can throw (quota exceeded, private-browsing mode). Save silently
      // no-ops on failure — a dropped save isn't worth surfacing UI for in this MVP. Upgrade path:
      // a one-line toast if this ever gets reported as confusing in practice.
    }
  }

  function load(): SaveData | null {
    let raw: string | null
    try {
      raw = localStorage.getItem(SAVE_KEY)
    } catch {
      return null // localStorage inaccessible (rare: privacy mode) — fall back to fresh start
    }
    if (raw === null) return null // no save — fresh start
    const data = deserialize(raw)
    if (data !== null) currentSeed = data.seed
    return data
  }

  function reset(): void {
    // Bug found during manual playtest: window.location.reload() below fires 'beforeunload',
    // which was still wired to save() — re-persisting the exact state this function just removed,
    // a split second later, so "Reset World" silently did nothing. Detach the listener first.
    window.removeEventListener('beforeunload', save)
    try {
      localStorage.removeItem(SAVE_KEY)
    } catch {
      // ponytail: same rare-failure case as save() — nothing to clean up if this throws, ignore.
    }
    window.location.reload()
  }

  setInterval(save, SAVE_INTERVAL_MS)
  window.addEventListener('beforeunload', save)

  return { save, load, reset }
}
