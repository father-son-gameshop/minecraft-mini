import type * as THREE from 'three'
import { BlockType, type World } from '../world'
import type { PlayerController } from '../player'
import { raycastBlock } from './raycast'
import { addItem, removeFromActiveSlot, getActiveItem, removeItemsOfItem, renderHotbar } from '../inventory'
import { EquipmentType, type Item } from '../items'
import { createLight, removeLightAt } from '../torch'
import { tryMeleeHit } from '../combat'
import { fireArrow } from '../projectile'

// Placeholder for INVENTORY-1 (interact1-inv_plan.md §5): a plain module-level binding, not a
// reactive store — this game has a single local player, no multiplayer state sync needed.
export let selectedItem: Item = { kind: 'block', blockType: BlockType.STONE }

// TOOLS-1: breaking a block with the shovel selected yields this many units instead of 1.
const SHOVEL_YIELD_MULTIPLIER = 2

/** INVENTORY-1's hotbar-selection handler calls this instead of reassigning the binding directly,
 *  so the integration point is one function call. */
export function setSelectedItem(item: Item): void {
  selectedItem = item
}

/** §6b-direct Completion review fix: switching to an empty hotbar slot must clear any stale
 *  equipment selection, or the melee/shovel-yield/bow-fire checks above keep reading whatever
 *  was selected before — resolving to the same inert block default `selectedItem` starts with
 *  disables all three with no other behavior change (block placement already no-ops on an empty
 *  active slot regardless of `selectedItem`). */
export function resolveHotbarSelection(item: Item | null): Item {
  return item ?? { kind: 'block', blockType: BlockType.STONE }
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
  scene: THREE.Scene,
): void {
  domElement.addEventListener('contextmenu', (e) => e.preventDefault())

  domElement.addEventListener('mousedown', (e) => {
    if (document.pointerLockElement !== domElement) return

    const view = player.getView()

    if (e.button === 0 && tryMeleeHit(view, selectedItem)) return // COMBAT-2: melee first — a hit
    // here must not also break whatever block happens to be behind the NPC.

    const hit = raycastBlock(view.position, view.direction, (x, y, z) => world.getBlock(x, y, z))
    if (!hit) return

    if (e.button === 0) {
      const brokenType = world.getBlock(hit.block.x, hit.block.y, hit.block.z)
      world.setBlock(hit.block.x, hit.block.y, hit.block.z, BlockType.AIR)
      if (brokenType === BlockType.TORCH) {
        removeLightAt(hit.block.x, hit.block.y, hit.block.z, scene)
      }
      const isShovelSelected =
        selectedItem.kind === 'equipment' && selectedItem.equipmentType === EquipmentType.SHOVEL
      const yieldCount = isShovelSelected ? SHOVEL_YIELD_MULTIPLIER : 1
      for (let i = 0; i < yieldCount; i++) addItem({ kind: 'block', blockType: brokenType })
      const active = getActiveItem()
      if (active !== null) setSelectedItem(active)
      renderHotbar() // Phase 24 VERIFY fix: addItem() alone doesn't repaint the DOM overlay.
    } else if (e.button === 2) {
      // COMBAT-3: bow selected fires an arrow instead of placing a block — checked first, with an
      // unconditional return, so this never falls through to the place logic below (ammo or not).
      if (selectedItem.kind === 'equipment' && selectedItem.equipmentType === EquipmentType.BOW) {
        const arrow: Item = { kind: 'equipment', equipmentType: EquipmentType.ARROW }
        if (removeItemsOfItem(arrow, 1)) {
          fireArrow(view.position, view.direction, scene)
          renderHotbar() // arrow count in the hotbar changed
        }
        return // no ammo — no-op, does not fall through to placement
      }
      // ITEMS-1: reject non-block-kind selections as a no-op BEFORE touching inventory — placing a
      // shovel must not consume it. Checked first so the rejection can never partially execute.
      if (selectedItem.kind !== 'block') return
      if (!removeFromActiveSlot()) return // empty active slot — no-op, per inventory1-inv_plan.md §2/§4
      world.setBlock(hit.placeAt.x, hit.placeAt.y, hit.placeAt.z, selectedItem.blockType)
      if (selectedItem.blockType === BlockType.TORCH) {
        createLight(hit.placeAt.x, hit.placeAt.y, hit.placeAt.z, scene)
      }
      renderHotbar() // Phase 24 VERIFY fix: same repaint gap on the place path.
    }
  })
}
