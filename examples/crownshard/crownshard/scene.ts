import {
  color, createMeshPool, createParticles, createShadowBatch,
  multiply, perspective, screenToRay, view, worldToScreen
} from 'ridgetop'
import type { LowPolyRenderer, RenderStats } from 'ridgetop'
import { buildCampDioramaBatches } from './art.ts'
import type { WorldMap3DCamera } from './world-map-3d.ts'
import { idleClipFor } from './animations.ts'
import type { UnitClipName } from './animations.ts'
import { createBattleVfx } from './vfx.ts'
import { cancelActionCamera, createActionCameraState, isActionCameraActive } from './action-camera.ts'
import { createCrownshardCampShaders } from './camp-shaders.ts'
import { createCrownshardBattleShaders, createCrownshardWorldMapShaders } from './atmosphere-shaders.ts'
import { getUnitByUid } from './simulation.ts'
import { CHAPTER_BY_ID } from './data.ts'
import type { GridCursorRenderSpec } from './grid-cursor.ts'
import { FACING_DIRS, vectorToFacing } from './types.ts'
import type { BattleState, BattleUnit, CombatForecast, EquipSlot, FacingDir, GameState } from './types.ts'

import {
  cameraRelativePanDelta,
  facingPickerAnchor,
  normalizeCameraYaw,
  pickCellFromRay,
  projectWorldMapPoint,
  shortestYawDelta,
  snapYawStep
} from './scene/camera-math.ts'
import { C_HOLY } from './scene/mesh-bank.ts'
import type { CrownshardRenderOptions, SceneSharedState, WorldMap3DRenderOpts } from './scene/mesh-bank.ts'
import { getFx, spawnDust, startAction } from './scene/unit-vfx.ts'
import { computeCameraPanBounds, renderBattle } from './scene/battle-renderer.ts'
import { renderArena as renderArenaScene } from './scene/arena-renderer.ts'
import type { ArenaRenderOptions } from './scene/arena-renderer.ts'
import { arenaTileWorldPos, consumeArenaEvents } from './scene/arena-vfx.ts'
import type { ArenaSimEvent, ArenaState } from './arena-sim.ts'
import { renderCamp, renderWorldMap3D } from './scene/diorama-renderer.ts'

export { BIOME_STYLES as BIOME_SCENE_PALETTES } from './art.ts'
export {
  CAMERA_QUARTER_TURN,
  CAMERA_FULL_TURN,
  CAMERA_YAW_SMOOTH_SPEED,
  normalizeCameraYaw,
  shortestYawDelta,
  snapYawStep,
  stepCameraYaw,
  cameraRelativePanDelta,
  cameraCardinalHeading,
  cameraAlignedFacing,
  facingPickerAnchor,
  pickCellFromRay,
  computeWorldMapProjectionMatrix,
  projectWorldMapPoint
} from './scene/camera-math.ts'
export type { CrownshardRenderOptions, WorldMap3DRenderOpts } from './scene/mesh-bank.ts'
export type { ArenaFramingRect, ArenaRenderOptions } from './scene/arena-renderer.ts'
export { consumeArenaEvents } from './scene/arena-vfx.ts'

