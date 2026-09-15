import { getPlayerHealth, PLAYER_MAX_HEALTH } from '../combat'

// Minimal HP HUD (combat1-inv_plan.md §6), mirroring hotbar.ts's create/render-overlay pattern.

/** Builds the health HUD overlay once at startup, absolutely positioned over the canvas
 *  (top-left, out of the hotbar's bottom-center way). */
export function createHealthHud(container: HTMLElement): void {
  const el = document.createElement('div')
  el.id = 'health-hud'
  el.style.cssText = `
    position: absolute; top: 16px; left: 16px; z-index: 10;
    font: 16px monospace; color: #fff; background: rgba(0,0,0,0.4);
    padding: 4px 8px; border-radius: 4px;
  `
  container.appendChild(el)
  renderHealthHud()
}

/** Re-renders the current health text. Called once per frame from animate() — health can change
 *  every frame once COMBAT-2/3 wire in contact/projectile damage. */
export function renderHealthHud(): void {
  const el = document.getElementById('health-hud')
  if (el) el.textContent = `HP: ${getPlayerHealth()}/${PLAYER_MAX_HEALTH}`
}
