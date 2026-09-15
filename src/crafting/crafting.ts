import { addItem, getSlots, removeItemsOfItem } from '../inventory'
import { itemsEqual, maxStackFor } from '../items'
import type { Recipe } from './recipes'

/** True if the inventory currently holds enough of every input ingredient (summed across all
 *  slots) to craft `recipe`. Used by the UI to enable/disable each recipe's craft button. */
export function canCraft(recipe: Recipe): boolean {
  return recipe.inputs.every((ing) => {
    const total = getSlots().reduce(
      (sum, s) => (s !== null && itemsEqual(s.item, ing.item) ? sum + s.count : sum),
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

  const outLimit = maxStackFor(recipe.output.item)
  const matchingRoom = getSlots().reduce(
    (sum, s) => (s !== null && itemsEqual(s.item, recipe.output.item) ? sum + (outLimit - s.count) : sum),
    0,
  )
  const emptySlots = getSlots().filter((s) => s === null).length
  const outputCapacity = matchingRoom + emptySlots * outLimit
  if (outputCapacity < recipe.output.count) return false

  for (const ing of recipe.inputs) {
    removeItemsOfItem(ing.item, ing.count) // safe: canCraft already verified totals
  }
  for (let i = 0; i < recipe.output.count; i++) {
    addItem(recipe.output.item)
  }
  return true
}
