import * as THREE from 'three'
import './style.css'
import { World, WORLD_SIZE_X, WORLD_SIZE_Z, BlockType } from './world'
import { PlayerController } from './player'
import { updateDayNight } from './daynight'
import { setupInteraction, setSelectedBlockType } from './interact'
import { createHotbar, setupHotbarInput, setSlots, setActiveSlot } from './inventory'
import { createCraftingPanel, setupCraftingInput } from './crafting'
import { initPersistence } from './persist'

const DEFAULT_SEED = 1337

const scene = new THREE.Scene()
scene.background = new THREE.Color(0x87ceeb)

const camera = new THREE.PerspectiveCamera(
  75,
  window.innerWidth / window.innerHeight,
  0.1,
  1000,
)

const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.setSize(window.innerWidth, window.innerHeight)
document.querySelector<HTMLDivElement>('#app')!.appendChild(renderer.domElement)

const ambientLight = new THREE.AmbientLight(0xffffff, 0.4)
scene.add(ambientLight)

const sun = new THREE.DirectionalLight(0xffffff, 1)
sun.position.set(5, 10, 7)
scene.add(sun)

const world = new World()
// Player must exist (for initPersistence/getState) before we know which branch below will
// actually place it, so it's constructed with a placeholder spawn that's immediately corrected
// by player.setState() in both branches, before the first render — see persist1-inv_plan.md §4.
const player = new PlayerController(camera, renderer.domElement, world, { x: 0, y: 0, z: 0 })

const persistence = initPersistence(world, player)
const saved = persistence.load()

if (saved !== null) {
  world.generateWorld(saved.seed)
  for (const b of saved.changedBlocks) world.setBlock(b.x, b.y, b.z, b.type)
  setSlots(saved.inventory.slots)
  setActiveSlot(saved.inventory.activeIndex)
  player.setState(saved.player)
} else {
  world.generateWorld(DEFAULT_SEED) // exactly today's fresh-start path

  // Spawn above the terrain's highest solid block at the world center column so the player never
  // starts embedded in the ground.
  const spawnX = Math.floor(WORLD_SIZE_X / 2)
  const spawnZ = Math.floor(WORLD_SIZE_Z / 2)
  let spawnY = 63
  while (spawnY > 0 && world.getBlock(spawnX, spawnY, spawnZ) === BlockType.AIR) spawnY--
  player.setState({ x: spawnX, y: spawnY + 2, z: spawnZ, yaw: 0, pitch: 0 })
  // inventory already starts empty (module-level init) — no explicit action needed here.
}

world.update() // builds initial geometry for every chunk
for (const mesh of world.getSceneObjects()) scene.add(mesh)

setupInteraction(renderer.domElement, player, world)

createHotbar(document.body)
setupHotbarInput((type) => {
  if (type !== null) setSelectedBlockType(type)
})

createCraftingPanel(document.body)
setupCraftingInput()

const resetButton = document.createElement('button')
resetButton.textContent = 'Reset World'
resetButton.id = 'reset-world-button'
resetButton.addEventListener('click', () => persistence.reset())
document.body.appendChild(resetButton)

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight
  camera.updateProjectionMatrix()
  renderer.setSize(window.innerWidth, window.innerHeight)
})

const clock = new THREE.Clock()
function animate() {
  requestAnimationFrame(animate)
  player.update(clock.getDelta())
  updateDayNight(clock.getElapsedTime(), scene, sun, ambientLight)
  world.update() // cheap no-op unless a chunk is dirty from a break/place (interact1-inv_plan.md §4)
  renderer.render(scene, camera)
}
animate()
