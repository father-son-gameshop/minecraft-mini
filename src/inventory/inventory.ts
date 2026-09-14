import { BlockType } from '../world'

// inventory1-inv_plan.md §1: 9 hotbar slots, no separate backpack/storage grid.
export interface InventorySlot {
  type: BlockType // never BlockType.AIR — an empty slot is `null`, not a zero-count slot
  count: number // 1..64 inclusive
}

export type Slot = InventorySlot | null

const SLOT_COUNT = 9
const STACK_LIMIT = 64

// A plain module-level array + index, not a class — same rationale INTERACT-1 used for
// `selectedBlockType`: single local player, no multiplayer state sync, no persistence needed.
const slots: Slot[] = new Array(SLOT_COUNT).fill(null)
let activeSlot = 0 // index 0-8, selected via number keys 1-9 (key "1" → index 0)

/** Adds one item of `type` to the first slot that already holds `type` with room, else the first
 *  empty slot. Returns true if added, false if discarded (inventory full — §4). */
export function addItem(type: BlockType): boolean {
  const existing = slots.findIndex((s) => s !== null && s.type === type && s.count < STACK_LIMIT)
  if (existing !== -1) {
    slots[existing]!.count++
    return true
  }
  const empty = slots.findIndex((s) => s === null)
  if (empty !== -1) {
    slots[empty] = { type, count: 1 }
    return true
  }
  return false // full — caller discards, see §4
}

/** Removes one item from the active slot. No-ops (returns false) if the active slot is empty —
 *  the caller (interact.ts place-handler) uses this to skip world.setBlock on empty. */
export function removeFromActiveSlot(): boolean {
  const slot = slots[activeSlot]
  if (slot === null) return false
  slot.count--
  if (slot.count === 0) slots[activeSlot] = null
  return true
}

export function getActiveSlotType(): BlockType | null {
  const slot = slots[activeSlot]
  return slot === null ? null : slot.type
}

export function setActiveSlot(index: number): void {
  if (index < 0 || index >= SLOT_COUNT) return
  activeSlot = index
}

export function getSlots(): readonly Slot[] {
  return slots
}

export function getActiveIndex(): number {
  return activeSlot
}

/** Bulk-replaces all slot contents (load-time restore only). `newSlots` must be exactly
 *  SLOT_COUNT entries — the caller (persist.ts) is responsible for producing a well-formed array;
 *  this does not re-validate stack limits or block types since it's only ever fed data this same
 *  module produced via getSlots(). */
export function setSlots(newSlots: Slot[]): void {
  for (let i = 0; i < SLOT_COUNT; i++) slots[i] = newSlots[i] ?? null
}

/** Removes `count` total items of `type` from across all slots (not just the active one).
 *  Atomic: if the inventory doesn't hold at least `count` of `type` in total, no slots are
 *  mutated and this returns false. Otherwise consumes from slots front-to-back (lowest index
 *  first), emptying a slot (sets it to null) when its count reaches 0, and returns true. */
export function removeItemsOfType(type: BlockType, count: number): boolean {
  const total = slots.reduce((sum, s) => (s !== null && s.type === type ? sum + s.count : sum), 0)
  if (total < count) return false
  let remaining = count
  for (let i = 0; i < slots.length && remaining > 0; i++) {
    const slot = slots[i]
    if (slot === null || slot.type !== type) continue
    const take = Math.min(slot.count, remaining)
    slot.count -= take
    remaining -= take
    if (slot.count === 0) slots[i] = null
  }
  return true
}
