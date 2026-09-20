import type * as THREE from 'three'
import { BlockType, type World } from '../world'
import type { PlayerController } from '../player'
import { raycastBlock, findDoor } from './raycast'
import { addItem, removeFromActiveSlot, getActiveItem, removeItemsOfItem, renderHotbar } from '../inventory'
import { EquipmentType, type Item } from '../items'
import { createLight, removeLightAt } from '../torch'
import { tryMeleeHit } from '../combat'
import { fireArrow } from '../projectile'

// Placeholder for INVENTORY-1 (interact1-inv_plan.md §5): a plain module-level binding, not a
// reactive store — this game has a single local player, no multiplayer state sync needed.
export let selectedItem: Item = { kind: 'block', blockType: BlockType.STONE }

// TOOLS-1: breaking a block with a tool selected yields this many units instead of 1. Pickaxe is a
// pricier tier above shovel (per direct player feedback, "make it so you can create more things").
const YIELD_MULTIPLIER: Partial<Record<EquipmentType, number>> = {
  [EquipmentType.SHOVEL]: 2,
  [EquipmentType.PICKAXE]: 3,
}

// Every block breaks instantly except OBSIDIAN — direct player feedback: "make a special type of
// material that is super strong and takes a long time to break." Left-click on OBSIDIAN starts a
// charge (breakProgress below) instead of breaking it outright; tickBreakProgress (called once per
// frame from main.ts's animate()) accumulates dt while the button stays held AND the crosshair
// stays on that exact block, and only then actually breaks it — same yield/tool-multiplier logic
// the instant path already uses. Looking away or releasing the button loses all progress.
const OBSIDIAN_BREAK_SECONDS = 4
interface BreakProgress {
  x: number
  y: number
  z: number
  elapsed: number
}
let breakProgress: BreakProgress | null = null
let leftMouseDown = false

/** 0..1 while charging through OBSIDIAN, or null when nothing's being mined — read once per frame
 *  by main.ts to drive the mining-progress HUD (ui/miningbar.ts). */
export function getBreakProgress(): number | null {
  return breakProgress === null ? null : Math.min(1, breakProgress.elapsed / OBSIDIAN_BREAK_SECONDS)
}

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

  domElement.addEventListener('mouseup', (e) => {
    if (e.button === 0) {
      leftMouseDown = false
      breakProgress = null // releasing the button loses all mining progress
    }
  })

  domElement.addEventListener('mousedown', (e) => {
    if (document.pointerLockElement !== domElement) return
    if (e.button === 0) leftMouseDown = true

    const view = player.getView()

    if (e.button === 0 && tryMeleeHit(view, selectedItem)) return // COMBAT-2: melee first — a hit
    // here must not also break whatever block happens to be behind the NPC.

    // Doors take priority over whatever's in your hand — right-clicking a door (open or closed)
    // toggles it instead of placing a block onto it or firing an arrow through it. Checked before
    // both, same "interact wins over your held item's default action" precedent the bow-check
    // below already sets. findDoor (not raycastBlock) since an open door is passable and would
    // otherwise be invisible to a normal solid-block raycast. Direct player feedback: "make doors
    // so nobody gets in your house too easily."
    if (e.button === 2) {
      const door = findDoor(view.position, view.direction, (x, y, z) => world.getBlock(x, y, z))
      if (door) {
        const type = world.getBlock(door.x, door.y, door.z)
        world.setBlock(door.x, door.y, door.z, type === BlockType.DOOR ? BlockType.DOOR_OPEN : BlockType.DOOR)
        return
      }
    }

    // COMBAT-3: bow selected fires an arrow instead of placing a block. Checked BEFORE the
    // block-raycast below (and independent of its result) — a bow shot is an aimed ranged attack,
    // not a block-targeting action, so it must work aimed at open sky/a far-off NPC, not just when
    // there happens to be solid terrain within the 5-block block-reach distance. Direct player
    // feedback: right-click was silently doing nothing except when aimed at nearby terrain.
    if (e.button === 2 && selectedItem.kind === 'equipment' && selectedItem.equipmentType === EquipmentType.BOW) {
      const arrow: Item = { kind: 'equipment', equipmentType: EquipmentType.ARROW }
      if (removeItemsOfItem(arrow, 1)) {
        fireArrow(view.position, view.direction, scene)
        renderHotbar() // arrow count in the hotbar changed
      }
      return // no ammo — no-op, does not fall through to placement
    }

    const hit = raycastBlock(view.position, view.direction, (x, y, z) => world.getBlock(x, y, z))
    if (!hit) return

    if (e.button === 0) {
      const brokenType = world.getBlock(hit.block.x, hit.block.y, hit.block.z)
      if (brokenType === BlockType.OBSIDIAN) {
        // Slow break: don't break yet — tickBreakProgress (main.ts's animate()) does the actual
        // breaking once fully charged. A fresh press always restarts the charge from 0.
        breakProgress = { x: hit.block.x, y: hit.block.y, z: hit.block.z, elapsed: 0 }
        return
      }
      world.setBlock(hit.block.x, hit.block.y, hit.block.z, BlockType.AIR)
      if (brokenType === BlockType.TORCH) {
        removeLightAt(hit.block.x, hit.block.y, hit.block.z, scene)
      }
      const yieldCount =
        selectedItem.kind === 'equipment' ? (YIELD_MULTIPLIER[selectedItem.equipmentType] ?? 1) : 1
      for (let i = 0; i < yieldCount; i++) addItem({ kind: 'block', blockType: brokenType })
      const active = getActiveItem()
      if (active !== null) setSelectedItem(active)
      renderHotbar() // Phase 24 VERIFY fix: addItem() alone doesn't repaint the DOM overlay.
    } else if (e.button === 2) {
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

/** Call once per frame from main.ts's animate(), after player.update() (needs the current view).
 *  Accumulates OBSIDIAN break progress while the left button is held and the crosshair stays on
 *  the exact block the charge started on; resets it (loses all progress) the moment either stops
 *  being true. Fires the actual break — same yield/tool-multiplier/hotbar-repaint the instant path
 *  uses — the frame progress reaches OBSIDIAN_BREAK_SECONDS. */
export function tickBreakProgress(player: PlayerController, world: World, dt: number): void {
  if (!leftMouseDown || breakProgress === null) return
  if (document.pointerLockElement === null) {
    breakProgress = null // lost focus (e.g. alt-tab) mid-charge
    return
  }

  const view = player.getView()
  const hit = raycastBlock(view.position, view.direction, (x, y, z) => world.getBlock(x, y, z))
  const stillTargeting =
    hit !== null &&
    hit.block.x === breakProgress.x &&
    hit.block.y === breakProgress.y &&
    hit.block.z === breakProgress.z
  if (!stillTargeting) {
    breakProgress = null // looked away / moved off the block — must restart
    return
  }

  breakProgress.elapsed += dt
  if (breakProgress.elapsed < OBSIDIAN_BREAK_SECONDS) return

  const { x, y, z } = breakProgress
  world.setBlock(x, y, z, BlockType.AIR)
  const yieldCount = selectedItem.kind === 'equipment' ? (YIELD_MULTIPLIER[selectedItem.equipmentType] ?? 1) : 1
  for (let i = 0; i < yieldCount; i++) addItem({ kind: 'block', blockType: BlockType.OBSIDIAN })
  const active = getActiveItem()
  if (active !== null) setSelectedItem(active)
  renderHotbar()
  breakProgress = null
}
