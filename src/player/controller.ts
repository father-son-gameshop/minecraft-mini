import * as THREE from 'three'
import { BlockType, WORLD_SIZE_X, WORLD_SIZE_Z } from '../world'
import { resolveCollision, type GetBlock } from './collision'

// Movement/physics constants (player1-inv_plan.md §2, §1).
const WALK_SPEED = 4.3 // units/sec
const GRAVITY = -24 // units/sec^2
const JUMP_VELOCITY = 8 // units/sec
const TERMINAL_VELOCITY = -50 // units/sec
const MAX_DT = 0.033 // sec — Challenge fix: clamp integration step, not just fall speed.
const PLAYER_WIDTH = 0.6
const PLAYER_HEIGHT = 1.8
const EYE_HEIGHT = 1.62
const MOUSE_SENSITIVITY = 0.0022
const PITCH_LIMIT = (89 * Math.PI) / 180
// Same world-boundary clamp npc.ts already applies to NPCs (npc1-inv_plan.md) — without it the
// player can walk past the edge of the fixed 4x4 chunk grid into ungenerated space and fall
// forever, since getBlock() outside the grid has nothing solid to catch them on.
const EDGE_EPS = 1e-3

const HITBOX = { width: PLAYER_WIDTH, height: PLAYER_HEIGHT }

/** Snapshot handed to INTERACT-1 for building a raycast (player1-inv_plan.md §4). */
export interface PlayerView {
  position: THREE.Vector3
  direction: THREE.Vector3
}

/** Raw feet-position + look angles (persist1-inv_plan.md §2) — the actual physics/persistence
 *  state, distinct from PlayerView's derived eye-height camera snapshot used for raycasting. */
export interface PlayerState {
  x: number
  y: number
  z: number
  yaw: number
  pitch: number
}

/**
 * First-person Pointer Lock controller: mouse look + WASD/jump + gravity/collision, driving a
 * THREE.PerspectiveCamera each frame. Physics/collision itself lives in the pure resolveCollision()
 * (collision.ts) — this class is the thin, untestable-by-necessity glue around DOM events and the
 * camera.
 */
export class PlayerController {
  private readonly camera: THREE.PerspectiveCamera
  private readonly domElement: HTMLElement
  private readonly getBlock: GetBlock

  private position: { x: number; y: number; z: number }
  private velocity = { x: 0, y: 0, z: 0 }
  private yaw = 0
  private pitch = 0
  private locked = false

  private readonly keys = { forward: false, back: false, left: false, right: false, jump: false }

  constructor(
    camera: THREE.PerspectiveCamera,
    domElement: HTMLElement,
    world: { getBlock(x: number, y: number, z: number): BlockType },
    spawnPosition: { x: number; y: number; z: number },
  ) {
    this.camera = camera
    this.domElement = domElement
    this.getBlock = (x, y, z) => world.getBlock(x, y, z)
    this.position = { ...spawnPosition }

    this.domElement.addEventListener('click', () => this.domElement.requestPointerLock())
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.domElement
    })
    document.addEventListener('mousemove', (e) => this.onMouseMove(e))
    window.addEventListener('keydown', (e) => this.setKey(e.code, true))
    window.addEventListener('keyup', (e) => this.setKey(e.code, false))

    this.applyLook()
    this.applyCameraPosition()
  }

  private setKey(code: string, down: boolean): void {
    switch (code) {
      case 'KeyW':
        this.keys.forward = down
        break
      case 'KeyS':
        this.keys.back = down
        break
      case 'KeyA':
        this.keys.left = down
        break
      case 'KeyD':
        this.keys.right = down
        break
      case 'Space':
        this.keys.jump = down
        break
    }
  }

  private onMouseMove(e: MouseEvent): void {
    if (!this.locked) return
    this.yaw -= e.movementX * MOUSE_SENSITIVITY
    this.pitch -= e.movementY * MOUSE_SENSITIVITY
    this.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.pitch))
  }

  /** Advances physics/input by `rawDt` seconds (already MAX_DT-clamped here) and updates the camera. */
  update(rawDt: number): void {
    const dt = Math.min(rawDt, MAX_DT)

    this.velocity.y = Math.max(this.velocity.y + GRAVITY * dt, TERMINAL_VELOCITY)

    let inputX = 0 // strafe (+right)
    let inputZ = 0 // forward (+forward)
    if (this.keys.forward) inputZ += 1
    if (this.keys.back) inputZ -= 1
    if (this.keys.right) inputX += 1
    if (this.keys.left) inputX -= 1
    const inputLen = Math.hypot(inputX, inputZ)
    if (inputLen > 0) {
      inputX /= inputLen
      inputZ /= inputLen
    }
    // Rotate input by yaw. THREE's default camera forward is (0,0,-1); with quaternion set from
    // Euler(pitch, yaw, 0, 'YXZ'), that rotates to world direction (-sin(yaw), -cos(yaw)) — so
    // "forward" (inputZ=+1) must map to -sin(yaw)/-cos(yaw), not +cos(yaw).
    const sin = Math.sin(this.yaw)
    const cos = Math.cos(this.yaw)
    this.velocity.x = (inputX * cos - inputZ * sin) * WALK_SPEED
    this.velocity.z = (-inputX * sin - inputZ * cos) * WALK_SPEED

    const result = resolveCollision(this.position, this.velocity, dt, HITBOX, this.getBlock)
    result.position.x = Math.min(Math.max(result.position.x, 0), WORLD_SIZE_X - EDGE_EPS)
    result.position.z = Math.min(Math.max(result.position.z, 0), WORLD_SIZE_Z - EDGE_EPS)
    this.position = result.position
    this.velocity = result.velocity

    if (this.keys.jump && result.onGround) {
      this.velocity.y = JUMP_VELOCITY
    }

    this.applyLook()
    this.applyCameraPosition()
  }

  private applyLook(): void {
    this.camera.quaternion.setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ'))
  }

  private applyCameraPosition(): void {
    this.camera.position.set(this.position.x, this.position.y + EYE_HEIGHT, this.position.z)
  }

  /** Snapshot for INTERACT-1's raycaster (player1-inv_plan.md §4) — position/direction only. */
  getView(): PlayerView {
    const direction = new THREE.Vector3()
    this.camera.getWorldDirection(direction)
    return { position: this.camera.position.clone(), direction }
  }

  /** Raw feet-position + look angles — the actual physics/persistence state, distinct from
   *  getView()'s derived eye-height camera snapshot used for raycasting. */
  getState(): PlayerState {
    return { x: this.position.x, y: this.position.y, z: this.position.z, yaw: this.yaw, pitch: this.pitch }
  }

  /** Restores feet-position + look angles (load-time only) and immediately re-applies them to the
   *  camera so the first rendered frame already reflects the restored state. */
  setState(state: PlayerState): void {
    this.position = { x: state.x, y: state.y, z: state.z }
    this.yaw = state.yaw
    this.pitch = state.pitch
    this.applyLook()
    this.applyCameraPosition()
  }
}
