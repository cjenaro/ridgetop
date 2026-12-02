import { multiply, perspective, quaternionFromEuler, view } from 'ridgetop'
import type { InstanceBatch, PointLight, RenderStats, Vec3 } from 'ridgetop'
import { BIOME_STYLES, buildStaticBoardBatches, collarRing, crispBevel, crownMesh, crystalMesh, flatRing, roundPebble, smoothCone, smoothCyl, softBevel, taperTrunk, tileCapMesh, tileQuad } from '../art.ts'
import { cancelActionCamera, isActionCameraEnabled, stepActionCamera } from '../action-camera.ts'
import { computeWeatherLighting } from '../weather.ts'
import type { ShiftedBattleLighting } from '../weather.ts'
import { computeDangerZone, computeEnemyThreat, computeZocPerimeterTiles, evaluateAllFacingExposures, findGridPath, getCoverDamageRatio, getHeroSkill, getPatternCells, getTacticByUid, getUnitByUid, hasMutator, isChestClaimed, isCrackedPillarCell, isDestructibleCover, isEnemyShrouded, isIntactBarricade, isTileRevealedInFog, previewPathOpportunityAttacks, unitAt, unitOrDownedAt } from '../simulation.ts'
import { TACTIC_BY_ID } from '../data.ts'
import { BARRICADE_DEFAULT_HP, FACING_DIRS, TILE_SIZE, facingToYaw, gridToWorld, isUnitDowned } from '../types.ts'
import type { BattleState, DangerZoneMap, EnemyThreatMap, FacingExposureLevel, FlankThreatTile, GameState } from '../types.ts'
import { normalizeCameraYaw, stepCameraYaw, facingPickerAnchor } from './camera-math.ts'
import { C_MOVE_TILE, C_MOVE_BORDER, C_DEPLOY_TILE, C_DEPLOY_TILE_HOVER, C_DEPLOY_BORDER, C_DEPLOY_SEL_RING, C_OBJ_SEIZE_TILE, C_OBJ_SEIZE_GOLD, C_OBJ_SEIZE_BEAM, C_OBJ_DEFEND_TILE, C_OBJ_DEFEND_CYAN, C_OBJ_DEFEND_BEAM, C_OBJ_DEFEND_BREACH, C_OBJ_ASSASSINATE, C_OBJ_CHEST_WOOD, C_OBJ_CHEST_GOLD, C_ATTACK_TILE, C_ATTACK_MARK, C_FREE_RANGE_TILE, C_FREE_RANGE_MARK, C_FRIENDLY_FIRE_TILE, C_FRIENDLY_FIRE_MARK, C_MOVE_ATTACK_TILE, C_MOVE_ATTACK_MARK, C_ALLY_TARGET, C_ALLY_MARK, C_AOE_PREVIEW, C_AOE_MARK, C_DANGER_TILE, C_FOG_TILE, C_FOG_MIST, C_DANGER_TILE_HIGH, C_DANGER_HATCH, C_DANGER_CORNER, TELEGRAPH_PALETTE, C_ENEMY_MOVE_TILE, C_ENEMY_MOVE_DASH, C_ENEMY_REACH_TILE, C_ENEMY_REACH_HATCH, C_FLANK_WARN, C_BACKSTAB_WARN, C_ZOC_PERIMETER, C_ZOC_PERIMETER_MARK, C_MOVE_PATH_STEP, C_OA_WARN_TILE, C_OA_WARN_MARK, C_OA_ARC, C_OA_SENTINEL_RING, C_HOVER_TILE, C_HOVER_BORDER, C_APPROACH_RING, C_TARGET_RETICLE, C_EMPTY_RETICLE, C_FORECAST_ARC, C_FORECAST_ALLY_ARC, C_FORECAST_FF_ARC, C_PINCER_GOLD, C_PINCER_CYAN, C_DISPLACE_PUSH, C_DISPLACE_HAZARD, C_DISPLACE_SWAP, C_PICKER_SAFE, C_PICKER_SAFE_DIM, C_PICKER_FLANK, C_PICKER_FLANK_DIM, C_PICKER_BACK, C_PICKER_BACK_DIM, C_PICKER_SEL_RING, C_PICKER_CONFIRM, C_SPOTLIGHT_GOLD, C_STAR3_HALO, C_FIRE_CORE, C_FIRE_TIP, C_FROST, C_SHADOW, C_ALLY_MOTE, C_ENEMY_MOTE, C_WOOD_TIMBER, C_WOOD_TIMBER_DARK, C_IRON_BAND, C_CRACKED_STONE, C_CRACKED_STONE_HI, C_CRACKED_FISSURE, C_CRACKED_GLOW, C_CRACKED_GLOW_HOT, C_COVER_SHATTER_RING, C_COVER_HIT_RING, C_GRASS_BLADE, C_GRASS_TIP, C_CURSE_DIM, C_ICE_SHEEN, C_GEYSER_RING, C_GEYSER_WARN, C_ALTAR_RING, C_REVIVE_TILE, C_REVIVE_MARK, C_CURSOR_NORMAL, C_CURSOR_NORMAL_GLOW, C_CURSOR_ATTACK, C_CURSOR_ATTACK_GLOW, C_CURSOR_ALLY, C_CURSOR_ALLY_GLOW, C_CURSOR_DEPLOY, C_CURSOR_DEPLOY_GLOW, C_RAIN_STREAK, C_RAIN_SPLASH, C_BLIZZARD_SNOW, C_BLIZZARD_MIST, C_DUSK_FIREFLY, C_DUSK_EMBER, C_DUSK_GLOW, facingChevronMesh, facingArrowMesh, spotlightBeamMesh, tileFrameMesh, tileDotMesh, tileCrossMesh, tileCrossedSwordsMesh, tileCornersMesh, tilePlusMesh, tileDiamondMesh, tileHazardHatchMesh, tileDangerCornersMesh, tileDashedFrameMesh, flankWarningChevronMesh, chestMarkerMesh, gridCursorBracketsMesh } from './mesh-bank.ts'
import type { SceneSharedState, CrownshardRenderOptions } from './mesh-bank.ts'
import { getFx, consumeVfx, renderUnit, updateShots } from './unit-vfx.ts'

  export function computeCameraPanBounds(ctx: SceneSharedState, zoom: number, cols = ctx.lastBoardCols, rows = ctx.lastBoardRows): readonly [number, number] {
    const zoomBonus = Math.max(0, (1.12 - zoom) * 8.5)
    const boardPanX = Math.max(0, (cols - 8) * TILE_SIZE * 0.42)
    const boardPanZ = Math.max(0, (rows - 6) * TILE_SIZE * 0.42)
    return [
      Math.max(1.8, boardPanX + zoomBonus),
      Math.max(1.6, boardPanZ + zoomBonus)
    ]
  }

  export function ensureBoard(ctx: SceneSharedState, battle: BattleState) {
    let terrainHash = 2166136261
    for (let r = 0; r < battle.rows; r++) {
      const row = battle.cells[r]
      for (let c = 0; c < battle.cols; c++) {
        const t = row[c].terrain
        for (let k = 0; k < t.length; k++) {
          terrainHash = Math.imul(terrainHash ^ t.charCodeAt(k), 16777619)
        }
        terrainHash = Math.imul(terrainHash ^ 44, 16777619)
      }
    }
    const key = `${battle.stageId}:${battle.biome}:${battle.cols}x${battle.rows}:${battle.endlessWave}:${terrainHash >>> 0}`
    if (key === ctx.cachedBoardKey) return
    for (const b of ctx.boardBatches) ctx.renderer.release(b)
    const built = buildStaticBoardBatches(battle.biome, battle.cells)
    ctx.boardBatches = built.batches
    ctx.boardBraziers = built.brazierPositions
    ctx.cachedBoardKey = key
    ctx.appliedLightingKey = ''
  }

  export function applyBattleLightingOnce(ctx: SceneSharedState, battle: BattleState): ShiftedBattleLighting {
    const key = `battle:${battle.biome}:${battle.weather}:${battle.timeOfDay}:${ctx.cachedBoardKey}`
    if (key === ctx.appliedLightingKey && ctx.cachedBattleLighting) return ctx.cachedBattleLighting
    ctx.appliedLightingKey = key

    const style = BIOME_STYLES[battle.biome]
    const shifted = computeWeatherLighting(style, battle.weather, battle.timeOfDay)
    ctx.cachedBattleLighting = shifted
    const skyTop: Vec3 = [
      Math.max(0.03, shifted.skyBounce[0] * 0.48),
      Math.max(0.04, shifted.skyBounce[1] * 0.52),
      Math.max(0.08, shifted.skyBounce[2] * 0.62)
    ]
    const useWeatherPost = ctx.battleShaders.configure(battle.weather, battle.timeOfDay, skyTop, shifted.fog)
    ctx.renderer.setBackdrop?.(ctx.battleShaders.backdrop)
    ctx.renderer.setPostProcess?.(useWeatherPost ? ctx.battleShaders.post : null)
    const points: PointLight[] = []
    for (let i = 0; i < Math.min(4, ctx.boardBraziers.length); i++) {
      const baseIntensity =
        battle.biome === 'crypt' || battle.biome === 'volcano' || battle.biome === 'throne' || battle.biome === 'expanse'
          ? 1.18
          : battle.biome === 'aether'
            ? 0.96
            : battle.biome === 'dunes'
              ? 0.84
              : 0.72
      points.push({
        position: ctx.boardBraziers[i],
        color: [style.propGlow[0], style.propGlow[1], style.propGlow[2]],
        radius: 7.2,
        intensity: baseIntensity * shifted.pointIntensityMul
      })
    }

    const shadowScale = Math.max(1, battle.cols / 8, battle.rows / 6)
    ctx.renderer.setLighting({
      direction: shifted.lightDir,
      ambient: shifted.ambient,
      color: shifted.lightColor,
      skyColor: shifted.skyBounce,
      groundColor: shifted.groundBounce,
      rimColor: [style.propGlow[0], style.propGlow[1], style.propGlow[2]],
      rimStrength: shifted.rimStrength,
      fogColor: shifted.fog,
      fogNear: shifted.fogNear,
      fogFar: shifted.fogFar,
      points,
      shadows: {
        enabled: true,
        center: [0, 0, 0],
        extent: 12.5 * shadowScale,
        strength: shifted.shadowStrength,
        color: shifted.shadowTint
      }
    })
    ctx.shadows.setLighting(shifted.lightDir)
    return shifted
  }

  export function nextWeatherRand(ctx: SceneSharedState): number {
    ctx.weatherSeed = (Math.imul(ctx.weatherSeed, 1664525) + 1013904223) >>> 0
    return (ctx.weatherSeed & 0xffffff) / 0x1000000
  }

  export function stepWeatherParticles(ctx: SceneSharedState, battle: BattleState, dt: number, time: number): void {
    if (battle.weather === 'clear') return
    const clampedDt = Math.min(dt, 0.05)
    ctx.weatherParticleTimer += clampedDt
    const spanX = battle.cols * TILE_SIZE * 0.62 + 1.4
    const spanZ = battle.rows * TILE_SIZE * 0.62 + 1.4

    if (battle.weather === 'rain') {
      const interval = 0.028
      let spawned = 0
      while (ctx.weatherParticleTimer >= interval && spawned < 6) {
        ctx.weatherParticleTimer -= interval
        spawned++
        const rx = (nextWeatherRand(ctx) * 2 - 1) * spanX
        const rz = (nextWeatherRand(ctx) * 2 - 1) * spanZ
        const ry = 6.2 + nextWeatherRand(ctx) * 2.6
        ctx.particles.spawn({
          mesh: smoothCyl,
          blend: 'alpha',
          alphaFade: true,
          position: [rx, ry, rz],
          velocity: [-2.1, -12.8, 0.75],
          gravity: 2.2,
          scale: [0.026, 0.56, 0.026],
          endScale: 0.9,
          color: C_RAIN_STREAK,
          unlit: 0.85,
          life: 0.52
        })
        // Occasional ground puddle splash ring
        if (spawned % 2 === 1) {
          const sx = (nextWeatherRand(ctx) * 2 - 1) * (spanX - 0.8)
          const sz = (nextWeatherRand(ctx) * 2 - 1) * (spanZ - 0.8)
          ctx.particles.spawn({
            mesh: flatRing,
            blend: 'alpha',
            alphaFade: true,
            position: [sx, 0.04, sz],
            velocity: [0, 0.02, 0],
            scale: [0.09, 1, 0.09],
            endScale: 3.4,
            color: C_RAIN_SPLASH,
            unlit: 0.78,
            life: 0.30
          })
        }
      }
      return
    }

    if (battle.weather === 'blizzard') {
      const interval = 0.036
      let spawned = 0
      while (ctx.weatherParticleTimer >= interval && spawned < 5) {
        ctx.weatherParticleTimer -= interval
        spawned++
        const rx = (nextWeatherRand(ctx) * 2 - 1) * spanX + 2.2
        const rz = (nextWeatherRand(ctx) * 2 - 1) * spanZ - 0.8
        const ry = 4.6 + nextWeatherRand(ctx) * 3.4
        const swirl = Math.sin(time * 2.4 + rx * 0.5) * 0.8
        const flakeSize = 0.065 + nextWeatherRand(ctx) * 0.055
        ctx.particles.spawn({
          mesh: roundPebble,
          blend: 'alpha',
          alphaFade: true,
          position: [rx, ry, rz],
          velocity: [-4.2 - nextWeatherRand(ctx) * 1.4, -2.1 - nextWeatherRand(ctx) * 0.8, 1.2 + swirl],
          spin: 4.5,
          scale: [flakeSize, flakeSize, flakeSize],
          endScale: 0.55,
          color: C_BLIZZARD_SNOW,
          unlit: 0.9,
          life: 1.45
        })
        // Subtle low-hanging frost drift mist
        if (spawned === 1 && nextWeatherRand(ctx) < 0.42) {
          const mx = (nextWeatherRand(ctx) * 2 - 1) * spanX + 1.5
          const mz = (nextWeatherRand(ctx) * 2 - 1) * spanZ
          ctx.particles.spawn({
            mesh: roundPebble,
            blend: 'alpha',
            alphaFade: true,
            position: [mx, 0.55 + nextWeatherRand(ctx) * 0.7, mz],
            velocity: [-2.6, 0.08, 0.7],
            scale: [0.55, 0.24, 0.55],
            endScale: 1.85,
            color: C_BLIZZARD_MIST,
            unlit: 0.85,
            life: 1.55
          })
        }
      }
      return
    }

    if (battle.weather === 'dusk') {
      const interval = 0.095
      let spawned = 0
      while (ctx.weatherParticleTimer >= interval && spawned < 3) {
        ctx.weatherParticleTimer -= interval
        spawned++
        const rx = (nextWeatherRand(ctx) * 2 - 1) * spanX
        const rz = (nextWeatherRand(ctx) * 2 - 1) * spanZ
        const ry = 0.35 + nextWeatherRand(ctx) * 1.65
        const isEmber = nextWeatherRand(ctx) < 0.38
        const driftAngle = time * 1.3 + nextWeatherRand(ctx) * Math.PI * 2
        ctx.particles.spawn({
          mesh: crystalMesh,
          blend: 'additive',
          alphaFade: true,
          position: [rx, ry, rz],
          velocity: [Math.cos(driftAngle) * 0.42, 0.32 + nextWeatherRand(ctx) * 0.28, Math.sin(driftAngle) * 0.36],
          spin: 2.8,
          scale: isEmber ? [0.048, 0.062, 0.048] : [0.058, 0.058, 0.058],
          endScale: 0.25,
          color: isEmber ? C_DUSK_EMBER : C_DUSK_FIREFLY,
          unlit: 1,
          life: 1.9 + nextWeatherRand(ctx) * 0.8
        })
        // Soft golden-violet horizon shimmer mote near perimeter
        if (spawned === 1 && nextWeatherRand(ctx) < 0.35) {
          const edgeAngle = nextWeatherRand(ctx) * Math.PI * 2
          const ex = Math.cos(edgeAngle) * (spanX + 0.6)
          const ez = Math.sin(edgeAngle) * (spanZ + 0.6)
          ctx.particles.spawn({
            mesh: roundPebble,
            blend: 'additive',
            alphaFade: true,
            position: [ex, 1.1 + nextWeatherRand(ctx) * 1.4, ez],
            velocity: [-Math.cos(edgeAngle) * 0.18, 0.16, -Math.sin(edgeAngle) * 0.18],
            scale: [0.34, 0.24, 0.34],
            endScale: 1.6,
            color: C_DUSK_GLOW,
            unlit: 1,
            life: 2.1
          })
        }
      }
    }
  }

  /** Detect battle swaps, prune removed unit FX, and mark new active units (ready bounce) from sim state. */
  export function trackBattleEvents(ctx: SceneSharedState, battle: BattleState) {
    if (battle !== ctx.lastBattle) {
      ctx.lastBattle = battle
      ctx.unitFx.clear()
      ctx.shots.length = 0
      ctx.particles.clear()
      ctx.vfx.clear()
      ctx.localShake = 0
      ctx.lastFloatId = -1
      ctx.lastActiveUid = null
      ctx.spotlightUnitUid = null
      ctx.inspectedEnemyUid = null
      ctx.hitStop = 0
      ctx.cameraZoom = 1.0
      ctx.cameraZoomActual = 1.0
      ctx.cameraPitch = ctx.DEFAULT_CAMERA_PITCH
      ctx.cameraPitchActual = ctx.DEFAULT_CAMERA_PITCH
      ctx.cameraPanX = 0
      ctx.cameraPanZ = 0
      cancelActionCamera(ctx.actionCam, true)
      for (const fn of battle.floatingNumbers) ctx.lastFloatId = Math.max(ctx.lastFloatId, fn.id)
    } else if (ctx.unitFx.size > battle.units.length + 12) {
      const activeUids = new Set(battle.units.map(u => u.uid))
      for (const key of ctx.unitFx.keys()) {
        if (!key.startsWith('camp_') && !activeUids.has(key)) {
          ctx.unitFx.delete(key)
        }
      }
    }
    for (const fn of battle.floatingNumbers) ctx.lastFloatId = Math.max(ctx.lastFloatId, fn.id)
    if (battle.activeUnitUid !== ctx.lastActiveUid) {
      ctx.lastActiveUid = battle.activeUnitUid
      const active = getUnitByUid(battle, battle.activeUnitUid)
      if (active && active.alive && (battle.phase === 'player' || battle.phase === 'enemy')) {
        getFx(ctx, active.uid, active).pendingReady = true
      }
    }
  }

  export function renderBattle(ctx: SceneSharedState, 
    state: GameState,
    dt: number,
    w: number,
    h: number,
    options?: CrownshardRenderOptions
  ): Readonly<RenderStats> {
    const battle = state.battle
    if (!battle) return ctx.renderer.render(ctx.lastMatrix, ctx.campBatches)

    ensureBoard(ctx, battle)
    applyBattleLightingOnce(ctx, battle)
    trackBattleEvents(ctx, battle)
    consumeVfx(ctx, state)
    // Scale combat animation, hit-stop, particles, and VFX by 1x/2x battle speed while keeping camera motion unscaled.
    const speedMul = battle.battleSpeed === 2 ? 2 : 1
    const fxDt = dt * speedMul
    const animDt = ctx.hitStop > 0 ? fxDt * 0.06 : fxDt
    ctx.hitStop = Math.max(0, ctx.hitStop - fxDt)
    ctx.particles.step(fxDt)
    ctx.pool.clear()
    ctx.shadows.clear()

    const style = BIOME_STYLES[battle.biome]
    ctx.localShake = Math.max(0, ctx.localShake - fxDt * 1.6)
    const shake = battle.shake + ctx.localShake
    const shakeX = shake > 0 ? Math.sin(state.time * 48) * shake * 0.18 : 0
    const shakeY = shake > 0 ? Math.cos(state.time * 54) * shake * 0.12 : 0

    ctx.cameraZoomActual += (ctx.cameraZoom - ctx.cameraZoomActual) * Math.min(1, dt * 14)
    ctx.cameraPitchActual += (ctx.cameraPitch - ctx.cameraPitchActual) * Math.min(1, dt * 14)
    ctx.cameraYawActual = stepCameraYaw(ctx.cameraYawActual, ctx.cameraYawTarget, dt)
    if (Math.abs(ctx.cameraYawTarget - ctx.cameraYawActual) < 1e-4) {
      ctx.cameraYawActual = normalizeCameraYaw(ctx.cameraYawTarget)
      ctx.cameraYawTarget = ctx.cameraYawActual
    }
    if (!(ctx.actionCameraSceneEnabled && isActionCameraEnabled(state.campaign)) && ctx.actionCam.cue !== null) {
      cancelActionCamera(ctx.actionCam)
    }
    stepActionCamera(ctx.actionCam, dt, battle.battleSpeed)
    ctx.lastBoardCols = battle.cols
    ctx.lastBoardRows = battle.rows
    const [maxPanX, maxPanZ] = computeCameraPanBounds(ctx, ctx.cameraZoomActual, battle.cols, battle.rows)
    ctx.cameraPanX = Math.max(-maxPanX, Math.min(maxPanX, ctx.cameraPanX))
    ctx.cameraPanZ = Math.max(-maxPanZ, Math.min(maxPanZ, ctx.cameraPanZ))

    const aspect = Math.max(0.32, w / Math.max(1, h))
    const isPhonePortrait = aspect < 0.85
    const isPhoneLandscape = !isPhonePortrait && h < 480
    const boardScale = Math.min(1.36, Math.max(0.92, Math.max(battle.cols / 9.2, battle.rows / 6.8)))
    const baseDist = (isPhonePortrait
      ? 14.4 / Math.max(0.40, aspect)
      : isPhoneLandscape ? 15.0
      : aspect < 1.15 ? 16.5 : 14.2) * boardScale
    const baseEyeY = (isPhonePortrait ? baseDist * 0.78 : (isPhoneLandscape ? 12.2 : 11.8) * boardScale)
    const baseHoriz = baseDist * 0.92 + (isPhonePortrait ? 2.0 : 1.2)
    const effectiveZoom = Math.max(ctx.MIN_CAMERA_ZOOM * 0.85, ctx.cameraZoomActual * ctx.actionCam.currentZoom)
    const orbitRadius = Math.hypot(baseHoriz, baseEyeY) * effectiveZoom
    const horizDist = Math.cos(ctx.cameraPitchActual) * orbitRadius
    const eyeY = Math.sin(ctx.cameraPitchActual) * orbitRadius
    const camYaw = ctx.cameraYawActual + ctx.actionCam.currentYaw
    const sinYaw = Math.sin(camYaw)
    const cosYaw = Math.cos(camYaw)
    const baseTargetOffset = isPhonePortrait ? 0.9 : isPhoneLandscape ? 0.72 : 0.35
    const target: Vec3 = [
      ctx.cameraPanX + sinYaw * baseTargetOffset + ctx.actionCam.currentFocus[0],
      -0.2 + ctx.actionCam.currentFocus[1],
      ctx.cameraPanZ + cosYaw * baseTargetOffset + ctx.actionCam.currentFocus[2]
    ]
    const eye: Vec3 = [
      target[0] + sinYaw * horizDist + cosYaw * shakeX,
      eyeY + ctx.actionCam.currentFocus[1] * 0.65 + shakeY,
      target[2] + cosYaw * horizDist - sinYaw * shakeX
    ]
    ctx.lastMatrix = multiply(perspective(Math.PI / 3.9, aspect, 0.5, 220), view(eye, target))

    // -1. Dynamic interactive tactical hazards (Barricades, Lava Geysers, Cursed Altars, Ice Sheen, Swaying Tall Grass)
    ctx.hazardParticleTimer += dt
    const emitHazardSparks = ctx.hazardParticleTimer >= 0.16
    if (emitHazardSparks) ctx.hazardParticleTimer = 0
    for (let row = 0; row < battle.rows; row++) {
      for (let col = 0; col < battle.cols; col++) {
        const cell = battle.cells[row][col]
        if (cell.terrain === 'void') continue
        const [wx, wy, wz] = gridToWorld(col, row, cell.elevation, battle.cols, battle.rows)
        const phase = col * 1.7 + row * 2.3

        if (isIntactBarricade(cell)) {
          const maxHp = cell.barricadeMaxHp ?? BARRICADE_DEFAULT_HP
          const hp = cell.barricadeHp ?? maxHp
          const dmgFrac = Math.max(0, Math.min(1, 1 - hp / Math.max(1, maxHp)))
          const hScale = 1 - dmgFrac * 0.24
          const tilt = dmgFrac * 0.26
          // 4 sharpened palisade stakes + diagonal timber braces + iron band
          for (let i = 0; i < 4; i++) {
            const ox = (i - 1.5) * 0.34
            const oz = (i % 2 === 0 ? -0.10 : 0.10)
            const sTilt = (i % 2 === 0 ? 1 : -1) * (0.06 + tilt)
            ctx.pool.add(
              taperTrunk,
              [wx + ox, wy + 0.50 * hScale, wz + oz],
              [0.18, 1.02 * hScale, 0.18],
              quaternionFromEuler(sTilt, i * 0.4, sTilt * 0.5),
              i % 2 === 0 ? C_WOOD_TIMBER : C_WOOD_TIMBER_DARK
            )
          }
          ctx.pool.add(softBevel, [wx, wy + 0.42 * hScale, wz], [1.32, 0.16, 0.22], quaternionFromEuler(0, 0, 0.22 + tilt * 0.4), C_WOOD_TIMBER)
          ctx.pool.add(softBevel, [wx, wy + 0.68 * hScale, wz], [1.26, 0.14, 0.20], quaternionFromEuler(0, 0, -0.22 - tilt * 0.4), C_WOOD_TIMBER_DARK)
          ctx.pool.add(crispBevel, [wx, wy + 0.54 * hScale, wz], [1.34, 0.10, 0.26], 0, C_IRON_BAND)
          ctx.pool.add(roundPebble, [wx - 0.44, wy + 0.08, wz + 0.26], [0.22, 0.16, 0.20], phase, C_IRON_BAND)
          ctx.pool.add(roundPebble, [wx + 0.44, wy + 0.08, wz - 0.24], [0.20, 0.14, 0.22], phase + 1.1, C_IRON_BAND)
        } else if (isCrackedPillarCell(cell)) {
          const dmgFrac = getCoverDamageRatio(cell)
          const damaged = dmgFrac > 0.01
          const critical = dmgFrac >= 0.5
          const hScale = 1 - dmgFrac * 0.18
          const lean = dmgFrac * 0.14
          const pulse = 0.5 + 0.5 * Math.sin(state.time * (critical ? 7.5 : 3.4) + phase)
          const biomeStone = BIOME_STYLES[battle.biome].tiles.cracked_pillar[(col + row) % 2]
          const baseStone = BIOME_STYLES[battle.biome].baseStone
          // Weathered pedestal + fractured lower & upper stone drums + chipped cap
          ctx.pool.add(softBevel, [wx, wy + 0.15, wz], [1.04, 0.26, 1.04], 0, baseStone)
          ctx.pool.add(smoothCyl, [wx, wy + 0.52 * hScale, wz], [0.39, 0.56 * hScale, 0.39], phase * 0.2, biomeStone)
          ctx.pool.add(
            smoothCyl,
            [wx + lean * 0.24, wy + 0.98 * hScale, wz - lean * 0.18],
            [0.36, 0.48 * hScale, 0.36],
            quaternionFromEuler(lean * 0.7, phase * 0.4, -lean * 0.9),
            C_CRACKED_STONE_HI
          )
          ctx.pool.add(collarRing, [wx, wy + 0.74 * hScale, wz], [0.45, 0.11, 0.45], lean * 0.6, baseStone)
          ctx.pool.add(
            tileCapMesh,
            [wx + lean * 0.30, wy + 1.28 * hScale, wz - lean * 0.22],
            [0.86, 0.18, 0.86],
            quaternionFromEuler(lean * 0.85, 0.14, -lean * 1.05),
            C_CRACKED_STONE_HI
          )
          // Dark fracture seams crossing the column faces (readable even at full HP)
          ctx.pool.add(
            crispBevel,
            [wx + 0.02, wy + 0.74 * hScale, wz + 0.33],
            [0.09 + dmgFrac * 0.06, 0.74 * hScale, 0.08],
            quaternionFromEuler(0.06, 0.15, 0.42),
            C_CRACKED_FISSURE
          )
          ctx.pool.add(
            crispBevel,
            [wx - 0.31, wy + 0.68 * hScale, wz + 0.04],
            [0.08, 0.64 * hScale, 0.09 + dmgFrac * 0.05],
            quaternionFromEuler(-0.38, 0.1, 0.08),
            C_CRACKED_FISSURE
          )
          // Glowing stress cracks (subtle warning at full HP, blazing pulse below 50% HP!)
          const crackScale = (critical ? 0.11 : damaged ? 0.08 : 0.055) + pulse * (critical ? 0.04 : 0.015)
          const crackCol = critical ? C_CRACKED_GLOW_HOT : C_CRACKED_GLOW
          const crackEmissive = critical ? 0.98 : damaged ? 0.86 : 0.62
          ctx.pool.add(
            crystalMesh,
            [wx + 0.04, wy + 0.76 * hScale, wz + 0.35],
            [crackScale, (0.48 + dmgFrac * 0.24) * hScale, crackScale * 0.8],
            quaternionFromEuler(0.04, 0.15, 0.42),
            crackCol,
            crackEmissive,
            critical ? 'additive' : 'opaque'
          )
          ctx.pool.add(
            crystalMesh,
            [wx - 0.33, wy + 0.70 * hScale, wz + 0.05],
            [crackScale * 0.85, (0.40 + dmgFrac * 0.22) * hScale, crackScale],
            quaternionFromEuler(-0.36, 0.1, 0.08),
            crackCol,
            crackEmissive,
            critical ? 'additive' : 'opaque'
          )
          // Chipped rubble pebbles around plinth
          ctx.pool.add(roundPebble, [wx - 0.48, wy + 0.07, wz + 0.34], [0.22, 0.13, 0.18], phase, biomeStone)
          ctx.pool.add(roundPebble, [wx + 0.46, wy + 0.06, wz - 0.32], [0.19, 0.11, 0.21], phase + 1.4, baseStone)
          if (critical && emitHazardSparks) {
            ctx.particles.spawn({
              mesh: roundPebble,
              position: [wx + Math.cos(state.time * 4 + phase) * 0.3, wy + 0.95 * hScale, wz + Math.sin(state.time * 4 + phase) * 0.3],
              velocity: [Math.cos(phase) * 0.35, -0.4, Math.sin(phase) * 0.35],
              gravity: 4.2,
              spin: 6,
              scale: [0.09, 0.08, 0.09],
              endScale: 0.25,
              color: C_CRACKED_STONE,
              unlit: 0.1,
              life: 0.45
            })
          }
        } else if (cell.coverShattered) {
          // Low scattered rubble / splinters along tile rim so units walk cleanly over shattered cover!
          const rubbleCol = cell.coverShattered === 'pillar'
            ? BIOME_STYLES[battle.biome].tiles.stone[(col + row) % 2]
            : C_WOOD_TIMBER_DARK
          const accentCol = cell.coverShattered === 'pillar' ? C_CRACKED_STONE_HI : C_WOOD_TIMBER
          ctx.pool.add(roundPebble, [wx - 0.52, wy + 0.05, wz - 0.44], [0.24, 0.10, 0.20], phase, rubbleCol)
          ctx.pool.add(roundPebble, [wx + 0.50, wy + 0.04, wz + 0.46], [0.22, 0.09, 0.18], phase + 1.3, accentCol)
          ctx.pool.add(softBevel, [wx - 0.44, wy + 0.04, wz + 0.48], [0.26, 0.07, 0.16], quaternionFromEuler(0.12, phase * 0.7, 0.15), rubbleCol)
          ctx.pool.add(roundPebble, [wx + 0.48, wy + 0.04, wz - 0.46], [0.18, 0.08, 0.22], phase + 2.1, rubbleCol)
        } else if (cell.terrain === 'lava_geyser') {
          const pulse = 0.5 + 0.5 * Math.sin(state.time * 5.2 + phase)
          if (cell.geyserActive) {
            const jetH = 1.05 + Math.sin(state.time * 14 + phase) * 0.18
            const jetR = 0.34 + pulse * 0.08
            ctx.pool.add(smoothCone, [wx, wy + jetH * 0.46, wz], [jetR, jetH, jetR], state.time * 2.4, C_FIRE_CORE, 0.98)
            ctx.pool.add(crystalMesh, [wx, wy + jetH * 0.62, wz], [jetR * 0.72, jetH * 0.78, jetR * 0.72], -state.time * 3.8, C_FIRE_TIP, 1.0, 'additive')
            ctx.pool.add(flatRing, [wx, wy + 0.06, wz], [0.66 + pulse * 0.08, 1, 0.66 + pulse * 0.08], state.time * 2.2, C_GEYSER_RING, 1.0, 'additive')
            if (emitHazardSparks) {
              const a = state.time * 4.5 + phase
              ctx.particles.spawn({
                mesh: crystalMesh,
                blend: 'additive',
                position: [wx + Math.cos(a) * 0.22, wy + 0.35, wz + Math.sin(a) * 0.22],
                velocity: [Math.cos(a) * 0.5, 2.2 + pulse * 0.8, Math.sin(a) * 0.5],
                gravity: 2.2,
                spin: 9,
                scale: [0.11, 0.15, 0.11],
                endScale: 0.1,
                color: C_FIRE_TIP,
                unlit: 1,
                life: 0.58
              })
            }
          } else {
            // Simmering telegraph before eruption!
            const glowS = 0.22 + pulse * 0.07
            ctx.pool.add(crystalMesh, [wx, wy + 0.11, wz], [glowS * 1.4, glowS * 0.7, glowS * 1.4], state.time * 0.9, C_FIRE_CORE, 0.85)
            ctx.pool.add(flatRing, [wx, wy + 0.045, wz], [0.50 + pulse * 0.06, 1, 0.50 + pulse * 0.06], -state.time * 0.8, C_GEYSER_WARN, 0.92, 'alpha')
          }
        } else if (cell.terrain === 'cursed_altar') {
          if (!cell.altarUsed) {
            const hover = 0.74 + Math.sin(state.time * 3.6 + phase) * 0.09
            const rPulse = 0.58 + Math.sin(state.time * 4.4 + phase) * 0.06
            ctx.pool.add(crystalMesh, [wx, wy + hover, wz - 0.54], [0.22, 0.38, 0.22], state.time * 2.1 + phase, C_SHADOW, 1.0)
            ctx.pool.add(crystalMesh, [wx, wy + hover, wz - 0.54], [0.32, 0.48, 0.32], -state.time * 1.6, C_SHADOW, 0.92, 'additive')
            ctx.pool.add(flatRing, [wx, wy + 0.06, wz], [rPulse, 1, rPulse], -state.time * 1.5, C_ALTAR_RING, 0.98, 'additive')
            if (emitHazardSparks) {
              const a = state.time * 3.1 + phase
              ctx.particles.spawn({
                mesh: crystalMesh,
                blend: 'additive',
                position: [wx + Math.cos(a) * 0.36, wy + 0.14, wz + Math.sin(a) * 0.36],
                velocity: [-Math.sin(a) * 0.25, 1.15, Math.cos(a) * 0.25],
                spin: 7,
                scale: [0.08, 0.12, 0.08],
                endScale: 0.1,
                color: C_SHADOW,
                unlit: 1,
                life: 0.72
              })
            }
          } else {
            // Spent altar: dull dark shard resting low
            ctx.pool.add(crystalMesh, [wx, wy + 0.34, wz - 0.54], [0.16, 0.22, 0.16], phase, C_CURSE_DIM, 0.12)
          }
        } else if (cell.terrain === 'ice') {
          const shimmer = 0.5 + 0.5 * Math.sin(state.time * 2.8 + phase)
          const glint = 0.14 + shimmer * 0.09
          ctx.pool.add(tileQuad, [wx, wy + 0.022, wz], [TILE_SIZE * 0.68, 1, TILE_SIZE * 0.16], 0.78, C_ICE_SHEEN, 0.95, 'alpha')
          ctx.pool.add(crystalMesh, [wx - 0.42, wy + 0.05, wz + 0.38], [glint, glint * 0.55, glint], state.time * 0.8 + phase, C_FROST, 0.92, 'additive')
        } else if (cell.terrain === 'tall_grass') {
          const sway = Math.sin(state.time * 2.5 + phase) * 0.14
          const tufts: readonly (readonly [number, number, number])[] = [
            [-0.46, -0.42, 0.52],
            [0.44, -0.38, 0.48],
            [-0.44, 0.42, 0.50],
            [0.46, 0.40, 0.54],
            [0.02, -0.48, 0.46]
          ]
          for (let i = 0; i < tufts.length; i++) {
            const [ox, oz, h] = tufts[i]
            const lean = sway + Math.sin(state.time * 3.1 + phase + i) * 0.05
            ctx.pool.add(
              smoothCone,
              [wx + ox, wy + h * 0.48, wz + oz],
              [0.16, h, 0.16],
              quaternionFromEuler(lean, phase + i * 1.2, lean * 0.7),
              i % 2 === 0 ? C_GRASS_BLADE : C_GRASS_TIP
            )
          }
        }
      }
    }

    // 0. Enemy Danger Zone & Individual Enemy Threat overlays (layered cleanly below Move/Target/AoE!)
    const isBattleActive = battle.phase === 'deploy' || battle.phase === 'player' || battle.phase === 'enemy'
    let dangerZone: DangerZoneMap | null = null
    let focusedThreat: EnemyThreatMap | null = null
    if (isBattleActive) {
      let focusUid: string | null = null
      if (ctx.inspectedEnemyUid) {
        const u = getUnitByUid(battle, ctx.inspectedEnemyUid)
        if (u && u.team === 'enemy' && !isEnemyShrouded(battle, u)) focusUid = u.uid
      }
      if (!focusUid && ctx.hoveredCell && ctx.hoveredCell.row < battle.rows && ctx.hoveredCell.col < battle.cols) {
        const hovUnit = unitAt(battle, ctx.hoveredCell.col, ctx.hoveredCell.row)
        if (hovUnit && hovUnit.team === 'enemy' && !isEnemyShrouded(battle, hovUnit)) focusUid = hovUnit.uid
      }
      if (!focusUid && battle.selectedUnitUid) {
        const selUnit = getUnitByUid(battle, battle.selectedUnitUid)
        if (selUnit && selUnit.team === 'enemy' && !isEnemyShrouded(battle, selUnit)) focusUid = selUnit.uid
      }

      if (ctx.dangerZoneVisible) {
        dangerZone = computeDangerZone(battle)
        for (const tile of dangerZone.tiles) {
          const cell = battle.cells[tile.row]?.[tile.col]
          if (!cell || cell.terrain === 'void') continue
          const [wx, wy, wz] = gridToWorld(tile.col, tile.row, cell.elevation, battle.cols, battle.rows)
          const wash = tile.threatCount >= 2 ? C_DANGER_TILE_HIGH : C_DANGER_TILE
          ctx.pool.add(tileQuad, [wx, wy + 0.014, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, wash, 0.92, 'alpha')
          ctx.pool.add(tileHazardHatchMesh, [wx, wy + 0.018, wz], [TILE_SIZE * 0.86, 1, TILE_SIZE * 0.86], 0, C_DANGER_HATCH, 0.94, 'alpha')
          ctx.pool.add(tileDangerCornersMesh, [wx, wy + 0.020, wz], [TILE_SIZE * 0.90, 1, TILE_SIZE * 0.90], 0, C_DANGER_CORNER, 0.95, 'alpha')
        }
      }

      if (focusUid) {
        focusedThreat = computeEnemyThreat(battle, focusUid)
        for (const tile of focusedThreat.moveTiles) {
          const cell = battle.cells[tile.row]?.[tile.col]
          if (!cell || cell.terrain === 'void') continue
          const [wx, wy, wz] = gridToWorld(tile.col, tile.row, cell.elevation, battle.cols, battle.rows)
          ctx.pool.add(tileQuad, [wx, wy + 0.016, wz], [TILE_SIZE * 0.84, 1, TILE_SIZE * 0.84], 0, C_ENEMY_MOVE_TILE, 0.92, 'alpha')
          ctx.pool.add(tileDashedFrameMesh, [wx, wy + 0.021, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_ENEMY_MOVE_DASH, 0.96, 'alpha')
        }
        for (const tile of focusedThreat.attackTiles) {
          const cell = battle.cells[tile.row]?.[tile.col]
          if (!cell || cell.terrain === 'void') continue
          const [wx, wy, wz] = gridToWorld(tile.col, tile.row, cell.elevation, battle.cols, battle.rows)
          ctx.pool.add(tileQuad, [wx, wy + 0.017, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_ENEMY_REACH_TILE, 0.94, 'alpha')
          ctx.pool.add(tileHazardHatchMesh, [wx, wy + 0.022, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_ENEMY_REACH_HATCH, 0.96, 'alpha')
        }
        // Subtle directional chevron on staging tiles from which this enemy can flank/backstab an ally
        for (const origin of focusedThreat.flankOriginTiles) {
          const cell = battle.cells[origin.row]?.[origin.col]
          if (!cell || cell.terrain === 'void') continue
          const [wx, wy, wz] = gridToWorld(origin.col, origin.row, cell.elevation, battle.cols, battle.rows)
          const yaw = Math.atan2(origin.fromCol - origin.col, origin.fromRow - origin.row)
          const warnCol = origin.arc === 'back' ? C_BACKSTAB_WARN : C_FLANK_WARN
          ctx.pool.add(flankWarningChevronMesh, [wx, wy + 0.036, wz], [TILE_SIZE * 0.56, 1, TILE_SIZE * 0.56], yaw, warnCol, 0.96, 'alpha')
        }
      }
    }

    // 0.15 Boss 1-Turn-Ahead Glowing AoE Telegraphs (pulsing danger tiles, warning border rings, rising corner runes!)
    if (isBattleActive && battle.bossTelegraphs.length > 0) {
      const cornerOff = TILE_SIZE * 0.36
      const corners: readonly (readonly [number, number])[] = [
        [-cornerOff, -cornerOff],
        [cornerOff, -cornerOff],
        [-cornerOff, cornerOff],
        [cornerOff, cornerOff]
      ]
      for (const zone of battle.bossTelegraphs) {
        const pal = TELEGRAPH_PALETTE[zone.element]
        const speed = zone.turnsRemaining <= 1 ? 7.6 : 4.4
        const pulse = 0.5 + 0.5 * Math.sin(state.time * speed)
        const ringScale = 0.58 + 0.14 * pulse
        const washAlpha = 0.72 + 0.28 * pulse

        for (let ci = 0; ci < zone.cells.length; ci++) {
          const tc = zone.cells[ci]
          const cell = battle.cells[tc.row]?.[tc.col]
          if (!cell || cell.terrain === 'void') continue
          const [wx, wy, wz] = gridToWorld(tc.col, tc.row, cell.elevation, battle.cols, battle.rows)

          // Glowing pulsing danger tile fill + hazard hatch + crisp border frame
          ctx.pool.add(tileQuad, [wx, wy + 0.028, wz], [TILE_SIZE * 0.90, 1, TILE_SIZE * 0.90], 0, pal.wash, washAlpha, 'alpha')
          ctx.pool.add(tileHazardHatchMesh, [wx, wy + 0.034, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, pal.hatch, 0.82 + 0.18 * pulse, 'alpha')
          ctx.pool.add(tileFrameMesh, [wx, wy + 0.039, wz], [TILE_SIZE * 0.92, 1, TILE_SIZE * 0.92], 0, pal.border, 0.96, 'additive')
          // Animated warning border ring
          ctx.pool.add(
            flatRing,
            [wx, wy + 0.045, wz],
            [TILE_SIZE * 0.52 * ringScale, 1, TILE_SIZE * 0.52 * ringScale],
            state.time * (ci % 2 === 0 ? 2.2 : -2.2),
            pal.ring,
            0.96,
            'additive'
          )
          // Rising danger corner runes/pillars
          for (let k = 0; k < 4; k++) {
            const [ox, oz] = corners[k]
            const lift = 0.14 + 0.16 * (0.5 + 0.5 * Math.sin(state.time * 5.2 + ci * 0.7 + k * 1.4))
            const spireH = 0.22 + 0.18 * pulse
            ctx.pool.add(
              crystalMesh,
              [wx + ox, wy + lift, wz + oz],
              [0.09, spireH, 0.09],
              state.time * 2.0 + k,
              pal.rune,
              0.94,
              'additive'
            )
          }
          // Subtle epicenter vertical warning shaft on the primary targeted cell
          if (ci === 0) {
            const beamW = 0.62 + 0.12 * pulse
            const beamH = zone.phase >= 2 ? 2.6 : 2.0
            ctx.pool.add(spotlightBeamMesh, [wx, wy + 0.05, wz], [beamW, beamH, beamW], state.time * 1.1, pal.beam, 0.94, 'additive')
          }
        }
      }
    }

    // 0.25 Fog of War mutator: shroud tiles outside Manhattan distance 4 of any living ally
    if (hasMutator(battle, 'fog_of_war')) {
      for (let row = 0; row < battle.rows; row++) {
        for (let col = 0; col < battle.cols; col++) {
          const cell = battle.cells[row][col]
          if (cell.terrain === 'void') continue
          if (isTileRevealedInFog(battle, col, row)) continue
          const [wx, wy, wz] = gridToWorld(col, row, cell.elevation, battle.cols, battle.rows)
          const drift = Math.sin(state.time * 1.4 + col * 1.1 + row * 1.7) * 0.04
          ctx.pool.add(tileQuad, [wx, wy + 0.042, wz], [TILE_SIZE * 0.98, 1, TILE_SIZE * 0.98], 0, C_FOG_TILE, 0.96, 'alpha')
          ctx.pool.add(tileQuad, [wx + drift, wy + 0.26, wz - drift], [TILE_SIZE * 0.86, 1, TILE_SIZE * 0.86], 0, C_FOG_MIST, 0.94, 'alpha')
        }
      }
    }

    // 0.5 Pre-Battle Deployment Blue Spawn Zones
    if (battle.phase === 'deploy') {
      const deployPulse = 1 + Math.sin(state.time * 4.2) * 0.035
      for (const tile of battle.deployTiles) {
        const cell = battle.cells[tile.row]?.[tile.col]
        if (!cell || cell.terrain === 'void') continue
        const [wx, wy, wz] = gridToWorld(tile.col, tile.row, cell.elevation, battle.cols, battle.rows)
        const isHov = Boolean(ctx.hoveredCell && ctx.hoveredCell.col === tile.col && ctx.hoveredCell.row === tile.row)
        const occ = unitAt(battle, tile.col, tile.row)
        const isSelHero = Boolean(occ && occ.team === 'ally' && occ.uid === battle.selectedUnitUid)
        ctx.pool.add(tileQuad, [wx, wy + 0.024, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, isHov ? C_DEPLOY_TILE_HOVER : C_DEPLOY_TILE, 0.94, 'alpha')
        ctx.pool.add(tileFrameMesh, [wx, wy + 0.032, wz], [TILE_SIZE * 0.90, 1, TILE_SIZE * 0.90], 0, isSelHero ? C_DEPLOY_SEL_RING : C_DEPLOY_BORDER, 0.98, 'alpha')
        if (!occ) {
          ctx.pool.add(tileCornersMesh, [wx, wy + 0.035, wz], [TILE_SIZE * 0.84 * deployPulse, 1, TILE_SIZE * 0.84 * deployPulse], 0, C_DEPLOY_BORDER, 0.92, 'alpha')
          ctx.pool.add(tileDotMesh, [wx, wy + 0.036, wz], [TILE_SIZE * 0.72, 1, TILE_SIZE * 0.72], 0, C_DEPLOY_BORDER, 0.90, 'alpha')
        } else if (isSelHero) {
          const ringPulse = 0.78 + Math.sin(state.time * 6.5) * 0.06
          ctx.pool.add(flatRing, [wx, wy + 0.056, wz], [ringPulse, 1, ringPulse], state.time * 2.0, C_DEPLOY_SEL_RING, 1.0, 'additive')
        }
      }
    }

    // 0.6 3D Mission Objective Markers (Seize Beacon, Treasure Chests, Defend Relic Ward, Assassinate Target Crown)
    if (isBattleActive) {
      const obj = battle.objective
      const objPulse = 1 + Math.sin(state.time * 4.8) * 0.065

      if (obj.kind === 'seize' && obj.goalTile) {
        const gCell = battle.cells[obj.goalTile.row]?.[obj.goalTile.col]
        if (gCell && gCell.terrain !== 'void') {
          const [gx, gy, gz] = gridToWorld(obj.goalTile.col, obj.goalTile.row, gCell.elevation, battle.cols, battle.rows)
          ctx.pool.add(tileQuad, [gx, gy + 0.026, gz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_OBJ_SEIZE_TILE, 0.96, 'alpha')
          ctx.pool.add(tileDiamondMesh, [gx, gy + 0.038, gz], [TILE_SIZE * 0.90 * objPulse, 1, TILE_SIZE * 0.90 * objPulse], 0, C_OBJ_SEIZE_GOLD, 0.98, 'alpha')
          ctx.pool.add(flatRing, [gx, gy + 0.048, gz], [0.76 * objPulse, 1, 0.76 * objPulse], state.time * 1.6, C_OBJ_SEIZE_GOLD, 1.0, 'additive')
          ctx.pool.add(flatRing, [gx, gy + 0.054, gz], [0.54, 1, 0.54], -state.time * 2.2, C_STAR3_HALO, 1.0, 'additive')
          ctx.pool.add(spotlightBeamMesh, [gx, gy + 0.05, gz], [0.74, 2.8, 0.74], state.time * 0.6, C_OBJ_SEIZE_BEAM, 1.0, 'additive')
          const beaconY = gy + 1.55 + Math.sin(state.time * 3.4) * 0.14
          ctx.pool.add(crownMesh, [gx, beaconY, gz], [0.42, 0.34, 0.42], state.time * 1.4, C_OBJ_SEIZE_GOLD, 0.95)
        }
      }

      if (obj.kind === 'seize' && obj.chestTiles.length > 0) {
        for (let i = 0; i < obj.chestTiles.length; i++) {
          const ct = obj.chestTiles[i]
          if (isChestClaimed(obj, ct.col, ct.row)) continue
          const cCell = battle.cells[ct.row]?.[ct.col]
          if (!cCell || cCell.terrain === 'void') continue
          const [cx, cy, cz] = gridToWorld(ct.col, ct.row, cCell.elevation, battle.cols, battle.rows)
          const bob = Math.sin(state.time * 3.6 + i * 1.4) * 0.05
          ctx.pool.add(tileQuad, [cx, cy + 0.025, cz], [TILE_SIZE * 0.76, 1, TILE_SIZE * 0.76], 0, C_OBJ_SEIZE_TILE, 0.94, 'alpha')
          ctx.pool.add(flatRing, [cx, cy + 0.042, cz], [0.58 * objPulse, 1, 0.58 * objPulse], state.time * 1.8 + i, C_OBJ_SEIZE_GOLD, 0.98, 'additive')
          ctx.pool.add(chestMarkerMesh, [cx, cy + 0.03 + bob, cz], [0.92, 0.92, 0.92], Math.sin(state.time * 0.9 + i) * 0.25, C_OBJ_CHEST_WOOD, 0.22)
          ctx.pool.add(crystalMesh, [cx, cy + 0.68 + bob * 1.6, cz], [0.14, 0.22, 0.14], state.time * 3.2 + i, C_OBJ_CHEST_GOLD, 1.0, 'additive')
        }
      }

      if (obj.kind === 'defend' && obj.protectTile) {
        const pCell = battle.cells[obj.protectTile.row]?.[obj.protectTile.col]
        if (pCell && pCell.terrain !== 'void') {
          const [px, py, pz] = gridToWorld(obj.protectTile.col, obj.protectTile.row, pCell.elevation, battle.cols, battle.rows)
          const wardCol = obj.protectBreached ? C_OBJ_DEFEND_BREACH : C_OBJ_DEFEND_CYAN
          ctx.pool.add(tileQuad, [px, py + 0.026, pz], [TILE_SIZE * 0.90, 1, TILE_SIZE * 0.90], 0, C_OBJ_DEFEND_TILE, 0.96, 'alpha')
          ctx.pool.add(tileCornersMesh, [px, py + 0.036, pz], [TILE_SIZE * 0.92 * objPulse, 1, TILE_SIZE * 0.92 * objPulse], 0, wardCol, 0.98, 'alpha')
          ctx.pool.add(flatRing, [px, py + 0.048, pz], [0.80 * objPulse, 1, 0.80 * objPulse], state.time * 1.5, wardCol, 1.0, 'additive')
          ctx.pool.add(flatRing, [px, py + 0.056, pz], [0.58, 1, 0.58], -state.time * 2.0, C_OBJ_SEIZE_GOLD, 0.98, 'additive')
          ctx.pool.add(spotlightBeamMesh, [px, py + 0.05, pz], [0.82, 2.5, 0.82], -state.time * 0.55, C_OBJ_DEFEND_BEAM, 1.0, 'additive')
          for (let i = 0; i < 3; i++) {
            const a = state.time * 2.1 + (i / 3) * Math.PI * 2
            ctx.pool.add(
              crystalMesh,
              [px + Math.cos(a) * 0.64, py + 0.95 + Math.sin(state.time * 3.8 + i) * 0.14, pz + Math.sin(a) * 0.64],
              [0.12, 0.20, 0.12],
              a,
              i === 0 ? C_OBJ_SEIZE_GOLD : wardCol,
              1.0,
              'additive'
            )
          }
        }
      }

      if (obj.kind === 'assassinate' && obj.targetEnemyUid) {
        const targetUnit = getUnitByUid(battle, obj.targetEnemyUid)
        if (targetUnit && targetUnit.alive) {
          const tScale = targetUnit.isBoss ? 1.38 : 1.06
          const ringR = 0.86 * tScale * objPulse
          ctx.pool.add(flatRing, [targetUnit.x, targetUnit.y + 0.054, targetUnit.z], [ringR, 1, ringR], -state.time * 2.2, C_OBJ_ASSASSINATE, 1.0, 'additive')
          ctx.pool.add(tileDiamondMesh, [targetUnit.x, targetUnit.y + 0.058, targetUnit.z], [TILE_SIZE * 0.96 * objPulse, 1, TILE_SIZE * 0.96 * objPulse], 0, C_OBJ_ASSASSINATE, 0.98, 'alpha')
          const crownY = targetUnit.y + (targetUnit.isBoss ? 2.55 : 2.05) + Math.sin(state.time * 4.5) * 0.10
          ctx.pool.add(crownMesh, [targetUnit.x, crownY, targetUnit.z], [0.36 * tScale, 0.30 * tScale, 0.36 * tScale], state.time * 1.8, C_OBJ_ASSASSINATE, 0.96)
        }
      }
    }

    // 1. Move tiles: Hollow Square Frame + center dot (unmistakable vs Attack [X] even in grayscale!)
    for (const tile of battle.moveTiles) {
      const cell = battle.cells[tile.row][tile.col]
      const [wx, wy, wz] = gridToWorld(tile.col, tile.row, cell.elevation, battle.cols, battle.rows)
      ctx.pool.add(tileQuad, [wx, wy + 0.024, wz], [TILE_SIZE * 0.84, 1, TILE_SIZE * 0.84], 0, C_MOVE_TILE, 0.92, 'alpha')
      ctx.pool.add(tileFrameMesh, [wx, wy + 0.032, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_MOVE_BORDER, 0.96, 'alpha')
      ctx.pool.add(tileDotMesh, [wx, wy + 0.034, wz], [TILE_SIZE * 0.84, 1, TILE_SIZE * 0.84], 0, C_MOVE_BORDER, 0.96, 'alpha')
    }

    const activeUnit = getUnitByUid(battle, battle.activeUnitUid)
    const noUnitsMoving = !battle.units.some(u => u.path.length > 0)

    // 1b. Subtle Enemy Zone of Control (ZoC) perimeter markings while player hero can move
    if (battle.phase === 'player' && activeUnit && activeUnit.alive && !activeUnit.moved && !battle.facingPicker && noUnitsMoving) {
      const zocTiles = computeZocPerimeterTiles(battle, 'enemy')
      for (const zt of zocTiles) {
        const zCell = battle.cells[zt.row]?.[zt.col]
        if (!zCell || zCell.terrain === 'void') continue
        const [zx, zy, zz] = gridToWorld(zt.col, zt.row, zCell.elevation, battle.cols, battle.rows)
        ctx.pool.add(tileQuad, [zx, zy + 0.020, zz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_ZOC_PERIMETER, 0.90, 'alpha')
        ctx.pool.add(tileDangerCornersMesh, [zx, zy + 0.028, zz], [TILE_SIZE * 0.90, 1, TILE_SIZE * 0.90], 0, C_ZOC_PERIMETER_MARK, 0.94, 'alpha')
      }
    }
    const armedSkill = activeUnit && battle.armedSkillIndex !== null && battle.armedSkillIndex >= 0
      ? getHeroSkill(activeUnit, battle.armedSkillIndex)
      : null
    const armedTactic = battle.armedTacticUid
      ? (() => {
          const owned = getTacticByUid(state.campaign, battle.armedTacticUid)
          return owned ? TACTIC_BY_ID[owned.tacticId] : null
        })()
      : null
    const isAllyTarget = Boolean(
      (armedSkill && (armedSkill.target === 'ally' || armedSkill.target === 'self')) ||
      (armedTactic && (armedTactic.target === 'ally' || armedTactic.target === 'any'))
    )

    // 2. Direct target tiles: distinct geometric icons (+ for Support/Heal/Revive, bold X + brackets for Attack, faint corners for free space)
    const canReviveArmed = Boolean(armedSkill?.canRevive || armedTactic?.canRevive)
    const bracketPulse = 1 + Math.sin(state.time * 6.0) * 0.045
    for (const tile of battle.targetTiles) {
      const cell = battle.cells[tile.row][tile.col]
      const [wx, wy, wz] = gridToWorld(tile.col, tile.row, cell.elevation, battle.cols, battle.rows)
      const occupant = canReviveArmed ? unitOrDownedAt(battle, tile.col, tile.row) : unitAt(battle, tile.col, tile.row)
      const isDownedRevive = Boolean(canReviveArmed && occupant && occupant.team === 'ally' && isUnitDowned(occupant))
      if (armedSkill) {
        const recommended = isDownedRevive || (isAllyTarget
          ? Boolean(occupant && occupant.team === 'ally')
          : Boolean((occupant && occupant.team === 'enemy') || isIntactBarricade(cell)))
        if (!recommended) {
          // Quiet free-space skill range footprint (subtle corner ticks so we never encourage clicking empty air or allies)
          ctx.pool.add(tileQuad, [wx, wy + 0.028, wz], [TILE_SIZE * 0.86, 1, TILE_SIZE * 0.86], 0, C_FREE_RANGE_TILE, 0.92, 'alpha')
          ctx.pool.add(tileCornersMesh, [wx, wy + 0.036, wz], [TILE_SIZE * 0.86, 1, TILE_SIZE * 0.86], 0, C_FREE_RANGE_MARK, 0.95, 'alpha')
          continue
        }
      }
      if (isDownedRevive) {
        ctx.pool.add(tileQuad, [wx, wy + 0.034, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_REVIVE_TILE, 0.96, 'alpha')
        ctx.pool.add(tilePlusMesh, [wx, wy + 0.044, wz], [TILE_SIZE * 0.88 * bracketPulse, 1, TILE_SIZE * 0.88 * bracketPulse], 0, C_REVIVE_MARK, 0.99, 'alpha')
        ctx.pool.add(tileCornersMesh, [wx, wy + 0.042, wz], [TILE_SIZE * 0.90 * bracketPulse, 1, TILE_SIZE * 0.90 * bracketPulse], 0, C_REVIVE_MARK, 0.98, 'alpha')
      } else if (isAllyTarget) {
        ctx.pool.add(tileQuad, [wx, wy + 0.032, wz], [TILE_SIZE * 0.86, 1, TILE_SIZE * 0.86], 0, C_ALLY_TARGET, 0.95, 'alpha')
        ctx.pool.add(tilePlusMesh, [wx, wy + 0.042, wz], [TILE_SIZE * 0.86, 1, TILE_SIZE * 0.86], 0, C_ALLY_MARK, 0.98, 'alpha')
        ctx.pool.add(tileCornersMesh, [wx, wy + 0.040, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_ALLY_MARK, 0.96, 'alpha')
      } else {
        ctx.pool.add(tileQuad, [wx, wy + 0.032, wz], [TILE_SIZE * 0.86, 1, TILE_SIZE * 0.86], 0, C_ATTACK_TILE, 0.95, 'alpha')
        ctx.pool.add(tileCrossMesh, [wx, wy + 0.044, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_ATTACK_MARK, 0.98, 'alpha')
        ctx.pool.add(tileCornersMesh, [wx, wy + 0.042, wz], [TILE_SIZE * 0.90 * bracketPulse, 1, TILE_SIZE * 0.90 * bracketPulse], 0, C_ATTACK_MARK, 0.98, 'alpha')
      }
    }

    // 3. Move+Attack reachable targets: distinct bold Diamond + Corner Brackets + rotating ring!
    for (const tile of battle.moveAttackTiles) {
      const cell = battle.cells[tile.row][tile.col]
      const [wx, wy, wz] = gridToWorld(tile.col, tile.row, cell.elevation, battle.cols, battle.rows)
      ctx.pool.add(
        tileQuad,
        [wx, wy + 0.030, wz],
        [TILE_SIZE * 0.84, 1, TILE_SIZE * 0.84],
        0,
        isAllyTarget ? C_ALLY_TARGET : C_MOVE_ATTACK_TILE,
        0.95,
        'alpha'
      )
      ctx.pool.add(
        isAllyTarget ? tilePlusMesh : tileDiamondMesh,
        [wx, wy + 0.042, wz],
        [TILE_SIZE * 0.86, 1, TILE_SIZE * 0.86],
        0,
        isAllyTarget ? C_ALLY_MARK : C_MOVE_ATTACK_MARK,
        0.98,
        'alpha'
      )
      ctx.pool.add(tileCornersMesh, [wx, wy + 0.040, wz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, isAllyTarget ? C_ALLY_MARK : C_MOVE_ATTACK_MARK, 0.96, 'alpha')
      const pulse = 0.60 + Math.sin(state.time * 5.5) * 0.05
      ctx.pool.add(flatRing, [wx, wy + 0.044, wz], [pulse, 1, pulse], state.time * 1.4, C_FORECAST_ARC, 0.96, 'alpha')
    }

    // 4. High-contrast Flank / Backstab threat markers on exposed hero tiles (colorblind-safe diamond + directional double-chevron!)
    if (isBattleActive && (focusedThreat || dangerZone)) {
      const flankWarnings = new Map<string, FlankThreatTile>()
      const addWarning = (ft: FlankThreatTile) => {
        const key = `${ft.col},${ft.row}`
        const prev = flankWarnings.get(key)
        if (!prev || (ft.arc === 'back' && prev.arc !== 'back')) {
          flankWarnings.set(key, ft)
        }
      }
      if (dangerZone) {
        for (const et of dangerZone.enemyThreats) {
          for (const ft of et.flankThreatTiles) addWarning(ft)
        }
      }
      if (focusedThreat) {
        for (const ft of focusedThreat.flankThreatTiles) addWarning(ft)
      }
      const warnPulse = 1 + Math.sin(state.time * 7.0) * 0.06
      for (const ft of flankWarnings.values()) {
        const cell = battle.cells[ft.row]?.[ft.col]
        if (!cell || cell.terrain === 'void') continue
        const [wx, wy, wz] = gridToWorld(ft.col, ft.row, cell.elevation, battle.cols, battle.rows)
        const warnCol = ft.arc === 'back' ? C_BACKSTAB_WARN : C_FLANK_WARN
        ctx.pool.add(tileDiamondMesh, [wx, wy + 0.050, wz], [TILE_SIZE * 0.92 * warnPulse, 1, TILE_SIZE * 0.92 * warnPulse], 0, warnCol, 0.98, 'alpha')
        const inDx = ft.col - ft.fromCol
        const inDz = ft.row - ft.fromRow
        const dirLen = Math.hypot(inDx, inDz) || 1
        const yaw = Math.atan2(inDx, inDz)
        const ox = wx - (inDx / dirLen) * TILE_SIZE * 0.34
        const oz = wz - (inDz / dirLen) * TILE_SIZE * 0.34
        ctx.pool.add(flankWarningChevronMesh, [ox, wy + 0.054, oz], [TILE_SIZE * 0.62 * warnPulse, 1, TILE_SIZE * 0.62 * warnPulse], yaw, warnCol, 0.98, 'alpha')
      }
    }

    // 5. On-board 4-way Wait-to-Face directional picker around the active hero
    let pickerUnitUid: string | null = null
    let pickerPreviewExposure: FacingExposureLevel | null = null
    if (battle.facingPicker && battle.phase === 'player') {
      const pickerUnit = getUnitByUid(battle, battle.facingPicker.unitUid)
      if (pickerUnit && pickerUnit.alive && pickerUnit.path.length === 0) {
        pickerUnitUid = pickerUnit.uid
        const exposures = evaluateAllFacingExposures(battle, pickerUnit.uid)
        pickerPreviewExposure = exposures[battle.facingPicker.previewFacing].level

        // Center pulsing confirm ring around the active hero
        const cPulse = 0.80 + Math.sin(state.time * 6.5) * 0.055
        ctx.pool.add(flatRing, [pickerUnit.x, pickerUnit.y + 0.052, pickerUnit.z], [cPulse, 1, cPulse], state.time * 1.6, C_PICKER_CONFIRM, 0.98, 'alpha')
        ctx.pool.add(flatRing, [pickerUnit.x, pickerUnit.y + 0.062, pickerUnit.z], [cPulse * 1.12, 1, cPulse * 1.12], -state.time * 2.1, C_PICKER_SEL_RING, 0.95, 'additive')

        // 4 directional arrows colored + shape-coded by live threat exposure
        for (const dir of FACING_DIRS) {
          const [ax, ay, az] = facingPickerAnchor(battle, pickerUnit, dir)
          const exp = exposures[dir]
          const isSel = battle.facingPicker.previewFacing === dir
          const dirYaw = facingToYaw(dir)
          const arrowCol = exp.level === 'back'
            ? (isSel ? C_PICKER_BACK : C_PICKER_BACK_DIM)
            : exp.level === 'flank'
              ? (isSel ? C_PICKER_FLANK : C_PICKER_FLANK_DIM)
              : (isSel ? C_PICKER_SAFE : C_PICKER_SAFE_DIM)
          const padScale = isSel ? 0.60 + Math.sin(state.time * 7.5) * 0.04 : 0.48
          const arrowScale = isSel ? 1.12 + Math.sin(state.time * 7.5) * 0.06 : 0.86

          ctx.pool.add(flatRing, [ax, ay - 0.02, az], [padScale, 1, padScale], isSel ? state.time * 2.2 : 0, isSel ? C_PICKER_SEL_RING : arrowCol, 0.95, 'alpha')
          if (exp.level === 'back') {
            ctx.pool.add(tileCrossMesh, [ax, ay - 0.012, az], [TILE_SIZE * 0.56, 1, TILE_SIZE * 0.56], 0, arrowCol, 0.96, 'alpha')
          } else if (exp.level === 'flank') {
            ctx.pool.add(tileDiamondMesh, [ax, ay - 0.012, az], [TILE_SIZE * 0.62, 1, TILE_SIZE * 0.62], 0, arrowCol, 0.94, 'alpha')
          }
          ctx.pool.add(facingArrowMesh, [ax, ay + 0.01, az], [arrowScale, 1, arrowScale], dirYaw, arrowCol, 0.98, 'alpha')
          if (isSel) {
            ctx.pool.add(flatRing, [ax, ay + 0.02, az], [padScale * 1.18, 1, padScale * 1.18], -state.time * 2.8, arrowCol, 0.98, 'additive')
            ctx.pool.add(
              crystalMesh,
              [ax, ay + 0.42 + Math.sin(state.time * 6.5) * 0.08, az],
              [0.11, 0.17, 0.11],
              state.time * 3.2,
              arrowCol,
              1.0,
              'additive'
            )
          }
        }
      }
    }

    const previewCell = battle.facingPicker
      ? null
      : ctx.activeForecast
        ? { col: ctx.activeForecast.targetCol, row: ctx.activeForecast.targetRow }
        : ctx.hoveredCell

    if (previewCell && (battle.phase === 'player' || battle.phase === 'deploy') && previewCell.row < battle.rows && previewCell.col < battle.cols) {
      const hCell = battle.cells[previewCell.row][previewCell.col]
      if (hCell.terrain !== 'void') {
        const [hx, hy, hz] = gridToWorld(previewCell.col, previewCell.row, hCell.elevation, battle.cols, battle.rows)
        ctx.pool.add(tileQuad, [hx, hy + 0.042, hz], [TILE_SIZE * 0.90, 1, TILE_SIZE * 0.90], 0, C_HOVER_TILE, 0.95, 'alpha')
        ctx.pool.add(tileFrameMesh, [hx, hy + 0.054, hz], [TILE_SIZE * 0.94, 1, TILE_SIZE * 0.94], 0, C_HOVER_BORDER, 0.98, 'alpha')
      }

      const isValidPreviewTarget =
        battle.targetTiles.some(t => t.col === previewCell.col && t.row === previewCell.row) ||
        battle.moveAttackTiles.some(t => t.col === previewCell.col && t.row === previewCell.row)
      if (isValidPreviewTarget && (armedSkill || armedTactic)) {
        const pattern = armedSkill ? armedSkill.pattern : armedTactic ? armedTactic.pattern : 'single'
        const previewCells = (pattern === 'cross' || pattern === 'area3' || pattern === 'aura')
          ? getPatternCells(previewCell.col, previewCell.row, pattern, battle.cols, battle.rows)
          : [previewCell]
        const isOffensiveSkill = Boolean(armedSkill && armedSkill.powerMul > 0)
        const isOffensiveTactic = Boolean(armedTactic && armedTactic.damage > 0)
        const coverPreviewMap = new Map<string, boolean>()
        if (ctx.activeForecast?.coverHits) {
          for (const ch of ctx.activeForecast.coverHits) {
            coverPreviewMap.set(`${ch.col},${ch.row}`, ch.willShatter)
          }
        }
        for (const pc of previewCells) {
          const c = battle.cells[pc.row][pc.col]
          if (c.terrain === 'void') continue
          const [px, py, pz] = gridToWorld(pc.col, pc.row, c.elevation, battle.cols, battle.rows)
          const occ = unitAt(battle, pc.col, pc.row)
          const isFriendlyHit = isOffensiveSkill && Boolean(
            occ && occ.team === 'ally' &&
            !(activeUnit && occ.uid === activeUnit.uid && !(previewCell.col === activeUnit.col && previewCell.row === activeUnit.row))
          )
          const isCoverHit = (isOffensiveSkill || isOffensiveTactic) && isDestructibleCover(c)
          if (isFriendlyHit) {
            ctx.pool.add(tileQuad, [px, py + 0.052, pz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_FRIENDLY_FIRE_TILE, 0.98, 'alpha')
            ctx.pool.add(tileCrossMesh, [px, py + 0.058, pz], [TILE_SIZE * 0.92, 1, TILE_SIZE * 0.92], 0, C_FRIENDLY_FIRE_MARK, 0.98, 'alpha')
            ctx.pool.add(tileFrameMesh, [px, py + 0.056, pz], [TILE_SIZE * 0.92, 1, TILE_SIZE * 0.92], 0, C_FRIENDLY_FIRE_MARK, 0.98, 'alpha')
          } else if (isCoverHit) {
            const willShatter = coverPreviewMap.get(`${pc.col},${pc.row}`) === true
            const pulse = 1 + Math.sin(state.time * (willShatter ? 8.5 : 5.5)) * 0.06
            const ringCol = willShatter ? C_COVER_SHATTER_RING : C_COVER_HIT_RING
            ctx.pool.add(tileQuad, [px, py + 0.048, pz], [TILE_SIZE * 0.90, 1, TILE_SIZE * 0.90], 0, willShatter ? C_ATTACK_TILE : C_AOE_PREVIEW, 0.97, 'alpha')
            ctx.pool.add(tileCornersMesh, [px, py + 0.056, pz], [TILE_SIZE * 0.94 * pulse, 1, TILE_SIZE * 0.94 * pulse], 0, ringCol, 0.99, 'alpha')
            ctx.pool.add(flatRing, [px, py + 0.060, pz], [0.74 * pulse, 1, 0.74 * pulse], -state.time * 2.6, ringCol, 1.0, 'additive')
          } else if (pattern === 'cross' || pattern === 'area3' || pattern === 'aura') {
            ctx.pool.add(tileQuad, [px, py + 0.046, pz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_AOE_PREVIEW, 0.96, 'alpha')
            ctx.pool.add(tileDiamondMesh, [px, py + 0.052, pz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_AOE_MARK, 0.98, 'alpha')
          }
        }
      }
    }

    // 5b. 3D Keyboard / Gamepad Tactical Grid Cursor (sculpted 4-corner brackets + glowing diamond/frame, purely dynamic instances)
    const effectiveGridCursor = options?.gridCursor !== undefined ? options.gridCursor : ctx.activeGridCursor
    if (
      effectiveGridCursor &&
      effectiveGridCursor.active &&
      !battle.facingPicker &&
      (battle.phase === 'player' || battle.phase === 'deploy') &&
      effectiveGridCursor.col >= 0 &&
      effectiveGridCursor.col < battle.cols &&
      effectiveGridCursor.row >= 0 &&
      effectiveGridCursor.row < battle.rows
    ) {
      const cCell = battle.cells[effectiveGridCursor.row][effectiveGridCursor.col]
      const cElev = cCell.terrain === 'void' ? 0 : cCell.elevation
      const [cx, cy, cz] = gridToWorld(effectiveGridCursor.col, effectiveGridCursor.row, cElev, battle.cols, battle.rows)
      const cursorPulse = 1 + Math.sin(state.time * 6.4) * 0.055
      const bob = Math.sin(state.time * 5.2) * 0.07
      const primaryCol = effectiveGridCursor.mode === 'attack'
        ? C_CURSOR_ATTACK
        : effectiveGridCursor.mode === 'ally'
          ? C_CURSOR_ALLY
          : effectiveGridCursor.mode === 'deploy'
            ? C_CURSOR_DEPLOY
            : C_CURSOR_NORMAL
      const glowCol = effectiveGridCursor.mode === 'attack'
        ? C_CURSOR_ATTACK_GLOW
        : effectiveGridCursor.mode === 'ally'
          ? C_CURSOR_ALLY_GLOW
          : effectiveGridCursor.mode === 'deploy'
            ? C_CURSOR_DEPLOY_GLOW
            : C_CURSOR_NORMAL_GLOW
      const cursorUnit = unitOrDownedAt(battle, effectiveGridCursor.col, effectiveGridCursor.row)
      const pointerHeight = cursorUnit ? (cursorUnit.isBoss ? 2.68 : 2.18) : 0.72

      ctx.pool.add(
        gridCursorBracketsMesh,
        [cx, cy + 0.055, cz],
        [TILE_SIZE * 0.98 * cursorPulse, 1, TILE_SIZE * 0.98 * cursorPulse],
        0,
        primaryCol,
        0.92
      )
      ctx.pool.add(
        tileFrameMesh,
        [cx, cy + 0.062, cz],
        [TILE_SIZE * 0.92, 1, TILE_SIZE * 0.92],
        0,
        glowCol,
        1.0,
        'additive'
      )
      ctx.pool.add(
        tileDiamondMesh,
        [cx, cy + 0.068, cz],
        [TILE_SIZE * 0.76 * cursorPulse, 1, TILE_SIZE * 0.76 * cursorPulse],
        0,
        glowCol,
        1.0,
        'additive'
      )
      ctx.pool.add(
        crystalMesh,
        [cx, cy + pointerHeight + bob, cz],
        [0.14, 0.24, 0.14],
        state.time * 3.1,
        primaryCol,
        1.0,
        'additive'
      )
    }

    // Pre-attack 3D tactical preview: Move+Attack path, landing ring, pulsing lock-on reticle & targeting arc
    if (ctx.activeForecast && battle.phase === 'player' && !battle.units.some(u => u.path.length > 0)) {
      const fc = ctx.activeForecast
      const isHelpful = fc.isRevive || (!fc.isOffensive && fc.targetTeam === 'ally')
      const arcCol = fc.friendlyFire ? C_FORECAST_FF_ARC : fc.isRevive ? C_SPOTLIGHT_GOLD : isHelpful ? C_FORECAST_ALLY_ARC : fc.emptyTileTarget ? C_EMPTY_RETICLE : C_FORECAST_ARC
      const reticleCol = fc.friendlyFire ? C_FRIENDLY_FIRE_TILE : fc.isRevive ? C_SPOTLIGHT_GOLD : isHelpful ? C_ALLY_TARGET : fc.emptyTileTarget ? C_EMPTY_RETICLE : C_TARGET_RETICLE
      const tCell = battle.cells[fc.targetRow][fc.targetCol]
      const [tx, ty, tz] = gridToWorld(fc.targetCol, fc.targetRow, tCell.elevation, battle.cols, battle.rows)

      // Pulsing lock-on reticle & hovering diamond above target
      const rPulse = 0.72 + Math.sin(state.time * 7.5) * 0.08
      ctx.pool.add(flatRing, [tx, ty + 0.056, tz], [rPulse, 1, rPulse], -state.time * 2.4, reticleCol, 0.98, 'additive')
      ctx.pool.add(
        crystalMesh,
        [tx, ty + 2.05 + Math.sin(state.time * 6.5) * 0.12, tz],
        [0.16, 0.26, 0.16],
        state.time * 3.4,
        reticleCol,
        1.0
      )

      // Move+Attack approach path breadcrumbs + landing ring
      if (fc.requiresMove && fc.path.length > 0) {
        const aCell = battle.cells[fc.approachRow][fc.approachCol]
        const [ax, ay, az] = gridToWorld(fc.approachCol, fc.approachRow, aCell.elevation, battle.cols, battle.rows)
        const landPulse = 0.62 + Math.sin(state.time * 6.0) * 0.06
        ctx.pool.add(flatRing, [ax, ay + 0.052, az], [landPulse, 1, landPulse], state.time * 1.8, C_APPROACH_RING, 0.98, 'additive')
        for (let i = 0; i < fc.path.length; i++) {
          const step = fc.path[i]
          const sc = battle.cells[step.row][step.col]
          const [sx, sy, sz] = gridToWorld(step.col, step.row, sc.elevation, battle.cols, battle.rows)
          const bob = Math.sin(state.time * 6 - i * 0.9) * 0.05
          ctx.pool.add(crystalMesh, [sx, sy + 0.24 + bob, sz], [0.12, 0.12, 0.12], state.time * 2.5 + i, C_APPROACH_RING, 0.98, 'additive')
        }
      }

      // Animated parabolic targeting arc from approach (or current) position to target
      const fromCell = battle.cells[fc.approachRow][fc.approachCol]
      const [fx, fy, fz] = gridToWorld(fc.approachCol, fc.approachRow, fromCell.elevation, battle.cols, battle.rows)
      const dx = tx - fx
      const dz = tz - fz
      const dist = Math.hypot(dx, dz)
      if (dist > 0.2) {
        const peak = Math.min(1.85, 0.55 + dist * 0.24)
        const beadCount = 8
        const flow = (state.time * 1.35) % 1
        for (let i = 0; i < beadCount; i++) {
          const u = ((i + flow) / beadCount)
          if (u < 0.06 || u > 0.96) continue
          const bx = fx + dx * u
          const bz = fz + dz * u
          const by = (fy + 0.92) + ((ty + 0.85) - (fy + 0.92)) * u + Math.sin(u * Math.PI) * peak
          const sz = 0.09 + Math.sin(u * Math.PI) * 0.06
          ctx.pool.add(crystalMesh, [bx, by, bz], [sz, sz, sz], state.time * 4 + i, arcCol, 1.0, 'additive')
        }
      }

      // Live Pincer / Follow-Up 3D visual assist arc + highlight ring under assister
      if (
        fc.pincerAssisterUid &&
        fc.pincerFromCol !== undefined &&
        fc.pincerFromRow !== undefined
      ) {
        const pCell = battle.cells[fc.pincerFromRow]?.[fc.pincerFromCol]
        if (pCell) {
          const [px, py, pz] = gridToWorld(fc.pincerFromCol, fc.pincerFromRow, pCell.elevation, battle.cols, battle.rows)
          const pPulse = 0.70 + Math.sin(state.time * 7.2) * 0.07
          ctx.pool.add(flatRing, [px, py + 0.056, pz], [pPulse, 1, pPulse], state.time * 2.6, C_PINCER_GOLD, 0.98, 'additive')
          ctx.pool.add(flatRing, [px, py + 0.062, pz], [pPulse * 0.74, 1, pPulse * 0.74], -state.time * 3.4, C_PINCER_CYAN, 0.96, 'additive')
          ctx.pool.add(
            crystalMesh,
            [px, py + 1.98 + Math.sin(state.time * 6.8 + 1.2) * 0.10, pz],
            [0.14, 0.22, 0.14],
            -state.time * 3.6,
            C_PINCER_GOLD,
            1.0,
            'additive'
          )

          const pdx = tx - px
          const pdz = tz - pz
          const pDist = Math.hypot(pdx, pdz)
          if (pDist > 0.2) {
            const pPeak = Math.min(1.65, 0.62 + pDist * 0.22)
            const pBeads = 8
            const pFlow = (state.time * 1.6) % 1
            for (let i = 0; i < pBeads; i++) {
              const u = (i + pFlow) / pBeads
              if (u < 0.06 || u > 0.96) continue
              const bx = px + pdx * u
              const bz = pz + pdz * u
              const by = (py + 0.94) + ((ty + 0.85) - (py + 0.94)) * u + Math.sin(u * Math.PI) * pPeak
              const sz = 0.10 + Math.sin(u * Math.PI) * 0.06
              const bCol = i % 2 === 0 ? C_PINCER_GOLD : C_PINCER_CYAN
              ctx.pool.add(crystalMesh, [bx, by, bz], [sz, sz, sz], -state.time * 4.6 + i, bCol, 1.0, 'additive')
            }
          }
        }
      }

      // Live Bonded Tactic 3D tether arc + highlight ring under bonded partner
      if (fc.bondCombo) {
        const bc = fc.bondCombo
        const bCell = battle.cells[bc.partnerRow]?.[bc.partnerCol]
        if (bCell) {
          const [bx0, by0, bz0] = gridToWorld(bc.partnerCol, bc.partnerRow, bCell.elevation, battle.cols, battle.rows)
          const bPulse = 0.72 + Math.sin(state.time * 6.8 + 0.8) * 0.07
          const C_BOND_ROSE: readonly [number, number, number, number] = [1.0, 0.48, 0.76, 1.0]
          ctx.pool.add(flatRing, [bx0, by0 + 0.058, bz0], [bPulse, 1, bPulse], state.time * 2.4, C_BOND_ROSE, 0.96, 'additive')
          ctx.pool.add(flatRing, [bx0, by0 + 0.064, bz0], [bPulse * 0.76, 1, bPulse * 0.76], -state.time * 3.1, C_PINCER_GOLD, 0.94, 'additive')
          // Draw glowing tether from partner to target (or actor for guard)
          const destX = fc.isOffensive ? tx : fx
          const destY = fc.isOffensive ? ty : fy
          const destZ = fc.isOffensive ? tz : fz
          const bdx = destX - bx0
          const bdz = destZ - bz0
          const bDist = Math.hypot(bdx, bdz)
          if (bDist > 0.2) {
            const bPeak = Math.min(1.7, 0.65 + bDist * 0.20)
            const bBeads = 8
            const bFlow = (state.time * 1.55) % 1
            for (let i = 0; i < bBeads; i++) {
              const u = (i + bFlow) / bBeads
              if (u < 0.06 || u > 0.96) continue
              const px = bx0 + bdx * u
              const pz = bz0 + bdz * u
              const py = (by0 + 0.96) + ((destY + 0.88) - (by0 + 0.96)) * u + Math.sin(u * Math.PI) * bPeak
              const sz = 0.10 + Math.sin(u * Math.PI) * 0.06
              const bCol = i % 2 === 0 ? C_BOND_ROSE : C_PINCER_GOLD
              ctx.pool.add(crystalMesh, [px, py, pz], [sz, sz, sz], state.time * 4.2 + i, bCol, 1.0, 'additive')
            }
          }
        }
      }
    }

    // Move-path preview & Opportunity Attack telegraphing (blue move tiles + Move+Attack paths)
    if (battle.phase === 'player' && activeUnit && activeUnit.alive && !battle.facingPicker && noUnitsMoving) {
      let candidatePath: readonly { readonly col: number; readonly row: number }[] = []
      let drawMoveBreadcrumbs = false
      let oaPreview = ctx.activeForecast?.opportunityAttacks ?? null

      const hov = ctx.hoveredCell
      if (ctx.activeForecast && ctx.activeForecast.requiresMove && ctx.activeForecast.path.length > 0) {
        candidatePath = ctx.activeForecast.path
        if (!oaPreview) {
          oaPreview = previewPathOpportunityAttacks(battle, activeUnit, candidatePath)
        }
      } else if (
        !ctx.activeForecast &&
        !activeUnit.moved &&
        hov &&
        battle.moveTiles.some(t => t.col === hov.col && t.row === hov.row)
      ) {
        candidatePath = findGridPath(battle, activeUnit, hov.col, hov.row)
        drawMoveBreadcrumbs = candidatePath.length > 0
        if (candidatePath.length > 0) {
          oaPreview = previewPathOpportunityAttacks(battle, activeUnit, candidatePath)
        }
      }

      const provokedStepSet = new Set<number>()
      if (oaPreview) {
        for (const tr of oaPreview.triggers) provokedStepSet.add(tr.stepIndex)
      }

      if (drawMoveBreadcrumbs && candidatePath.length > 0) {
        const dest = candidatePath[candidatePath.length - 1]
        const destCell = battle.cells[dest.row]?.[dest.col]
        if (destCell && destCell.terrain !== 'void') {
          const [dx, dy, dz] = gridToWorld(dest.col, dest.row, destCell.elevation, battle.cols, battle.rows)
          const ringPulse = 0.58 + Math.sin(state.time * 6.0) * 0.05
          const ringCol = provokedStepSet.size > 0 ? C_OA_WARN_MARK : C_APPROACH_RING
          ctx.pool.add(flatRing, [dx, dy + 0.052, dz], [ringPulse, 1, ringPulse], state.time * 1.8, ringCol, 0.98, 'additive')
        }
        for (let i = 0; i < candidatePath.length; i++) {
          const step = candidatePath[i]
          const sc = battle.cells[step.row]?.[step.col]
          if (!sc || sc.terrain === 'void') continue
          const [sx, sy, sz] = gridToWorld(step.col, step.row, sc.elevation, battle.cols, battle.rows)
          const bob = Math.sin(state.time * 6.2 - i * 0.85) * 0.05
          const isProvokedStep = provokedStepSet.has(i)
          const stepCol = isProvokedStep ? C_OA_ARC : C_MOVE_PATH_STEP
          const stepSize = isProvokedStep ? 0.16 : 0.11
          ctx.pool.add(crystalMesh, [sx, sy + 0.24 + bob, sz], [stepSize, stepSize, stepSize], state.time * 2.8 + i, stepCol, 0.98, 'additive')
        }
      }

      if (oaPreview && oaPreview.triggers.length > 0) {
        const oaPulse = 1 + Math.sin(state.time * 8.5) * 0.075
        const oaFlow = (state.time * 1.65) % 1
        for (const trig of oaPreview.triggers) {
          const fromCell = battle.cells[trig.fromRow]?.[trig.fromCol]
          const attCell = battle.cells[trig.attackerRow]?.[trig.attackerCol]
          if (!fromCell || fromCell.terrain === 'void') continue
          const [px, py, pz] = gridToWorld(trig.fromCol, trig.fromRow, fromCell.elevation, battle.cols, battle.rows)

          // Pulsing amber-red warning wash + crossed-swords emblem on the tile leaving enemy ZoC
          ctx.pool.add(tileQuad, [px, py + 0.050, pz], [TILE_SIZE * 0.88, 1, TILE_SIZE * 0.88], 0, C_OA_WARN_TILE, 0.96, 'alpha')
          ctx.pool.add(
            tileCrossedSwordsMesh,
            [px, py + 0.058, pz],
            [TILE_SIZE * 0.84 * oaPulse, 1, TILE_SIZE * 0.84 * oaPulse],
            0,
            C_OA_WARN_MARK,
            0.99,
            'alpha'
          )
          ctx.pool.add(flatRing, [px, py + 0.055, pz], [0.66 * oaPulse, 1, 0.66 * oaPulse], -state.time * 2.6, C_OA_ARC, 0.98, 'additive')

          if (attCell && attCell.terrain !== 'void') {
            const [ax, ay, az] = gridToWorld(trig.attackerCol, trig.attackerRow, attCell.elevation, battle.cols, battle.rows)
            // Pulsing warning ring beneath the threatening ZoC sentinel
            ctx.pool.add(flatRing, [ax, ay + 0.056, az], [0.74 * oaPulse, 1, 0.74 * oaPulse], state.time * 2.8, C_OA_SENTINEL_RING, 0.98, 'additive')

            // Animated strike-threat arc from threatening sentinel -> provoked tile
            const adx = px - ax
            const adz = pz - az
            const beadCount = 6
            for (let b = 0; b < beadCount; b++) {
              const u = (b + oaFlow) / beadCount
              if (u < 0.08 || u > 0.94) continue
              const bx = ax + adx * u
              const bz = az + adz * u
              const by = (ay + 0.82) + ((py + 0.56) - (ay + 0.82)) * u + Math.sin(u * Math.PI) * 0.68
              const bsz = 0.085 + Math.sin(u * Math.PI) * 0.055
              ctx.pool.add(crystalMesh, [bx, by, bz], [bsz, bsz, bsz], state.time * 4.5 + b, C_OA_ARC, 1.0, 'additive')
            }
          }
        }
      }

      // Projected forced-displacement slide arrow, landing ring & collision/hazard marker
      if (ctx.activeForecast?.displacementPreview) {
        const dp = ctx.activeForecast.displacementPreview
        const dFromCell = battle.cells[dp.fromRow]?.[dp.fromCol]
        const dToCell = battle.cells[dp.toRow]?.[dp.toCol]
        if (dFromCell && dToCell) {
          const [dsx, dsy, dsz] = gridToWorld(dp.fromCol, dp.fromRow, dFromCell.elevation, battle.cols, battle.rows)
          const [dex, dey, dez] = gridToWorld(dp.toCol, dp.toRow, dToCell.elevation, battle.cols, battle.rows)
          const hasCombo = dp.collisionDmg > 0 || dp.fallDmg > 0 || dp.hazardKind === 'lava_geyser' || dp.hazardKind === 'cursed_altar'
          const dispCol = dp.kind === 'swap'
            ? C_DISPLACE_SWAP
            : hasCombo
              ? C_DISPLACE_HAZARD
              : C_DISPLACE_PUSH

          const ddx = dex - dsx
          const ddz = dez - dsz
          const dDist = Math.hypot(ddx, ddz)
          if (dp.moved && dDist > 0.15) {
            const slideYaw = Math.atan2(ddx, ddz)
            const stepBeads = Math.max(4, Math.min(10, Math.round(dDist * 3)))
            const flow = (state.time * 1.9) % 1
            const arcPeak = dp.kind === 'swap' ? 0.78 : (dp.fallDrop >= 2 ? 0.42 : 0.18)
            for (let i = 0; i < stepBeads; i++) {
              const u = (i + flow) / stepBeads
              if (u < 0.08 || u > 0.96) continue
              const bx = dsx + ddx * u
              const bz = dsz + ddz * u
              const by = (dsy + 0.24) + ((dey + 0.24) - (dsy + 0.24)) * u + Math.sin(u * Math.PI) * arcPeak
              ctx.pool.add(facingChevronMesh, [bx, by, bz], [0.58, 1, 0.58], slideYaw, dispCol, 1.0, 'additive')
            }
            // Pulsing landing ring + directional arrowhead at destination tile
            const landR = 0.66 + Math.sin(state.time * 7.0) * 0.07
            ctx.pool.add(flatRing, [dex, dey + 0.062, dez], [landR, 1, landR], state.time * 2.2, dispCol, 1.0, 'additive')
            ctx.pool.add(facingChevronMesh, [dex, dey + 0.068, dez], [0.95, 1, 0.95], slideYaw, dispCol, 1.0, 'additive')

            // For Swap, also draw a matching violet landing ring on the target's tile for the caster!
            if (dp.kind === 'swap') {
              ctx.pool.add(flatRing, [dsx, dsy + 0.064, dsz], [landR * 0.92, 1, landR * 0.92], -state.time * 2.2, C_DISPLACE_SWAP, 1.0, 'additive')
            }
          }

          // Impact cross / warning ring on collided obstacle, unit, or chasm ledge
          if (dp.collidedWith !== 'none' && dp.collidedCell) {
            const cCell = battle.cells[dp.collidedCell.row]?.[dp.collidedCell.col]
            if (cCell) {
              const cElev = cCell.terrain === 'void' ? dToCell.elevation : cCell.elevation
              const [cx, cy, cz] = gridToWorld(dp.collidedCell.col, dp.collidedCell.row, cElev, battle.cols, battle.rows)
              const warnPulse = 0.72 + Math.sin(state.time * 9.0) * 0.09
              ctx.pool.add(flatRing, [cx, cy + 0.07, cz], [warnPulse, 1, warnPulse], -state.time * 3.0, C_DISPLACE_HAZARD, 1.0, 'additive')
              ctx.pool.add(tileCrossMesh, [cx, cy + 0.074, cz], [TILE_SIZE * 0.76, 1, TILE_SIZE * 0.76], 0, C_DISPLACE_HAZARD, 0.98, 'additive')
            }
          }
        }
      }
    }

    // Floating turn motes spiral up around the active unit
    if (activeUnit && activeUnit.alive && activeUnit.path.length === 0 && (battle.phase === 'player' || battle.phase === 'enemy')) {
      ctx.moteTimer += dt
      while (ctx.moteTimer >= 0.11) {
        ctx.moteTimer -= 0.11
        const a = state.time * 5.3
        ctx.particles.spawn({
          mesh: crystalMesh,
          blend: 'additive',
          position: [activeUnit.x + Math.cos(a) * 0.48, activeUnit.y + 0.1, activeUnit.z + Math.sin(a) * 0.48],
          velocity: [-Math.sin(a) * 0.35, 0.9, Math.cos(a) * 0.35],
          spin: 6,
          scale: [0.06, 0.09, 0.06],
          endScale: 0.2,
          color: activeUnit.team === 'ally' ? C_ALLY_MOTE : C_ENEMY_MOTE,
          unlit: 1,
          life: 0.95
        })
      }
    }

    for (const unit of battle.units) {
      renderUnit(ctx, 
        battle,
        unit,
        animDt,
        fxDt,
        unit.uid === battle.activeUnitUid,
        unit.uid === battle.selectedUnitUid,
        state.time,
        unit.uid === pickerUnitUid ? pickerPreviewExposure : null
      )
    }

    stepWeatherParticles(ctx, battle, dt, state.time)
    ctx.vfx.update(fxDt)
    updateShots(ctx, fxDt, state.time)
    ctx.particles.emit(ctx.pool)

    const batches: InstanceBatch[] = [...ctx.boardBatches]
    if (ctx.shadows.batch.count > 0) batches.push(ctx.shadows.batch)
    for (const b of ctx.pool.batches) {
      if (b.count > 0) batches.push(b)
    }
    const clearSky = ctx.cachedBattleLighting ? ctx.cachedBattleLighting.sky : style.sky
    return ctx.renderer.render(ctx.lastMatrix, batches, clearSky)
  }
