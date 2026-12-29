import * as THREE from 'three'
import './style.css'
import { World, WORLD_SIZE_X, WORLD_SIZE_Z, BlockType, buildHouse } from './world'
import { PlayerController } from './player'
import { updateDayNight } from './daynight'
import {
  setupInteraction,
  setSelectedItem,
  resolveHotbarSelection,
  selectedItem,
  tickBreakProgress,
  getBreakProgress,
} from './interact'
import { addItem, createHotbar, setupHotbarInput, setSlots, setActiveSlot } from './inventory'
import { EquipmentType } from './items'
import { createCraftingPanel, setupCraftingInput } from './crafting'
import { initPersistence } from './persist'
import { spawnNpcs, updateNpcs } from './npc'
import { relightFromChangedBlocks, updateHeldLight } from './torch'
import {
  checkPlayerDeath,
  checkNpcDeaths,
  applyHostileContactDamage,
  applyHostileNpcContactDamage,
  regenPlayerHealth,
  type SpawnPoint,
} from './combat'
import { updateProjectiles } from './projectile'
import { createHealthHud, renderHealthHud } from './ui/healthbar'
import { createMiningHud, renderMiningHud } from './ui/miningbar'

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
const saved = await persistence.load() // server-side save (save-server-plugin.ts) — top-level
// await is fine here: main.ts is loaded as an ES module, and Vite's dev/build output targets
// modern browsers that support it natively.

if (saved !== null) {
  world.generateWorld(saved.seed)
  for (const b of saved.changedBlocks) world.setBlock(b.x, b.y, b.z, b.type)
  relightFromChangedBlocks(saved.changedBlocks, scene)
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

  // Fresh-start default loadout, per direct player feedback: a weapon plus 1000 of every
  // placeable resource block (BLOCK_MAX_STACK is 1000, so each fills exactly one slot).
  addItem({ kind: 'equipment', equipmentType: EquipmentType.SPEAR })
  const STARTING_RESOURCES = [
    BlockType.DIRT,
    BlockType.GRASS,
    BlockType.STONE,
    BlockType.WOOD,
    BlockType.LEAVES,
    BlockType.SAND,
    BlockType.COBBLESTONE,
    BlockType.GLASS,
    BlockType.TORCH,
    BlockType.STAIRS,
    BlockType.DOOR,
    BlockType.OBSIDIAN,
  ]
  for (const blockType of STARTING_RESOURCES) {
    for (let i = 0; i < 1000; i++) addItem({ kind: 'block', blockType })
  }
}

// Respawn point for player death (combat1-inv_plan.md §3): always "world-center column, right
// now", recomputed unconditionally regardless of the save/fresh-start branch above.
const respawnX = Math.floor(WORLD_SIZE_X / 2)
const respawnZ = Math.floor(WORLD_SIZE_Z / 2)
let respawnY = 63
while (respawnY > 0 && world.getBlock(respawnX, respawnY, respawnZ) === BlockType.AIR) respawnY--
const respawnPoint: SpawnPoint = { x: respawnX, y: respawnY + 2, z: respawnZ }

// A house near spawn, per direct player feedback ("build me a new big house... it needs to be
// beautiful"). Runs unconditionally (both fresh-start and loaded-save) — setBlock's writes are
// idempotent and captured in getChangedBlocks() like any player edit, so this doesn't wipe
// anything from an existing save, it just (re)stamps the same structure in place.
buildHouse(world, respawnX + 6, respawnZ + 6)
relightFromChangedBlocks(world.getChangedBlocks(), scene) // lights buildHouse's torches too — idempotent

world.update() // builds initial geometry for every chunk
for (const mesh of world.getSceneObjects()) scene.add(mesh)

for (const npc of spawnNpcs((x, y, z) => world.getBlock(x, y, z))) scene.add(npc.mesh)

setupInteraction(renderer.domElement, player, world, scene)

createHotbar(document.body)
setupHotbarInput((item) => {
  setSelectedItem(resolveHotbarSelection(item))
})

createCraftingPanel(document.body)
setupCraftingInput()

createHealthHud(document.body)
createMiningHud(document.body)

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

// Pause/resume — manual (P key) and auto-idle, per direct player feedback ("when I'm not moving,
// pause"; "somebody killed me when I wasn't playing, you lose everything"; "add a pause/resume
// function"). Paused means the whole simulation (physics, NPCs, combat, day/night) freezes; only
// rendering continues.
let paused = false
const pauseHud = document.createElement('div')
pauseHud.id = 'pause-hud'
pauseHud.textContent = 'PAUSED'
pauseHud.style.cssText = `
  position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); z-index: 10;
  font: bold 32px monospace; color: #fff; background: rgba(0,0,0,0.5);
  padding: 12px 24px; border-radius: 4px; display: none;
`
document.body.appendChild(pauseHud)

function setPaused(value: boolean): void {
  paused = value
  pauseHud.style.display = value ? 'block' : 'none'
}

// Idle auto-pause: "moving" = giving movement input (WASD/jump) or looking around (mouse, only
// while pointer-locked, so idle mouse-over-page doesn't count) — not raw position change, so it
// still counts as active if blocked by a wall.
const IDLE_PAUSE_MS = 2000
let lastActivityAt = performance.now()
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyP') {
    setPaused(!paused)
    lastActivityAt = performance.now() // resuming via P shouldn't instantly idle-pause again
    return
  }
  if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space'].includes(e.code)) {
    lastActivityAt = performance.now()
    setPaused(false)
  }
})
document.addEventListener('mousemove', () => {
  if (document.pointerLockElement === null) return
  lastActivityAt = performance.now()
  setPaused(false)
})

const clock = new THREE.Clock()
function animate() {
  requestAnimationFrame(animate)
  if (!paused && performance.now() - lastActivityAt > IDLE_PAUSE_MS) setPaused(true)
  if (paused) {
    renderer.render(scene, camera)
    return
  }
  const dt = clock.getDelta()
  player.update(dt)
  tickBreakProgress(player, world, dt) // must run after player.update() — needs this frame's view
  renderMiningHud(getBreakProgress())
  updateNpcs(
    dt,
    (x, y, z) => world.getBlock(x, y, z),
    (x, y, z) => world.setBlock(x, y, z, BlockType.AIR),
    player.getState(),
  )
  applyHostileContactDamage(player, dt) // COMBAT-2: must run before the death checks below
  applyHostileNpcContactDamage(dt) // NPCs fighting each other — same ordering requirement
  updateProjectiles(dt, (x, y, z) => world.getBlock(x, y, z), scene) // COMBAT-3: same ordering requirement
  // Ordering note (combat1-inv_plan.md §5, Challenge): any future damage-dealing hook (COMBAT-2/3)
  // must run before this point in the frame, so death detection/removal never lags a frame behind.
  checkPlayerDeath(player, respawnPoint)
  checkNpcDeaths(scene)
  regenPlayerHealth(dt) // after death handling so a just-died frame doesn't also tick regen
  renderHealthHud()
  const isHoldingTorch = selectedItem.kind === 'block' && selectedItem.blockType === BlockType.TORCH
  updateHeldLight(isHoldingTorch, player.getView().position, scene)
  updateDayNight(clock.getElapsedTime(), scene, sun, ambientLight)
  world.update() // cheap no-op unless a chunk is dirty from a break/place (interact1-inv_plan.md §4)
  renderer.render(scene, camera)
}
animate()
