// Minimal mining-progress HUD, same create/render-overlay pattern as healthbar.ts. Only visible
// while charging through a slow-to-break block (OBSIDIAN) — direct player feedback: "make a
// special type of material that is super strong and takes a long time to break."

/** Builds the mining HUD overlay once at startup, absolutely positioned over the canvas (below the
 *  health HUD, out of the hotbar's bottom-center way). Hidden until the first render with progress. */
export function createMiningHud(container: HTMLElement): void {
  const el = document.createElement('div')
  el.id = 'mining-hud'
  el.style.cssText = `
    position: absolute; top: 50px; left: 16px; z-index: 10;
    font: 16px monospace; color: #fff; background: rgba(0,0,0,0.4);
    padding: 4px 8px; border-radius: 4px; display: none;
  `
  container.appendChild(el)
}

/** Re-renders mining progress; call once per frame. `progress` is 0..1 (from
 *  interact.ts's getBreakProgress), or null when nothing's being mined (hides the HUD). */
export function renderMiningHud(progress: number | null): void {
  const el = document.getElementById('mining-hud')
  if (!el) return
  if (progress === null) {
    el.style.display = 'none'
    return
  }
  el.style.display = 'block'
  el.textContent = `Breaking... ${Math.round(progress * 100)}%`
}
