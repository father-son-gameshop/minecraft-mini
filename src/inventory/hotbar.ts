import type { Item } from '../items'
import { equipmentDef } from '../items'
import type { BlockType } from '../world'
import { BlockType as BT } from '../world'
import { getActiveIndex, getActiveItem, getSlots, setActiveSlot, SLOT_COUNT } from './inventory'

// Mirrors src/world/chunk.ts's BLOCK_COLORS as flat CSS hex strings — duplicated rather than
// imported, since chunk.ts exports THREE.Color objects (a 3D-rendering type) and this is a
// DOM-only concern (inventory1-inv_plan.md §3).
const BLOCK_COLORS_CSS: Partial<Record<BlockType, string>> = {
  [BT.DIRT]: '#8b5a2b',
  [BT.GRASS]: '#4caf50',
  [BT.STONE]: '#888888',
  [BT.WOOD]: '#6b4423',
  [BT.LEAVES]: '#2e7d32',
  [BT.SAND]: '#c2b280',
  [BT.COBBLESTONE]: '#6e6e6e',
  [BT.GLASS]: '#b0e0e6',
  [BT.TORCH]: '#ffcc33',
  [BT.STAIRS]: '#9c7a4a',
  [BT.DOOR]: '#5a3a22',
  [BT.OBSIDIAN]: '#1c1626',
}

function itemColorCss(item: Item): string {
  return item.kind === 'block'
    ? (BLOCK_COLORS_CSS[item.blockType] ?? '#ff00ff')
    : (equipmentDef(item.equipmentType)?.colorCss ?? '#ff00ff')
}

// Short display names for hotbar labels — mirrors recipes.ts's BLOCK_NAMES, duplicated here for
// the same DOM-only-concern reason BLOCK_COLORS_CSS above is (recipes.ts is a crafting-layer
// module; hotbar.ts shouldn't import from it just for display strings).
const BLOCK_LABELS: Partial<Record<BlockType, string>> = {
  [BT.DIRT]: 'Dirt',
  [BT.GRASS]: 'Grass',
  [BT.STONE]: 'Stone',
  [BT.WOOD]: 'Wood',
  [BT.LEAVES]: 'Leaf',
  [BT.SAND]: 'Sand',
  [BT.COBBLESTONE]: 'Cobl',
  [BT.GLASS]: 'Glass',
  [BT.TORCH]: 'Torch',
  [BT.STAIRS]: 'Stairs',
  [BT.DOOR]: 'Door',
  [BT.OBSIDIAN]: 'Obsdn',
}

/** Short label for a hotbar cell — per direct player feedback that weapons/tools/other items were
 *  hard to tell apart as bare color swatches (e.g. DIRT and WOOD are both brown-ish). */
export function itemLabel(item: Item): string {
  return item.kind === 'block' ? (BLOCK_LABELS[item.blockType] ?? '?') : (equipmentDef(item.equipmentType)?.name ?? '?')
}

/** Builds the hotbar overlay once at startup, absolutely positioned over the canvas. */
export function createHotbar(container: HTMLElement): void {
  const bar = document.createElement('div')
  bar.id = 'hotbar'
  bar.style.cssText = `
    position: absolute; bottom: 16px; left: 50%; transform: translateX(-50%);
    display: flex; flex-wrap: wrap; gap: 4px; z-index: 10; max-width: 536px;
  `
  for (let i = 0; i < SLOT_COUNT; i++) {
    const cell = document.createElement('div')
    cell.className = 'hotbar-slot'
    cell.style.cssText = `
      width: 48px; height: 48px; box-sizing: border-box;
      border: 2px solid #888; background: rgba(0,0,0,0.4);
      display: flex; align-items: center; justify-content: center;
      position: relative; font: 12px monospace; color: #fff;
    `
    bar.appendChild(cell)
  }
  container.appendChild(bar)
  renderHotbar()
}

/** Re-renders slot contents; call after any inventory mutation (add/remove/slot-switch). */
export function renderHotbar(): void {
  const cells = document.querySelectorAll<HTMLDivElement>('#hotbar .hotbar-slot')
  getSlots().forEach((slot, i) => {
    const cell = cells[i]
    cell.style.borderColor = i === getActiveIndex() ? '#fff' : '#888'
    cell.style.borderWidth = i === getActiveIndex() ? '3px' : '2px'
    cell.innerHTML = ''
    if (slot === null) return
    // Equipment gets a round, white-outlined swatch (vs. a block's plain square) so a weapon/tool
    // reads as visually distinct at a glance, not just via color.
    const isEquipment = slot.item.kind === 'equipment'
    const swatch = document.createElement('div')
    swatch.style.cssText =
      `width: 28px; height: 28px; background: ${itemColorCss(slot.item)};` +
      (isEquipment ? ' border-radius: 50%; border: 2px solid #fff; box-sizing: border-box;' : '')
    cell.appendChild(swatch)
    const label = document.createElement('span')
    label.textContent = itemLabel(slot.item)
    label.style.cssText =
      'position: absolute; top: 1px; left: 2px; right: 2px; font-size: 8px; line-height: 1;' +
      ' overflow: hidden; white-space: nowrap; text-shadow: 0 0 2px #000, 0 0 2px #000;'
    cell.appendChild(label)
    const count = document.createElement('span')
    count.textContent = String(slot.count)
    count.style.cssText = 'position: absolute; bottom: 2px; right: 4px;'
    cell.appendChild(count)
  })
}

function selectSlot(index: number, onSelect: (item: Item | null) => void): void {
  setActiveSlot(index)
  renderHotbar()
  onSelect(getActiveItem())
}

/** Number keys 1-9 select one of the first 9 slots; clicking ANY cell (including the
 *  storage-only slots past 9, which have no key binding — direct player feedback: "I don't know
 *  how to go to a second row") selects that slot too. Either path's `onSelect` receives the newly
 *  active slot's item (or null if empty) so the caller can push it into `selectedItem` — see
 *  interact.ts. */
export function setupHotbarInput(onSelect: (item: Item | null) => void): void {
  window.addEventListener('keydown', (e) => {
    const n = Number(e.key)
    if (n >= 1 && n <= 9) selectSlot(n - 1, onSelect)
  })
  document.querySelectorAll<HTMLDivElement>('#hotbar .hotbar-slot').forEach((cell, i) => {
    cell.style.cursor = 'pointer'
    cell.addEventListener('click', () => selectSlot(i, onSelect))
  })
}
