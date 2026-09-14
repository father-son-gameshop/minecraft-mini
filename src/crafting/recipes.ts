import { BlockType } from '../world'

export interface RecipeIngredient {
  type: BlockType
  count: number
}

export interface Recipe {
  id: string // stable key for UI list rendering, e.g. 'dirt-to-stone'
  inputs: RecipeIngredient[]
  output: RecipeIngredient
}

export const RECIPES: Recipe[] = [
  {
    id: 'dirt-to-stone',
    inputs: [{ type: BlockType.DIRT, count: 4 }],
    output: { type: BlockType.STONE, count: 1 },
  },
  {
    id: 'wood-to-leaves',
    inputs: [{ type: BlockType.WOOD, count: 4 }],
    output: { type: BlockType.LEAVES, count: 1 },
  },
  {
    id: 'stone-wood-to-grass',
    inputs: [
      { type: BlockType.STONE, count: 2 },
      { type: BlockType.WOOD, count: 2 },
    ],
    output: { type: BlockType.GRASS, count: 1 },
  },
  {
    id: 'grass-dirt-to-wood',
    inputs: [
      { type: BlockType.GRASS, count: 1 },
      { type: BlockType.DIRT, count: 1 },
    ],
    output: { type: BlockType.WOOD, count: 2 },
  },
  {
    id: 'leaves-to-dirt',
    inputs: [{ type: BlockType.LEAVES, count: 3 }],
    output: { type: BlockType.DIRT, count: 1 },
  },
]

const BLOCK_NAMES: Record<BlockType, string> = {
  [BlockType.AIR]: 'AIR',
  [BlockType.DIRT]: 'DIRT',
  [BlockType.GRASS]: 'GRASS',
  [BlockType.STONE]: 'STONE',
  [BlockType.WOOD]: 'WOOD',
  [BlockType.LEAVES]: 'LEAVES',
}

/** e.g. "4x DIRT -> 1x STONE" or "2x STONE, 2x WOOD -> 1x GRASS" for the UI label. */
export function describeRecipe(recipe: Recipe): string {
  const inputs = recipe.inputs.map((i) => `${i.count}x ${BLOCK_NAMES[i.type]}`).join(', ')
  return `${inputs} -> ${recipe.output.count}x ${BLOCK_NAMES[recipe.output.type]}`
}
