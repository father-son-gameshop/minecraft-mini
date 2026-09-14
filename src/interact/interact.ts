import { BlockType, type World } from '../world'
import type { PlayerController } from '../player'
import { raycastBlock } from './raycast'
import { addItem, removeFromActiveSlot, getActiveSlotType, renderHotbar } from '../inventory'

// Placeholder for INVENTORY-1 (interact1-inv_plan.md §5): a plain module-level binding, not a
// reactive store — this game has a single local player, no multiplayer state sync needed.
export let selectedBlockType: BlockType = BlockType.STONE

/** INVENTORY-1's hotbar-selection handler calls this instead of reassigning the binding directly,
 *  so the integration point is one function call. */
export function setSelectedBlockType(type: BlockType): void {
  selectedBlockType = type
}

/**
 * Wires left-click (break) / right-click (place) on `domElement` using `player`'s view and
 * `world`'s block API (interact1-inv_plan.md §2-3). Suppresses the browser context menu so
 * right-click registers as a place action instead of opening it.
 */
export function setupInteraction(
  domElement: HTMLElement,
  player: PlayerController,
  world: World,
): void {
  domElement.addEventListener('contextmenu', (e) => e.preventDefault())

  domElement.addEventListener('mousedown', (e) => {
    if (document.pointerLockElement !== domElement) return

    const view = player.getView()
    const hit = raycastBlock(view.position, view.direction, (x, y, z) => world.getBlock(x, y, z))
    if (!hit) return

    if (e.button === 0) {
      const brokenType = world.getBlock(hit.block.x, hit.block.y, hit.block.z)
      world.setBlock(hit.block.x, hit.block.y, hit.block.z, BlockType.AIR)
      addItem(brokenType)
      const active = getActiveSlotType()
      if (active !== null) setSelectedBlockType(active)
      renderHotbar() // Phase 24 VERIFY fix: addItem() alone doesn't repaint the DOM overlay.
    } else if (e.button === 2) {
      if (!removeFromActiveSlot()) return // empty active slot — no-op, per inventory1-inv_plan.md §2/§4
      world.setBlock(hit.placeAt.x, hit.placeAt.y, hit.placeAt.z, selectedBlockType)
      renderHotbar() // Phase 24 VERIFY fix: same repaint gap on the place path.
    }
  })
}
