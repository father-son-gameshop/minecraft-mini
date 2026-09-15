# COMBAT-1-INV — Health/Damage/Armor Model Plan

Plans the data model and pure rules combat depends on: health values, `applyDamage`, armor
reduction, death/respawn, and a minimal HUD. Does **not** implement melee/ranged damage-dealing,
hostile-NPC contact damage, or any input wiring — those are `COMBAT-2`/`COMBAT-3`, both of which
will call `applyDamage` (or the convenience wrappers below) defined here.

## 1. Max health values

- **Player max health: `PLAYER_MAX_HEALTH = 100`.** New constant, defined in the new module
  `src/combat/combat.ts` (see §5). Chosen independently of the NPC value — a bigger player pool
  gives room for a flat armor-reduction number (§2) to read as a meaningful fraction of a hit
  without needing single-digit precision.
- **NPC max health: `NPC_MAX_HEALTH = 20`, unchanged.** This is `src/npc/npc.ts`'s existing
  private constant (npc.ts:14) — reused as-is, not duplicated or re-exported. `spawnNpcs()`
  (npc.ts:73) already sets `npc.health = NPC_MAX_HEALTH` at spawn; this plan never resets an NPC's
  health once it exists (NPCs that die are removed permanently for the session — see §4), so
  `combat.ts` never needs to reference `NPC_MAX_HEALTH` itself. Zero changes to `npc.ts`.

## 2. `applyDamage` — pure function

Location: new file `src/combat/combat.ts`. Pure, Three.js/DOM-free — same design precedent as
`resolveCollision` (`src/player/collision.ts`), so `COMBAT-2`/`COMBAT-3` can unit-test it without
rendering.

```ts
/** Applies `amount` damage to `currentHealth`, after subtracting `armorReduction` (a flat point
 *  amount, default 0). Pure — takes and returns a plain health number; the caller (this module's
 *  own damagePlayer()/damageNpc() wrappers, or COMBAT-2/3 directly) is responsible for writing
 *  the result back onto whatever holds health (module state for the player, npc.health for NPCs).
 *  Floors at 0 in both directions: armorReduction can't push effective damage negative (which
 *  would heal), and the returned health can't go negative (which would break `<= 0` death checks
 *  or display a negative HUD number). */
export function applyDamage(currentHealth: number, amount: number, armorReduction = 0): number {
  const effectiveDamage = Math.max(0, amount - armorReduction)
  return Math.max(0, currentHealth - effectiveDamage)
}
```

