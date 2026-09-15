# COMBAT-2-INV — Melee (spear) damage + hostile-NPC contact damage

Plans the melee half of combat on top of `COMBAT-1`'s existing health model
(`src/combat/combat.ts`: `applyDamage`/`damagePlayer`/`damageNpc`/`checkPlayerDeath`/
`checkNpcDeaths` — already built, but nothing calls `damagePlayer`/`damageNpc` yet). This unit adds
the two things that call them: (a) a hostile subset of NPCs dealing contact damage to the player,
and (b) a spear melee hit dealing damage to an NPC on left-click. Ranged combat (bow/arrow) is
`COMBAT-3`'s separate unit — not touched here.

## 1. Hostile-NPC representation and assignment

**Representation: a new `hostile: boolean` field directly on `Npc`** (`src/npc/npc.ts`), not a
separate tracked set in the combat module. Reasoning: `Npc.health` already set the precedent of a
combat-owned *value* living on the NPC struct itself (`npc1-inv_plan.md`'s own comment: `health` is
"a forward-looking placeholder... COMBAT-1/2/3 own that logic"), and `hostile` is intrinsic,
never-changing per-NPC state (assigned once at spawn, read every frame) — a field is simpler than a
`Set<number>` that has to be kept in sync with NPC creation/removal across two modules. The
*per-NPC contact-damage cooldown timer*, by contrast, is transient combat-tick state with no
wander-module meaning, so that ONE piece of state stays in the combat module as a
`Map<number, number>` keyed by `npc.id` (see §2) — not on `Npc` itself.

**Assignment: at spawn, in `spawnNpcs()`** (`src/npc/npc.ts:56-80`). One line added to the object
literal pushed in the `SPAWN_COLUMNS.slice(0, NPC_COUNT).forEach((col, i) => {...})` loop:

```ts
hostile: i % 2 === 0, // COMBAT-2: half the NPCs are hostile — ids 0 and 2 (diagonal spawn columns)
```

