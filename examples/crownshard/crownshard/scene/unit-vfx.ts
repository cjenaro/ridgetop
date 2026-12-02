import { createAnimator, quaternionFromEuler, renderRig } from 'ridgetop'
import type { Color, JointPose, Vec3 } from 'ridgetop'
import { ENEMY_RIGS, crownMesh, crystalMesh, flatRing, resolveHeroRig, roundPebble, softBevel } from '../art.ts'
import { LEAP_TUCK, UNIT_CLIPS, aimClipFor, attackClipFor, castClipFor, celebrateClipFor, deathClipFor, gaitFor, hitClipFor, idleClipFor, idleRateFor, runClipFor, runRateFor, skillClipFor, stanceOffsetFor, statusClipFor, turnClipFor, uidHash } from '../animations.ts'
import type { Gait, UnitClipName } from '../animations.ts'
import { VFX_COLORS, arrowMesh } from '../vfx.ts'
import { isActionCameraEnabled, triggerActionCameraCue } from '../action-camera.ts'
import { getUnitByUid, getUnitFootprintCells, getUnitFootprintSize, isEnemyShrouded } from '../simulation.ts'
import { TILE_SIZE, facingToYaw, gridToWorld, isUnitDowned } from '../types.ts'
import type { BattleState, BattleUnit, FacingExposureLevel, GameState } from '../types.ts'
import { wrapAngle } from './camera-math.ts'
import { C_FOG_MIST, C_FOG_SHROUD_UNIT, C_PHASE2_AURA_CRIMSON, C_PHASE2_AURA_GOLD, C_DISPLACE_HAZARD, C_DISPLACE_SWAP, C_FACING_ALLY, C_FACING_ENEMY, C_PICKER_SAFE, C_PICKER_FLANK, C_PICKER_BACK, C_ACTIVE_RING, C_SELECT_RING, C_ENEMY_RING, C_ALLY_RING, C_SPOTLIGHT_ALLY, C_SPOTLIGHT_ALLY_BEAM, C_SPOTLIGHT_ENEMY, C_SPOTLIGHT_ENEMY_BEAM, C_SPOTLIGHT_GOLD, C_STAR2_GOLD, C_STAR3_HALO, C_FIRE_CORE, C_FIRE_TIP, C_FROST, C_HOLY, C_SHADOW, C_HEAL, C_TAUNT, C_HASTE, C_POISON, C_VENOM, C_SHIELD, C_HIT_FLASH, C_ARROW, C_DUST, C_ALLY_SOUL, C_ENEMY_SOUL, C_WOOD_TIMBER, C_WOOD_TIMBER_DARK, C_CRACKED_STONE, C_CRACKED_STONE_HI, C_CRACKED_GLOW, C_COVER_SHATTER_RING, C_KO_3, C_KO_2, C_KO_1, DEATH_SINK_START, DEATH_SINK_TIME, DEATH_TOTAL, STRIKE_BY_CLIP, impactOf, ADD_JOINTS, facingChevronMesh, spotlightBeamMesh, tileDiamondMesh, vfxColor } from './mesh-bank.ts'
import type { SceneSharedState, PendingHit, UnitFx } from './mesh-bank.ts'

  export function getFx(ctx: SceneSharedState, key: string, unit?: BattleUnit): UnitFx {
    let fx = ctx.unitFx.get(key)
    if (!fx) {
      const seed = uidHash(key)
      const anim = createAnimator(UNIT_CLIPS, 'idle')
      anim.step(seed * 2.4) // desync breathing across the squad
      const additive: Record<string, { rotation: [number, number, number] }> = {}
      for (const j of ADD_JOINTS) additive[j] = { rotation: [0, 0, 0] }
      const initialDowned = unit ? isUnitDowned(unit) : false
      if (initialDowned) {
        anim.play('death_kneel', 0)
        anim.step(0.95)
      }
      fx = {
        anim,
        seed,
        seed2: uidHash(key + '#'),
        yaw: unit?.yaw ?? 0,
        lastState: unit?.animState ?? 'idle',
        lastTimer: unit?.animTimer ?? 0,
        action: null,
        actionT: 0,
        actionDur: 0,
        wasAlive: unit?.alive ?? true,
        wasDowned: initialDowned,
        deathT: initialDowned ? DEATH_SINK_START - 0.08 : -1,
        kbX: 0,
        kbZ: 0,
        slideFromX: 0,
        slideFromY: 0,
        slideFromZ: 0,
        slideT: 0,
        slideDur: 0,
        slideArc: 0,
        slideKind: null,
        lastCol: unit?.col ?? 0,
        lastRow: unit?.row ?? 0,
        lastElev: unit?.y ?? 0,
        landT: 1,
        landAmp: 0,
        pendingReady: false,
        celebrateDelay: -1,
        stanceW: 1,
        fidgetTimer: 3 + seed * 6,
        fidgetCount: 0,
        pendingClip: null,
        hitQueue: null,
        statusQueue: null,
        flashT: 0,
        simYaw: unit?.yaw ?? 0,
        prevBurn: unit?.burnTurns ?? 0,
        prevSlow: unit?.slowTurns ?? 0,
        prevStun: unit?.stunTurns ?? 0,
        prevEmpower: unit?.empowerTurns ?? 0,
        prevTaunt: unit?.tauntTurns ?? 0,
        prevHaste: unit?.hasteTurns ?? 0,
        prevPoison: unit?.poisonStacks ?? 0,
        auraTimer: seed,
        deathClip: initialDowned ? 'death_kneel' : 'death',
        pos: unit ? [unit.x, unit.y, unit.z] : [0, 0, 0],
        scl: [1, 1, 1],
        additive
      }
      ctx.unitFx.set(key, fx)
    }
    return fx
  }

  export function startAction(ctx: SceneSharedState, fx: UnitFx, clip: UnitClipName, fade: number) {
    fx.action = clip
    fx.actionT = 0
    fx.actionDur = UNIT_CLIPS[clip].duration
    fx.anim.trigger(clip, fade)
  }

  /** Blend archetype stance (idle family only) and the elevation-hop tuck into one reusable additive pose. */
  export function fillAdditive(ctx: SceneSharedState, fx: UnitFx, stance: Readonly<Record<string, JointPose>>, stanceW: number, leapK: number) {
    for (const j of ADD_JOINTS) {
      const r = fx.additive[j].rotation
      const s = stance[j]?.rotation
      const l = LEAP_TUCK[j]
      r[0] = (s ? s[0] * stanceW : 0) + (l ? l[0] * leapK : 0)
      r[1] = (s ? s[1] * stanceW : 0) + (l ? l[1] * leapK : 0)
      r[2] = (s ? s[2] * stanceW : 0) + (l ? l[2] * leapK : 0)
    }
    return fx.additive
  }

  export function spawnDust(ctx: SceneSharedState, x: number, y: number, z: number, count: number, strength: number) {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + x * 3.1 + z * 1.7
      const c = Math.cos(a), s = Math.sin(a)
      ctx.particles.spawn({
        mesh: roundPebble,
        blend: 'alpha',
        alphaFade: true,
        position: [x + c * 0.16, y + 0.05, z + s * 0.16],
        velocity: [c * 0.7 * strength, 0.35 + 0.25 * strength, s * 0.7 * strength],
        gravity: 0.5,
        drag: 3.2,
        scale: [0.11, 0.08, 0.11],
        endScale: 2.1,
        color: C_DUST,
        unlit: 0.35,
        life: 0.42 + 0.12 * strength
      })
    }
  }

  export function spawnSparks(ctx: SceneSharedState, at: Vec3, col: Color, count: number, speed: number) {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2
      ctx.particles.spawn({
        mesh: crystalMesh,
        blend: 'additive',
        position: at,
        velocity: [Math.cos(a) * speed, 1.2 + (i % 3) * 0.5, Math.sin(a) * speed],
        gravity: 4.0,
        spin: 10,
        scale: [0.10, 0.14, 0.10],
        endScale: 0.1,
        color: col,
        unlit: 1,
        life: 0.32
      })
    }
  }

  /** Queue a hit reaction on the defender, timed to land when the attacker's blow connects. */
  export function queueHit(ctx: SceneSharedState, battle: BattleState, ev: Extract<GameState['vfx'][number], { kind: 'impact' }>, delay: number) {
    const defender = getUnitByUid(battle, ev.uid)
    if (!defender) return
    const attacker = ev.attackerUid ? getUnitByUid(battle, ev.attackerUid) : null
    const dfx = getFx(ctx, defender.uid, defender)
    const prev = dfx.hitQueue
    // Multi-hit skills on one unit keep the strongest reaction at the earliest time
    dfx.hitQueue = {
      t: prev ? Math.min(prev.t, delay) : delay,
      arc: prev && prev.arc !== 'front' ? prev.arc : ev.arc,
      crit: ev.crit || Boolean(prev?.crit),
      blocked: ev.blocked && (!prev || prev.blocked),
      absorbed: ev.absorbed + (prev?.absorbed ?? 0),
      fromX: attacker ? attacker.x : defender.x,
      fromZ: attacker ? attacker.z : defender.z,
      hasAttacker: Boolean(attacker && attacker !== defender)
    }
  }

  export function consumeVfx(ctx: SceneSharedState, state: GameState) {
    const battle = state.battle
    // Delay (s) at which the most recent action in this batch lands; trailing heal/shield/ko events sync to it.
    let landDelay = 0
    const attackLand = new Map<string, number>()
    for (const ev of state.vfx) {
      if (ev.kind === 'projectile') {
        const arrow = ev.style === 'arrow'
        const owner = battle && ev.uid ? getUnitByUid(battle, ev.uid) : null
        let delay = 0
        if (owner) {
          const clip = attackClipFor(owner.heroId, owner.enemyId, owner.weaponId)
          const ofx = getFx(ctx, owner.uid, owner)
          ofx.pendingClip = clip
          delay = impactOf(clip)
        }
        const life = arrow ? 0.28 : 0.34
        ctx.shots.push({ style: ev.style, from: ev.from, to: ev.to, peak: arrow ? 0.9 : 0.55, age: 0, life, trail: 0, delay })
        landDelay = delay + life
        if (owner) attackLand.set(owner.uid, landDelay)
      } else if (ev.kind === 'burst') {
        const owner = battle && ev.uid ? getUnitByUid(battle, ev.uid) : null
        if (owner) {
          // Weapon-specific melee strike trail, timed to the attack clip's impact frame
          const clip = attackClipFor(owner.heroId, owner.enemyId, owner.weaponId)
          getFx(ctx, owner.uid, owner).pendingClip = clip
          const d = impactOf(clip)
          ctx.vfx.strike(STRIKE_BY_CLIP[clip] ?? 'slash', [owner.x, owner.y, owner.z], [ev.at[0], ev.at[1] - 0.75, ev.at[2]], d)
          landDelay = d
          attackLand.set(owner.uid, d)
          continue
        }
        const col = vfxColor(ev.style)
        const rad = ev.radius ?? 0.9
        const count = rad > 1.4 ? 16 : 9
        for (let i = 0; i < count; i++) {
          const a = (i / count) * Math.PI * 2
          const spd = (1.6 + (i % 3) * 0.7) * rad
          ctx.particles.spawn({
            mesh: crystalMesh,
            position: ev.at,
            velocity: [Math.cos(a) * spd, 1.8 + (i % 4) * 0.65, Math.sin(a) * spd],
            gravity: 5.2,
            spin: 9,
            scale: [0.18, 0.22, 0.18],
            color: col,
            unlit: 0.96,
            life: 0.48
          })
        }
      } else if (ev.kind === 'skill') {
        const caster = battle ? getUnitByUid(battle, ev.uid) : null
        const clip = skillClipFor(ev.skillId, caster?.heroId)
        if (caster) getFx(ctx, caster.uid, caster).pendingClip = clip
        landDelay = ctx.vfx.skill(ev, impactOf(clip))
        attackLand.set(ev.uid, landDelay)
      } else if (ev.kind === 'tactic') {
        const caster = battle && ev.casterUid ? getUnitByUid(battle, ev.casterUid) : null
        let d = 0
        if (caster && caster.alive) {
          const cfx = getFx(ctx, caster.uid, caster)
          if (caster.path.length === 0) {
            startAction(ctx, cfx, 'command', 0.06)
            d = impactOf('command')
          }
        }
        landDelay = ctx.vfx.tactic(ev, d)
      } else if (ev.kind === 'special') {
        const boss = battle ? getUnitByUid(battle, ev.uid) : null
        const clip: UnitClipName = ev.move === 'eclipse_nova' ? 'boss_nova'
          : ev.move === 'lich_summon' ? 'boss_summon'
          : ev.move === 'frostwyrm_breath' ? 'boss_breath'
          : ev.move === 'titan_slam' ? 'boss_slam'
          : 'shaman_chant'
        if (boss) getFx(ctx, boss.uid, boss).pendingClip = clip
        const from: Vec3 = boss ? [boss.x, boss.y, boss.z] : ev.at
        landDelay = ctx.vfx.special(ev.move, from, ev.at, ev.cells, impactOf(clip))
        attackLand.set(ev.uid, landDelay)
      } else if (ev.kind === 'combo') {
        ctx.vfx.combo(ev, landDelay + 0.04)
      } else if (ev.kind === 'impact') {
        if (!battle) continue
        const d = ev.attackerUid ? (attackLand.get(ev.attackerUid) ?? landDelay) : landDelay
        queueHit(ctx, battle, ev, d)
        landDelay = d
      } else if (ev.kind === 'pincer') {
        const assister = battle ? getUnitByUid(battle, ev.assisterUid) : null
        const followDelay = landDelay + 0.10
        if (assister && assister.alive) {
          const clip = attackClipFor(assister.heroId, assister.enemyId, assister.weaponId)
          getFx(ctx, assister.uid, assister).pendingClip = clip
        }
        ctx.vfx.pincer(ev.attackerPos, ev.assisterPos, ev.targetPos, followDelay)
        landDelay = followDelay + 0.08
      } else if (ev.kind === 'heal') {
        const at = ev.at
        ctx.vfx.later(landDelay, () => {
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2
            ctx.particles.spawn({
              mesh: crystalMesh,
              position: [at[0] + Math.cos(a) * 0.4, at[1], at[2] + Math.sin(a) * 0.4],
              velocity: [0, 1.8 + (i % 3) * 0.3, 0],
              gravity: 0.4,
              spin: 6,
              scale: [0.14, 0.18, 0.14],
              color: C_HEAL,
              unlit: 0.96,
              life: 0.65
            })
          }
        })
      } else if (ev.kind === 'revive') {
        const at = ev.at
        ctx.vfx.beam(at, VFX_COLORS.gold, landDelay, { radius: 0.46, height: 6.0, life: 0.88 })
        ctx.vfx.groundRing(at, VFX_COLORS.holy, landDelay + 0.05, 0.75, 0.25, 1.5, 2.2)
        ctx.vfx.motes(at, VFX_COLORS.gold, 14, 0.48, 2.2, landDelay + 0.08, 1.0)
        ctx.vfx.later(landDelay, () => {
          spawnSparks(ctx, [at[0], at[1] + 0.5, at[2]], C_HOLY, 12, 2.1)
        })
      } else if (ev.kind === 'shield') {
        const at = ev.at
        ctx.vfx.later(landDelay, () => {
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2
            ctx.particles.spawn({
              mesh: crystalMesh,
              position: [at[0] + Math.cos(a) * 0.45, at[1] + 0.2, at[2] + Math.sin(a) * 0.45],
              velocity: [Math.cos(a) * 0.5, 0.8, Math.sin(a) * 0.5],
              gravity: 0.2,
              scale: [0.14, 0.16, 0.14],
              color: C_FROST,
              unlit: 0.95,
              life: 0.52
            })
          }
        })
      } else if (ev.kind === 'ko') {
        const at = ev.at
        const isBoss = Boolean(ev.isBoss)
        const isDownedKo = Boolean(ev.downed)
        ctx.vfx.later(landDelay, () => {
          ctx.hitStop = Math.max(ctx.hitStop, isBoss ? 0.22 : isDownedKo ? 0.09 : 0.12)
          const count = isBoss ? 22 : 12
          for (let i = 0; i < count; i++) {
            const a = (i / count) * Math.PI * 2
            ctx.particles.spawn({
              mesh: crystalMesh,
              position: at,
              velocity: [Math.cos(a) * 2.6, 2.8 + (i % 4) * 0.8, Math.sin(a) * 2.6],
              gravity: 6.4,
              spin: 11,
              scale: [0.20, 0.24, 0.20],
              color: isBoss ? C_SHADOW : isDownedKo ? C_KO_3 : C_FIRE_TIP,
              unlit: 0.95,
              life: 0.72
            })
          }
        })
      } else if (ev.kind === 'cover_shatter') {
        const at = ev.at
        const isPillar = ev.coverKind === 'pillar'
        const chunkCount = ev.heavy ? 18 : 13
        const chunkCol = isPillar ? C_CRACKED_STONE : C_WOOD_TIMBER
        const accentCol = isPillar ? C_CRACKED_STONE_HI : C_WOOD_TIMBER_DARK
        ctx.vfx.groundRing(at, C_COVER_SHATTER_RING, 0, 0.52, 0.24, 1.55, 2.4)
        spawnDust(ctx, at[0], at[1], at[2], isPillar ? 14 : 10, 1.55)
        spawnSparks(ctx, [at[0], at[1] + 0.35, at[2]], isPillar ? C_CRACKED_GLOW : C_FIRE_TIP, 10, 2.2)
        ctx.localShake = Math.max(ctx.localShake, ev.heavy ? 0.34 : 0.26)
        for (let i = 0; i < chunkCount; i++) {
          const a = (i / chunkCount) * Math.PI * 2 + (i % 3) * 0.22
          const spd = (1.5 + (i % 4) * 0.62) * (ev.heavy ? 1.18 : 1.0)
          ctx.particles.spawn({
            mesh: i % 2 === 0 ? roundPebble : softBevel,
            position: [at[0] + Math.cos(a) * 0.22, at[1] + 0.25 + (i % 3) * 0.28, at[2] + Math.sin(a) * 0.22],
            velocity: [Math.cos(a) * spd, 2.2 + (i % 4) * 0.72, Math.sin(a) * spd],
            gravity: 7.4,
            spin: 8 + (i % 4) * 2,
            scale: isPillar
              ? [0.16 + (i % 3) * 0.05, 0.14 + (i % 2) * 0.05, 0.16 + (i % 3) * 0.04]
              : [0.22, 0.09, 0.10],
            endScale: 0.42,
            color: i % 3 === 0 ? accentCol : chunkCol,
            unlit: 0.12,
            life: 0.78
          })
        }
      } else if (ev.kind === 'levelup') {
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * Math.PI * 2
          ctx.particles.spawn({
            mesh: crystalMesh,
            position: ev.at,
            velocity: [Math.cos(a) * 2.1, 3.2 + (i % 3) * 0.7, Math.sin(a) * 2.1],
            gravity: 4.5,
            spin: 10,
            scale: [0.18, 0.24, 0.18],
            color: C_HOLY,
            unlit: 0.98,
            life: 0.80
          })
        }
      } else if (ev.kind === 'displace') {
        const u = battle ? getUnitByUid(battle, ev.uid) : null
        if (u) {
          const ufx = getFx(ctx, u.uid, u)
          ufx.slideFromX = ev.from[0] - ev.to[0]
          ufx.slideFromY = ev.from[1] - ev.to[1]
          ufx.slideFromZ = ev.from[2] - ev.to[2]
          ufx.slideT = 0
          ufx.slideDur = ev.displacementKind === 'swap' ? 0.30 : 0.24
          ufx.slideArc = ev.displacementKind === 'swap' ? 0.82 : (ev.fallDrop && ev.fallDrop >= 2 ? 0.44 : 0.18)
          ufx.slideKind = ev.displacementKind
          ufx.lastCol = u.col
          ufx.lastRow = u.row
          ufx.lastElev = u.y
        }
        spawnDust(ctx, ev.from[0], ev.from[1], ev.from[2], 6, 1.05)
        if (ev.displacementKind === 'swap') {
          ctx.vfx.groundRing(ev.from, C_DISPLACE_SWAP, 0, 0.45, 0.2, 1.15, 2.8)
          ctx.vfx.groundRing(ev.to, C_DISPLACE_SWAP, 0.04, 0.5, 0.2, 1.25, -2.8)
          spawnSparks(ctx, [ev.to[0], ev.to[1] + 0.55, ev.to[2]], C_SHADOW, 10, 2.0)
        } else {
          if (ev.iceSlid) {
            spawnSparks(ctx, [ev.to[0], ev.to[1] + 0.2, ev.to[2]], C_FROST, 9, 1.8)
          }
          if (ev.collided && ev.collided !== 'none') {
            ctx.vfx.groundRing(ev.to, C_DISPLACE_HAZARD, 0.06, 0.48, 0.22, 1.35, 3.2)
            spawnSparks(ctx, [ev.to[0], ev.to[1] + 0.6, ev.to[2]], C_FIRE_TIP, 12, 2.4)
            ctx.localShake = Math.max(ctx.localShake, 0.26)
          }
          if (ev.fallDrop && ev.fallDrop >= 2) {
            spawnDust(ctx, ev.to[0], ev.to[1], ev.to[2], 12, 1.45)
            ctx.vfx.groundRing(ev.to, C_DISPLACE_HAZARD, 0.08, 0.55, 0.25, 1.5, -2.4)
            ctx.localShake = Math.max(ctx.localShake, 0.30)
          }
        }
      } else if (ev.kind === 'camera_cue') {
        if (battle && ctx.actionCameraSceneEnabled && isActionCameraEnabled(state.campaign)) {
          triggerActionCameraCue(ctx.actionCam, ev.cue, ev.at, battle.battleSpeed, true)
        }
      }
    }
    state.vfx.length = 0
  }

  /** Advance and draw in-flight projectiles: oriented arrows, glowing spell orbs with particle trails. */
  export function updateShots(ctx: SceneSharedState, dt: number, time: number) {
    for (let i = ctx.shots.length - 1; i >= 0; i--) {
      const s = ctx.shots[i]
      if (s.delay > 0) {
        s.delay -= dt
        continue
      }
      s.age += dt
      const u = Math.min(1, s.age / s.life)
      const dx = s.to[0] - s.from[0], dy = s.to[1] - s.from[1], dz = s.to[2] - s.from[2]
      const x = s.from[0] + dx * u
      const y = s.from[1] + dy * u + Math.sin(u * Math.PI) * s.peak
      const z = s.from[2] + dz * u
      const col = vfxColor(s.style)
      if (u >= 1) {
        spawnSparks(ctx, s.to, s.style === 'arrow' ? C_ARROW : col, s.style === 'arrow' ? 5 : 8, s.style === 'arrow' ? 1.2 : 1.8)
        ctx.shots.splice(i, 1)
        continue
      }
      if (s.style === 'arrow') {
        const vy = dy + Math.cos(u * Math.PI) * Math.PI * s.peak
        const yaw = Math.atan2(dx, dz)
        const pitch = -Math.atan2(vy, Math.hypot(dx, dz))
        ctx.pool.add(arrowMesh, [x, y, z], [0.9, 0.9, 0.62], quaternionFromEuler(pitch, yaw, 0), C_ARROW, 0.35)
      } else {
        const pulse = 0.24 + Math.sin(time * 40) * 0.03
        ctx.pool.add(crystalMesh, [x, y, z], [pulse, pulse, pulse], time * 14, col, 1)
        ctx.pool.add(crystalMesh, [x, y, z], [pulse * 1.8, pulse * 1.8, pulse * 1.8], -time * 9, col, 1, 'additive')
        s.trail += dt
        while (s.trail >= 0.016) {
          s.trail -= 0.016
          ctx.particles.spawn({
            mesh: crystalMesh,
            blend: 'additive',
            position: [x, y, z],
            velocity: [Math.sin(time * 31 + i) * 0.4, 0.3, Math.cos(time * 29 + i) * 0.4],
            spin: 8,
            scale: [0.16, 0.16, 0.16],
            endScale: 0.05,
            color: col,
            unlit: 1,
            life: 0.28
          })
        }
      }
    }
  }

  /** Fire a queued hit reaction: directional/heavy/block clip, flash, knockback, hit-stop, impact streak. */
  export function fireHit(ctx: SceneSharedState, unit: BattleUnit, fx: UnitFx, hit: PendingHit) {
    const dx = unit.x - hit.fromX, dz = unit.z - hit.fromZ
    const dist = Math.hypot(dx, dz)
    const directional = hit.hasAttacker && dist > 0.05
    // Direction the blow travels (attacker -> defender); unsourced damage (burn, cards) knocks from the front
    const attackYaw = directional ? Math.atan2(dx, dz) : fx.yaw + Math.PI
    fx.flashT = hit.blocked ? 0.08 : 0.2
    const at: Vec3 = [unit.x, unit.y, unit.z]
    if (hit.blocked) {
      ctx.vfx.impact(at, attackYaw, 'block', 0)
    } else {
      ctx.vfx.impact(at, attackYaw, hit.crit ? 'crit' : hit.arc === 'back' ? 'back' : hit.arc === 'flank' ? 'flank' : 'hit', 0)
      if (hit.absorbed > 0) ctx.vfx.sparks([unit.x, unit.y + 0.85, unit.z], VFX_COLORS.frost, 6, 1.6)
    }
    if (hit.crit || hit.arc === 'back') ctx.hitStop = Math.max(ctx.hitStop, hit.crit && hit.arc === 'back' ? 0.15 : 0.1)
    if (!unit.alive) return
    // Which side of the defender the blow came from (clip convention: local +X is the unit's left)
    const sideX = Math.cos(fx.yaw), sideZ = -Math.sin(fx.yaw)
    const side = (-dx) * sideX + (-dz) * sideZ > 0 ? 'left' : 'right'
    startAction(ctx, fx, hit.blocked ? 'block' : hitClipFor(hit.arc, side, hit.crit), 0.03)
    const kb = hit.blocked ? 0.12 : (hit.arc === 'back' ? 0.34 : hit.arc === 'flank' ? 0.28 : 0.24) * (hit.crit ? 1.4 : 1)
    if (directional) {
      fx.kbX = (dx / dist) * kb
      fx.kbZ = (dz / dist) * kb
    }
  }

  /** Persistent status VFX: embers (burn), frost rings (slow), gold aura (empower), aggro spikes (taunt), wind rings (haste), toxic bubbles (poison). */
  export function drawStatusAura(ctx: SceneSharedState, unit: BattleUnit, fx: UnitFx, px: number, py: number, pz: number, scale: number, realDt: number, time: number) {
    fx.auraTimer -= realDt
    if (fx.auraTimer <= 0) {
      fx.auraTimer = 0.11
      if (unit.burnTurns > 0) ctx.vfx.embers([px, py + 0.25, pz], 2, 0.28)
      if (unit.empowerTurns > 0) ctx.vfx.motes([px, py, pz], VFX_COLORS.gold, 2, 0.42 * scale, 1.2, 0, 0.8)
      if (unit.slowTurns > 0) ctx.vfx.motes([px, py + 0.9 * scale, pz], VFX_COLORS.ice, 1, 0.3 * scale, -0.4, 0, 0.6)
      if (unit.tauntTurns > 0) ctx.vfx.motes([px, py + 0.2 * scale, pz], VFX_COLORS.taunt, 2, 0.52 * scale, 1.0, 0, 0.65)
      if (unit.hasteTurns > 0) ctx.vfx.motes([px, py + 0.35 * scale, pz], VFX_COLORS.haste, 2, 0.46 * scale, 1.7, 0, 0.55)
      if (unit.poisonStacks > 0) {
        const bubbleCount = Math.min(3, Math.max(1, Math.ceil(unit.poisonStacks / 2)))
        for (let i = 0; i < bubbleCount; i++) {
          const a = time * 3.1 + i * 2.1 + fx.seed * 6.28
          const r = (0.24 + (i % 2) * 0.14) * scale
          ctx.particles.spawn({
            mesh: roundPebble,
            blend: 'alpha',
            alphaFade: true,
            position: [px + Math.cos(a) * r, py + 0.22 * scale, pz + Math.sin(a) * r],
            velocity: [Math.cos(a) * 0.12, 0.85 + (i % 3) * 0.22, Math.sin(a) * 0.12],
            gravity: -0.25,
            spin: 4,
            scale: [0.09 * scale, 0.09 * scale, 0.09 * scale],
            endScale: 1.5,
            color: i % 2 === 0 ? [C_POISON[0], C_POISON[1], C_POISON[2], 0.88] : [C_VENOM[0], C_VENOM[1], C_VENOM[2], 0.82],
            unlit: 0.95,
            life: 0.72
          })
        }
      }
    }
    if (unit.burnTurns > 0) {
      for (let i = 0; i < 3; i++) {
        const a = time * 2.2 + (i / 3) * Math.PI * 2
        const fl = 0.16 + Math.sin(time * 26 + i * 2.3) * 0.04
        ctx.pool.add(crystalMesh, [px + Math.cos(a) * 0.24 * scale, py + 0.16, pz + Math.sin(a) * 0.24 * scale], [fl, fl * 1.9, fl], a, C_FIRE_CORE, 1, 'additive')
      }
    }
    if (unit.slowTurns > 0) {
      for (let i = 0; i < 2; i++) {
        const h = 0.22 + i * 0.32 + Math.sin(time * 2.4 + i * 1.7) * 0.05
        const r = (0.44 - i * 0.06) * scale
        ctx.pool.add(flatRing, [px, py + h * scale, pz], [r, 1, r], time * (i ? -1.4 : 1.1), [0.52, 0.91, 1.0, 0.72], 1, 'additive')
      }
    }
    if (unit.empowerTurns > 0) {
      const r = (0.62 + Math.sin(time * 5) * 0.05) * scale
      ctx.pool.add(flatRing, [px, py + 0.06, pz], [r, 1, r], -time * 1.8, [1.0, 0.84, 0.36, 0.8], 1, 'additive')
      const h = ((time * 0.9) % 1)
      ctx.pool.add(flatRing, [px, py + 0.1 + h * 1.5 * scale, pz], [r * (1 - h * 0.4), 1, r * (1 - h * 0.4)], time, [1.0, 0.9, 0.5, 0.7 * (1 - h)], 1, 'additive')
    }
    if (unit.tauntTurns > 0) {
      // Golden-crimson aggro shield perimeter ring + 4 orbiting guard spikes
      const pulse = 1 + Math.sin(time * 6.4) * 0.08
      const r = 0.72 * scale * pulse
      ctx.pool.add(flatRing, [px, py + 0.075, pz], [r, 1, r], time * 1.6, [C_TAUNT[0], C_TAUNT[1], C_TAUNT[2], 0.88], 1, 'additive')
      ctx.pool.add(flatRing, [px, py + 0.12, pz], [0.54 * scale, 1, 0.54 * scale], -time * 2.4, [1.0, 0.82, 0.34, 0.78], 1, 'additive')
      for (let i = 0; i < 4; i++) {
        const a = time * 1.9 + (i / 4) * Math.PI * 2
        const sr = 0.62 * scale
        const sy = py + (0.48 + Math.sin(time * 5 + i * 1.5) * 0.08) * scale
        const q = quaternionFromEuler(0.45, a, 0)
        ctx.pool.add(
          crystalMesh,
          [px + Math.sin(a) * sr, sy, pz + Math.cos(a) * sr],
          [0.10 * scale, 0.24 * scale, 0.10 * scale],
          q,
          i % 2 === 0 ? C_TAUNT : C_STAR2_GOLD,
          1,
          'additive'
        )
      }
    }
    if (unit.hasteTurns > 0) {
      // Bright cyan-emerald speed rings + fast orbiting wind streaks
      const r0 = (0.58 + Math.sin(time * 8.5) * 0.04) * scale
      ctx.pool.add(flatRing, [px, py + 0.14 * scale, pz], [r0, 1, r0], time * 4.8, [C_HASTE[0], C_HASTE[1], C_HASTE[2], 0.82], 1, 'additive')
      ctx.pool.add(flatRing, [px, py + 0.62 * scale, pz], [r0 * 0.82, 1, r0 * 0.82], -time * 5.6, [0.76, 1.0, 0.94, 0.68], 1, 'additive')
      for (let i = 0; i < 3; i++) {
        const a = time * 5.4 + (i / 3) * Math.PI * 2
        const wr = 0.54 * scale
        const wy = py + (0.28 + ((time * 1.8 + i / 3) % 1) * 1.05) * scale
        ctx.pool.add(
          crystalMesh,
          [px + Math.cos(a) * wr, wy, pz + Math.sin(a) * wr],
          [0.05 * scale, 0.05 * scale, 0.28 * scale],
          -a,
          C_HASTE,
          1,
          'additive'
        )
      }
    }
    if (unit.poisonStacks > 0) {
      // Pulsing acid-green miasma ring + stack-scaled rising toxic-violet / acid-green bubbling orbs
      const pr = (0.46 + Math.sin(time * 4.2) * 0.04) * scale
      ctx.pool.add(flatRing, [px, py + 0.068, pz], [pr, 1, pr], -time * 1.4, [C_POISON[0], C_POISON[1], C_POISON[2], 0.72], 1, 'additive')
      const orbCount = Math.min(5, Math.max(2, unit.poisonStacks + 1))
      for (let i = 0; i < orbCount; i++) {
        const phase = (time * 0.95 + i / orbCount + fx.seed) % 1
        const a = time * 2.0 + (i / orbCount) * Math.PI * 2
        const r = (0.30 + Math.sin(phase * Math.PI) * 0.16) * scale
        const s = (0.08 + Math.sin(phase * Math.PI) * 0.06) * scale
        const col: Color = i % 2 === 0
          ? [C_POISON[0], C_POISON[1], C_POISON[2], 0.88 * (1 - phase * 0.35)]
          : [C_VENOM[0], C_VENOM[1], C_VENOM[2], 0.85 * (1 - phase * 0.35)]
        ctx.pool.add(
          roundPebble,
          [px + Math.cos(a) * r, py + (0.18 + phase * 1.25) * scale, pz + Math.sin(a) * r],
          [s, s, s],
          a,
          col,
          0.95,
          'alpha'
        )
      }
    }
  }

  /** Archetype death flourishes: golem/brute crumble chunks, archon/shaman dissolve wisps, goblin tumble dust. */
  export function deathFlourish(ctx: SceneSharedState, unit: BattleUnit, fx: UnitFx, before: number, after: number, scale: number) {
    const crossed = (t: number) => before < t && after >= t
    if (fx.deathClip === 'death_crumble' && crossed(0.55)) {
      ctx.localShake = Math.max(ctx.localShake, 0.12)
      const ice = unit.enemyId === 'frost_golem' || unit.enemyId === 'frostwyrm_rimefang'
      const magma = unit.enemyId === 'magma_warden' || unit.enemyId === 'ignis_titan'
      const troll = unit.enemyId === 'river_troll'
      const chunkCol: Color = ice ? [0.74, 0.90, 1.0, 1]
        : magma ? [0.96, 0.38, 0.14, 1]
        : troll ? [0.28, 0.56, 0.44, 1]
        : [0.42, 0.36, 0.30, 1]
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2
        ctx.particles.spawn({
          mesh: roundPebble,
          position: [unit.x + Math.cos(a) * 0.2, unit.y + 0.6 * scale, unit.z + Math.sin(a) * 0.2],
          velocity: [Math.cos(a) * 1.6, 1.8 + (i % 3) * 0.6, Math.sin(a) * 1.6],
          gravity: 7,
          spin: 6,
          scale: [0.16, 0.13, 0.16],
          endScale: 0.5,
          color: chunkCol,
          unlit: ice ? 0.4 : magma ? 0.85 : 0.1,
          life: 0.8
        })
      }
      ctx.vfx.dust([unit.x, unit.y, unit.z], 10, 1.6)
    } else if (fx.deathClip === 'death_dissolve' && after > 0.15) {
      fx.auraTimer -= after - before
      if (fx.auraTimer <= 0) {
        fx.auraTimer = 0.05
        ctx.vfx.motes([unit.x, unit.y + 0.4 * scale, unit.z], unit.isBoss ? C_SHADOW : C_ENEMY_SOUL, 2, 0.35 * scale, 1.6, 0, 0.7)
      }
    } else if (fx.deathClip === 'death_tumble' && crossed(0.5)) {
      ctx.vfx.dust([unit.x, unit.y, unit.z], 6, 1.1)
    } else if (fx.deathClip === 'death_kneel' && crossed(0.3)) {
      ctx.vfx.dust([unit.x, unit.y, unit.z], 4, 0.7)
    }
  }

  export function renderUnit(ctx: SceneSharedState, 
    battle: BattleState,
    unit: BattleUnit,
    dt: number,
    realDt: number,
    isActive: boolean,
    isSelected: boolean,
    time: number,
    pickerExposureLevel?: FacingExposureLevel | null
  ) {
    const fx = getFx(ctx, unit.uid, unit)
    const anim = fx.anim
    const rig = unit.team === 'ally' && unit.heroId
      ? resolveHeroRig(unit.heroId, {
          stars: unit.stars,
          weaponId: unit.weaponId,
          armorId: unit.armorId,
          relicId: unit.relicId
        })
      : ENEMY_RIGS[unit.enemyId ?? 'goblin']

    const fpSize = getUnitFootprintSize(unit)
    const scale = unit.enemyId === 'frostwyrm_rimefang' ? 1.78
      : unit.enemyId === 'unbroken_crown_boss' ? (unit.bossPhase === 2 ? 1.48 : 1.42)
      : unit.enemyId === 'ignis_titan' ? 1.46
      : unit.enemyId === 'eclipse_archon' ? 1.38
      : unit.enemyId === 'dune_sovereign_boss' || unit.enemyId === 'astral_warden_boss' || unit.enemyId === 'lich_vaelen' ? 1.36
      : unit.isBoss ? 1.32
      : unit.enemyId === 'frost_golem' || unit.enemyId === 'river_troll' ? 1.24
      : unit.enemyId === 'abyssal_sentinel' ? 1.18
      : unit.enemyId === 'goblin' || unit.enemyId === 'bone_thrall' ? 0.90
      : unit.stars === 4 ? 1.18
      : unit.stars === 3 ? 1.12
      : unit.stars === 2 ? 1.05
      : 1.0

    fx.flashT = Math.max(0, fx.flashT - realDt)
    const queued = fx.hitQueue
    if (queued) {
      queued.t -= dt
      if (queued.t <= 0) {
        fx.hitQueue = null
        fireHit(ctx, unit, fx, queued)
      }
    }

    // ---------------------------------------------------------------- downed (3-turn KO revive window) & permanent death
    // A unit killed by a blow still in flight stays standing until that blow visually connects.
    if (!unit.alive && !fx.hitQueue) {
      if (isUnitDowned(unit)) {
        if (fx.wasAlive || !fx.wasDowned) {
          fx.wasAlive = false
          fx.wasDowned = true
          fx.deathT = 0
          fx.action = null
          fx.statusQueue = null
          fx.deathClip = 'death_kneel'
          fx.flashT = Math.max(fx.flashT, 0.12)
          anim.trigger(fx.deathClip, 0.04)
          const killer = getUnitByUid(battle, battle.activeUnitUid)
          if (killer && killer !== unit) {
            const kdx = killer.x - unit.x, kdz = killer.z - unit.z
            if (Math.hypot(kdx, kdz) > 0.05) fx.yaw = Math.atan2(kdx, kdz)
          }
        }
        const before = fx.deathT
        fx.deathT = Math.min(DEATH_SINK_START - 0.05, Math.max(0, fx.deathT) + dt)
        deathFlourish(ctx, unit, fx, before, fx.deathT, scale)
        anim.step(dt)
        const pose = anim.evaluate()
        const kbDecay = Math.pow(0.002, dt)
        fx.kbX *= kbDecay
        fx.kbZ *= kbDecay
        fx.pos[0] = unit.x + fx.kbX
        fx.pos[1] = unit.y
        fx.pos[2] = unit.z + fx.kbZ
        const flash = fx.flashT > 0
        renderRig(
          rig,
          { position: fx.pos, yaw: fx.yaw, scale },
          pose,
          ctx.pool,
          flash
            ? () => C_HIT_FLASH
            : (_joint, part) => [
                part.color[0] * 0.65 + 0.14,
                part.color[1] * 0.58 + 0.08,
                part.color[2] * 0.52 + 0.04,
                (part.color[3] ?? 1) * 0.72
              ]
        )
        ctx.shadows.add([unit.x, unit.y + 0.02, unit.z], { groundY: unit.y, radius: 0.62 * scale, opacity: 0.24 })

        // Pulsing KO countdown halo + floating crystal (amber 3 -> orange 2 -> red 1)
        const cd = Math.max(1, Math.min(3, unit.koCountdown))
        const koCol = cd === 1 ? C_KO_1 : cd === 2 ? C_KO_2 : C_KO_3
        const pulseSpeed = cd === 1 ? 8.5 : cd === 2 ? 6.0 : 4.2
        const pulseR = (0.72 + Math.sin(time * pulseSpeed) * 0.075) * scale
        const haloY = unit.y + 0.055
        ctx.pool.add(flatRing, [unit.x, haloY, unit.z], [pulseR, 1, pulseR], time * (cd === 1 ? 2.6 : 1.5), koCol, 1.0, 'additive')
        ctx.pool.add(flatRing, [unit.x, haloY + 0.02, unit.z], [pulseR * 0.68, 1, pulseR * 0.68], -time * 2.1, C_HOLY, 0.95, 'additive')
        const crystalY = unit.y + 1.18 * scale + Math.sin(time * pulseSpeed * 0.8) * 0.09
        ctx.pool.add(crystalMesh, [unit.x, crystalY, unit.z], [0.16 * scale, 0.28 * scale, 0.16 * scale], time * 3.0, koCol, 1.0, 'additive')
        for (let i = 0; i < cd; i++) {
          const a = time * 2.2 + (i / cd) * Math.PI * 2
          const ox = unit.x + Math.cos(a) * 0.44 * scale
          const oz = unit.z + Math.sin(a) * 0.44 * scale
          ctx.pool.add(crystalMesh, [ox, crystalY - 0.16, oz], [0.08 * scale, 0.12 * scale, 0.08 * scale], -time * 3.6 + i, koCol, 1.0, 'additive')
        }
        return
      }

      if (fx.wasDowned) {
        // Countdown hit 0: transition cleanly from collapsed pose into soul-mote fade-out
        fx.wasDowned = false
        fx.deathT = DEATH_SINK_START - 0.01
      } else if (fx.wasAlive) {
        fx.wasAlive = false
        fx.deathT = 0
        fx.action = null
        fx.statusQueue = null
        fx.deathClip = deathClipFor(unit.heroId, unit.enemyId, unit.isBoss)
        fx.flashT = Math.max(fx.flashT, 0.12)
        anim.trigger(fx.deathClip, 0.04)
        const killer = getUnitByUid(battle, battle.activeUnitUid)
        if (killer && killer !== unit) {
          const kdx = killer.x - unit.x, kdz = killer.z - unit.z
          // Face the killer so the backward topple flies away from the blow
          if (Math.hypot(kdx, kdz) > 0.05) fx.yaw = Math.atan2(kdx, kdz)
        }
      }
      if (fx.deathT < 0 || fx.deathT > DEATH_TOTAL) return
      const before = fx.deathT
      fx.deathT += dt
      deathFlourish(ctx, unit, fx, before, fx.deathT, scale)
      if (before < DEATH_SINK_START && fx.deathT >= DEATH_SINK_START) {
        spawnDust(ctx, unit.x, unit.y, unit.z, 8, 1.4)
        const soul = unit.team === 'ally' ? C_ALLY_SOUL : C_ENEMY_SOUL
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * Math.PI * 2
          ctx.particles.spawn({
            mesh: crystalMesh,
            blend: 'additive',
            position: [unit.x + Math.cos(a) * 0.3, unit.y + 0.25, unit.z + Math.sin(a) * 0.3],
            velocity: [Math.cos(a) * 0.4, 1.6 + (i % 3) * 0.5, Math.sin(a) * 0.4],
            gravity: -0.6,
            spin: 7,
            scale: [0.10, 0.16, 0.10],
            endScale: 0.1,
            color: soul,
            unlit: 1,
            life: 0.9
          })
        }
      }
      anim.step(dt)
      const pose = anim.evaluate()
      const sink = fx.deathT > DEATH_SINK_START ? Math.min(1, (fx.deathT - DEATH_SINK_START) / DEATH_SINK_TIME) : 0
      // Dissolving casters shrink away faster; everyone else sinks into the ground
      const shrink = fx.deathClip === 'death_dissolve' ? 0.85 : 0.6
      const ds = Math.max(0.02, scale * (1 - sink * sink * shrink))
      fx.pos[0] = unit.x + fx.kbX
      fx.pos[1] = unit.y - sink * (fx.deathClip === 'death_dissolve' ? 0.1 : 0.45)
      fx.pos[2] = unit.z + fx.kbZ
      const kbDecay = Math.pow(0.002, dt)
      fx.kbX *= kbDecay
      fx.kbZ *= kbDecay
      const flash = fx.flashT > 0
      renderRig(rig, { position: fx.pos, yaw: fx.yaw, scale: ds }, pose, ctx.pool, flash ? () => C_HIT_FLASH : undefined)
      ctx.shadows.add([unit.x, unit.y + 0.02, unit.z], { groundY: unit.y, radius: 0.62 * ds, opacity: 0.30 * (1 - sink) })
      return
    }
    if (!fx.wasAlive && unit.alive) {
      // Hero was revived: spring back onto their feet!
      startAction(ctx, fx, 'ready', 0.06)
    }
    fx.wasAlive = true
    fx.wasDowned = false
    fx.deathT = -1

    // ---------------------------------------------------------------- action triggers (edge-detected from sim state)
    const st = unit.animState
    const retrigger = st !== fx.lastState || unit.animTimer > fx.lastTimer + 1e-3
    if (retrigger && (st === 'attack' || st === 'cast')) {
      // Skills, enemy specials, and weapon overrides pick their clip from the matching VFX event
      const clip: UnitClipName = fx.pendingClip
        ?? (st === 'attack' ? attackClipFor(unit.heroId, unit.enemyId, unit.weaponId) : castClipFor(unit.heroId, unit.enemyId))
      fx.pendingClip = null
      startAction(ctx, fx, clip, 0.05)
    }
    // Sim 'hit' edges are ignored: hits are queued from impact events and fire when the blow connects.
    fx.lastState = st
    fx.lastTimer = unit.animTimer

    // Facing-pivot footwork when the unit is turned in place (Wait-to-Face / Turn Facing / AI end-of-turn)
    const teleported = unit.path.length === 0 && st === 'idle' &&
      (Math.abs(unit.col - fx.lastCol) + Math.abs(unit.row - fx.lastRow) > 1)
    if (teleported) {
      fx.yaw = unit.yaw
      fx.simYaw = unit.yaw
      fx.action = null
    }
    const yawJump = wrapAngle(unit.yaw - fx.simYaw)
    fx.simYaw = unit.yaw
    const canRetriggerTurn = !fx.action || fx.action === 'turn_l' || fx.action === 'turn_r' || fx.action === 'turn_about'
    if (!teleported && Math.abs(yawJump) > 0.3 && st === 'idle' && !retrigger && canRetriggerTurn && unit.path.length === 0) {
      startAction(ctx, fx, turnClipFor(Math.abs(yawJump) > 2.4 ? 'about' : yawJump > 0 ? 'left' : 'right'), 0.05)
    }

    // Status onset & DoT-tick reactions (burn/poison flinch, freeze shiver, stun stagger, taunt roar, haste/empower flex)
    const burnTicked = unit.burnTurns < fx.prevBurn && fx.hitQueue !== null && !fx.hitQueue.hasAttacker
    const poisonTicked = unit.poisonStacks < fx.prevPoison && fx.hitQueue !== null && !fx.hitQueue.hasAttacker
    const onset = unit.stunTurns > fx.prevStun ? 'stun'
      : (unit.burnTurns > fx.prevBurn || burnTicked) ? 'burn'
      : (unit.poisonStacks > fx.prevPoison || poisonTicked) ? 'poison'
      : unit.slowTurns > fx.prevSlow ? 'slow'
      : unit.tauntTurns > fx.prevTaunt ? 'taunt'
      : unit.hasteTurns > fx.prevHaste ? 'haste'
      : unit.empowerTurns > fx.prevEmpower ? 'empower'
      : null
    if (burnTicked) ctx.vfx.embers([unit.x, unit.y + 0.4, unit.z], 6, 0.35)
    if (poisonTicked) ctx.vfx.motes([unit.x, unit.y + 0.35, unit.z], VFX_COLORS.poison, 8, 0.38, 1.4, 0, 0.7)
    fx.prevStun = unit.stunTurns
    fx.prevBurn = unit.burnTurns
    fx.prevSlow = unit.slowTurns
    fx.prevEmpower = unit.empowerTurns
    fx.prevTaunt = unit.tauntTurns
    fx.prevHaste = unit.hasteTurns
    fx.prevPoison = unit.poisonStacks
    if (onset) fx.statusQueue = statusClipFor(onset)

    if (fx.pendingReady && st === 'idle' && !fx.action && unit.path.length === 0) {
      fx.pendingReady = false
      startAction(ctx, fx, 'ready', 0.06)
    }
    if (fx.statusQueue && !fx.action && !fx.hitQueue && st !== 'run' && unit.path.length === 0) {
      startAction(ctx, fx, fx.statusQueue, 0.08)
      fx.statusQueue = null
    }

    // ---------------------------------------------------------------- clip selection
    const gait: Gait = gaitFor(unit.heroId, unit.enemyId)
    const isForecastAttacker = Boolean(
      ctx.activeForecast &&
      battle.phase === 'player' &&
      (ctx.activeForecast.attackerUid === unit.uid || ctx.activeForecast.pincerAssisterUid === unit.uid || ctx.activeForecast.bondCombo?.partnerUid === unit.uid) &&
      unit.path.length === 0 &&
      st !== 'run' &&
      !fx.action
    )
    if (st === 'run') {
      fx.action = null
      fx.pendingReady = false
      anim.play(runClipFor(gait), 0.08, runRateFor(gait))
    } else if (fx.action) {
      fx.actionT += dt
      if (fx.actionT >= fx.actionDur) fx.action = null
    }
    if (!fx.action && st !== 'run') {
      const victory = battle.phase === 'victory' && unit.team === 'ally'
      const gloat = battle.phase === 'defeat' && unit.team === 'enemy'
      if (victory || gloat || st === 'celebrate') {
        if (fx.celebrateDelay < 0) fx.celebrateDelay = fx.seed * 0.45
        fx.celebrateDelay = Math.max(0, fx.celebrateDelay - dt)
      } else {
        fx.celebrateDelay = -1
      }
      if (fx.celebrateDelay === 0) {
        anim.play(gloat ? 'taunt' : celebrateClipFor(fx.seed2), 0.12)
      } else if (isForecastAttacker && ctx.activeForecast) {
        anim.play(aimClipFor(unit.heroId, unit.enemyId, ctx.activeForecast.mode !== 'strike', unit.weaponId), 0.12)
      } else {
        anim.play(idleClipFor(unit.team, unit.hp / Math.max(1, unit.maxHp), unit.stunTurns > 0), 0.18, idleRateFor(unit.enemyId, fx.seed2))
      }
    }
    anim.step(dt)

    // ---------------------------------------------------------------- smooth facing, knockback, hops, footfalls
    let desiredYaw = unit.yaw
    if (isForecastAttacker && ctx.activeForecast) {
      const tCell = battle.cells[ctx.activeForecast.targetRow]?.[ctx.activeForecast.targetCol]
      if (tCell) {
        const [tx, , tz] = gridToWorld(ctx.activeForecast.targetCol, ctx.activeForecast.targetRow, tCell.elevation, battle.cols, battle.rows)
        if (Math.hypot(tx - unit.x, tz - unit.z) > 0.05) {
          desiredYaw = Math.atan2(tx - unit.x, tz - unit.z)
        }
      }
    }
    fx.yaw += wrapAngle(desiredYaw - fx.yaw) * Math.min(1, realDt * 14)
    const kbDecay = Math.pow(0.002, dt)
    fx.kbX *= kbDecay
    fx.kbZ *= kbDecay

    let extraY = 0
    let leapK = 0
    if (unit.path.length > 0) {
      const next = unit.path[0]
      const e0 = battle.cells[unit.row][unit.col].elevation
      const e1 = battle.cells[next.row][next.col].elevation
      const de = Math.abs(e1 - e0)
      if (de > 0.1) {
        const s = Math.sin(Math.min(1, unit.moveProgress) * Math.PI)
        extraY = s * (0.22 + de * 0.45)
        leapK = s
      }
    }
    if (unit.col !== fx.lastCol || unit.row !== fx.lastRow) {
      const elev = battle.cells[unit.row][unit.col].elevation
      const jumped = Math.abs(elev - fx.lastElev) > 0.1
      const heavyStep = gait === 'stomp' || gait === 'heavy'
      if (gait !== 'glide') spawnDust(ctx, unit.x, unit.y, unit.z, jumped ? 7 : heavyStep ? 5 : 3, jumped ? 1.3 : heavyStep ? 1.0 : 0.7)
      // Lumbering stompers rattle the camera on every footfall
      if (gait === 'stomp') ctx.localShake = Math.max(ctx.localShake, 0.07 * scale)
      fx.landT = 0
      fx.landAmp = jumped ? 0.18 : gait === 'stomp' ? 0.12 : gait === 'glide' ? 0.02 : 0.07
      fx.lastCol = unit.col
      fx.lastRow = unit.row
      fx.lastElev = elev
    }
    fx.landT += dt
    const squash = fx.landT < 0.2 ? Math.sin((fx.landT / 0.2) * Math.PI) * fx.landAmp : 0

    const clip = anim.clip
    const idleFamily = clip === 'idle' || clip === 'idle_enemy'
    fx.stanceW += ((idleFamily ? 1 : 0) - fx.stanceW) * Math.min(1, dt * 8)
    const additive = fillAdditive(ctx, fx, stanceOffsetFor(unit.heroId, unit.enemyId), fx.stanceW, leapK)
    const pose = anim.evaluate(additive)

    let slideOffX = 0
    let slideOffY = 0
    let slideOffZ = 0
    if (fx.slideDur > 0 && fx.slideT < fx.slideDur) {
      fx.slideT = Math.min(fx.slideDur, fx.slideT + dt)
      const u = fx.slideT / fx.slideDur
      const rem = Math.pow(1 - u, 3)
      slideOffX = fx.slideFromX * rem
      slideOffY = fx.slideFromY * rem + Math.sin(u * Math.PI) * fx.slideArc
      slideOffZ = fx.slideFromZ * rem
      if (fx.slideT >= fx.slideDur) {
        fx.slideDur = 0
        fx.slideKind = null
        fx.landT = 0
        fx.landAmp = 0.16
      }
    }

    const hoverY = unit.enemyId === 'ice_wraith'
      ? 0.14 + Math.sin(time * 3.4 + fx.seed * 6) * 0.08
      : unit.enemyId === 'lich_vaelen'
        ? 0.09 + Math.sin(time * 2.6 + fx.seed * 6) * 0.05
        : 0
    const px = unit.x + unit.lungeX + fx.kbX + slideOffX
    const pz = unit.z + unit.lungeZ + fx.kbZ + slideOffZ
    const py = unit.y + extraY + slideOffY + hoverY
    const flash = fx.flashT > 0
    fx.pos[0] = px
    fx.pos[1] = py
    fx.pos[2] = pz
    fx.scl[0] = scale * (1 + squash * 0.6)
    fx.scl[1] = scale * (1 - squash)
    fx.scl[2] = scale * (1 + squash * 0.6)

    const shrouded = isEnemyShrouded(battle, unit)
    const colorOverride = flash
      ? () => C_HIT_FLASH
      : shrouded
        ? () => C_FOG_SHROUD_UNIT
        : undefined
    renderRig(rig, { position: fx.pos, yaw: fx.yaw, scale: fx.scl }, pose, ctx.pool, colorOverride)

    const groundY = unit.y
    ctx.shadows.add([px, groundY + 0.02, pz], {
      groundY,
      radius: (fpSize === 2 ? 1.55 : 0.58 * scale) * (1 - Math.min(0.35, extraY * 0.5)),
      opacity: shrouded ? 0.14 : 0.30
    })

    if (shrouded) {
      // Shrouded in Fog of War: dim smoky ground veil, hide telemetry rings/chevrons/auras until spotted
      const fogPulse = (0.68 + Math.sin(time * 2.2 + unit.col + unit.row) * 0.08) * scale
      ctx.pool.add(flatRing, [px, groundY + 0.05, pz], [fogPulse, 1, fogPulse], time * 0.4, C_FOG_MIST, 0.9, 'alpha')
      return
    }

    // Colorblind-safe unit rings: Allies use smooth Circle ring, Enemies use Diamond ring + directional facing chevron!
    const ringColor = isActive ? C_ACTIVE_RING : isSelected ? C_SELECT_RING : unit.team === 'ally' ? C_ALLY_RING : C_ENEMY_RING
    const ringScale = (isActive ? 0.68 + Math.sin(time * 6) * 0.045 : 0.54) * scale
    if (fpSize === 2) {
      // Highlight all 4 tiles of a 2x2 raid boss's footprint so players can read its full hitbox clearly
      const fpCells = getUnitFootprintCells(unit)
      for (const fc of fpCells) {
        const fCell = battle.cells[fc.row]?.[fc.col]
        if (!fCell) continue
        const [fxw, fyw, fzw] = gridToWorld(fc.col, fc.row, fCell.elevation, battle.cols, battle.rows)
        ctx.pool.add(tileDiamondMesh, [fxw, fyw + 0.040, fzw], [TILE_SIZE * 0.72, 1, TILE_SIZE * 0.72], 0, ringColor, 0.72, 'alpha')
      }
      ctx.pool.add(flatRing, [px, groundY + 0.046, pz], [TILE_SIZE * 0.98, 1, TILE_SIZE * 0.98], time * 0.5, ringColor, 0.92, 'additive')
    } else if (unit.team === 'enemy') {
      ctx.pool.add(tileDiamondMesh, [px, groundY + 0.040, pz], [ringScale * 2.5, 1, ringScale * 2.5], 0, ringColor, 0.96, 'alpha')
    } else {
      ctx.pool.add(flatRing, [px, groundY + 0.038, pz], [ringScale, 1, ringScale], time * (isActive ? 1.1 : 0), ringColor, 0.95, 'alpha')
    }
    const facingCol = pickerExposureLevel === 'back'
      ? C_PICKER_BACK
      : pickerExposureLevel === 'flank'
        ? C_PICKER_FLANK
        : pickerExposureLevel === 'safe'
          ? C_PICKER_SAFE
          : isActive
            ? C_ACTIVE_RING
            : unit.team === 'ally'
              ? C_FACING_ALLY
              : C_FACING_ENEMY
    const chevronPulse = pickerExposureLevel ? (1.28 + Math.sin(time * 7.0) * 0.08) : (isActive ? 1.16 : 0.96)
    const chevronS = chevronPulse * scale
    ctx.pool.add(facingChevronMesh, [px, groundY + 0.046, pz], [chevronS, 1, chevronS], facingToYaw(unit.facing), facingCol, 0.98, 'alpha')

    if (unit.team === 'ally' && unit.stars >= 2) {
      const crownY = py + (1.72 + Math.sin(time * 3.4) * 0.05) * scale
      ctx.pool.add(crownMesh, [px, crownY, pz], [0.28, 0.22, 0.28], time * 1.1, C_STAR2_GOLD, 0.78)
    }
    if (unit.team === 'ally' && unit.stars >= 3) {
      ctx.pool.add(flatRing, [px, groundY + 0.056, pz], [0.76 * scale, 1, 0.76 * scale], -time * 1.4, C_STAR3_HALO, 0.95, 'additive')
    }
    if (unit.shield > 0) {
      ctx.pool.add(flatRing, [px, py + 0.56 * scale, pz], [0.58 * scale, 1, 0.58 * scale], time * 1.8, C_SHIELD, 0.9, 'additive')
    }
    if (ctx.spotlightUnitUid && unit.uid === ctx.spotlightUnitUid) {
      const spotCol = unit.team === 'ally' ? C_SPOTLIGHT_ALLY : C_SPOTLIGHT_ENEMY
      const beamCol = unit.team === 'ally' ? C_SPOTLIGHT_ALLY_BEAM : C_SPOTLIGHT_ENEMY_BEAM
      const pulse = 1 + Math.sin(time * 7.2) * 0.08
      const beamH = (unit.isBoss ? 4.2 : 3.4) * scale
      const beamW = (unit.isBoss ? 1.15 : 0.92) * scale * (1 + Math.sin(time * 5.0) * 0.05)
      // Pulsing outer golden-cyan / amber-crimson ground ring + counter-rotating gold inner ring
      ctx.pool.add(flatRing, [px, groundY + 0.062, pz], [0.88 * scale * pulse, 1, 0.88 * scale * pulse], time * 2.2, spotCol, 1.0, 'additive')
      ctx.pool.add(flatRing, [px, groundY + 0.068, pz], [0.64 * scale, 1, 0.64 * scale], -time * 2.8, C_SPOTLIGHT_GOLD, 1.0, 'additive')
      // Vertical translucent spotlight shaft rising from unit tile
      ctx.pool.add(spotlightBeamMesh, [px, groundY + 0.05, pz], [beamW, beamH, beamW], time * 0.65, beamCol, 1.0, 'additive')
      // Elevated hovering halo ring & spinning crystal beacon above the unit's head
      const haloY = py + (unit.isBoss ? 2.55 : 2.12) * scale + Math.sin(time * 6.0) * 0.08
      ctx.pool.add(flatRing, [px, haloY, pz], [0.54 * scale * pulse, 1, 0.54 * scale * pulse], -time * 2.6, C_SPOTLIGHT_GOLD, 1.0, 'additive')
      ctx.pool.add(crystalMesh, [px, haloY + 0.24, pz], [0.14 * scale, 0.24 * scale, 0.14 * scale], time * 3.8, spotCol, 1.0, 'additive')
    }
    drawStatusAura(ctx, unit, fx, px, groundY, pz, scale, realDt, time)
    if (unit.stunTurns > 0) {
      for (let i = 0; i < 3; i++) {
        const a = time * 4 + (i / 3) * Math.PI * 2
        ctx.pool.add(crystalMesh, [px + Math.cos(a) * 0.3, py + 1.7 * scale, pz + Math.sin(a) * 0.3], [0.08, 0.10, 0.08], a, C_FIRE_TIP, 1)
      }
    }
    if (unit.isBoss) {
      const isPhase2 = (unit.bossPhase ?? 1) >= 2
      const bossCrystalCol = unit.enemyId === 'magma_warden' || unit.enemyId === 'ignis_titan' ? C_FIRE_CORE
        : unit.enemyId === 'frost_jarl' || unit.enemyId === 'frostwyrm_rimefang' || unit.enemyId === 'astral_warden_boss' ? C_FROST
        : unit.enemyId === 'mire_matriarch' || unit.enemyId === 'lich_vaelen' ? C_POISON
        : unit.enemyId === 'briar_warlord' || unit.enemyId === 'dune_sovereign_boss' ? C_STAR2_GOLD
        : unit.enemyId === 'unbroken_crown_boss' && isPhase2 ? C_STAR2_GOLD
        : C_SHADOW
      const orbitR = fpSize === 2 ? 1.48 : 0.94
      const crystalCount = isPhase2 ? 5 : 3
      const crystalScale = isPhase2 ? 0.23 : 0.20
      const crystalHeight = isPhase2 ? 0.35 : 0.30
      for (let i = 0; i < crystalCount; i++) {
        const a = time * (isPhase2 ? 2.5 : 1.6) + (i / crystalCount) * Math.PI * 2
        const col = isPhase2 && i % 2 === 1
          ? (unit.enemyId === 'unbroken_crown_boss' ? C_SHADOW : C_PHASE2_AURA_CRIMSON)
          : bossCrystalCol
        ctx.pool.add(
          crystalMesh,
          [px + Math.cos(a) * orbitR, py + (fpSize === 2 ? 1.55 : 1.18) + Math.sin(time * (isPhase2 ? 4.4 : 3) + i) * 0.15, pz + Math.sin(a) * orbitR],
          [crystalScale, crystalHeight, crystalScale],
          a,
          col,
          0.98
        )
      }
      if (isPhase2) {
        const auraPulse = 1 + Math.sin(time * 5.2) * 0.09
        const baseRingR = (fpSize === 2 ? 1.52 : 0.96) * auraPulse
        ctx.pool.add(flatRing, [px, groundY + 0.058, pz], [baseRingR, 1, baseRingR], time * 1.8, C_PHASE2_AURA_CRIMSON, 0.96, 'additive')
        ctx.pool.add(flatRing, [px, groundY + 0.068, pz], [baseRingR * 0.78, 1, baseRingR * 0.78], -time * 2.4, C_PHASE2_AURA_GOLD, 0.92, 'additive')
        const crownHaloY = py + (fpSize === 2 ? 2.18 : 1.78) * scale + Math.sin(time * 4.5) * 0.08
        const crownHaloR = (fpSize === 2 ? 0.88 : 0.54) * (1 + Math.sin(time * 6.0) * 0.06)
        ctx.pool.add(flatRing, [px, crownHaloY, pz], [crownHaloR, 1, crownHaloR], -time * 2.8, C_PHASE2_AURA_GOLD, 0.95, 'additive')
      }
    }
  }