**Boundary cases:**
- `currentHealth === 0`: `effectiveDamage >= 0`, so `0 - effectiveDamage` clamps to `0` via the
  outer `Math.max(0, ...)`. Idempotent — calling it again on an already-dead target is a safe
  no-op, never goes negative, throws nothing. (Re-triggering the *death rule* itself is the
  caller's job — see §3/§4. Correction from Challenge: an NPC is **not** spliced out of the live
  list "instantly" — removal only happens at the next once-per-frame `checkNpcDeaths()` sweep, so
  an NPC can sit at `health === 0` in the live list for the rest of the current frame. That's fine
  *precisely because* `applyDamage` floors at 0: if two damage sources both call `damageNpc()` on
  the same already-dead NPC before that frame's sweep runs, the second call is a safe idempotent
  no-op, not a bug. The player's death check resets health to max synchronously inside
  `checkPlayerDeath` the same tick it fires, so it can't re-fire on the next frame.)
- `amount > currentHealth` (lethal/overkill damage): `currentHealth - effectiveDamage` goes
  negative before the outer `Math.max(0, ...)` clamps it to exactly `0`. Never negative.
- `armorReduction > amount`: inner `Math.max(0, amount - armorReduction)` clamps `effectiveDamage`
  to `0` — armor can fully negate a hit but never turn it into healing (negative effective
  damage), regardless of how large the reduction is relative to the raw hit.

**Armor reduction: flat amount, not a percentage.** `ARMOR_DAMAGE_REDUCTION = 4` (also defined in
`combat.ts`) — a flat point subtraction is simpler to reason about and test than a percentage
(no need to define rounding rules), and reads clearly against a 100-point player pool. This
constant is *not* stored on the `STONE_CHEST` equipment def in `src/items/types.ts` — `combat.ts`
owns it directly, since `EquipmentDef` currently has no numeric-stat field and adding one would be
new surface on `ITEMS-1`'s shipped shape for a single consumer. If a future unit adds more than one
armor tier, moving this onto `EquipmentDef` becomes worth it; not now.

**Whether the player "has armor equipped": possession-based, not a dedicated equip slot.** The
game has no separate "worn armor" slot — only 9 fungible hotbar slots (`src/inventory/inventory.ts`).
Introducing an equip-slot mechanic is out of scope here (not requested, no AC mentions it). Instead,
armor applies whenever a `STONE_CHEST` item is anywhere in the player's inventory:

```ts
function hasArmorEquipped(): boolean {
  return getSlots().some(
    (s) => s !== null && s.item.kind === 'equipment' && s.item.equipmentType === EquipmentType.STONE_CHEST,
  )
}
```

(`getSlots()`/`Slot`/`Item`/`EquipmentType` imported from `../inventory` / `../items`.) This reuses
`inventory.ts`'s existing read-only `getSlots()` accessor — no new inventory API needed.

## 3. Player-side state and death rule

`combat.ts` owns player health as module-level state (same "plain module-level var, single local
player" precedent `inventory.ts`/`interact.ts` already use for `slots`/`selectedBlockType`) — it is
**not** added to `PlayerController` (`src/player/controller.ts` is not modified by this plan at
all; its existing `setState()` is reused as-is for repositioning, see below):

```ts
let playerHealth = PLAYER_MAX_HEALTH

export function getPlayerHealth(): number {
  return playerHealth
}

/** Applies damage to the player, auto-computing armor reduction from current inventory contents.
 *  Returns the new health. Called by COMBAT-2/3 wherever player damage is dealt (bow/arrow,
 *  hostile-NPC contact) — not called anywhere in this plan's own implementation. */
export function damagePlayer(amount: number): number {
  playerHealth = applyDamage(playerHealth, amount, hasArmorEquipped() ? ARMOR_DAMAGE_REDUCTION : 0)
  return playerHealth
}
```

**Death rule:** health reaches 0 → reset to `PLAYER_MAX_HEALTH` and reposition to the spawn point,
using the exact same "highest solid block at the world-center column" search `main.ts` already
runs for the fresh-start spawn (`main.ts:56-61`):

```ts
export interface SpawnPoint { x: number; y: number; z: number }

/** Checked once per frame from main.ts's animate() loop (cheap: one comparison when alive). If
 *  health is 0, resets health to max and calls player.setState() to teleport back to `spawn`
 *  (yaw/pitch reset to 0 — a fresh look direction on respawn, matching the original fresh-start
 *  spawn's own yaw:0/pitch:0). Returns true the one frame it fires, so callers (e.g. a future
 *  "you died" flash) can react — this plan itself does nothing with the return value beyond the
 *  teleport/reset. */
export function checkPlayerDeath(player: PlayerController, spawn: SpawnPoint): boolean {
  if (playerHealth > 0) return false
  playerHealth = PLAYER_MAX_HEALTH
  player.setState({ x: spawn.x, y: spawn.y, z: spawn.z, yaw: 0, pitch: 0 })
  return true
}
```

`spawn: SpawnPoint` is computed **once, unconditionally, at `main.ts` startup** — independent of
whether the game just did a fresh `world.generateWorld()` or restored a save — by running the same
column search main.ts's fresh-start branch already runs (`main.ts:56-61`), against whatever world
just finished generating/loading:

```ts
// main.ts, after world.generateWorld()/load branch, before animate():
const spawnX = Math.floor(WORLD_SIZE_X / 2)
const spawnZ = Math.floor(WORLD_SIZE_Z / 2)
let spawnY = 63
while (spawnY > 0 && world.getBlock(spawnX, spawnY, spawnZ) === BlockType.AIR) spawnY--
const respawnPoint: SpawnPoint = { x: spawnX, y: spawnY + 2, z: spawnZ }
```

This is a deliberate re-run of the search rather than reusing the fresh-start branch's local
`spawnX`/`spawnY`/`spawnZ` (which only exist in the `else` branch and reflect where the player was
*placed*, not necessarily where they should *respawn* after moving elsewhere in a loaded game) —
the respawn point is always "world-center column, right now", regardless of save/load path or how
far the player has wandered since.

`checkPlayerDeath(player, respawnPoint)` is called once per frame from `animate()`, alongside the
existing `player.update(dt)`/`updateNpcs(dt, ...)` calls.

## 4. NPC-side death rule

Health reaches 0 → the NPC is removed from both the live list and the scene. Per `npc.ts`'s own
documented convention (npc.ts:88-91: "Caller ... is responsible for `scene.remove(npc.mesh)`
before/after calling [`removeNpc`], since this module never touches `THREE.Scene`"), that
`scene.remove()` call belongs in `combat.ts`'s own death-sweep function, **not** inside `npc.ts`:

```ts
/** Checked once per frame from main.ts's animate() loop, after updateNpcs(). Removes every NPC
 *  whose health has reached 0 from both the scene and NPC-1's live list. Iterates a snapshot
 *  (spread), not the live array directly, since removeNpc() splices the live array in place —
 *  mutating the array being iterated would skip entries. */
export function checkNpcDeaths(scene: THREE.Scene): void {
  for (const npc of [...getNpcs()]) {
    if (npc.health <= 0) {
      scene.remove(npc.mesh)
      removeNpc(npc.id)
    }
  }
}
```

(`getNpcs`/`removeNpc` imported from `../npc`.) `damageNpc(npc, amount)` — the NPC-side counterpart
to `damagePlayer` — is a thin wrapper for `COMBAT-2`/`COMBAT-3`'s convenience (NPCs carry no armor
in this scope, so no reduction lookup):

```ts
export function damageNpc(npc: Npc, amount: number): number {
  npc.health = applyDamage(npc.health, amount)
  return npc.health
}
```

`checkNpcDeaths(scene)` is called once per frame from `animate()`, after `updateNpcs(dt, ...)`.

## 5. Module layout and `main.ts` wiring

New file: **`src/combat/combat.ts`** — exports `PLAYER_MAX_HEALTH`, `ARMOR_DAMAGE_REDUCTION`,
`applyDamage`, `getPlayerHealth`, `damagePlayer`, `damageNpc`, `checkPlayerDeath`,
`checkNpcDeaths`, and the `SpawnPoint` type. Imports `getSlots` from `../inventory`, `Item`/
`EquipmentType` from `../items`, `getNpcs`/`removeNpc`/`Npc` from `../npc`, `PlayerController`/
`PlayerState` shape from `../player`, and `THREE.Scene` for the death-sweep's `scene.remove()`.

New file: **`src/ui/healthbar.ts`** — the minimal HUD (§6), mirroring `src/inventory/hotbar.ts`'s
plain-DOM-overlay pattern exactly (`src/ui/` already exists as an empty placeholder directory with
only a `.gitkeep`).

`main.ts` integration (all additive, after the existing NPC-spawn/hotbar/crafting mount block,
before `animate()`):
```ts
import { checkPlayerDeath, checkNpcDeaths, type SpawnPoint } from './combat'
import { createHealthHud, renderHealthHud } from './ui/healthbar'

// after world generate/load branch:
const spawnX = Math.floor(WORLD_SIZE_X / 2)
const spawnZ = Math.floor(WORLD_SIZE_Z / 2)
let spawnY = 63
while (spawnY > 0 && world.getBlock(spawnX, spawnY, spawnZ) === BlockType.AIR) spawnY--
const respawnPoint: SpawnPoint = { x: spawnX, y: spawnY + 2, z: spawnZ }

createHealthHud(document.body)
```
and inside `animate()`:
```ts
checkPlayerDeath(player, respawnPoint)
checkNpcDeaths(scene)
renderHealthHud()
```
placed after the existing `updateNpcs(dt, ...)` call and before `renderer.render(scene, camera)`.
No existing `main.ts` line is modified — every addition above is a new statement.

**Ordering guidance for `COMBAT-2`/`COMBAT-3` (added by Challenge):** when those units add their
own per-frame hooks to `animate()` — the hostile-NPC contact-damage tick and the projectile-update
hook — they must be inserted **before** `checkPlayerDeath(...)`/`checkNpcDeaths(...)` in the frame,
not after. If a future damage-dealing hook runs after these checks, that frame's death
detection/removal misses the damage dealt in the same frame and lags by one frame (a dead NPC
renders for one extra frame; a lethal contact hit isn't caught until the following frame). This is
not a crash or a correctness bug in `applyDamage`/`checkNpcDeaths` themselves — both remain safe
either way (see the corrected note in §2) — but it's a real staleness class worth avoiding by
construction rather than discovering visually later.

## 6. Minimal HUD

`src/ui/healthbar.ts`, copying `hotbar.ts`'s `createHotbar`/re-render-function split:

```ts
import { getPlayerHealth, PLAYER_MAX_HEALTH } from '../combat'

/** Builds the health HUD overlay once at startup, absolutely positioned over the canvas
 *  (top-left, out of the hotbar's bottom-center way). */
export function createHealthHud(container: HTMLElement): void {
  const el = document.createElement('div')
  el.id = 'health-hud'
  el.style.cssText = `
    position: absolute; top: 16px; left: 16px; z-index: 10;
    font: 16px monospace; color: #fff; background: rgba(0,0,0,0.4);
    padding: 4px 8px; border-radius: 4px;
  `
  container.appendChild(el)
  renderHealthHud()
}

/** Re-renders the current health text. Called once per frame from animate() (health can change
 *  every frame once COMBAT-2/3 wire in contact/projectile damage, so per-frame re-render is the
 *  simplest correct approach — same as updateDayNight's own per-frame-recompute pattern — rather
 *  than building change-detection for a single text node). */
export function renderHealthHud(): void {
  const el = document.getElementById('health-hud')
  if (el) el.textContent = `HP: ${getPlayerHealth()}/${PLAYER_MAX_HEALTH}`
}
```

No NPC health bars — out of scope; NPC death is only visible via the NPC disappearing (§4).

## 7. Non-persistence — explicit MVP boundary, not an oversight

`playerHealth` (module state in `combat.ts`) and every `Npc.health` value are **never** read from
or written to `SaveData`/`isValidSaveData` (`src/persist/persist.ts`). `combat.ts` imports nothing
from `../persist` and `persist.ts` is not modified by this plan at all. Consequences, stated
explicitly so they aren't mistaken for bugs later:
- Reloading the page always resets the player to `PLAYER_MAX_HEALTH` (100), regardless of health at
  the moment of reload.
- Every NPC that exists after a reload is a **fresh** spawn at `NPC_MAX_HEALTH` (20) — this was
  already true before this plan (`NPC-1` never persisted NPCs at all; `spawnNpcs()` runs fresh
  every load), so combat adds no new persistence gap, it just makes the existing one relevant to
  health specifically.
- Any hostility flag `COMBAT-3` later adds to `Npc` follows the same rule by construction — nothing
  in this plan's `SaveData` boundary needs revisiting when that field is added, since the boundary
  is "never touch `persist.ts`", not a field-by-field allowlist that could be forgotten.
- No "in-progress damage" (e.g. an in-flight arrow) exists yet in this plan; `COMBAT-3`'s future
  in-flight-projectile state inherits the same non-persistence rule for the same reason.

This matches the job's own `## Context` design decision ("Health, hostile-NPC state, and in-flight
arrows are **not** persisted across a page reload... flagged explicitly... so it isn't mistaken for
an oversight later") and `NPC-1`'s existing precedent of never persisting NPCs at all.

## Summary of new/changed surface

- **New:** `src/combat/combat.ts` (health state, `applyDamage`, `damagePlayer`/`damageNpc`,
  `checkPlayerDeath`, `checkNpcDeaths`, `SpawnPoint`).
- **New:** `src/ui/healthbar.ts` (`createHealthHud`, `renderHealthHud`).
- **Additive only:** `src/main.ts` (respawn-point computation, HUD mount, 3 new per-frame calls in
  `animate()`).
- **Untouched:** `src/npc/npc.ts` (wander logic), `src/player/collision.ts`, `src/player/controller.ts`,
  `src/interact/interact.ts`, `src/persist/persist.ts`, `src/items/types.ts`.

## Challenge — 2026-09-14T23:14:05Z

Independently re-derived, against the real source (not the plan's paraphrase), rather than
trusting the plan as written:

1. **`applyDamage` boundary cases (hand-traced against the exact code in §2):**
   - `applyDamage(0, 5, 0)` → `effectiveDamage = max(0,5)=5` → `max(0, 0-5) = 0`. Confirmed: never
     negative, never throws.
   - `applyDamage(20, 100, 0)` (massive overkill) → `effectiveDamage = 100` → `max(0, 20-100) = 0`.
     Confirmed: exactly 0, not a large negative number silently displayed.
   - `applyDamage(50, 2, 4)` (armor reduction exceeds raw damage) → inner floor:
     `effectiveDamage = max(0, 2-4) = 0` → `max(0, 50-0) = 50`. Confirmed: health unchanged, armor
     cannot heal.
2. **Idempotency at health=0:** confirmed by inspection — `applyDamage` is pure (no closures over
   mutable state, no I/O), so repeated calls with `currentHealth=0` always re-evaluate to `0`
   deterministically. No side effects, no exception path exists in the function body.
3. **Armor possession check vs. real `getSlots()`:** read `src/inventory/inventory.ts` and
   `src/items/types.ts` directly. `getSlots(): readonly Slot[]` where `Slot = InventorySlot | null`
   and `InventorySlot.item: Item`; `Item` is a discriminated union on `kind: 'block' | 'equipment'`,
   and only the `'equipment'` branch carries `equipmentType: EquipmentType`. The plan's
   `s !== null && s.item.kind === 'equipment' && s.item.equipmentType === EquipmentType.STONE_CHEST`
   type-narrows correctly and is directly implementable — confirmed, no changes needed.
4. **Respawn spawn-height search:** read `src/main.ts:57-61` directly. The plan's reused snippet
   (§3/§5) is byte-for-byte identical to the real code (`spawnX`/`spawnZ` at world-center column,
   `spawnY` starting at 63, `while (spawnY > 0 && getBlock(...) === BlockType.AIR) spawnY--`,
   `y: spawnY + 2`). Strictly decreasing `spawnY` bounded below by 0 — no infinite-loop or crash
   risk, and not a "subtly different" version of `main.ts`'s search. Confirmed safe.
5. **NPC double-removal safety:** read `removeNpc` in `src/npc/npc.ts:92-95` — it guards the splice
   with `idx !== -1`, so calling it on an id that's already gone is a safe no-op, not a throw.
   `checkNpcDeaths` iterates a `[...getNpcs()]` snapshot in which ids are unique (assigned once at
   spawn, never reused), so no id is processed twice within one call, and a removed NPC drops out
   of every subsequent frame's snapshot. `THREE.Scene.remove()` is also a documented no-op when the
   object isn't a child. No double-removal or use-after-remove path found.

**Real gap found and fixed:** §2's boundary-case commentary claimed an NPC "is spliced out of the
live list the instant it dies" — false; removal only happens at the next once-per-frame
`checkNpcDeaths()` sweep (§4), not synchronously when `damageNpc()` zeroes its health. The actual
same-frame-safety guarantee comes from `applyDamage`'s floor-at-0, not from instant removal. Fixed
the misleading claim in §2 and added explicit ordering guidance in §5 for `COMBAT-2`/`COMBAT-3`:
their future per-frame damage-dealing hooks must be wired into `animate()` **before**
`checkPlayerDeath`/`checkNpcDeaths`, or death detection/removal lags one frame (cosmetic staleness,
not a crash, but worth stating explicitly before two more units build on this file's `animate()`
wiring). No other issues found — `applyDamage`'s math, the armor possession check, the respawn
search, and NPC removal safety all hold exactly as originally written.