**Fraction: 2 of 4** (NPCs with `id` 0 and 2, i.e. `SPAWN_COLUMNS[0]` and `SPAWN_COLUMNS[2]` —
`{16,16}` and `{16,48}`, the two columns on the world's west edge). Half is enough to make "armor"
and "player can take damage" meaningfully true (the AC's own wording) without turning every wander
encounter into a fight — ids 1 and 3 stay purely passive, matching `NPC-1`'s existing wander
behavior unchanged.

This is the only change to `npc.ts`: one new interface field, one new line in `spawnNpcs`. Nothing
else in `npc.ts` (wander steering, `updateNpcs`, `removeNpc`, `pickTarget`) is touched.

## 2. Hostile-NPC contact-damage rule

New exported function in `src/combat/combat.ts` (same file `COMBAT-1` already earmarked for this:
"COMBAT-2/3 call applyDamage/damagePlayer/damageNpc from their own... contact-damage hooks"):

```ts
const CONTACT_RANGE = 1.5 // blocks — feet-to-feet 3D distance
const CONTACT_DAMAGE = 5
const CONTACT_TICK_INTERVAL = 1 // seconds between hits from the same hostile NPC

const contactCooldowns = new Map<number, number>() // npc id -> seconds remaining until next tick

/** Checked once per frame from main.ts's animate(), BEFORE checkPlayerDeath/checkNpcDeaths (same
 *  ordering requirement COMBAT-1's own Challenge noted for any future damage-dealing hook).
 *  Every hostile NPC within CONTACT_RANGE of the player deals CONTACT_DAMAGE once per
 *  CONTACT_TICK_INTERVAL seconds — ticks per-NPC, so two hostile NPCs in range both hit on their
 *  own independent 1s cadence, not gated on each other. */
export function applyHostileContactDamage(player: PlayerController, dt: number): void {
  const { x, y, z } = player.getState() // feet position — matches npc.position (also feet-based)
  for (const npc of getNpcs()) {
    if (!npc.hostile) continue
    const remaining = (contactCooldowns.get(npc.id) ?? 0) - dt
    if (remaining > 0) {
      contactCooldowns.set(npc.id, remaining)
      continue
    }
    const dist = Math.hypot(npc.position.x - x, npc.position.y - y, npc.position.z - z)
    if (dist <= CONTACT_RANGE) {
      damagePlayer(CONTACT_DAMAGE)
      contactCooldowns.set(npc.id, CONTACT_TICK_INTERVAL)
    } else {
      contactCooldowns.set(npc.id, 0) // out of range — next entry into range ticks immediately
    }
  }
}
```

- **Range:** 1.5 blocks, 3D distance (`Math.hypot` with 3 args), feet-to-feet — `player.getState()`
  (not `getView()`'s eye-height snapshot) so it's directly comparable to `npc.position`, which is
  also feet-based (`npc.ts:66`, mesh is offset by `+NPC_HEIGHT/2` for rendering only).
- **Interval:** once per second per hostile NPC, independent of frame rate (`dt`-based countdown,
  same pattern `npc.ts`'s own `retargetTimer` already uses — not wall-clock `Date.now()`).
- **Amount:** 5 damage per tick (out of `PLAYER_MAX_HEALTH = 100`) — a player standing still next
  to one hostile NPC takes 20 ticks (20s) to die with no armor; `ARMOR_DAMAGE_REDUCTION = 4` cuts
  that to 1 effective damage/tick, making armor's benefit obvious without being pointless
  ("STONE_CHEST reduces 5→1, an 80% cut, felt immediately").
- **No pursuit/pathfinding:** hostile NPCs keep `updateNpcs`'s existing wander steering untouched —
  this function only *reads* `npc.position` for a distance check, it never writes to it or to
  `npc.target`. Contact damage only fires when the player happens to walk within range of a
  wandering hostile NPC, exactly as scoped.

`main.ts` wiring (additive, one new import + one new call, same shape as `combat1-inv_plan.md`'s
own `checkPlayerDeath`/`checkNpcDeaths` additions):

```ts
import { checkPlayerDeath, checkNpcDeaths, applyHostileContactDamage, type SpawnPoint } from './combat'
...
function animate() {
  ...
  player.update(dt)
  updateNpcs(dt, (x, y, z) => world.getBlock(x, y, z))
  applyHostileContactDamage(player, dt) // COMBAT-2: must run before the death checks below
  checkPlayerDeath(player, respawnPoint)
  checkNpcDeaths(scene)
  ...
}
```

Placed directly after `updateNpcs` and before `checkPlayerDeath`/`checkNpcDeaths`, satisfying the
ordering requirement `COMBAT-1`'s Challenge already established (damage-dealing calls must precede
the death checks in the same frame, or death detection lags a frame).

## 3. Melee-hit detection

**Scope: SPEAR only, not "any weapon-kind item."** `EquipmentType.BOW` is also `kind: 'weapon'`,
but the bow's left-click action is `COMBAT-3`'s to define (drawing/firing an arrow) — if this unit
treated "any weapon selected" as a melee trigger, a bow-equipped left-click would silently melee
instead of firing, and `COMBAT-3` would have to special-case around this unit's code to undo it.
Scoping to `selectedItem.equipmentType === EquipmentType.SPEAR` specifically keeps the two units'
left-click branches non-overlapping by construction — `COMBAT-3` adds its own bow-specific check
alongside this one, neither has to know about the other's internals.

New exported function, also in `src/combat/combat.ts` (needs `getNpcs`/`damageNpc`, already
imported there; add `type Item` to the existing `'../items'` import and `type PlayerView` from
`'../player'`):

```ts
const MELEE_RANGE = 3 // blocks, eye-position to NPC-center 3D distance
const MELEE_ANGLE_COS = Math.cos((30 * Math.PI) / 180) // 30° half-angle reach cone
const SPEAR_DAMAGE = 25 // one-shots a full-health NPC (NPC_MAX_HEALTH = 20)

/** Spear-only melee hit test: is a weapon-kind SPEAR selected, and is there an NPC within
 *  MELEE_RANGE along roughly where the player is looking? No block-DDA raycast reuse needed — a
 *  flat distance+angle check against every live NPC is cheap at NPC_COUNT = 4. Picks the nearest
 *  qualifying NPC if more than one is in the cone. Returns true (and applies damage) iff a hit
 *  landed, so the caller (interact.ts) can skip block-breaking on a hit. */
export function tryMeleeHit(view: PlayerView, selectedItem: Item): boolean {
  if (selectedItem.kind !== 'equipment' || selectedItem.equipmentType !== EquipmentType.SPEAR) {
    return false
  }
  let target: Npc | null = null
  let targetDist = Infinity
  for (const npc of getNpcs()) {
    const dx = npc.mesh.position.x - view.position.x
    const dy = npc.mesh.position.y - view.position.y
    const dz = npc.mesh.position.z - view.position.z
    const dist = Math.hypot(dx, dy, dz)
    if (dist === 0 || dist > MELEE_RANGE) continue
    const dot = (dx * view.direction.x + dy * view.direction.y + dz * view.direction.z) / dist
    if (dot < MELEE_ANGLE_COS) continue // outside the 30° reach cone
    if (dist < targetDist) {
      target = npc
      targetDist = dist
    }
  }
  if (target === null) return false
  damageNpc(target, SPEAR_DAMAGE)
  return true
}
```

- Uses `npc.mesh.position` (already vertically centered by `npc.ts:129`,
  `y + NPC_HEIGHT/2`) rather than raw `npc.position` (feet) as the aim point — a better target
  center than feet-only, and free (no new export needed from `npc.ts`, `mesh` is already on `Npc`).
- `view.position`/`view.direction` come straight from `player.getView()` — the exact same snapshot
  `interact.ts`'s existing block raycast already builds each click; no new player-side API.
- Reach: 3 blocks, 30° half-angle cone (`dot >= cos(30°) ≈ 0.866` between the normalized to-NPC
  vector and the view direction) — a simple, non-raycast "am I roughly facing something close"
  check, exactly what the task calls sufficient.

### Priority over block-breaking — the actual `interact.ts` change

Current `mousedown` handler (`src/interact/interact.ts:35-66`) always raycasts a block first via
`raycastBlock`, and does nothing at all on a miss (`if (!hit) return`) — so today, swinging at open
air where no block is in range is already a no-op. A melee swing must NOT depend on there being a
block behind the NPC, so the melee check has to run **before** that `if (!hit) return`, not after.
Restructured handler (additive — the existing break/place bodies are byte-for-byte unchanged, only
one new block is inserted and the raycast/`if (!hit) return` is unindented to run after it):

```ts
domElement.addEventListener('mousedown', (e) => {
  if (document.pointerLockElement !== domElement) return

  const view = player.getView()

  if (e.button === 0 && tryMeleeHit(view, selectedItem)) return // COMBAT-2: melee first — a hit
  // here must not also break whatever block happens to be behind the NPC.

  const hit = raycastBlock(view.position, view.direction, (x, y, z) => world.getBlock(x, y, z))
  if (!hit) return

  if (e.button === 0) {
    // ...existing break logic, unchanged...
  } else if (e.button === 2) {
    // ...existing place logic, unchanged...
  }
})
```

`tryMeleeHit` is called only for `e.button === 0` (left-click) and short-circuits the whole handler
on a hit (`return`), so: (1) right-click/place is entirely unaffected, (2) a successful melee hit
never reaches `raycastBlock`/`world.setBlock`, i.e. never breaks a block, and (3) a left-click with
no spear selected (`tryMeleeHit` returns `false` immediately on the `kind`/`equipmentType` check)
or with a spear selected but no NPC in reach (`target === null`) falls through to the exact same
block-break behavior as today — zero regression to `TORCH-1`'s light-removal hook or `TOOLS-1`'s
shovel-yield bonus, both of which live further down in the unchanged `e.button === 0` branch.

`interact.ts` gains one new import: `import { tryMeleeHit } from '../combat'`.

## 4. Reuse of `damageNpc`/`damagePlayer` — no new damage logic

Both new entry points call straight into `COMBAT-1`'s existing functions and nothing else computes
or applies damage:
- `applyHostileContactDamage` → `damagePlayer(CONTACT_DAMAGE)` (which itself calls `applyDamage`
  with the existing `hasArmorEquipped() ? ARMOR_DAMAGE_REDUCTION : 0` armor logic — untouched).
- `tryMeleeHit` → `damageNpc(target, SPEAR_DAMAGE)` (which itself calls `applyDamage` with no armor
  term, per `COMBAT-1`'s existing "NPCs carry no armor" comment — untouched).

`applyDamage`, `damagePlayer`, `damageNpc`, `checkPlayerDeath`, `checkNpcDeaths`,
`hasArmorEquipped`, `PLAYER_MAX_HEALTH`, `ARMOR_DAMAGE_REDUCTION` are not modified anywhere in this
plan — only two new functions and their four new constants are added to `combat.ts`, plus a
`hostile: boolean` field wired through `npc.ts`.

## Out of scope (confirmed, per the task)

- Bow/arrow ranged combat — a separate `COMBAT-3` unit; `EquipmentType.BOW` is deliberately excluded
  from `tryMeleeHit`'s check (see §3) so the two units' left-click branches don't collide.
- No change to `applyDamage`/the health model itself — both new functions only call it.
- No hostile-NPC pursuit/pathfinding — `applyHostileContactDamage` only reads `npc.position`, never
  writes it; wander steering (`updateNpcs`) is completely untouched.
- No persistence of `hostile` or `contactCooldowns` across reload — consistent with `COMBAT-1`'s
  own non-persistence boundary (`combat1-inv_plan.md` §7): `persist.ts` is not touched, NPCs
  already respawn fresh (including their `hostile` flag, deterministically re-derived from `id`)
  every load.

## Summary of new/changed surface

- **`src/npc/npc.ts`:** one new `hostile: boolean` field on the `Npc` interface; one new line in
  `spawnNpcs` (`hostile: i % 2 === 0`). Wander logic (`updateNpcs`, `pickTarget`, `removeNpc`)
  untouched.
- **`src/combat/combat.ts`:** two new exported functions (`applyHostileContactDamage`,
  `tryMeleeHit`), four new constants (`CONTACT_RANGE`, `CONTACT_DAMAGE`, `CONTACT_TICK_INTERVAL`,
  `MELEE_RANGE`/`MELEE_ANGLE_COS`/`SPEAR_DAMAGE`), one new module-level `Map` (`contactCooldowns`).
  Existing exports (`applyDamage`, `damagePlayer`, `damageNpc`, `checkPlayerDeath`,
  `checkNpcDeaths`, `hasArmorEquipped`) unchanged.
- **`src/interact/interact.ts`:** one new import (`tryMeleeHit`), the `mousedown` handler
  restructured to run the melee check before the block raycast (see §3) — existing break/place
  bodies byte-for-byte unchanged.
- **`src/main.ts`:** one new import (`applyHostileContactDamage`), one new call in `animate()`
  between `updateNpcs` and `checkPlayerDeath`.
- **Untouched:** `src/player/controller.ts`, `src/items/types.ts`, `src/persist/persist.ts`,
  `src/ui/healthbar.ts`, all of `COMBAT-1`'s existing exports.

## Challenge — 2026-09-14T23:24:57Z

Independently re-verified against the real source (not the plan's paraphrase). No fixable bug
found; plan confirmed as written, with one design interaction called out explicitly (§4 below —
not a gap, but worth being deliberate about).

1. **Cone-check math — confirmed correct.** `view.direction` comes from
   `controller.ts:150-153`'s `getView()`, which builds it via THREE.js's
   `camera.getWorldDirection(direction)` — that API contract returns a normalized vector, so
   `view.direction` is unit length. The plan's `dot = (dx·vx + dy·vy + dz·vz) / dist` divides the
   raw (non-normalized) to-NPC vector's dot product with `view.direction` by `dist` — since
   `dist = |raw vector|` and `view.direction` is already unit length, this is exactly
   `cos(angle between to-NPC vector and view direction)`. `MELEE_ANGLE_COS = cos(30°) ≈ 0.866` and
   the rejection is `dot < MELEE_ANGLE_COS → continue`, i.e. keep iff `cos(angle) ≥ cos(30°)` iff
   `angle ≤ 30°`. Correct on both the normalization assumption and the threshold direction — no
   "forgot to normalize" or "flipped comparison" bug present.

2. **Melee-priority restructure — re-traced against the REAL current `interact.ts`, confirmed
   accurate.** Read the file directly (not the plan's snippet): current `mousedown` handler
   (lines 35-66) is `pointerLock check → view = player.getView() → hit = raycastBlock(...) →
   if (!hit) return → if(button===0){break, TORCH-1's `removeLightAt` on TORCH break, TOOLS-1's
   `SHOVEL_YIELD_MULTIPLIER` yield bonus} else if(button===2){place, TORCH-1's `createLight` on
   TORCH place}`. The plan's proposed restructure inserts exactly one new line —
   `if (e.button === 0 && tryMeleeHit(view, selectedItem)) return` — immediately after
   `const view = player.getView()` and before `raycastBlock` is called, with the rest of the
   handler (including both `TORCH-1` hooks and the `TOOLS-1` shovel bonus) left byte-for-byte
   unchanged further down. Since both existing hooks live inside the `if(!hit) return`-gated
   `button===0`/`button===2` branches, a melee hit (which returns early before `raycastBlock` is
   even called) cannot reach either of them, and a non-hit (no spear, or spear with no NPC in
   range) falls through to the exact same `raycastBlock`/break/place path as today with zero
   duplication. Restructure is sound against the current file, including the two later phases'
   edits.

3. **Cooldown-`Map` leak-on-death — assessed explicitly, confirmed harmless.** Traced
   `checkNpcDeaths` (`combat.ts:70-77`): it calls `removeNpc(npc.id)`, which splices the NPC out of
   the module-level `npcs` array in `npc.ts` — but nothing clears `contactCooldowns.delete(id)`.
   So yes, a dead hostile NPC's cooldown entry is orphaned in the `Map` and never removed. Checked
   whether this is actually reachable-but-stale vs. reachable-and-wrong: `spawnNpcs` is called
   exactly once, at module load in `main.ts:78` (top-level, not inside `animate()` or any
   respawn/reload path) — ids `0..NPC_COUNT-1` are assigned once per session and never reused.
   `applyHostileContactDamage`'s loop is `for (const npc of getNpcs())`, and a dead NPC's id can
   never reappear in that list within the same session. So the stale entry is genuinely
   unreachable dead weight (4 numbers max, given `NPC_COUNT=4`) — not a functional bug, exactly the
   "harmless" characterization the task asked me to confirm rather than assume.

4. **One-shot vs. contact-damage interaction — real interaction, not flagged in the plan text,
   assessed here.** `SPEAR_DAMAGE=25` against `NPC_MAX_HEALTH=20` does one-shot, confirmed
   (`applyDamage(20, 25, 0) = max(0, 20-25) = 0`). Beyond just "does it one-shot": `MELEE_RANGE=3`
   blocks is strictly larger than `CONTACT_RANGE=1.5` blocks, and melee only requires the target be
   within the 3-block cone — not within contact range. That means a player who spear-swings a
   hostile NPC from 2-3 blocks away kills it in one hit *before it can ever have been in contact
   range*, so that NPC's contact-damage cooldown never fires even once against a player using the
   spear proactively. Contact damage only ever matters for: (a) a player without a spear equipped,
   (b) a hostile NPC that closes to contact range before the player reacts/swings, or (c) a player
   who simply doesn't attack a nearby hostile NPC. This reads as an *intentional-feeling* asymmetry
   (weapon reach advantage rewards being armed and proactive) but the plan doesn't state it as a
   deliberate design choice anywhere in §2-§4 — it derives the two ranges independently without
   discussing how they compose. Not a bug (nothing behaves incorrectly), not a gap requiring a plan
   edit (both numbers are individually well-justified and the interaction doesn't break anything),
   but flagged here per the task's explicit ask to state an assessment rather than let it pass
   silently.

No plan edits required beyond this Challenge section — the four re-derivations independently
confirm the original design as sound.
