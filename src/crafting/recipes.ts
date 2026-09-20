import type { Item, EquipmentItem } from '../items'
import { equipmentDef, EquipmentType } from '../items'
import { BlockType } from '../world'

export interface RecipeIngredient {
  item: Item
  count: number
}

export interface Recipe {
  id: string // stable key for UI list rendering, e.g. 'dirt-to-stone'
  inputs: RecipeIngredient[]
  output: RecipeIngredient
}

// Costs deliberately kept low across the board (halved from the original build, floor 1) — the
// torch specifically was cut from a 2-ingredient recipe to a single one, per direct player
// feedback that crafting required "too much stuff."
export const RECIPES: Recipe[] = [
  {
    id: 'dirt-to-stone',
    inputs: [{ item: { kind: 'block', blockType: BlockType.DIRT }, count: 2 }],
    output: { item: { kind: 'block', blockType: BlockType.STONE }, count: 1 },
  },
  {
    id: 'wood-to-leaves',
    inputs: [{ item: { kind: 'block', blockType: BlockType.WOOD }, count: 2 }],
    output: { item: { kind: 'block', blockType: BlockType.LEAVES }, count: 1 },
  },
  {
    id: 'stone-wood-to-grass',
    inputs: [
      { item: { kind: 'block', blockType: BlockType.STONE }, count: 1 },
      { item: { kind: 'block', blockType: BlockType.WOOD }, count: 1 },
    ],
    output: { item: { kind: 'block', blockType: BlockType.GRASS }, count: 1 },
  },
  {
    id: 'grass-dirt-to-wood',
    inputs: [
      { item: { kind: 'block', blockType: BlockType.GRASS }, count: 1 },
      { item: { kind: 'block', blockType: BlockType.DIRT }, count: 1 },
    ],
    output: { item: { kind: 'block', blockType: BlockType.WOOD }, count: 2 },
  },
  {
    id: 'leaves-to-dirt',
    inputs: [{ item: { kind: 'block', blockType: BlockType.LEAVES }, count: 1 }],
    output: { item: { kind: 'block', blockType: BlockType.DIRT }, count: 1 },
  },
  {
    id: 'dirt-to-sand',
    inputs: [{ item: { kind: 'block', blockType: BlockType.DIRT }, count: 1 }],
    output: { item: { kind: 'block', blockType: BlockType.SAND }, count: 2 },
  },
  {
    id: 'stone-to-cobblestone',
    inputs: [{ item: { kind: 'block', blockType: BlockType.STONE }, count: 1 }],
    output: { item: { kind: 'block', blockType: BlockType.COBBLESTONE }, count: 3 },
  },
  {
    id: 'sand-to-glass',
    inputs: [{ item: { kind: 'block', blockType: BlockType.SAND }, count: 2 }],
    output: { item: { kind: 'block', blockType: BlockType.GLASS }, count: 1 },
  },
  {
    id: 'wood-to-torch',
    inputs: [{ item: { kind: 'block', blockType: BlockType.WOOD }, count: 1 }],
    output: { item: { kind: 'block', blockType: BlockType.TORCH }, count: 4 },
  },
  {
    id: 'wood-stone-to-stairs',
    inputs: [
      { item: { kind: 'block', blockType: BlockType.WOOD }, count: 1 },
      { item: { kind: 'block', blockType: BlockType.STONE }, count: 1 },
    ],
    output: { item: { kind: 'block', blockType: BlockType.STAIRS }, count: 4 },
  },
  {
    id: 'wood-to-door',
    inputs: [{ item: { kind: 'block', blockType: BlockType.WOOD }, count: 2 }],
    output: { item: { kind: 'block', blockType: BlockType.DOOR }, count: 1 },
  },
  {
    // Deliberately the priciest block recipe in the game — "super strong" per direct player
    // feedback should also mean "not something you can churn out for free."
    id: 'cobblestone-stone-to-obsidian',
    inputs: [
      { item: { kind: 'block', blockType: BlockType.COBBLESTONE }, count: 3 },
      { item: { kind: 'block', blockType: BlockType.STONE }, count: 1 },
    ],
    output: { item: { kind: 'block', blockType: BlockType.OBSIDIAN }, count: 1 },
  },
  {
    id: 'wood-stone-to-shovel',
    inputs: [
      { item: { kind: 'block', blockType: BlockType.WOOD }, count: 1 },
      { item: { kind: 'block', blockType: BlockType.STONE }, count: 1 },
    ],
    output: { item: { kind: 'equipment', equipmentType: EquipmentType.SHOVEL }, count: 1 },
  },
  {
    id: 'wood-stone-to-pickaxe',
    inputs: [
      { item: { kind: 'block', blockType: BlockType.WOOD }, count: 1 },
      { item: { kind: 'block', blockType: BlockType.STONE }, count: 2 },
    ],
    output: { item: { kind: 'equipment', equipmentType: EquipmentType.PICKAXE }, count: 1 },
  },
  {
    id: 'wood-to-bow',
    inputs: [{ item: { kind: 'block', blockType: BlockType.WOOD }, count: 1 }],
    output: { item: { kind: 'equipment', equipmentType: EquipmentType.BOW }, count: 1 },
  },
  {
    id: 'wood-stone-to-arrow',
    inputs: [
      { item: { kind: 'block', blockType: BlockType.WOOD }, count: 1 },
      { item: { kind: 'block', blockType: BlockType.STONE }, count: 1 },
    ],
    output: { item: { kind: 'equipment', equipmentType: EquipmentType.ARROW }, count: 4 },
  },
  {
    id: 'wood-stone-to-spear',
    inputs: [
      { item: { kind: 'block', blockType: BlockType.WOOD }, count: 1 },
      { item: { kind: 'block', blockType: BlockType.STONE }, count: 1 },
    ],
    output: { item: { kind: 'equipment', equipmentType: EquipmentType.SPEAR }, count: 1 },
  },
  {
    id: 'cobblestone-wood-to-sword',
    inputs: [
      { item: { kind: 'block', blockType: BlockType.COBBLESTONE }, count: 2 },
      { item: { kind: 'block', blockType: BlockType.WOOD }, count: 1 },
    ],
    output: { item: { kind: 'equipment', equipmentType: EquipmentType.SWORD }, count: 1 },
  },
  {
    id: 'cobblestone-to-stone-chest',
    inputs: [{ item: { kind: 'block', blockType: BlockType.COBBLESTONE }, count: 2 }],
    output: { item: { kind: 'equipment', equipmentType: EquipmentType.STONE_CHEST }, count: 1 },
  },
]

