import type { ChangedBlock } from '../world'
import { World } from '../world'
import { getSlots, getActiveIndex, type Slot } from '../inventory'
import type { Item } from '../items'
import { PlayerController, type PlayerState } from '../player'

// Server-side save (save-server-plugin.ts's dev-server middleware) — direct player feedback:
// "need a server side save function, so that I can quit browser and resume." Replaced the
// original localStorage-based persistence (browser-profile-local, gone if you clear site data or
// switch browsers) with a JSON file on disk via this one route.
export const SAVE_ROUTE = '/api/save'
export const SAVE_VERSION = 1
// A built (static, e.g. GitHub Pages) game has no save server, so it keeps the save in this browser.
const STORAGE_KEY = 'minecraft-mini-save'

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
  load(): Promise<SaveData | null>
  reset(): Promise<void>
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
    // sendBeacon, not fetch: must reliably reach the server even from 'beforeunload', where an
    // in-flight fetch can get killed mid-request the instant the page actually unloads — sendBeacon
    // exists specifically to survive that. Same "silently no-op on failure" precedent the old
    // localStorage try/catch set — a dropped save isn't worth surfacing UI for in this MVP.
    try {
      if (import.meta.env.DEV) navigator.sendBeacon(SAVE_ROUTE, new Blob([serialize(data)], { type: 'application/json' }))
      else localStorage.setItem(STORAGE_KEY, serialize(data))
    } catch {
      // sendBeacon can throw (e.g. payload the browser refuses to queue) — ignore, same as above.
    }
  }

  async function load(): Promise<SaveData | null> {
    let json: string
    try {
      if (import.meta.env.DEV) {
        const res = await fetch(SAVE_ROUTE)
        if (!res.ok) return null // 404 = no save on disk yet
        json = await res.text()
      } else json = localStorage.getItem(STORAGE_KEY) ?? ''
    } catch {
      return null // dev server or storage unreachable — fall back to fresh start
    }
    const data = deserialize(json)
    if (data !== null) currentSeed = data.seed
    return data
  }

  async function reset(): Promise<void> {
    // Bug found during manual playtest (localStorage era, same principle here): reload() below
    // fires 'beforeunload', which was still wired to save() — re-persisting the exact state this
    // function just removed, a split second later, so "Reset World" silently did nothing. Detach
    // the listener first.
    window.removeEventListener('beforeunload', save)
    try {
      if (import.meta.env.DEV) await fetch(SAVE_ROUTE, { method: 'DELETE' })
      else localStorage.removeItem(STORAGE_KEY)
    } catch {
      // ponytail: same rare-failure case as save() — nothing to clean up if this throws, ignore.
    }
    window.location.reload()
  }

  setInterval(save, SAVE_INTERVAL_MS)
  window.addEventListener('beforeunload', save)

  return { save, load, reset }
}
