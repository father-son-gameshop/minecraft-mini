import { canCraft, craft } from './crafting'
import { describeRecipe, RECIPES } from './recipes'

/** Builds the crafting panel overlay once at startup, hidden by default and toggled by KeyC. */
export function createCraftingPanel(container: HTMLElement): void {
  const panel = document.createElement('div')
  panel.id = 'craftingPanel'
  panel.style.cssText = `
    display: none; position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%);
    background: rgba(20,20,20,0.9); border: 2px solid #888; padding: 12px; z-index: 20;
    font: 14px monospace; color: #fff;
  `
  for (const recipe of RECIPES) {
    const row = document.createElement('div')
    row.dataset.recipeId = recipe.id
    row.style.cssText = 'display: flex; align-items: center; gap: 8px; margin-bottom: 6px;'
    const label = document.createElement('span')
    label.textContent = describeRecipe(recipe)
    const button = document.createElement('button')
    button.textContent = 'Craft'
    button.addEventListener('click', () => {
      if (craft(recipe)) renderCraftingPanel()
    })
    row.append(label, button)
    panel.appendChild(row)
  }
  container.appendChild(panel)
}

/** Re-checks canCraft for every recipe row and updates the Craft button's disabled state. */
export function renderCraftingPanel(): void {
  const panel = document.getElementById('craftingPanel')
  if (panel === null) return
  for (const recipe of RECIPES) {
    const row = panel.querySelector<HTMLDivElement>(`[data-recipe-id="${recipe.id}"]`)
    const button = row?.querySelector('button')
    if (button) button.disabled = !canCraft(recipe)
  }
}

/** Toggles the panel's visibility; refreshes button states whenever it opens. */
export function toggleCraftingPanel(): void {
  const panel = document.getElementById('craftingPanel')
  if (panel === null) return
  const opening = panel.style.display === 'none'
  panel.style.display = opening ? 'block' : 'none'
  if (opening) renderCraftingPanel()
}

/** Wires the KeyC keybind to toggle the panel. */
export function setupCraftingInput(): void {
  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyC') toggleCraftingPanel()
  })
}
