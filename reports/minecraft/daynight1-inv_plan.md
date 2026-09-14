# DAYNIGHT-1-INV — Day/Night Lighting & Sky Cycle Plan

Target module: `src/daynight/` (new files: `daynight.ts`, `index.ts`). Reads only elapsed time;
writes only to the Three.js objects passed in (`scene.background`, a `DirectionalLight`, an
`AmbientLight`). No dependency on `src/world/`, `src/player/`, or any game state. No code is
written in this phase — DAYNIGHT-1-IMPL (a later phase) wires this against `main.ts`'s existing
`scene`, `sun`, and `ambientLight` (`src/main.ts:6-25`).

## 1. Cycle length

**`CYCLE_LENGTH_SECONDS = 120`** (2 real minutes per full in-game day/night loop).

Rationale: short enough that a player notices the sky change within a normal play session (a full
sunrise→sunset→sunrise arc every 2 minutes), long enough that it doesn't feel like a strobing
disco — half the cycle (60s) is "day", half is "night", with smooth transitions at the boundaries
rather than a hard cut.

> `ponytail:` one fixed constant, no day-length settings/UI. Upgrade path: make it a parameter if
> a future "peaceful/creative mode" wants a slower cycle. Not needed for this MVP.

## 2. Scene properties that change

| Property | Object | Day value | Night value | Notes |
|---|---|---|---|---|
| Position (arc) | `sunLight.position` | high overhead, e.g. `(50, 100, 30)` at noon | below horizon, e.g. `(-50, -100, -30)` at midnight | Traces a great-circle arc through the sky; see §3 for exact formula |
| Intensity | `sunLight.intensity` | `1.0` at noon | `0.0` at midnight (sun below horizon contributes nothing) | Clamped at 0, never negative |
| Color | `sunLight.color` | unchanged (`0xffffff`) | unchanged | Out of scope — only position/intensity animate, no warm sunset tinting for this MVP |
| Intensity | `ambientLight.intensity` | `0.4` at noon | `0.08` at midnight | Ambient never hits 0 — keeps night navigable, matches existing `main.ts:20` day value as the peak |
| Background color | `scene.background` (`THREE.Color`) | day-blue `0x87ceeb` (matches existing `main.ts:7`) | night-navy `0x0a0a2a` | Lerped per-channel (see §3) |

> `ponytail:` no moon light, no stars, no warm/cool sunset color grading on the sun itself — flat
> white sun that dims, single ambient fill, two-color sky lerp. Upgrade path: add a second dim
> `DirectionalLight` for moonlight, or lerp `sunLight.color` toward orange near the horizon, if the
> "moderate" MVP ever wants richer atmosphere. Explicitly out of scope per the task spec.

## 3. Interpolation approach

Single driving value, computed once per frame from elapsed time — no discontinuity at the
cycle boundary because `sin`/`cos` are naturally periodic (`t=0` and `t=CYCLE_LENGTH_SECONDS`
produce identical output):

```
angle = (elapsedSeconds / CYCLE_LENGTH_SECONDS) * 2 * Math.PI   // 0 at t=0, 2π at t=cycleLength
sunHeight = Math.sin(angle)   // -1 (midnight, straight down) .. +1 (noon, straight up)
```

- **Sun arc position:** the sun moves on a circle in the X-Y (or Y-Z) plane so it rises, arcs
  overhead, and sets:
  ```
  sunLight.position.set(
    ORBIT_RADIUS * Math.cos(angle),
    ORBIT_RADIUS * Math.sin(angle),
    30, // fixed Z offset so the arc isn't edge-on to the world
  )
  ```
  with `ORBIT_RADIUS = 100`. `sunHeight = Math.sin(angle)` (the Y component, normalized) drives
  every other value below, so "how high the sun is" is the single source of truth.

- **Sun intensity:** `sunLight.intensity = Math.max(0, sunHeight)` — 0 whenever the sun is below
  the horizon (`sunHeight < 0`), ramping linearly with height up to `1.0` at true noon
  (`sunHeight === 1`).

- **Ambient intensity:** lerp between night and day floors using a `[0,1]`-normalized version of
  `sunHeight`:
  ```
  dayFactor = (sunHeight + 1) / 2   // remap [-1, 1] -> [0, 1]
  ambientLight.intensity = THREE.MathUtils.lerp(0.08, 0.4, dayFactor)
  ```

- **Sky color:** same `dayFactor`, lerped per-channel via `THREE.Color.lerpColors`:
  ```
  scene.background = new THREE.Color(0x0a0a2a).lerpColors(
    new THREE.Color(0x0a0a2a), new THREE.Color(0x87ceeb), dayFactor,
  )
  ```
  (implementation detail: hold two reusable `THREE.Color` instances module-level and lerp into a
  third reused instance, rather than allocating three new `Color` objects every frame).

This gives one continuous driving variable (`dayFactor`, derived from `sin`), so day and night
states never pop or jump — everything eases together.

## 4. Public function signature

```typescript
// src/daynight/daynight.ts
export const CYCLE_LENGTH_SECONDS = 120

export function updateDayNight(
  elapsedSeconds: number,
  scene: THREE.Scene,
  sunLight: THREE.DirectionalLight,
  ambientLight: THREE.AmbientLight,
): void
```