const BLOCK_NAMES: Record<BlockType, string> = {
  [BlockType.AIR]: 'AIR',
  [BlockType.DIRT]: 'DIRT',
  [BlockType.GRASS]: 'GRASS',
  [BlockType.STONE]: 'STONE',
  [BlockType.WOOD]: 'WOOD',
  [BlockType.LEAVES]: 'LEAVES',
  [BlockType.SAND]: 'SAND',
  [BlockType.COBBLESTONE]: 'COBBLESTONE',
  [BlockType.GLASS]: 'GLASS',
  [BlockType.TORCH]: 'TORCH',
  [BlockType.STAIRS]: 'STAIRS',
  [BlockType.DOOR]: 'DOOR',
  [BlockType.DOOR_OPEN]: 'DOOR (open)',
  [BlockType.OBSIDIAN]: 'OBSIDIAN',
}

function describeItem(item: Item): string {
  return item.kind === 'block' ? BLOCK_NAMES[item.blockType] : nameForEquipment(item)
}
function nameForEquipment(item: EquipmentItem): string {
  return equipmentDef(item.equipmentType)?.name ?? item.equipmentType
}

/** e.g. "4x DIRT -> 1x STONE" or "2x STONE, 2x WOOD -> 1x GRASS" for the UI label. */
export function describeRecipe(recipe: Recipe): string {
  const inputs = recipe.inputs.map((i) => `${i.count}x ${describeItem(i.item)}`).join(', ')
  return `${inputs} -> ${recipe.output.count}x ${describeItem(recipe.output.item)}`
}
