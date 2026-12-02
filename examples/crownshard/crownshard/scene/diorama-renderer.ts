import { color, instances, multiply, perspective, quaternionFromEuler, renderRig, view } from 'ridgetop'
import type { InstanceBatch, RenderStats, Vec3 } from 'ridgetop'
import { BIOME_STYLES, archProp, collarRing, crispBevel, crownMesh, crystalMesh, flatRing, foliageTier, gableRoof, resolveHeroRig, roundPebble, smoothCone, smoothCyl, softBevel, tileBaseMesh, tileCapMesh, tileQuad } from '../art.ts'
import { DIORAMA_D, DIORAMA_W, buildDioramaLandmarks, buildDioramaRoadSegments, worldMapNormToDiorama } from '../world-map-3d.ts'
import type { DioramaStageLandmark, WorldMap3DCamera } from '../world-map-3d.ts'
import { CAMP_FIDGETS, stanceOffsetFor } from '../animations.ts'
import { getEquipmentByUid, getHeroByUid } from '../simulation.ts'
import { CHAPTERS } from '../data.ts'
import type { GameState, OwnedHeroCard } from '../types.ts'
import { computeWorldMapProjectionMatrix } from './camera-math.ts'
import { C_OBJ_ASSASSINATE, C_ACTIVE_RING, C_STAR2_GOLD, C_STAR3_HALO, C_FIRE_CORE, C_FIRE_TIP, C_CAMP_SKY, C_WOOD_TIMBER, C_ALTAR_RING, tileCrossedSwordsMesh, C_WM_OCEAN_SKY, C_WM_OCEAN_BASIN, C_WM_WOOD_DARK, C_WM_WOOD_RIM, C_WM_BRASS, C_WM_ROAD_STORY, C_WM_ROAD_LAND, C_WM_ROAD_SEA, C_WM_PIN_SELECTED, C_WM_PIN_FRONTIER, C_WM_PIN_BOSS, C_WM_PIN_CLEARED, C_WM_PIN_LOCKED, C_WM_PIN_SOON, C_WM_STAFF, C_WM_WATER_GLINT, C_WM_MAGMA_GLOW, C_WM_AETHER_CRYSTAL, C_WM_EVENT_MERCHANT, C_WM_EVENT_AMBUSH, C_WM_EVENT_GAUNTLET } from './mesh-bank.ts'
import type { SceneSharedState, WorldMap3DRenderOpts } from './mesh-bank.ts'
import { getFx, startAction, fillAdditive } from './unit-vfx.ts'

