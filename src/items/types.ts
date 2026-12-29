import { BlockType } from '../world'

export type EquipmentKind = 'tool' | 'weapon' | 'armor' | 'ammo'

// Bigger storage per direct player feedback — was 64, then 256, now 1000 so a starting stack of
// 1000 of a resource fits in a single slot.
export const BLOCK_MAX_STACK = 1000

export const EquipmentType = {
  SHOVEL: 'shovel',
  PICKAXE: 'pickaxe',
  BOW: 'bow',
  ARROW: 'arrow',
  SPEAR: 'spear',
  SWORD: 'sword',
  STONE_CHEST: 'stone-chest',
} as const
export type EquipmentType = (typeof EquipmentType)[keyof typeof EquipmentType]

export interface EquipmentDef {
  id: EquipmentType
  kind: EquipmentKind
  name: string // display name — CRAFT-2's equivalent of BLOCK_NAMES
  colorCss: string // hotbar swatch color — CRAFT-2's equivalent of BLOCK_COLORS_CSS
  maxStack: number // 1 for tools/weapons/armor, 64 for ammo (matches block STACK_LIMIT)
}

// `Record<EquipmentType, EquipmentDef>` is a FULL (non-partial) Record — same discipline
// recipes.ts's BLOCK_NAMES uses for BlockType — so every EquipmentType value above must have a
// matching entry here or the build fails to compile.
export const EQUIPMENT_DEFS: Record<EquipmentType, EquipmentDef> = {
  [EquipmentType.SHOVEL]: {
    id: EquipmentType.SHOVEL,
    kind: 'tool',
    name: 'Shovel',
    colorCss: '#a9a9a9',
    maxStack: BLOCK_MAX_STACK, // stacks like blocks/arrows now — per direct player feedback
  },
  [EquipmentType.PICKAXE]: {
    id: EquipmentType.PICKAXE,
    kind: 'tool',
    name: 'Pickaxe',
    colorCss: '#7a7a8c',
    maxStack: BLOCK_MAX_STACK,
  },
  [EquipmentType.BOW]: {
    id: EquipmentType.BOW,
    kind: 'weapon',
    name: 'Bow',
    colorCss: '#deb887',
    maxStack: 1,
  },
  [EquipmentType.ARROW]: {
    id: EquipmentType.ARROW,
    kind: 'ammo',
    name: 'Arrow',
    colorCss: '#cccccc',
    maxStack: BLOCK_MAX_STACK, // stackable ammo, matches the block stack limit
  },
  [EquipmentType.SPEAR]: {
    id: EquipmentType.SPEAR,
    kind: 'weapon',
    name: 'Spear',
    colorCss: '#8b6f47',
    maxStack: BLOCK_MAX_STACK, // stacks like blocks/arrows now — per direct player feedback
  },
  [EquipmentType.SWORD]: {
    id: EquipmentType.SWORD,
    kind: 'weapon',
    name: 'Sword',
    colorCss: '#c0c0c0',
    maxStack: BLOCK_MAX_STACK,
  },
  [EquipmentType.STONE_CHEST]: {
    id: EquipmentType.STONE_CHEST,
    kind: 'armor',
    name: 'Stone Chestplate',
    colorCss: '#9b9b9b',
    maxStack: 1,
  },
}

/** Defensive lookup — NOT used by isValidSaveData (see persist.ts); used by rendering/naming code
 *  so a structurally-valid but unregistered equipment id (e.g. an old save referencing a
 *  since-removed item) degrades gracefully instead of throwing, mirroring hotbar.ts's existing
 *  `BLOCK_COLORS_CSS[type] ?? '#ff00ff'` fallback pattern for blocks. */
export function equipmentDef(type: EquipmentType): EquipmentDef | undefined {
  return EQUIPMENT_DEFS[type]
}

export interface BlockItem {
  kind: 'block'
  blockType: BlockType
}

export interface EquipmentItem {
  kind: 'equipment'
  equipmentType: EquipmentType
}

/** The generalized item vocabulary: a placeable world block, or non-placeable equipment. */
export type Item = BlockItem | EquipmentItem

/** Structural equality — Item is no longer a bare comparable primitive like BlockType, so every
 *  `s.type === type` comparison across inventory.ts/crafting.ts becomes a call to this instead. */
export function itemsEqual(a: Item, b: Item): boolean {
  if (a.kind === 'block') return b.kind === 'block' && a.blockType === b.blockType
  return b.kind === 'equipment' && a.equipmentType === b.equipmentType
}

/** Replaces the flat `STACK_LIMIT` constant inventory.ts/crafting.ts used before ITEMS-1 — blocks
 *  use BLOCK_MAX_STACK; equipment defaults to its EQUIPMENT_DEFS.maxStack, or 1 if unregistered
 *  (armor/weapons/tools shouldn't silently stack past 1 just because a def is missing). */
export function maxStackFor(item: Item): number {
  if (item.kind === 'block') return BLOCK_MAX_STACK
  return equipmentDef(item.equipmentType)?.maxStack ?? 1
}