Called once per frame from `main.ts`'s existing `animate()` loop (`src/main.ts:51-56`), passing
the existing `THREE.Clock`'s running elapsed time (`clock.getElapsedTime()`, not per-frame delta —
this module needs absolute elapsed time, not a delta, since `updateDayNight` recomputes the full
sky/light state from scratch each call rather than accumulating).

`src/daynight/index.ts` re-exports `updateDayNight` and `CYCLE_LENGTH_SECONDS`, matching the
`src/world/` and `src/player/` module export convention.

## 5. Test plan (for DAYNIGHT-1-IMPL)

One `vitest` unit test file asserting the periodicity guarantee that makes this design safe:
`updateDayNight` called with `elapsedSeconds = 0` and `elapsedSeconds = CYCLE_LENGTH_SECONDS`
produces identical `sunLight.intensity`, `ambientLight.intensity`, and `scene.background` values
(within floating-point tolerance) — proving no boundary discontinuity. A second assertion checks
`sunLight.intensity` is `0` at `elapsedSeconds = CYCLE_LENGTH_SECONDS * 0.75` (midnight point,
`angle = 1.5π`, `sunHeight = -1`).

> **Test-authoring note (§3's reused-`Color`-instance optimization):** if `updateDayNight` is
> implemented with a module-level reused `THREE.Color` mutated in place and assigned to
> `scene.background` each call (per §3's perf note), then `scene.background` is the *same object
> reference* across both calls in the periodicity test. Capturing `const bg0 = scene.background`
> after the first call and comparing it to `scene.background` after the second call would compare
> an object to itself — a trivially-passing, non-testing assertion. The test MUST snapshot the
> value immediately after each call, e.g. `const bg0 = (scene.background as THREE.Color).getHex()`
> (or `.clone()`), before calling `updateDayNight` again — not hold a bare reference across calls.

## Challenge — 2026-09-14T01:39:22Z

**Boundary continuity, re-derived by hand from the plan's actual formulas (not just "sin is
periodic" in the abstract):**

- `angle(t) = (t / 120) * 2π` → `angle(0) = 0`, `angle(120) = 2π`.
- `sunHeight = sin(angle)` → `sin(0) = 0`, `sin(2π) = 0`. Identical.
- `sunLight.position = (100·cos(angle), 100·sin(angle), 30)` → at `t=0`: `(100, 0, 30)`; at
  `t=120`: `(100·cos 2π, 100·sin 2π, 30) = (100, 0, 30)`. Identical.
- `sunLight.intensity = max(0, sunHeight)` → `max(0,0) = 0` at both endpoints. Identical.
- `dayFactor = (sunHeight + 1) / 2` → `(0+1)/2 = 0.5` at both endpoints. Identical.
- `ambientLight.intensity = lerp(0.08, 0.4, 0.5) = 0.24` at both endpoints. Identical.
- `scene.background = lerpColors(0x0a0a2a, 0x87ceeb, 0.5)` → same two constant endpoint colors and
  same `dayFactor` at both `t=0` and `t=120` → identical resulting color.
- Period is exactly `CYCLE_LENGTH_SECONDS` (not some other period): `angle` is linear in `t` with
  slope `2π/120`, so `angle` completes exactly one full `2π` revolution over `t ∈ [0, 120]` and
  every downstream value (`sunHeight`, position, intensities, `dayFactor`, sky color) is a
  single-valued function of `angle mod 2π` — no other frequency term is introduced anywhere in the
  pipeline. Confirmed: no pop at the cycle boundary.
- Cross-check of the plan's own second test assertion: at `t = 0.75 × 120 = 90`,
  `angle = (90/120)·2π = 1.5π`, `sin(1.5π) = -1`, `intensity = max(0,-1) = 0`. Matches the plan's
  stated expectation exactly.

**Purity/testability of `updateDayNight`:** confirmed pure given `elapsedSeconds` plus the three
passed-in Three.js objects — no `Date.now()`, `Math.random()`, or other ambient/global read feeds
the computation; `CYCLE_LENGTH_SECONDS` and `ORBIT_RADIUS` are declared as fixed module constants,
not mutable state. All writes land only on `scene.background`, `sunLight.position`,
`sunLight.intensity`, and `ambientLight.intensity` — exactly the three objects DAYNIGHT-1-IMPL's
vitest test will construct and pass in directly (no real Three.js `Scene`/renderer needed, only
plain objects/class instances carrying those fields). This is genuinely unit-testable without a
running scene.

**Gap found and fixed:** §3's sky-color pseudocode allocates three fresh `THREE.Color` instances
per call, which directly contradicts its own adjacent performance note about reusing a
module-level `Color` instance. If IMPL follows the reuse note, `scene.background` becomes the same
mutated object reference across every call — which would make the exact periodicity test the plan
prescribes in §5 (`bg0` captured by reference, then compared after a second call) pass trivially
regardless of whether the underlying math is actually correct, silently defeating the one test that
exists specifically to catch a boundary-discontinuity regression. Fixed by adding an explicit
test-authoring note in §5 requiring the test to snapshot `scene.background` via `.getHex()` (or
`.clone()`) immediately after each call rather than holding a bare reference across the two calls.
No other correctness issues found; the interpolation math, signature, and module boundaries as
written are sound.
