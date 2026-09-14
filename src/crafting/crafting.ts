import { addItem, getSlots, removeItemsOfType } from '../inventory'
import type { Recipe } from './recipes'

const STACK_LIMIT = 64 // ponytail: duplicates inventory.ts's private STACK_LIMIT; export it if a
// third consumer ever needs it — not needed for one (crafting1-inv_plan.md §3).

/** True if the inventory currently holds enough of every input ingredient (summed across all
 *  slots) to craft `recipe`. Used by the UI to enable/disable each recipe's craft button. */
export function canCraft(recipe: Recipe): boolean {
  return recipe.inputs.every((ing) => {
    const total = getSlots().reduce(
      (sum, s) => (s !== null && s.type === ing.type ? sum + s.count : sum),
      0,
    )
    return total >= ing.count
  })
}

/** Attempts to craft `recipe`: consumes all inputs, then adds the output. Returns false and
 *  mutates nothing if `canCraft` would be false, or if the output can't fully fit (checked as
 *  total placement capacity, not just "some slot has room for 1" — recipe #4 outputs 2x WOOD, so a
 *  boolean check would let inputs be consumed while the second unit silently discards). Output
 *  capacity is computed before consuming any input so a too-small inventory aborts cleanly instead
 *  of losing value. */
export function craft(recipe: Recipe): boolean {
  if (!canCraft(recipe)) return false

  const matchingRoom = getSlots().reduce(
    (sum, s) => (s !== null && s.type === recipe.output.type ? sum + (STACK_LIMIT - s.count) : sum),
    0,
  )
  const emptySlots = getSlots().filter((s) => s === null).length
  const outputCapacity = matchingRoom + emptySlots * STACK_LIMIT
  if (outputCapacity < recipe.output.count) return false

  for (const ing of recipe.inputs) {
    removeItemsOfType(ing.type, ing.count) // safe: canCraft already verified totals
  }
  for (let i = 0; i < recipe.output.count; i++) {
    addItem(recipe.output.type)
  }
  return true
}
