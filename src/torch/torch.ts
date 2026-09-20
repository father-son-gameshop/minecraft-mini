import * as THREE from 'three'
import { BlockType, type ChangedBlock } from '../world/types'

const LIGHT_COLOR = 0xffaa33
const LIGHT_INTENSITY = 15 // ponytail: not photometrically calibrated, bump if too dim/bright in VERIFY
const LIGHT_DISTANCE = 8 // hard cutoff radius — the "a little bit" scope, don't touch to tune brightness
const LIGHT_DECAY = 2

// Module-level position -> light map, same pattern as world.ts's own changedBlocks Map<string,_>.
const lights = new Map<string, THREE.PointLight>()

function key(x: number, y: number, z: number): string {
  return `${x},${y},${z}`
}

/** Adds a torch light at (x,y,z) if one doesn't already exist there (idempotent — guards against a
 *  duplicate add ever leaking a second light at the same position). */
export function createLight(x: number, y: number, z: number, scene: THREE.Scene): void {
  const k = key(x, y, z)
  if (lights.has(k)) return
  const light = new THREE.PointLight(LIGHT_COLOR, LIGHT_INTENSITY, LIGHT_DISTANCE, LIGHT_DECAY)
  light.position.set(x + 0.5, y + 0.5, z + 0.5)
  scene.add(light)
  lights.set(k, light)
}

/** Removes the torch light at (x,y,z) if one exists; no-op otherwise (e.g. breaking a non-torch
 *  block, or a position with no tracked light). */
export function removeLightAt(x: number, y: number, z: number, scene: THREE.Scene): void {
  const k = key(x, y, z)
  const light = lights.get(k)
  if (!light) return
  scene.remove(light)
  lights.delete(k)
}

/** Startup replay: scans a loaded save's changedBlocks for TORCH entries and creates a light for
 *  each — the load-time equivalent of every live createLight() call this session never made. */
export function relightFromChangedBlocks(changedBlocks: ChangedBlock[], scene: THREE.Scene): void {
  for (const b of changedBlocks) {
    if (b.type === BlockType.TORCH) createLight(b.x, b.y, b.z, scene)
  }
}

// Direct player feedback: "as long as you are holding a torch you can provide light around you" —
// a light that follows the player while a torch is their selected (not necessarily placed) item,
// separate from the placed-torch `lights` map above (this one moves every frame, placed ones don't).
let heldLight: THREE.PointLight | null = null

/** Call once per frame from main.ts's animate(). Same LIGHT_* constants as a placed torch. Adds
 *  the light the moment a torch becomes the selected item, follows `position` every frame after
 *  that, and removes it the moment something else gets selected. */
export function updateHeldLight(isHoldingTorch: boolean, position: { x: number; y: number; z: number }, scene: THREE.Scene): void {
  if (!isHoldingTorch) {
    if (heldLight) {
      scene.remove(heldLight)
      heldLight = null
    }
    return
  }
  if (!heldLight) {
    heldLight = new THREE.PointLight(LIGHT_COLOR, LIGHT_INTENSITY, LIGHT_DISTANCE, LIGHT_DECAY)
    scene.add(heldLight)
  }
  heldLight.position.set(position.x, position.y, position.z)
}
