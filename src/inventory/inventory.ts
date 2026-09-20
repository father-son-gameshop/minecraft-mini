import type { Item } from '../items'
import { itemsEqual, maxStackFor } from '../items'

// inventory1-inv_plan.md §1: 9 hotbar slots, no separate backpack/storage grid.
export interface InventorySlot {
  item: Item // never a BlockType.AIR block item — an empty slot is `null`, not a zero-count slot
  count: number // 1..maxStackFor(item) inclusive
}

export type Slot = InventorySlot | null

export const SLOT_COUNT = 20 // 9 hotbar slots (number-key selectable) + 11 storage-only slots

// A plain module-level array + index, not a class — same rationale INTERACT-1 used for
// `selectedBlockType`: single local player, no multiplayer state sync, no persistence needed.
const slots: Slot[] = new Array(SLOT_COUNT).fill(null)
let activeSlot = 0 // index 0-8, selected via number keys 1-9 (key "1" → index 0)

/** Adds one `item` to the first slot that already holds it with room, else the first empty slot.
 *  Returns true if added, false if discarded (inventory full — §4). */
export function addItem(item: Item): boolean {
  const limit = maxStackFor(item)
  const existing = slots.findIndex((s) => s !== null && itemsEqual(s.item, item) && s.count < limit)
  if (existing !== -1) {
    slots[existing]!.count++
    return true
  }
  const empty = slots.findIndex((s) => s === null)
  if (empty !== -1) {
    slots[empty] = { item, count: 1 }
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

export function getActiveItem(): Item | null {
  const slot = slots[activeSlot]
  return slot === null ? null : slot.item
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
 *  this does not re-validate stack limits or item types since it's only ever fed data this same
 *  module produced via getSlots(). */
export function setSlots(newSlots: Slot[]): void {
  for (let i = 0; i < SLOT_COUNT; i++) slots[i] = newSlots[i] ?? null
}

/** Removes `count` total of `item` from across all slots (not just the active one). Atomic: if
 *  the inventory doesn't hold at least `count` of `item` in total, no slots are mutated and this
 *  returns false. Otherwise consumes from slots front-to-back (lowest index first), emptying a
 *  slot (sets it to null) when its count reaches 0, and returns true. */
export function removeItemsOfItem(item: Item, count: number): boolean {
  const total = slots.reduce((sum, s) => (s !== null && itemsEqual(s.item, item) ? sum + s.count : sum), 0)
  if (total < count) return false
  let remaining = count
  for (let i = 0; i < slots.length && remaining > 0; i++) {
    const slot = slots[i]
    if (slot === null || !itemsEqual(slot.item, item)) continue
    const take = Math.min(slot.count, remaining)
    slot.count -= take
    remaining -= take
    if (slot.count === 0) slots[i] = null
  }
  return true
}
