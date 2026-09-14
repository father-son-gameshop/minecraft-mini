# PLAYER-1-INV — First-Person Controller & Voxel Collision Plan

Target module: `src/player/` (new files: `controller.ts`, `index.ts`). Builds only against
WORLD-1's public API (`World.getBlock(x, y, z): BlockType`, `BlockType.AIR === 0`, `CHUNK_HEIGHT`,
`WORLD_SIZE_X`/`WORLD_SIZE_Z` from `src/world/`) — no reach into chunk internals. No code is
written in this phase; INTERACT-1 (Phase 17+) builds against the accessor named in §4.

## 1. Input scheme

**Mouse look — Pointer Lock API.**
- Click the canvas → `renderer.domElement.requestPointerLock()`.
- Listen for `pointerlockchange` to track locked/unlocked state; only accumulate look deltas while
  `document.pointerLockElement === renderer.domElement`.
- On `mousemove` while locked, read `event.movementX` / `event.movementY` (already delta, not
  absolute position — that's the point of pointer lock) and accumulate into yaw/pitch:
  - `yaw -= movementX * MOUSE_SENSITIVITY`
  - `pitch -= movementY * MOUSE_SENSITIVITY`
  - `pitch = clamp(pitch, -PITCH_LIMIT, PITCH_LIMIT)` — clamp to just under ±90° to avoid gimbal
    flip (`PITCH_LIMIT = 89 * Math.PI / 180`).
  - `MOUSE_SENSITIVITY = 0.0022` (radians per pixel of mouse movement — standard FPS-feel default).
  - Camera orientation is set directly from yaw/pitch each frame via
    `camera.quaternion.setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'))` — `'YXZ'` order so yaw
    (world Y) is applied before pitch (local X), which is what keeps "up" from twisting as you look
    around. No physics/inertia on look — direct 1:1 mapping, matching Minecraft's feel.

**Horizontal movement — WASD**, read as a simple boolean key-state map from `keydown`/`keyup`
(`{KeyW, KeyA, KeyS, KeyD}` → forward/left/back/right). Movement direction is derived from yaw only
(not pitch — looking up/down doesn't tilt walking into the ground/sky), then normalized so
diagonal movement (W+D) isn't `sqrt(2)`× faster.

**Jump — Space**, read as a single boolean key-state (`Code: 'Space'`). Jump only triggers when the
player is currently grounded (see §2 `onGround`); holding Space does not bunny-hop or repeat
mid-air.

> `ponytail:` no key-rebinding UI, no gamepad/touch support. Ceiling: keyboard/mouse desktop only.
> Upgrade path: swap the key-state map for a rebindable input-config layer if controller/mobile
> support is ever wanted. Not needed for this MVP.

## 2. Movement / physics constants

All units are world units, where 1 unit = 1 block (matches `World.getBlock`'s integer grid).

| Constant | Value | Notes |
|---|---|---|
| `WALK_SPEED` | `4.3` units/sec | Minecraft's actual walk speed, good default feel |
| `GRAVITY` | `-24` units/sec² | Tuned heavier than real gravity (9.8) for a snappy, arcade jump arc appropriate to a blocky world |
| `JUMP_VELOCITY` | `8` units/sec | Solves `v = sqrt(2 * |GRAVITY| * desired_jump_height)` for a ~1.33-block jump height, enough to clear a single block |
| `PLAYER_WIDTH` | `0.6` blocks | AABB footprint is `0.6 × 0.6` in X/Z, centered on the player's X/Z position (Minecraft-like) |
| `PLAYER_HEIGHT` | `1.8` blocks | AABB spans from feet (`y`) to `y + 1.8` |
| `EYE_HEIGHT` | `1.62` blocks | Camera sits at `feetY + EYE_HEIGHT`, not at the AABB top (Minecraft-like — eye is slightly below full height) |
| `TERMINAL_VELOCITY` | `-50` units/sec | Clamp on fall speed so collision resolution never has to eat a multi-block per-frame overshoot |
| `MAX_DT` | `0.033` sec (≈30fps floor) | Hard clamp on simulated frame delta — see Challenge note below: `TERMINAL_VELOCITY` alone bounds *speed*, not the integration *step size*, and a stalled/backgrounded tab (`requestAnimationFrame` throttles or pauses while a tab is unfocused) can hand the next frame a `dt` of hundreds of ms to multiple seconds, which is large enough to tunnel through a solid floor with discrete per-axis collision. Clamping `dt` closes that gap. |

Per-frame integration (semi-implicit Euler, `dt` = frame delta seconds, clamped before use):
```
dt = min(rawFrameDeltaSeconds, MAX_DT)   // clamp FIRST — see Challenge note
velocity.y = max(velocity.y + GRAVITY * dt, TERMINAL_VELOCITY)
if (jumpRequested && onGround) velocity.y = JUMP_VELOCITY
horizontalVelocity = normalize(inputDirRotatedByYaw) * WALK_SPEED   // 0 if no keys held
```
Position is then advanced and collision-resolved per axis (§3), which is also where `onGround`
gets (re)computed for the next frame.

> `ponytail:` no acceleration/friction curve — velocity snaps directly to `WALK_SPEED` or `0`, no
> sprint, no crouch, no swimming/flying. Ceiling: movement feels slightly stiffer than vanilla
> Minecraft's momentum-based walk. Upgrade path: lerp horizontal velocity toward the target instead
> of snapping, add a sprint multiplier + FOV kick. Not needed for this MVP.

## 3. Collision approach — axis-separated discrete collision

**Deliberate choice: discrete per-axis AABB resolution against `World.getBlock`, not full swept
AABB / continuous collision detection.** This is the standard, lazy-correct approach for a blocky
voxel world at walk speed — at `WALK_SPEED = 4.3` units/sec and typical `dt` (~16ms), max
per-frame displacement is ~0.07 blocks, far under the 0.6-block hitbox width, so tunneling through
a block in one frame is not a realistic risk. Swept AABB would only pay for itself at speeds high
enough to skip whole blocks per frame (e.g. a fast projectile), which this controller never
produces.

**Algorithm**, run once per frame after velocity is computed (§2):

1. Compute the desired frame displacement: `dx = velocity.x * dt`, `dy = velocity.y * dt`,
   `dz = velocity.z * dt`.
2. **Move X, resolve X:**
   - Tentatively set `position.x += dx`.
   - Recompute the player's AABB at the new position:
     `[x - PLAYER_WIDTH/2, x + PLAYER_WIDTH/2] × [feetY, feetY + PLAYER_HEIGHT] × [z - PLAYER_WIDTH/2, z + PLAYER_WIDTH/2]`.
   - Check every block-grid corner the AABB overlaps by calling `world.getBlock(floor(x), floor(y), floor(z))`
     for each of the (up to 2 × 2 × 2, deduplicated by floor) integer cells the AABB spans on this
     axis's leading edge. A cell is solid if `getBlock(...) !== BlockType.AIR`.
   - If any checked cell is solid: snap `position.x` back to the nearest non-colliding boundary
     (the solid block's face — `blockX + 1` if moving +X, `blockX + PLAYER_WIDTH/2` adjustment
     accounted for, or simply revert to the pre-move `x` for MVP simplicity) and zero `velocity.x`.
3. **Move Y, resolve Y:** same pattern — tentatively apply `dy`, recompute AABB, check corner
   blocks via `getBlock`. If colliding while falling (`dy < 0`): snap feet to the top of the solid
   block (`feetY = blockY + 1`), zero `velocity.y`, set `onGround = true`. If colliding while rising
   (`dy > 0`, hit a ceiling): snap head under the block, zero `velocity.y`. If not colliding on this
   axis this frame, set `onGround = false` (re-affirmed true next frame only if the Y-resolution
   above fires again).
4. **Move Z, resolve Z:** identical pattern to step 2, on the Z axis.
5. Order is fixed X → Y → Z every frame (not re-ordered by dominant axis) — simpler to reason about
   and sufficiently correct for this MVP; it can very rarely produce a slightly-early stop sliding
   into a corner, which is an acceptable, unnoticeable-in-practice cosmetic ceiling.

Each axis is resolved independently against the *already-resolved* position from the previous
axis, which is what makes this "axis-separated discrete collision" rather than a single combined
3D sweep — it's what lets a player slide along a wall (X blocked, Z still free) instead of stopping
dead on any contact.

> `ponytail:` discrete per-axis AABB vs. blocks, not full swept/continuous AABB. With `MAX_DT`
> clamping the integration step (see §2), the realistic tunneling case — a dropped/backgrounded
> frame delivering a huge `dt` at `TERMINAL_VELOCITY` — is closed (see Challenge note). Remaining
> ceiling: at physically-implausible *speeds* (well beyond `WALK_SPEED`/`TERMINAL_VELOCITY` as
> currently tuned) a fast-enough object could still tunnel through a 1-block-thick wall in one
> frame. Upgrade path: swept AABB (ray-vs-voxel-grid marching) if a sprint/dash/projectile ability
> is ever added that pushes per-frame displacement past the hitbox+block-thickness threshold. Not
> needed for this MVP.

## 4. Public accessor for INTERACT-1

PLAYER-1 exposes a single method on its controller for INTERACT-1 (block-breaking/placing raycasts,
Phase 17+) to consume — no events, no internal camera reference handed out:

```ts
// src/player/controller.ts
export interface PlayerView {
  /** World-space camera position: (feetX, feetY + EYE_HEIGHT, feetZ). */
  position: THREE.Vector3
  /** Normalized look direction in world space, derived from current yaw/pitch. */
  direction: THREE.Vector3
}

class PlayerController {
  // ...
  /** Snapshot INTERACT-1 calls each frame to build its raycast (origin = position,
   *  direction = direction, both already normalized/world-space — no further transform needed). */
  getView(): PlayerView { /* ... */ }
}
```

`getView()` is the only cross-module surface PLAYER-1 exposes beyond construction/update. INTERACT-1
calls it once per raycast attempt (e.g. on left/right mouse click) and feeds `position`/`direction`
straight into a `THREE.Raycaster(position, direction)` or its own voxel-DDA raycast against
`World.getBlock` — it never reaches into `PlayerController`'s yaw/pitch/velocity state directly.

> `ponytail:` a plain getter method, not an event emitter or reactive store — INTERACT-1 is
> synchronous per-click, so there's nothing to subscribe to. Upgrade path: add an
> `onMove`/`onLook` event if a future module needs continuous position tracking rather than
> point-in-time snapshots. Not needed for this MVP.

## Challenge — 2026-09-13T00:00:00Z

**Tunneling risk independently re-derived — a real gap found and fixed.**

The original plan's tunneling argument (§3) only checked horizontal walk speed at a nominal 60fps
frame delta (`4.3 × 0.016 ≈ 0.07 blocks`, far under the 0.6-block hitbox width — correct as far as
it goes). It never checked the vertical fall case, and never clamped `dt` itself — `TERMINAL_VELOCITY`
bounds *speed*, not the integration *step size*, so an unusually large `dt` (a GC pause, an
asset-load hitch, or — very commonly for browser tabs — `requestAnimationFrame` throttling/pausing
while the tab is backgrounded, then handing the next frame a multi-hundred-ms-to-multi-second `dt`
on refocus) was left completely unaddressed.

Worked the actual tunnel-through-a-1-block-slab threshold from first principles: for an AABB of
extent `E` moving through a solid slab of thickness `T`, the AABB must displace at least `T + E` in
a single discrete step for the before/after position check to ever see zero overlap (i.e. jump
clean over the slab). Verified algebraically: player feet start exactly at a floor's top face
`y0 = 10` (floor occupies grid cell `[9, 10)`, the tightest/worst-case starting alignment); for the
post-move AABB to show zero overlap, `y0 + dy + PLAYER_HEIGHT ≤ 9` ⇒ `dy ≤ 9 - 1.8 - 10 = -2.8`.
So:

- **Vertical** (uses `PLAYER_HEIGHT = 1.8`): tunnel threshold ≈ `1 + 1.8 = 2.8` blocks/frame. At
  `TERMINAL_VELOCITY = -50`, that threshold is crossed once `dt ≥ 2.8 / 50 = 0.056s` (56ms) — a
  small, realistic hitch, not an exotic edge case. **This was a real, reachable bug**: a player
  falling when the tab loses focus would fall through the floor (or out of the world entirely) on
  refocus, since the resulting `dt` after a backgrounded tab can be seconds, not milliseconds.
- **Horizontal** (uses `PLAYER_WIDTH = 0.6`): tunnel threshold ≈ `1 + 0.6 = 1.6` blocks/frame. At
  pure `WALK_SPEED = 4.3`, that needs `dt ≥ 1.6 / 4.3 ≈ 0.37s` — much harder to hit under normal
  gameplay, not the binding constraint; the plan's original horizontal-only argument undersold the
  actual risk by only checking the axis that was already safe.

**Fix applied directly to this plan (§2, §3 above):** added `MAX_DT = 0.033` (a 30fps floor) as a
named constant, and moved the clamp `dt = min(rawFrameDeltaSeconds, MAX_DT)` to the top of the
per-frame integration, before it's used anywhere. Margin check: `TERMINAL_VELOCITY × MAX_DT =
50 × 0.033 ≈ 1.67 blocks`, comfortably under the 2.8-block vertical tunnel threshold (60% of it),
so even a single clamped worst-case frame cannot tunnel through a 1-block floor. This is the
standard, lazy-correct fix (clamp the timestep) rather than adding swept AABB — it costs one `min()`
call and closes the realistic failure mode without touching the collision algorithm itself. The
remaining, much narrower ceiling (physically-implausible in-game *speeds*, not dt spikes) is
unchanged and still correctly deferred to a future swept-AABB upgrade if a dash/sprint/projectile
ability is ever added.

**`getView()` sufficiency for INTERACT-1's raycaster — confirmed.** `PlayerView { position:
THREE.Vector3; direction: THREE.Vector3 }` with `direction` explicitly documented as normalized is
exactly the `(origin, direction)` pair `THREE.Raycaster`'s constructor requires (it expects a
normalized direction vector) and is equally sufficient for a hand-rolled DDA voxel raycast, which
needs the same two inputs and nothing else. No gap found here — confirmed as written.
