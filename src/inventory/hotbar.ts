import type { BlockType } from '../world'
import { BlockType as BT } from '../world'
import { getActiveIndex, getActiveSlotType, getSlots, setActiveSlot } from './inventory'

// Mirrors src/world/chunk.ts's BLOCK_COLORS as flat CSS hex strings — duplicated rather than
// imported, since chunk.ts exports THREE.Color objects (a 3D-rendering type) and this is a
// DOM-only concern (inventory1-inv_plan.md §3).
const BLOCK_COLORS_CSS: Partial<Record<BlockType, string>> = {
  [BT.DIRT]: '#8b5a2b',
  [BT.GRASS]: '#4caf50',
  [BT.STONE]: '#888888',
  [BT.WOOD]: '#6b4423',
  [BT.LEAVES]: '#2e7d32',
}

function blockColorCss(type: BlockType): string {
  return BLOCK_COLORS_CSS[type] ?? '#ff00ff'
}

/** Builds the hotbar overlay once at startup, absolutely positioned over the canvas. */
export function createHotbar(container: HTMLElement): void {
  const bar = document.createElement('div')
  bar.id = 'hotbar'
  bar.style.cssText = `
    position: absolute; bottom: 16px; left: 50%; transform: translateX(-50%);
    display: flex; gap: 4px; z-index: 10;
  `
  for (let i = 0; i < 9; i++) {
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
    const swatch = document.createElement('div')
    swatch.style.cssText = `width: 28px; height: 28px; background: ${blockColorCss(slot.type)};`
    cell.appendChild(swatch)
    const count = document.createElement('span')
    count.textContent = String(slot.count)
    count.style.cssText = 'position: absolute; bottom: 2px; right: 4px;'
    cell.appendChild(count)
  })
}

/** Number keys 1-9 select the active slot; `onSelect` receives the newly active slot's type
 *  (or null if empty) so the caller can push it into `selectedBlockType` — see interact.ts. */
export function setupHotbarInput(onSelect: (type: BlockType | null) => void): void {
  window.addEventListener('keydown', (e) => {
    const n = Number(e.key)
    if (n >= 1 && n <= 9) {
      setActiveSlot(n - 1)
      renderHotbar()
      onSelect(getActiveSlotType())
    }
  })
}