export function createCrownshardScene(renderer: LowPolyRenderer) {
  const pool = createMeshPool(128)
  const particles = createParticles(460)
  const ctx: SceneSharedState = {
    renderer,
    campBatches: buildCampDioramaBatches(),
    campShaders: createCrownshardCampShaders(),
    battleShaders: createCrownshardBattleShaders(),
    worldMapShaders: createCrownshardWorldMapShaders(),
    worldMapStaticBatches: null,
    cachedBoardKey: '',
    appliedLightingKey: '',
    boardBatches: [],
    boardBraziers: [],
    pool,
    particles,
    cachedBattleLighting: null,
    unitFx: new Map(),
    shots: [],
    shadows: createShadowBatch({
      capacity: 64,
      color: [0.14, 0.17, 0.30],
      opacity: 0.28,
      penumbra: 0.28,
      offsetScale: 0.12,
      bias: 0.025
    }),
    lastMatrix: multiply(perspective(Math.PI / 3.6, 16 / 9, 0.5, 120), view([0, 12, 13], [0, 0, 0])),
    hoveredCell: null,
    activeGridCursor: null,
    activeForecast: null,
    dangerZoneVisible: false,
    inspectedEnemyUid: null,
    spotlightUnitUid: null,
    cameraYawTarget: 0,
    cameraYawActual: 0,
    DEFAULT_CAMERA_PITCH: 0.72,
    MIN_CAMERA_PITCH: 0.28,
    MAX_CAMERA_PITCH: 1.38,
    cameraPitch: 0.72,
    cameraPitchActual: 0.72,
    cameraZoom: 1.0,
    cameraZoomActual: 1.0,
    cameraPanX: 0,
    cameraPanZ: 0,
    lastBoardCols: 11,
    lastBoardRows: 8,
    MIN_CAMERA_ZOOM: 0.58,
    MAX_CAMERA_ZOOM: 1.38,
    actionCam: createActionCameraState(),
    actionCameraSceneEnabled: true,
    campFraming: 'title',
    campShift: 0,
    armoryFocusW: 0,
    armoryFocusX: 0,
    armoryFocusZ: -0.35,
    campEquipPulse: new Map(),
    fireTimer: 0,
    lastBattle: null,
    lastFloatId: -1,
    lastActiveUid: null,
    hitStop: 0,
    moteTimer: 0,
    hazardParticleTimer: 0,
    weatherParticleTimer: 0,
    weatherSeed: 1,
    localShake: 0,
    vfx: createBattleVfx(pool, particles, amount => {
      ctx.localShake = Math.max(ctx.localShake, amount)
    })
  }

  function isArenaStateLike(
    board: Pick<BattleState, 'cells' | 'cols' | 'rows'> | ArenaState
  ): board is ArenaState {
    return 'shards' in board && Array.isArray(board.shards) && 'units' in board && Array.isArray(board.units)
  }

  function pickArenaCellAt(
    arena: ArenaState | null,
    cssX: number,
    cssY: number,
    width: number,
    height: number
  ): { col: number; row: number } | null {
    if (!arena) return null

    // P0-8: Test screen-space bounding boxes of living units (head to feet) and shards BEFORE ground-plane tile intersection
    let bestHit: { col: number; row: number; depth: number } | null = null

    for (const unit of arena.units) {
      if (!unit.alive) continue
      const scale = unit.enemyId === 'orc_brute'
        ? 1.12
        : unit.enemyId === 'goblin' || unit.enemyId === 'bone_thrall'
          ? 0.90
          : 1.0
      const fx = ctx.unitFx.get(`arena_${unit.id}`)
      const ux = fx && (fx.pos[0] !== 0 || fx.pos[1] !== 0 || fx.pos[2] !== 0) ? fx.pos[0] : unit.x
      const uy = fx && (fx.pos[0] !== 0 || fx.pos[1] !== 0 || fx.pos[2] !== 0) ? fx.pos[1] : unit.y
      const uz = fx && (fx.pos[0] !== 0 || fx.pos[1] !== 0 || fx.pos[2] !== 0) ? fx.pos[2] : unit.z
      const feet = worldToScreen(ctx.lastMatrix, ux, uy, uz, width, height)
      const head = worldToScreen(ctx.lastMatrix, ux, uy + 1.55 * scale, uz, width, height)
      if (!feet || !head) continue
      const minY = Math.min(head.y, feet.y) - 6
      const maxY = Math.max(head.y, feet.y) + 4
      const bodyH = Math.max(18, maxY - minY)
      const halfW = Math.max(14, bodyH * 0.34)
      const cx = (feet.x + head.x) * 0.5
      if (cssX >= cx - halfW && cssX <= cx + halfW && cssY >= minY && cssY <= maxY) {
        const depth = Math.min(feet.depth, head.depth)
        if (!bestHit || depth < bestHit.depth) {
          bestHit = { col: unit.col, row: unit.row, depth }
        }
      }
    }

    for (const shard of arena.shards) {
      const basePos = arenaTileWorldPos(arena, shard.col, shard.row)
      if (!basePos) continue
      const feet = worldToScreen(ctx.lastMatrix, basePos[0], basePos[1], basePos[2], width, height)
      const top = worldToScreen(ctx.lastMatrix, basePos[0], basePos[1] + 1.15, basePos[2], width, height)
      if (!feet || !top) continue
      const minY = Math.min(top.y, feet.y) - 4
      const maxY = Math.max(top.y, feet.y) + 4
      const bodyH = Math.max(14, maxY - minY)
      const halfW = Math.max(12, bodyH * 0.38)
      const cx = (feet.x + top.x) * 0.5
      if (cssX >= cx - halfW && cssX <= cx + halfW && cssY >= minY && cssY <= maxY) {
        const depth = Math.min(feet.depth, top.depth)
        if (!bestHit || depth < bestHit.depth) {
          bestHit = { col: shard.col, row: shard.row, depth }
        }
      }
    }

    if (bestHit) return { col: bestHit.col, row: bestHit.row }

    const ray = screenToRay(ctx.lastMatrix, cssX, cssY, width, height)
    if (!ray) return null
    return pickCellFromRay(arena, ray.origin, ray.direction)
  }

  function pickCellAt(
    battle: Pick<BattleState, 'cells' | 'cols' | 'rows'> | ArenaState | null,
    cssX: number,
    cssY: number,
    width: number,
    height: number
  ): { col: number; row: number } | null {
    if (!battle) return null
    if (isArenaStateLike(battle)) {
      return pickArenaCellAt(battle, cssX, cssY, width, height)
    }
    const ray = screenToRay(ctx.lastMatrix, cssX, cssY, width, height)
    if (!ray) return null
    return pickCellFromRay(battle, ray.origin, ray.direction)
  }

  function pickFacingPickerAt(
    battle: BattleState | null,
    cssX: number,
    cssY: number,
    width: number,
    height: number
  ): 'confirm' | FacingDir | null {
    if (!battle || !battle.facingPicker || battle.phase !== 'player') return null
    const unit = getUnitByUid(battle, battle.facingPicker.unitUid)
    if (!unit || !unit.alive) return null

    const centerPt = worldToScreen(ctx.lastMatrix, unit.x, unit.y + 0.25, unit.z, width, height)
    const anchors: { kind: 'confirm' | FacingDir; x: number; y: number }[] = []
    if (centerPt) anchors.push({ kind: 'confirm', x: centerPt.x, y: centerPt.y })

    let stepSum = 0
    let stepCount = 0
    for (const dir of FACING_DIRS) {
      const [ax, ay, az] = facingPickerAnchor(battle, unit, dir)
      const pt = worldToScreen(ctx.lastMatrix, ax, ay, az, width, height)
      if (!pt) continue
      anchors.push({ kind: dir, x: pt.x, y: pt.y })
      if (centerPt) {
        stepSum += Math.hypot(pt.x - centerPt.x, pt.y - centerPt.y)
        stepCount += 1
      }
    }

    const avgStep = stepCount > 0 ? stepSum / stepCount : 72
    const hitRadius = Math.max(26, Math.min(66, avgStep * 0.46))
    let bestKind: 'confirm' | FacingDir | null = null
    let bestDist = hitRadius
    for (const a of anchors) {
      const d = Math.hypot(cssX - a.x, cssY - a.y)
      if (d <= bestDist) {
        bestDist = d
        bestKind = a.kind
      }
    }
    if (bestKind) return bestKind

    const cell = pickCellAt(battle, cssX, cssY, width, height)
    if (!cell) return null
    const dc = cell.col - unit.col
    const dr = cell.row - unit.row
    if (dc === 0 && dr === 0) return 'confirm'
    if (Math.abs(dc) + Math.abs(dr) === 1) {
      return vectorToFacing(dc, dr, battle.facingPicker.previewFacing)
    }
    return null
  }

  function project(x: number, y: number, z: number, width: number, height: number) {
    return worldToScreen(ctx.lastMatrix, x, y, z, width, height)
  }

  const arenaExtras: {
    triggerArenaEvents?: (arena: ArenaState, events: readonly ArenaSimEvent[]) => void
    pickArenaCellAt?: (
      arena: ArenaState | null,
      cssX: number,
      cssY: number,
      width: number,
      height: number
    ) => { col: number; row: number } | null
    getArenaUnitVisualPos?: (unitId: string) => readonly [number, number, number] | null
    isArenaUnitMoving?: (arena: ArenaState) => boolean
  } = {
    triggerArenaEvents(arena: ArenaState, events: readonly ArenaSimEvent[]): void {
      consumeArenaEvents(ctx, arena, events)
    },
    pickArenaCellAt,
    getArenaUnitVisualPos(unitId: string): readonly [number, number, number] | null {
      const fx = ctx.unitFx.get(`arena_${unitId}`)
      if (!fx) return null
      return [fx.pos[0], fx.pos[1], fx.pos[2]]
    },
    isArenaUnitMoving(arena: ArenaState): boolean {
      for (const unit of arena.units) {
        if (!unit.alive) continue
        const fx = ctx.unitFx.get(`arena_${unit.id}`)
        if (!fx) continue
        if (Math.hypot(unit.x - fx.pos[0], unit.z - fx.pos[2]) > 0.03) return true
      }
      return false
    }
  }

  return {
    render(state: GameState, dt: number, width: number, height: number, options?: CrownshardRenderOptions): Readonly<RenderStats> {
      if (state.battle) return renderBattle(ctx, state, dt, width, height, options)
      return renderCamp(ctx, state, dt, width, height)
    },
    renderArena(arena: ArenaState, dt: number, width: number, height: number, opts: ArenaRenderOptions): Readonly<RenderStats> {
      return renderArenaScene(ctx, arena, width, height, dt, opts)
    },
    ...arenaExtras,
    renderWorldMap3D(state: GameState, dioramaCam: WorldMap3DCamera, opts: WorldMap3DRenderOpts): Readonly<RenderStats> {
      return renderWorldMap3D(ctx, state, dioramaCam, opts)
    },
    projectWorldMapPoint(
      normX: number,
      normY: number,
      dioramaCam: WorldMap3DCamera,
      viewportW: number,
      viewportH: number,
      yOffset = 0.52
    ) {
      return projectWorldMapPoint(normX, normY, dioramaCam, viewportW, viewportH, yOffset)
    },
    pickWorldMapNodeAt(
      stageIds: readonly string[],
      dioramaCam: WorldMap3DCamera,
      cssX: number,
      cssY: number,
      viewportW: number,
      viewportH: number,
      hitRadius = 42
    ): string | null {
      let bestId: string | null = null
      let bestDist = hitRadius
      for (const stageId of stageIds) {
        const ch = CHAPTER_BY_ID[stageId]
        if (!ch) continue
        const pt = projectWorldMapPoint(ch.mapX, ch.mapY, dioramaCam, viewportW, viewportH, 0.52)
        if (!pt) continue
        const dist = Math.hypot(cssX - pt.x, cssY - pt.y)
        if (dist <= bestDist) {
          bestDist = dist
          bestId = stageId
        }
      }
      return bestId
    },
    setCampFraming(mode: 'title' | 'camp' | 'armory' | 'story' | 'world') {
      ctx.campFraming = mode
    },
    triggerCampEquipFlourish(heroUid: string, slot?: EquipSlot, accentHex?: string) {
      const fx = getFx(ctx, 'camp_' + heroUid)
      const clip: UnitClipName = slot === 'weapon' ? 'fidget_twirl'
        : slot === 'armor' ? 'status_empower'
        : 'ready'
      startAction(ctx, fx, clip, 0.08)
      fx.fidgetTimer = 6.0
      ctx.campEquipPulse.set(heroUid, {
        t: 0,
        dur: 0.85,
        color: accentHex ? color(accentHex) : C_HOLY,
        spawned: false
      })
    },
    pickCellAt,
    pickFacingPickerAt,
    setHoveredCell(cell: { col: number; row: number } | null) {
      ctx.hoveredCell = cell
    },
    getHoveredCell() {
      return ctx.hoveredCell
    },
    setGridCursor(cursor: GridCursorRenderSpec | null) {
      ctx.activeGridCursor = cursor
    },
    getGridCursor() {
      return ctx.activeGridCursor
    },
    setForecast(forecast: CombatForecast | null) {
      ctx.activeForecast = forecast
    },
    setDangerZoneVisible(visible: boolean) {
      ctx.dangerZoneVisible = visible
    },
    isDangerZoneVisible() {
      return ctx.dangerZoneVisible
    },
    toggleDangerZone() {
      ctx.dangerZoneVisible = !ctx.dangerZoneVisible
      return ctx.dangerZoneVisible
    },
    setInspectedEnemyUid(uid: string | null) {
      ctx.inspectedEnemyUid = uid
    },
    getInspectedEnemyUid() {
      return ctx.inspectedEnemyUid
    },
    snapUnit(unit: BattleUnit) {
      const fx = getFx(ctx, unit.uid, unit)
      fx.yaw = unit.yaw
      fx.simYaw = unit.yaw
      fx.lastCol = unit.col
      fx.lastRow = unit.row
      fx.lastElev = unit.y
      fx.lastState = unit.animState
      fx.lastTimer = unit.animTimer
      fx.action = null
      fx.actionT = 0
      fx.pendingReady = false
      fx.kbX = 0
      fx.kbZ = 0
      fx.landT = 0
      fx.landAmp = 0.08
      fx.anim.play(idleClipFor(unit.team, unit.hp / Math.max(1, unit.maxHp), unit.stunTurns > 0), 0.04)
      spawnDust(ctx, unit.x, unit.y, unit.z, 5, 0.8)
    },
    setSpotlightUnit(uid: string | null) {
      ctx.spotlightUnitUid = uid
    },
    getSpotlightUnit() {
      return ctx.spotlightUnitUid
    },
    rotateCamera(delta: number) {
      if (!Number.isFinite(delta)) return
      cancelActionCamera(ctx.actionCam)
      ctx.cameraYawTarget += delta
    },
    snapCameraYaw(steps: number) {
      cancelActionCamera(ctx.actionCam)
      ctx.cameraYawTarget = snapYawStep(ctx.cameraYawTarget, steps)
      return normalizeCameraYaw(ctx.cameraYawTarget)
    },
    setCameraYaw(rad: number, instant = false) {
      cancelActionCamera(ctx.actionCam, instant)
      const normalized = normalizeCameraYaw(rad)
      if (instant) {
        ctx.cameraYawActual = normalized
        ctx.cameraYawTarget = normalized
      } else {
        ctx.cameraYawTarget = ctx.cameraYawActual + shortestYawDelta(ctx.cameraYawActual, normalized)
      }
      return normalized
    },
    getCameraYaw() {
      return normalizeCameraYaw(ctx.cameraYawTarget)
    },
    getCameraYawActual() {
      return normalizeCameraYaw(ctx.cameraYawActual)
    },
    isCameraAnimating() {
      return (
        Math.abs(ctx.cameraYawTarget - ctx.cameraYawActual) > 1e-3 ||
        Math.abs(ctx.cameraPitch - ctx.cameraPitchActual) > 1e-3 ||
        Math.abs(ctx.cameraZoom - ctx.cameraZoomActual) > 1e-3 ||
        isActionCameraActive(ctx.actionCam)
      )
    },
    tiltCamera(delta: number) {
      cancelActionCamera(ctx.actionCam)
      ctx.cameraPitch = Math.max(ctx.MIN_CAMERA_PITCH, Math.min(ctx.MAX_CAMERA_PITCH, ctx.cameraPitch + delta))
    },
    setCameraPitch(p: number) {
      cancelActionCamera(ctx.actionCam)
      ctx.cameraPitch = Math.max(ctx.MIN_CAMERA_PITCH, Math.min(ctx.MAX_CAMERA_PITCH, p))
    },
    getCameraPitch() {
      return ctx.cameraPitch
    },
    getCameraPitchBounds() {
      return { min: ctx.MIN_CAMERA_PITCH, max: ctx.MAX_CAMERA_PITCH }
    },
    zoomCamera(factor: number) {
      cancelActionCamera(ctx.actionCam)
      ctx.cameraZoom = Math.max(ctx.MIN_CAMERA_ZOOM, Math.min(ctx.MAX_CAMERA_ZOOM, ctx.cameraZoom * factor))
    },
    setCameraZoom(z: number) {
      cancelActionCamera(ctx.actionCam)
      ctx.cameraZoom = Math.max(ctx.MIN_CAMERA_ZOOM, Math.min(ctx.MAX_CAMERA_ZOOM, z))
    },
    getCameraZoom() {
      return ctx.cameraZoom
    },
    getCameraZoomBounds() {
      return { min: ctx.MIN_CAMERA_ZOOM, max: ctx.MAX_CAMERA_ZOOM }
    },
    panCamera(dx: number, dz: number) {
      cancelActionCamera(ctx.actionCam)
      const [maxPanX, maxPanZ] = computeCameraPanBounds(ctx, ctx.cameraZoom)
      const [worldDx, worldDz] = cameraRelativePanDelta(dx, dz, ctx.cameraYawActual)
      ctx.cameraPanX = Math.max(-maxPanX, Math.min(maxPanX, ctx.cameraPanX + worldDx))
      ctx.cameraPanZ = Math.max(-maxPanZ, Math.min(maxPanZ, ctx.cameraPanZ + worldDz))
    },
    resetCamera() {
      cancelActionCamera(ctx.actionCam)
      ctx.cameraYawTarget = ctx.cameraYawActual + shortestYawDelta(ctx.cameraYawActual, 0)
      ctx.cameraPitch = ctx.DEFAULT_CAMERA_PITCH
      ctx.cameraZoom = 1.0
      ctx.cameraPanX = 0
      ctx.cameraPanZ = 0
    },
    setActionCameraEnabled(enabled: boolean) {
      ctx.actionCameraSceneEnabled = Boolean(enabled)
      if (!ctx.actionCameraSceneEnabled) cancelActionCamera(ctx.actionCam)
    },
    isActionCameraActive() {
      return isActionCameraActive(ctx.actionCam)
    },
    cancelActionCamera(immediate = false) {
      cancelActionCamera(ctx.actionCam, immediate)
    },
    getActionCameraState() {
      return ctx.actionCam
    },
    project,
    dispose() {
      renderer.setBackdrop?.(null)
      renderer.setPostProcess?.(null)
      ctx.campShaders.dispose()
      ctx.battleShaders.dispose()
      ctx.worldMapShaders.dispose()
      for (const b of ctx.campBatches) renderer.release(b)
      if (ctx.worldMapStaticBatches) {
        for (const b of ctx.worldMapStaticBatches) renderer.release(b)
      }
      for (const b of ctx.boardBatches) renderer.release(b)
      renderer.release(ctx.shadows.batch)
      for (const b of ctx.pool.batches) renderer.release(b)
    }
  }
}