/** Build the cached static batches for the Solis 3D tabletop diorama (built ONCE and reused every frame!). */
export function buildWorldMapDioramaBatches(): InstanceBatch[] {
  const landmarks = buildDioramaLandmarks()
  const roads = buildDioramaRoadSegments()

  const caps = instances(tileCapMesh, 260)
  const bases = instances(tileBaseMesh, 16)
  const bevels = instances(softBevel, 80)
  const crisps = instances(crispBevel, 240)
  const cones = instances(smoothCone, 76)
  const cyls = instances(smoothCyl, 48)
  const arches = instances(archProp, 20)
  const gables = instances(gableRoof, 18)
  const foliages = instances(foliageTier, 36)
  const pebbles = instances(roundPebble, 32)
  const crystals = instances(crystalMesh, 24)
  const rings = instances(collarRing, 24)
  const crowns = instances(crownMesh, 8)

  // 1. Carved wooden tabletop rim & recessed ocean basin
  bases.add([0, -0.58, 0], [DIORAMA_W + 2.4, 0.72, DIORAMA_D + 2.4], 0, C_WM_WOOD_DARK)
  caps.add([0, -0.08, 0], [DIORAMA_W + 0.4, 0.24, DIORAMA_D + 0.4], 0, C_WM_OCEAN_BASIN, 0.16)
  const halfW = DIORAMA_W * 0.5 + 0.55
  const halfD = DIORAMA_D * 0.5 + 0.55
  bevels.add([0, 0.08, -halfD], [DIORAMA_W + 2.0, 0.56, 0.72], 0, C_WM_WOOD_RIM)
  bevels.add([0, 0.08, halfD], [DIORAMA_W + 2.0, 0.56, 0.72], 0, C_WM_WOOD_RIM)
  bevels.add([-halfW, 0.08, 0], [0.72, 0.56, DIORAMA_D + 0.8], 0, C_WM_WOOD_RIM)
  bevels.add([halfW, 0.08, 0], [0.72, 0.56, DIORAMA_D + 0.8], 0, C_WM_WOOD_RIM)
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      crisps.add([sx * halfW, 0.32, sz * halfD], [0.88, 0.24, 0.88], 0, C_WM_BRASS, 0.35)
    }
  }

  // 2. Sculpted biome-colored continent landmass blocks + floating Aether Isle undersides
  for (let i = 0; i < landmarks.terrainTiles.length; i++) {
    const t = landmarks.terrainTiles[i]
    const topCol = color(t.topHex)
    const centerY = t.y - t.height * 0.5
    caps.add([t.x, centerY, t.z], [t.width, t.height, t.depth], 0, topCol)
    if (t.isFloating && (t.col + t.row) % 2 === 0) {
      cones.add(
        [t.x, t.y - t.height - 0.32, t.z],
        [t.width * 0.88, 0.86, t.depth * 0.88],
        quaternionFromEuler(Math.PI, (t.col + t.row) * 0.4, 0),
        color(t.sideHex)
      )
    }
  }

  // 3. Rivers, lava channels, bridges, mountain peaks, forests, sea clouds, dunes & rift shards
  for (let i = 0; i < landmarks.props.length; i++) {
    const p = landmarks.props[i]
    const col = color(p.colorHex)
    const acc = p.accentHex ? color(p.accentHex) : col
    const [px, py, pz] = p.position
    const [sx, sy, sz] = p.scale
    if (p.kind === 'river_segment') {
      caps.add([px, py, pz], [sx, sy, sz], p.yaw, col, 0.26)
    } else if (p.kind === 'lava_segment') {
      caps.add([px, py, pz], [sx, sy, sz], p.yaw, col, 0.86)
    } else if (p.kind === 'bridge_stone') {
      arches.add([px, py + 0.04, pz], [sx, sy, sz], p.yaw, col)
      crisps.add([px, py + sy * 0.52, pz], [sx * 1.12, 0.08, sz * 1.06], p.yaw, acc)
    } else if (p.kind === 'mountain_snow') {
      cones.add([px, py + sy * 0.45, pz], [sx, sy, sz], p.yaw, acc)
      cones.add([px, py + sy * 0.78, pz], [sx * 0.56, sy * 0.46, sz * 0.56], p.yaw, col, 0.14)
    } else if (p.kind === 'mountain_volcano') {
      cones.add([px, py + sy * 0.42, pz], [sx, sy * 0.88, sz], p.yaw, col)
      rings.add([px, py + sy * 0.76, pz], [sx * 0.34, 0.14, sz * 0.34], 0, acc, 0.82)
    } else if (p.kind === 'mountain_hill') {
      pebbles.add([px, py + sy * 0.20, pz], [sx, sy * 0.52, sz], p.yaw, col)
    } else if (p.kind === 'tree_oak' || p.kind === 'tree_pine' || p.kind === 'tree_dead' || p.kind === 'tree_palm') {
      foliages.add([px, py + sy * 0.55, pz], [sx, sy, sz], p.yaw, col)
    } else if (p.kind === 'cloud_puff') {
      pebbles.add([px, py, pz], [sx, sy, sz], p.yaw, col, 0.38)
    } else if (p.kind === 'desert_dune') {
      pebbles.add([px, py + sy * 0.32, pz], [sx, sy, sz], p.yaw, col)
    } else if (p.kind === 'obsidian_shard') {
      crystals.add([px, py + sy * 0.45, pz], [sx, sy, sz], quaternionFromEuler(0.18, p.yaw, -0.14), col)
    }
  }

  // 4. Sculpted miniature castles, towers, windmills, shrines, ruins, pyramids & spires at ALL 33 stages!
  const addStageArchitecture = (st: DioramaStageLandmark) => {
    const [x, y, z] = st.position
    const s = st.scale
    const pri = color(st.primaryHex)
    const acc = color(st.accentHex)
    const yaw = st.yaw
    const arch = st.arch

    if (arch === 'castle' || arch === 'citadel' || arch === 'floating_bastion') {
      bevels.add([x, y + 0.24 * s, z], [0.68 * s, 0.48 * s, 0.62 * s], yaw, pri)
      cyls.add([x - 0.28 * s, y + 0.38 * s, z - 0.22 * s], [0.16 * s, 0.76 * s, 0.16 * s], 0, pri)
      cones.add([x - 0.28 * s, y + 0.86 * s, z - 0.22 * s], [0.22 * s, 0.34 * s, 0.22 * s], 0, acc, 0.24)
      if (arch === 'floating_bastion') {
        crystals.add([x + 0.22 * s, y + 0.76 * s, z], [0.16 * s, 0.38 * s, 0.16 * s], yaw, acc, 0.92)
      }
    } else if (arch === 'watchtower') {
      cyls.add([x, y + 0.36 * s, z], [0.22 * s, 0.72 * s, 0.22 * s], 0, pri)
      cones.add([x, y + 0.84 * s, z], [0.30 * s, 0.36 * s, 0.30 * s], 0, acc)
    } else if (arch === 'windmill') {
      cyls.add([x, y + 0.36 * s, z], [0.24 * s, 0.72 * s, 0.24 * s], 0, pri)
      cones.add([x, y + 0.82 * s, z], [0.28 * s, 0.30 * s, 0.28 * s], 0, acc)
    } else if (arch === 'bridge') {
      bevels.add([x - 0.30 * s, y + 0.22 * s, z], [0.18 * s, 0.44 * s, 0.22 * s], yaw, pri)
      bevels.add([x + 0.30 * s, y + 0.22 * s, z], [0.18 * s, 0.44 * s, 0.22 * s], yaw, pri)
    } else if (arch === 'shrine' || arch === 'monastery') {
      arches.add([x, y + 0.34 * s, z], [0.64 * s, 0.62 * s, 0.26 * s], yaw, pri)
      gables.add([x, y + 0.70 * s, z], [0.76 * s, 0.24 * s, 0.42 * s], yaw, acc, 0.22)
    } else if (arch === 'crypt' || arch === 'cathedral' || arch === 'vault') {
      bevels.add([x, y + 0.22 * s, z], [0.58 * s, 0.44 * s, 0.48 * s], yaw, pri)
      gables.add([x, y + 0.54 * s, z], [0.64 * s, 0.30 * s, 0.54 * s], yaw, acc)
      if (arch === 'cathedral') {
        cones.add([x, y + 0.90 * s, z], [0.20 * s, 0.52 * s, 0.20 * s], 0, acc, 0.35)
      }
    } else if (arch === 'ruins') {
      arches.add([x, y + 0.28 * s, z], [0.56 * s, 0.50 * s, 0.24 * s], yaw, pri)
      crisps.add([x + 0.24 * s, y + 0.14 * s, z + 0.18 * s], [0.24 * s, 0.28 * s, 0.22 * s], yaw + 0.4, acc)
    } else if (arch === 'obelisk') {
      crisps.add([x, y + 0.12 * s, z], [0.46 * s, 0.22 * s, 0.46 * s], yaw, pri)
      cones.add([x, y + 0.68 * s, z], [0.20 * s, 1.05 * s, 0.20 * s], 0, acc, 0.45)
    } else if (arch === 'pyramid') {
      crisps.add([x, y + 0.16 * s, z], [0.84 * s, 0.32 * s, 0.84 * s], yaw, pri)
      cones.add([x, y + 0.60 * s, z], [0.72 * s, 0.68 * s, 0.72 * s], Math.PI * 0.25, acc, 0.32)
    } else if (arch === 'pass' || arch === 'peak' || arch === 'floating_spire') {
      cones.add([x, y + 0.48 * s, z], [0.42 * s, 0.92 * s, 0.42 * s], yaw, pri)
      crystals.add([x, y + 0.98 * s, z], [0.16 * s, 0.38 * s, 0.16 * s], yaw, acc, 0.88)
    } else if (arch === 'gate' || arch === 'rift_gate') {
      arches.add([x, y + 0.36 * s, z], [0.68 * s, 0.68 * s, 0.28 * s], yaw, pri)
      crystals.add([x, y + 0.40 * s, z], [0.18 * s, 0.38 * s, 0.18 * s], 0, acc, 0.92)
    } else if (arch === 'foundry' || arch === 'colosseum') {
      rings.add([x, y + 0.24 * s, z], [0.66 * s, 0.36 * s, 0.66 * s], 0, pri)
      crystals.add([x, y + 0.34 * s, z], [0.20 * s, 0.30 * s, 0.20 * s], 0, acc, 0.90)
    } else if (arch === 'throne' || arch === 'sanctum') {
      bevels.add([x, y + 0.22 * s, z], [0.78 * s, 0.44 * s, 0.64 * s], yaw, pri)
      arches.add([x, y + 0.66 * s, z], [0.62 * s, 0.66 * s, 0.26 * s], yaw, pri)
      crowns.add([x, y + 1.08 * s, z], [0.36 * s, 0.30 * s, 0.36 * s], 0, C_WM_PIN_SELECTED, 0.92)
    } else if (arch === 'town' || arch === 'oasis') {
      bevels.add([x, y + 0.18 * s, z], [0.54 * s, 0.34 * s, 0.42 * s], yaw, pri)
      gables.add([x, y + 0.44 * s, z], [0.60 * s, 0.26 * s, 0.48 * s], yaw, acc)
    } else if (arch === 'forest') {
      foliages.add([x - 0.16 * s, y + 0.36 * s, z], [0.38 * s, 0.64 * s, 0.38 * s], 0, acc)
      foliages.add([x + 0.18 * s, y + 0.30 * s, z + 0.12 * s], [0.32 * s, 0.52 * s, 0.32 * s], 1.1, acc)
    } else {
      // lake / atoll / abyss
      rings.add([x, y + 0.12 * s, z], [0.62 * s, 0.18 * s, 0.62 * s], 0, pri)
      crystals.add([x, y + 0.36 * s, z], [0.22 * s, 0.44 * s, 0.22 * s], yaw, acc, 0.88)
    }
  }

  for (let i = 0; i < landmarks.stages.length; i++) {
    addStageArchitecture(landmarks.stages[i])
  }

  // 5. Road cobblestone stepping stones along the stage dependency graph (golden highway vs side trails)
  for (let i = 0; i < roads.length; i++) {
    const seg = roads[i]
    for (let j = 0; j < seg.stones.length; j++) {
      const stone = seg.stones[j]
      crisps.add(
        stone.position,
        stone.scale,
        stone.yaw,
        stone.isSea ? C_WM_ROAD_SEA : seg.isStoryRoad ? C_WM_ROAD_STORY : C_WM_ROAD_LAND,
        stone.isSea ? 0.48 : seg.isStoryRoad ? 0.24 : 0.06
      )
    }
  }

  return [
    caps, bases, bevels, crisps, cones, cyls, arches, gables, foliages, pebbles, crystals, rings, crowns
  ].filter(b => b.count > 0)
}

  export function applyCampLightingOnce(ctx: SceneSharedState) {
    if (ctx.appliedLightingKey === 'camp') return
    ctx.appliedLightingKey = 'camp'
    ctx.renderer.setBackdrop?.(ctx.campShaders.backdrop)
    ctx.renderer.setPostProcess?.(ctx.campShaders.post)

    const style = BIOME_STYLES.meadow
    ctx.renderer.setLighting({
      direction: [-0.52, 0.76, 0.46],
      ambient: 0.46,
      color: [1.0, 0.93, 0.80],
      skyColor: [0.64, 0.74, 0.94],
      groundColor: [0.46, 0.38, 0.30],
      rimColor: [1.0, 0.86, 0.56],
      rimStrength: 0.30,
      fogColor: [0.28, 0.36, 0.48],
      fogNear: 22,
      fogFar: 64,
      points: [
        { position: [0, 0.85, 2.0], color: [1.0, 0.64, 0.28], radius: 8.2, intensity: 1.35 },
        { position: [0, 1.55, -2.55], color: [1.0, 0.88, 0.48], radius: 6.8, intensity: 0.95 },
        { position: [-3.3, 1.5, -1.4], color: [1.0, 0.84, 0.44], radius: 5.5, intensity: 0.78 },
        { position: [3.3, 1.5, -1.4], color: [1.0, 0.84, 0.44], radius: 5.5, intensity: 0.78 }
      ],
      shadows: {
        enabled: true,
        center: [0, 0, 0],
        extent: 10.5,
        strength: 0.40,
        color: [0.18, 0.22, 0.38]
      }
    })
    ctx.shadows.setLighting(style.lightDir)
  }

  export function renderCamp(ctx: SceneSharedState, state: GameState, dt: number, w: number, h: number): Readonly<RenderStats> {
    applyCampLightingOnce(ctx)
    if (ctx.lastBattle) {
      ctx.lastBattle = null
      ctx.shots.length = 0
      ctx.particles.clear()
      ctx.vfx.clear()
      ctx.localShake = 0
    }
    ctx.particles.step(dt)
    ctx.pool.clear()
    ctx.shadows.clear()

    ctx.fireTimer += dt
    if (ctx.fireTimer >= 0.14) {
      ctx.fireTimer = 0
      const a = (state.time * 4.7) % (Math.PI * 2)
      ctx.particles.spawn({
        mesh: crystalMesh,
        position: [Math.cos(a) * 0.16, 0.24, 2.0 + Math.sin(a) * 0.16],
        velocity: [Math.cos(a) * 0.32, 1.38, Math.sin(a) * 0.32],
        gravity: -0.2,
        scale: [0.12, 0.16, 0.12],
        color: C_FIRE_TIP,
        unlit: 0.98,
        life: 0.62
      })
    }

    // Layered warm stylized flames dancing in the stone-ring campfire
    const flameScale = 0.34 + Math.sin(state.time * 10) * 0.045
    ctx.pool.add(crystalMesh, [0, 0.32, 2.0], [flameScale, flameScale * 1.48, flameScale], state.time * 2.2, C_FIRE_CORE, 0.98)
    ctx.pool.add(crystalMesh, [0, 0.42, 2.0], [flameScale * 0.58, flameScale * 0.95, flameScale * 0.58], -state.time * 2.6, C_FIRE_TIP, 0.98)

    const squad: OwnedHeroCard[] = state.campaign.squadUids
      .map(uid => getHeroByUid(state.campaign, uid))
      .filter((hero): hero is OwnedHeroCard => Boolean(hero))
    const selectedCampHero = getHeroByUid(state.campaign, state.campaign.selectedCampHeroUid)
    const count = squad.length

    interface CampDisplayHero {
      readonly hero: OwnedHeroCard
      readonly x: number
      readonly z: number
      readonly yaw: number
      readonly isSelected: boolean
    }
    const displayed: CampDisplayHero[] = []
    let focusGoalX = 0
    let focusGoalZ = -0.35
    let selectedInSquad = false
    for (let i = 0; i < count; i++) {
      const hero = squad[i]
      const offset = count === 1 ? 0 : (i / (count - 1) - 0.5) * 2
      const hx = offset * 2.35
      const hz = -0.35 + Math.abs(offset) * 0.55
      const isSelected = hero.uid === state.campaign.selectedCampHeroUid
      if (isSelected) {
        selectedInSquad = true
        focusGoalX = hx
        focusGoalZ = hz
      }
      const yaw = isSelected && ctx.campFraming === 'armory'
        ? Math.sin(state.time * 0.65) * 0.42
        : Math.atan2(-hx, 2.2 - hz)
      displayed.push({ hero, x: hx, z: hz, yaw, isSelected })
    }
    // If the hero being inspected in Armory is benched, spotlight them front-and-center!
    if (selectedCampHero && !selectedInSquad && ctx.campFraming === 'armory') {
      const bx = 0
      const bz = 0.78
      focusGoalX = bx
      focusGoalZ = bz
      displayed.push({
        hero: selectedCampHero,
        x: bx,
        z: bz,
        yaw: Math.sin(state.time * 0.65) * 0.42,
        isSelected: true
      })
    }

    const aspect = Math.max(0.32, w / Math.max(1, h))
    const isArmory = ctx.campFraming === 'armory'
    const campShiftTarget = ctx.campFraming === 'camp' || isArmory ? 1 : 0
    ctx.campShift += (campShiftTarget - ctx.campShift) * Math.min(1, dt * 6)
    const firePulse = Math.max(0, Math.min(1, (flameScale - 0.295) / 0.09))
    ctx.campShaders.update(ctx.campShift, firePulse, isArmory ? 1 : 0)
    ctx.armoryFocusW += ((isArmory ? 1 : 0) - ctx.armoryFocusW) * Math.min(1, dt * 7)
    ctx.armoryFocusX += (focusGoalX - ctx.armoryFocusX) * Math.min(1, dt * 8)
    ctx.armoryFocusZ += (focusGoalZ - ctx.armoryFocusZ) * Math.min(1, dt * 8)

    const orbit = Math.sin(state.time * 0.20) * (0.22 * (1 - ctx.armoryFocusW * 0.65))
    const baseDist = aspect < 0.85
      ? 6.1 / Math.max(0.45, aspect)
      : (h < 480 ? 9.4 : 8.4) + ctx.campShift * 0.6
    const armoryDist = aspect < 0.85 ? 5.2 / Math.max(0.50, aspect) : h < 480 ? 5.4 : 4.9
    const dist = baseDist + (armoryDist - baseDist) * ctx.armoryFocusW
    const baseEyeY = (aspect < 0.85 ? 5.2 : 4.3) + ctx.campShift * 0.55
    const armoryEyeY = aspect < 0.85 ? 2.85 : 2.45
    const eyeY = baseEyeY + (armoryEyeY - baseEyeY) * ctx.armoryFocusW
    const baseTargetY = 0.46 - ctx.campShift * (aspect < 0.85 ? 1.85 : h < 480 ? 0.6 : 1.15)
    const armoryTargetY = aspect < 0.85 ? 0.12 : h < 480 ? 0.42 : 0.26
    const targetY = baseTargetY + (armoryTargetY - baseTargetY) * ctx.armoryFocusW
    const baseTargetZ = -0.35 + ctx.campShift * 0.65
    const targetX = ctx.armoryFocusX * ctx.armoryFocusW
    const targetZ = baseTargetZ + (ctx.armoryFocusZ - baseTargetZ) * ctx.armoryFocusW
    const eye: Vec3 = [
      targetX + Math.sin(orbit) * dist,
      eyeY,
      targetZ + Math.cos(orbit) * dist + (1.3 * (1 - ctx.armoryFocusW))
    ]
    const target: Vec3 = [targetX, targetY, targetZ]
    ctx.lastMatrix = multiply(perspective(Math.PI / 3.9, aspect, 0.5, 90), view(eye, target))

    for (let i = 0; i < displayed.length; i++) {
      const { hero, x: hx, z: hz, yaw, isSelected } = displayed[i]
      const scale = hero.stars === 4 ? 1.24 : hero.stars === 3 ? 1.16 : hero.stars === 2 ? 1.07 : 1.0
      const fx = getFx(ctx, 'camp_' + hero.uid)
      const anim = fx.anim

      // Occasional idle fidgets: look around, weapon flourish, stretch
      if (fx.action) {
        fx.actionT += dt
        if (fx.actionT >= fx.actionDur) fx.action = null
      } else {
        fx.fidgetTimer -= dt
        if (fx.fidgetTimer <= 0) {
          fx.fidgetCount++
          const pick = (fx.seed * 7.31 + fx.fidgetCount * 0.618) % 1
          startAction(ctx, fx, CAMP_FIDGETS[Math.floor(pick * CAMP_FIDGETS.length)], 0.3)
          fx.fidgetTimer = 4 + ((fx.seed2 * 3.7 + fx.fidgetCount * 0.414) % 1) * 6
        } else {
          anim.play('idle', 0.3, 0.9 + fx.seed2 * 0.2)
        }
      }
      anim.step(dt)
      fx.stanceW += ((anim.clip === 'idle' ? 1 : 0) - fx.stanceW) * Math.min(1, dt * 5)
      const pose = anim.evaluate(fillAdditive(ctx, fx, stanceOffsetFor(hero.heroId), fx.stanceW, 0))
      const campRig = resolveHeroRig(hero.heroId, {
        stars: hero.stars,
        weaponId: getEquipmentByUid(state.campaign, hero.weaponUid)?.equipId,
        armorId: getEquipmentByUid(state.campaign, hero.armorUid)?.equipId,
        relicId: getEquipmentByUid(state.campaign, hero.relicUid)?.equipId
      })
      renderRig(campRig, { position: [hx, 0.04, hz], yaw, scale }, pose, ctx.pool)
      ctx.shadows.add([hx, 0.06, hz], { groundY: 0.04, radius: 0.58 * scale, opacity: 0.30 })
      if (isSelected) {
        const ringR = (isArmory ? 0.80 + Math.sin(state.time * 4.5) * 0.04 : 0.72) * scale
        ctx.pool.add(flatRing, [hx, 0.065, hz], [ringR, 1, ringR], state.time * 1.0, C_ACTIVE_RING, 0.95, 'alpha')
        if (isArmory) {
          ctx.pool.add(flatRing, [hx, 0.075, hz], [ringR * 1.18, 1, ringR * 1.18], -state.time * 1.6, C_STAR3_HALO, 0.96, 'additive')
        }
      }
      const pulse = ctx.campEquipPulse.get(hero.uid)
      if (pulse) {
        if (!pulse.spawned) {
          pulse.spawned = true
          for (let k = 0; k < 14; k++) {
            const a = (k / 14) * Math.PI * 2
            ctx.particles.spawn({
              mesh: crystalMesh,
              blend: 'additive',
              position: [hx + Math.cos(a) * 0.36 * scale, 0.22, hz + Math.sin(a) * 0.36 * scale],
              velocity: [Math.cos(a) * 1.2, 1.9 + (k % 3) * 0.45, Math.sin(a) * 1.2],
              gravity: 3.4,
              spin: 9,
              scale: [0.11, 0.15, 0.11],
              endScale: 0.1,
              color: pulse.color,
              unlit: 1,
              life: 0.62
            })
          }
        }
        pulse.t += dt
        const u = Math.min(1, pulse.t / pulse.dur)
        const expand = (0.55 + u * 0.78) * scale
        const alpha = (1 - u) * 0.9
        ctx.pool.add(
          flatRing,
          [hx, 0.09 + u * 0.65 * scale, hz],
          [expand, 1, expand],
          state.time * 3.0,
          [pulse.color[0], pulse.color[1], pulse.color[2], alpha],
          1,
          'additive'
        )
        if (pulse.t >= pulse.dur) ctx.campEquipPulse.delete(hero.uid)
      }
      if (hero.stars >= 2) {
        ctx.pool.add(crownMesh, [hx, (1.72 + Math.sin(state.time * 3 + i) * 0.05) * scale, hz], [0.28, 0.22, 0.28], state.time, C_STAR2_GOLD, 0.8)
      }
      if (hero.stars >= 3) {
        ctx.pool.add(flatRing, [hx, 0.08, hz], [0.80 * scale, 1, 0.80 * scale], -state.time * 1.3, C_STAR3_HALO, 0.95, 'additive')
      }
    }

    ctx.particles.emit(ctx.pool)

    const batches: InstanceBatch[] = [...ctx.campBatches]
    if (ctx.shadows.batch.count > 0) batches.push(ctx.shadows.batch)
    for (const b of ctx.pool.batches) if (b.count > 0) batches.push(b)
    return ctx.renderer.render(ctx.lastMatrix, batches, C_CAMP_SKY)
  }

  export function ensureWorldMapDiorama(ctx: SceneSharedState): InstanceBatch[] {
    if (!ctx.worldMapStaticBatches) {
      ctx.worldMapStaticBatches = buildWorldMapDioramaBatches()
    }
    return ctx.worldMapStaticBatches
  }

  export function applyWorldMapLightingOnce(ctx: SceneSharedState) {
    if (ctx.appliedLightingKey === 'world') return
    ctx.appliedLightingKey = 'world'
    ctx.renderer.setBackdrop?.(ctx.worldMapShaders.backdrop)
    ctx.renderer.setPostProcess?.(ctx.worldMapShaders.post)
    ctx.renderer.setLighting({
      direction: [-0.46, 0.82, 0.34],
      ambient: 0.50,
      color: [1.0, 0.95, 0.84],
      skyColor: [0.58, 0.76, 0.96],
      groundColor: [0.36, 0.32, 0.28],
      rimColor: [1.0, 0.86, 0.58],
      rimStrength: 0.26,
      fogColor: [0.08, 0.14, 0.22],
      fogNear: 52,
      fogFar: 185,
      points: [
        // Emberwaste volcanic caldera glow
        { position: [3.8, 2.1, 1.8], color: [1.0, 0.45, 0.16], radius: 7.5, intensity: 1.1 },
        // Aether Isles celestial shimmer
        { position: [10.6, 3.6, -4.4], color: [0.46, 0.90, 1.0], radius: 8.0, intensity: 1.05 },
        // Eclipse Throne violet beacon
        { position: [5.6, 2.4, -1.8], color: [0.85, 0.38, 1.0], radius: 6.5, intensity: 0.95 }
      ],
      shadows: {
        enabled: true,
        center: [0, 0.4, 0],
        extent: 17.5,
        strength: 0.34,
        color: [0.12, 0.18, 0.32]
      }
    })
    ctx.shadows.setLighting([-0.46, 0.82, 0.34])
  }

  export function renderWorldMap3D(ctx: SceneSharedState, 
    _state: GameState,
    dioramaCam: WorldMap3DCamera,
    opts: WorldMap3DRenderOpts
  ): Readonly<RenderStats> {
    const staticBatches = ensureWorldMapDiorama(ctx)
    applyWorldMapLightingOnce(ctx)
    ctx.pool.clear()
    ctx.shadows.clear()

    const t = opts.time
    const landmarks = buildDioramaLandmarks()
    ctx.lastMatrix = computeWorldMapProjectionMatrix(dioramaCam, opts.width, opts.height)

    // 1. Animated 3D banner pins at ALL 33 chapters (flagpole + wind-waving pennant + 3* crown + pulsing beacons)
    for (let i = 0; i < CHAPTERS.length; i++) {
      const ch = CHAPTERS[i]
      const lm = landmarks.stages[i]
      if (!lm) continue
      if (opts.visibleStageIds && !opts.visibleStageIds.has(ch.id)) continue
      const [sx, sy, sz] = lm.position
      const unlocked = opts.unlockedIds.has(ch.id)
      const cleared = opts.clearedIds.has(ch.id)
      const isSelected = opts.selectedStageId === ch.id && !opts.selectedEventId
      const isRecommended = opts.recommendedStageId === ch.id
      const is3Star = Boolean(opts.mastered3StarIds?.has(ch.id))

      const pinCol = isSelected
        ? C_WM_PIN_SELECTED
        : ch.comingSoon
          ? C_WM_PIN_SOON
          : !unlocked
            ? C_WM_PIN_LOCKED
            : ch.kind === 'boss'
              ? C_WM_PIN_BOSS
              : cleared
                ? C_WM_PIN_CLEARED
                : C_WM_PIN_FRONTIER
      const unlit = isSelected ? 0.94 : unlocked ? 0.78 : 0.32

      // Planted banner pole offset slightly right of the miniature landmark
      const px = sx + 0.34
      const pz = sz + 0.16
      const poleH = isSelected ? 1.18 : lm.isBoss ? 1.06 : 0.88
      const wave = Math.sin(t * 3.8 + i * 0.85) * 0.30
      ctx.pool.add(smoothCyl, [px, sy + poleH * 0.5, pz], [0.045, poleH, 0.045], 0, C_WM_STAFF, 0.25)
      ctx.pool.add(
        crispBevel,
        [px + 0.19, sy + poleH - 0.14, pz + Math.sin(wave) * 0.05],
        [0.36, 0.21, 0.045],
        wave,
        pinCol,
        unlit
      )

      // Gold star crown halo floating above 3-star mastered stages
      if (is3Star) {
        ctx.pool.add(
          crownMesh,
          [sx, sy + 1.24 + Math.sin(t * 2.8 + i) * 0.08, sz],
          [0.34, 0.26, 0.34],
          t * 1.4 + i,
          C_WM_PIN_SELECTED,
          0.95
        )
      }

      // Pulsing additive beacon ring on selected & next-recommended frontier stage
      if (isSelected || isRecommended) {
        const pulse = 1 + Math.sin(t * 4.6 + i) * 0.14
        const ringR = (isSelected ? 0.96 : 0.78) * pulse
        ctx.pool.add(
          flatRing,
          [sx, sy + 0.07, sz],
          [ringR, 1, ringR],
          t * (isSelected ? 1.2 : -0.9),
          isSelected ? C_ACTIVE_RING : C_STAR3_HALO,
          0.96,
          'additive'
        )
      }

      // Spinning windmill blades on Galewind Windmill!
      if (ch.id === 'galewind_windmill') {
        const spin = t * 2.4
        ctx.pool.add(
          crispBevel,
          [sx, sy + 0.56, sz + 0.20],
          [0.64, 0.07, 0.04],
          quaternionFromEuler(0, 0, spin),
          C_WM_STAFF,
          0.35
        )
        ctx.pool.add(
          crispBevel,
          [sx, sy + 0.56, sz + 0.20],
          [0.07, 0.64, 0.04],
          quaternionFromEuler(0, 0, spin),
          C_WM_STAFF,
          0.35
        )
      }
    }

    // 2. Animated floating Aether Isle crystals gently bobbing above the eastern archipelago
    const aetherCrystals: readonly (readonly [number, number])[] = [
      [0.81, 0.28], [0.86, 0.18], [0.91, 0.24], [0.94, 0.32], [0.84, 0.33]
    ]
    for (let i = 0; i < aetherCrystals.length; i++) {
      const [ax, ay, az] = worldMapNormToDiorama(aetherCrystals[i][0], aetherCrystals[i][1])
      const bob = Math.sin(t * 2.2 + i * 1.3) * 0.18
      ctx.pool.add(
        crystalMesh,
        [ax, ay + 1.05 + bob, az],
        [0.20, 0.44, 0.20],
        t * 1.1 + i,
        C_WM_AETHER_CRYSTAL,
        0.96
      )
    }

    // 3. Pulsing volcanic magma glow highlights in Emberwaste & Shattered Expanse
    const magmaSpots: readonly (readonly [number, number])[] = [
      [0.60, 0.63], [0.71, 0.57], [0.65, 0.62], [0.85, 0.78]
    ]
    for (let i = 0; i < magmaSpots.length; i++) {
      const [mx, my, mz] = worldMapNormToDiorama(magmaSpots[i][0], magmaSpots[i][1])
      const pulse = 0.24 + Math.sin(t * 4.2 + i * 1.7) * 0.07
      ctx.pool.add(crystalMesh, [mx, my + 0.22, mz], [pulse, pulse * 1.25, pulse], t * 0.8 + i, C_WM_MAGMA_GLOW, 0.98)
    }

    // 4. Shimmering river & ocean water glint highlights
    const glintSpots: readonly (readonly [number, number, boolean])[] = [
      [0.27, 0.37, true], [0.25, 0.50, true], [0.23, 0.68, true],
      [0.08, 0.72, false], [0.78, 0.52, false], [0.52, 0.88, false]
    ]
    for (let i = 0; i < glintSpots.length; i++) {
      const [gx, gy, isRiver] = glintSpots[i]
      const [wx, wy, wz] = worldMapNormToDiorama(gx, gy)
      const drift = Math.sin(t * 1.8 + i * 2.1) * 0.26
      const sz = 0.30 + Math.sin(t * 3.1 + i) * 0.08
      ctx.pool.add(
        tileQuad,
        [wx + drift, (isRiver ? Math.max(0.18, wy + 0.11) : 0.12), wz],
        [sz * 1.3, 1, sz * 0.42],
        0.2,
        C_WM_WATER_GLINT,
        0.95,
        'additive'
      )
    }

    // 5. Animated 3D dynamic World Map Event markers along cleared roads
    const events = opts.events ?? []
    for (let i = 0; i < events.length; i++) {
      const ev = events[i]
      const [ex, ey, ez] = worldMapNormToDiorama(ev.mapX, ev.mapY)
      const baseY = Math.max(0.24, ey)
      const isEvSel = opts.selectedEventId === ev.id
      const bob = Math.sin(t * 3.6 + i * 1.4) * 0.10
      const pulse = (isEvSel ? 0.86 : 0.66) + Math.sin(t * 4.8 + i) * 0.10

      if (ev.kind === 'wandering_merchant') {
        // Golden caravan wagon & canopy
        ctx.pool.add(softBevel, [ex, baseY + 0.22 + bob * 0.3, ez], [0.52, 0.24, 0.34], t * 0.4, C_WOOD_TIMBER, 0.30)
        ctx.pool.add(gableRoof, [ex, baseY + 0.44 + bob * 0.3, ez], [0.56, 0.22, 0.38], t * 0.4, C_WM_EVENT_MERCHANT, 0.88)
        ctx.pool.add(flatRing, [ex, baseY + 0.08, ez], [pulse, 1, pulse], t * 1.2, C_ACTIVE_RING, 0.94, 'additive')
      } else if (ev.kind === 'goblin_ambush') {
        // Crimson ambush crossed blades beacon
        ctx.pool.add(tileCrossedSwordsMesh, [ex, baseY + 0.12, ez], [0.95, 1, 0.95], t * 0.6, C_WM_EVENT_AMBUSH, 0.96, 'alpha')
        ctx.pool.add(crystalMesh, [ex, baseY + 0.56 + bob, ez], [0.22, 0.48, 0.22], -t * 2.2, C_WM_EVENT_AMBUSH, 0.96)
        ctx.pool.add(flatRing, [ex, baseY + 0.09, ez], [pulse, 1, pulse], -t * 1.6, C_OBJ_ASSASSINATE, 0.96, 'additive')
      } else {
        // Violet timed gauntlet hourglass crystal pillar
        ctx.pool.add(crystalMesh, [ex, baseY + 0.42 + bob, ez], [0.24, 0.44, 0.24], t * 2.4, C_WM_EVENT_GAUNTLET, 0.96)
        ctx.pool.add(crystalMesh, [ex, baseY + 0.80 + bob, ez], [0.20, 0.36, 0.20], -t * 2.4, C_WM_PIN_SELECTED, 0.96)
        ctx.pool.add(flatRing, [ex, baseY + 0.09, ez], [pulse, 1, pulse], t * 1.8, C_ALTAR_RING, 0.96, 'additive')
      }
    }

    const batches: InstanceBatch[] = [...staticBatches]
    for (const b of ctx.pool.batches) if (b.count > 0) batches.push(b)
    return ctx.renderer.render(ctx.lastMatrix, batches, C_WM_OCEAN_SKY)
  }
