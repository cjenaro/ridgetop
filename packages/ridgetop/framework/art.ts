import { createAnimator, createMeshPool, createRig, renderRig, sampleClip } from './animation.ts'
import type { AnimationClip, Keyframe, Rig, RigJoint, RigPart } from './animation.ts'
import { instances } from './instances.ts'
import { createTurntableCameras, quaternionFromEuler, uncoloredMesh } from './geometry.ts'
import { applySpriteOutline, bakeSpriteDirections, bakeSpritePixels, renderMeshPixels, spriteDirections } from './low-poly.ts'
import { color } from './renderer.ts'
import { canvasFromRgbaPixels } from './sprite-sheet.ts'
import type { SpriteAtlasSource, SpriteClip, SpriteSheetImage } from './sprites.ts'
import {
  artPalette, artPoseBounds, artShapes, checkArtModel, checkArtPalette, checkFrameSize,
  compileArtJoints, createOrthoFrameAccumulator, modelFromArtRecipe, recipeFromArtModel, SPRITE_ELEVATION
} from './art-recipe.ts'
import type { ArtModel, ArtPart, ArtRecipe, ArtTone } from './art-recipe.ts'
import { captureSourceSite, isTestingActive, nextTestingGroupId, registerArtKitRuntime } from './testing-runtime.ts'
import type { BlendMode, Color, InstanceBatch, LightingOptions, Matrix, Mesh, Vec3 } from './types.ts'
export { artPalette, artShapes, modelFromArtRecipe, recipeFromArtModel } from './art-recipe.ts'
export type { ArtBounds, ArtModel, ArtPart, ArtRecipe, ArtRecipeClip, ArtRecipeClipFrame, ArtRecipeJoint, ArtRecipeJointPose, ArtRecipePart, ArtShape, ArtTone, ArtTubeSpec } from './art-recipe.ts'

function resolvePartColor(base: Color, part: Pick<ArtPart, 'alpha' | 'shade'>): Color {
  const shade = part.shade ?? 0
  const alpha = part.alpha ?? 1
  if (!shade && alpha === 1) return base
  const clamp = (n: number) => n < 0 ? 0 : n > 1 ? 1 : n
  const r = shade >= 0 ? base[0] + (1 - base[0]) * shade : base[0] * (1 + shade)
  const g = shade >= 0 ? base[1] + (1 - base[1]) * shade : base[1] * (1 + shade)
  const b = shade >= 0 ? base[2] + (1 - base[2]) * shade : base[2] * (1 + shade)
  return [clamp(r), clamp(g), clamp(b), alpha]
}

function resolvePartBlend(part: Pick<ArtPart, 'alpha' | 'blend'>): BlendMode {
  if (part.blend) return part.blend
  return (part.alpha !== undefined && part.alpha < 1) ? 'alpha' : 'opaque'
}

export type SpriteDirection = typeof spriteDirections[number]

export interface ArtRig {
  readonly rig: Rig
  readonly clips: Readonly<Record<string, AnimationClip>>
  createAnimator(initial?: string): ReturnType<typeof createAnimator<string>>
}

export interface AnimatedSpriteOptions {
  /** Single clip name to bake. Mutually exclusive with `clips`. */
  clip?: string
  /** Ordered list of clip names to bake into one sheet. Defaults to all clips on the model. */
  clips?: readonly string[]
  /** Frames to sample per clip (single count or per-clip map). */
  frames?: number | Readonly<Record<string, number>>
  /** Playback frame rate used to compute `frameMs` (and default frame count when `frames` is omitted). */
  fps?: number
  /** Square pixel size of each cell. Defaults to `model.frameSize ?? 64`. */
  frameSize?: number
  /** Directions to render (one row per direction). Defaults to all 8 `spriteDirections`. */
  directions?: readonly SpriteDirection[]
  /** Keep the lowest vertex grounded at y = 0 on every sampled frame. Defaults to `true`. */
  alignFeet?: boolean
  /** Optional palette overrides for tone resolution. */
  palette?: Partial<Record<ArtTone, string>>
  /** Optional camera framing overrides. */
  span?: number
  centerY?: number
  elevation?: number
  lighting?: LightingOptions
  /** Optional 1px pixel-art exterior outline (`'selout'` or 6-digit hex color) for Dead Cells-style 3D-to-pixel sprite sheets. */
  outline?: string
  /** Manifest `src` filename. */
  src?: string
}

export interface BakedSpriteManifest extends SpriteAtlasSource {
  clips: Record<string, SpriteClip>
}

export interface BakedSpriteSheet extends SpriteSheetImage {
  manifest: BakedSpriteManifest
}

export interface BakedSpritePixels {
  width: number
  height: number
  pixels: Uint8ClampedArray<ArrayBuffer>
  manifest: BakedSpriteManifest
}

const { box, prism, cylinder: trunk, cone: canopy, octahedron, dome, ring, taper, wedge, teardrop } = artShapes
type PartOpts = Pick<ArtPart, 'pitch' | 'yaw' | 'roll' | 'unlit' | 'alpha' | 'blend' | 'shade'>
function part(name: string, mesh: Mesh, position: Vec3, scale: Vec3, tone: ArtTone, opts: PartOpts = {}): ArtPart {
  return { name, mesh, position, scale, tone, yaw: opts.yaw ?? 0, unlit: opts.unlit ?? 0, ...opts }
}

export const artModels = {
  ranger: { span: 2.05, centerY: .78, parts: [
    part('left-boot', prism, [-.16, .12, .05], [.23, .24, .37], 'ink', { shade: -.06 }),
    part('right-boot', prism, [.16, .12, .05], [.23, .24, .37], 'ink', { shade: -.06 }),
    part('left-boot-cuff', prism, [-.16, .24, .03], [.25, .07, .31], 'wood', { shade: -.14 }),
    part('right-boot-cuff', prism, [.16, .24, .03], [.25, .07, .31], 'wood', { shade: -.14 }),
    part('jacket', prism, [0, .50, 0], [.56, .54, .40], 'accent'),
    part('chest-trim', box, [0, .56, .195], [.14, .34, .04], 'accent', { shade: .14 }),
    part('belt', box, [0, .35, .01], [.58, .085, .42], 'ink', { shade: -.04 }),
    part('belt-buckle', box, [0, .35, .225], [.13, .10, .04], 'light', { shade: .04 }),
    part('belt-pouch', prism, [.29, .34, .06], [.11, .14, .16], 'wood', { shade: -.16 }),
    part('backpack', prism, [0, .54, -.26], [.40, .42, .22], 'wood', { shade: -.04 }),
    part('pack-lid', prism, [0, .72, -.25], [.43, .10, .25], 'wood', { shade: -.18 }),
    part('pack-clasp', box, [0, .63, -.37], [.10, .09, .04], 'light'),
    part('pack-bedroll', trunk, [0, .79, -.26], [.11, .42, .11], 'ground', { roll: Math.PI / 2, shade: .06 }),
    part('left-pauldron', prism, [-.33, .67, .02], [.20, .13, .25], 'accent', { yaw: -.12, roll: .18, shade: .14 }),
    part('right-pauldron', prism, [.33, .67, .02], [.20, .13, .25], 'accent', { yaw: .12, roll: -.18, shade: .14 }),
    part('left-sleeve', prism, [-.36, .49, .03], [.15, .30, .18], 'wood', { yaw: -.10, roll: .14 }),
    part('right-sleeve', prism, [.36, .49, .03], [.15, .30, .18], 'wood', { yaw: .10, roll: -.14 }),
    part('left-glove', prism, [-.39, .32, .04], [.15, .13, .17], 'ink', { shade: -.08 }),
    part('right-glove', prism, [.39, .32, .04], [.15, .13, .17], 'ink', { shade: -.08 }),
    part('collar', prism, [0, .79, .02], [.62, .11, .50], 'glow', { shade: .04 }),
    part('helmet', prism, [0, 1.03, 0], [.66, .44, .54], 'accent'),
    part('helmet-crown', dome, [0, 1.24, -.01], [.58, .15, .48], 'accent', { shade: .12 }),
    part('helmet-brim', wedge, [0, 1.15, .26], [.60, .09, .18], 'accent', { shade: -.14 }),
    part('visor', prism, [0, 1.00, .23], [.50, .21, .15], 'ink', { shade: -.12 }),
    part('visor-light', box, [.08, 1.04, .308], [.18, .045, .02], 'glow', { unlit: .92 }),
    part('visor-pip', box, [-.11, 1.04, .308], [.06, .045, .02], 'light', { unlit: .85 }),
    part('ear-pod', prism, [.34, 1.02, .01], [.09, .16, .16], 'stone', { shade: -.08 }),
    part('antenna-base', prism, [-.20, 1.27, -.03], [.11, .09, .11], 'ink'),
    part('antenna', taper, [-.20, 1.43, -.03], [.065, .26, .065], 'stone', { shade: .12 }),
    part('antenna-tip', octahedron, [-.20, 1.57, -.03], [.065, .075, .065], 'glow', { unlit: .95 })
  ] },
  tile: { span: 1.56, centerY: -.11, parts: [
    part('subsoil', prism, [0, -.24, 0], [.96, .18, .96], 'wood', { shade: -.18 }),
    part('earth', prism, [0, -.12, 0], [1, .18, 1], 'wood'),
    part('grass', box, [0, -.025, 0], [.98, .085, .98], 'ground', { shade: .06 }),
    part('turf-crown', prism, [0, .015, 0], [.88, .035, .88], 'ground', { shade: .14 })
  ] },
  pine: { span: 2.6, centerY: 1.05, parts: [
    part('roots', taper, [0, .11, 0], [.28, .22, .28], 'wood', { shade: -.20 }),
    part('trunk', trunk, [0, .38, 0], [.15, .64, .15], 'wood'),
    part('lower-branches', canopy, [0, .82, 0], [.62, .76, .62], 'leaf', { shade: -.14 }),
    part('middle-branches', canopy, [0, 1.18, 0], [.50, .72, .50], 'leaf', { yaw: .42 }),
    part('upper-branches', canopy, [0, 1.50, 0], [.38, .64, .38], 'leaf', { yaw: .84, shade: .14 }),
    part('crown', canopy, [0, 1.78, 0], [.26, .54, .26], 'ground', { yaw: .22, shade: .12 })
  ] },
  rock: { span: 1.70, centerY: .30, parts: [
    part('base-slab', prism, [-.04, .10, .04], [.98, .20, .80], 'stone', { yaw: .22, shade: -.22 }),
    part('boulder', prism, [-.10, .34, 0], [.86, .58, .68], 'stone', { yaw: .38, shade: .04 }),
    part('side-crag', prism, [-.38, .22, -.14], [.44, .36, .42], 'stone', { yaw: -.48, shade: -.14 }),
    part('pebble', prism, [.33, .16, .20], [.44, .28, .40], 'ink', { yaw: -.36, shade: .10 }),
    part('moss', prism, [-.12, .63, 0], [.50, .06, .40], 'ground', { yaw: .38, shade: .08 }),
    part('moss-tuft', prism, [-.38, .41, -.14], [.30, .06, .28], 'leaf', { yaw: -.48, shade: .14 })
  ] },
  crate: { span: 1.58, centerY: .41, parts: [
    part('case', prism, [0, .40, 0], [.78, .76, .76], 'wood'),
    part('top-lid', prism, [0, .77, 0], [.82, .08, .80], 'wood', { shade: .12 }),
    part('bottom-rim', box, [0, .08, 0], [.81, .09, .80], 'ink', { shade: -.06 }),
    part('top-rim', box, [0, .71, 0], [.81, .08, .80], 'ink', { shade: -.06 }),
    part('left-band', box, [-.25, .40, 0], [.09, .74, .79], 'ink'),
    part('right-band', box, [.25, .40, 0], [.09, .74, .79], 'ink'),
    part('latch', box, [0, .44, .385], [.28, .18, .045], 'accent', { shade: .04 }),
    part('latch-pin', box, [0, .44, .412], [.08, .08, .03], 'light')
  ] },
  crystal: { span: 1.45, centerY: .52, parts: [
    part('socket', prism, [0, .08, 0], [.54, .16, .52], 'ink', { yaw: .28, shade: -.08 }),
    part('base', prism, [0, .19, 0], [.42, .14, .40], 'stone', { yaw: .30, shade: .06 }),
    part('main-crystal', octahedron, [0, .58, 0], [.30, .46, .26], 'glow', { yaw: .38, unlit: .40 }),
    part('shard', octahedron, [-.22, .42, .07], [.13, .24, .12], 'light', { yaw: .18, roll: .22, unlit: .55 }),
    part('right-shard', octahedron, [.21, .39, -.06], [.12, .22, .11], 'glow', { yaw: -.32, roll: -.26, shade: .14, unlit: .50 })
  ] },
  lantern: { span: 2.35, centerY: .94, parts: [
    part('plinth', prism, [0, .08, 0], [.92, .16, .90], 'stone', { shade: -.16 }),
    part('foot', prism, [0, .21, 0], [.72, .14, .70], 'stone', { shade: .04 }),
    part('post-collar', prism, [0, .30, 0], [.30, .09, .30], 'ink'),
    part('post', trunk, [0, .56, 0], [.14, .52, .14], 'wood', { shade: -.06 }),
    part('lamp-base', prism, [0, .85, 0], [.60, .13, .60], 'ink', { shade: -.06 }),
    part('lamp-rim', prism, [0, .93, 0], [.50, .05, .50], 'accent', { shade: .08 }),
    part('ember-core', teardrop, [0, 1.13, 0], [.20, .28, .20], 'light', { unlit: .98 }),
    part('light', prism, [0, 1.15, 0], [.39, .42, .39], 'glow', { alpha: .30, blend: 'alpha', unlit: .35 }),
    part('fl-frame', box, [-.21, 1.15, .21], [.052, .44, .052], 'ink', { shade: .06 }),
    part('fr-frame', box, [.21, 1.15, .21], [.052, .44, .052], 'ink', { shade: .06 }),
    part('bl-frame', box, [-.21, 1.15, -.21], [.052, .44, .052], 'ink', { shade: .06 }),
    part('br-frame', box, [.21, 1.15, -.21], [.052, .44, .052], 'ink', { shade: .06 }),
    part('eaves-collar', prism, [0, 1.37, 0], [.66, .09, .66], 'ink', { shade: -.06 }),
    part('roof', canopy, [0, 1.61, 0], [.48, .38, .48], 'accent'),
    part('roof-cap', taper, [0, 1.78, 0], [.16, .12, .16], 'accent', { shade: -.18 }),
    part('finial', ring, [0, 1.87, 0], [.14, .055, .14], 'ink', { pitch: Math.PI / 2, shade: .08 })
  ] },
  spark: { span: 1.25, centerY: .50, parts: [
    part('core', octahedron, [0, .50, 0], [.16, .16, .16], 'light', { unlit: 1 }),
    part('vertical-ray', octahedron, [0, .50, 0], [.13, .38, .12], 'light', { unlit: 1 }),
    part('cross-ray', octahedron, [0, .50, 0], [.34, .10, .12], 'glow', { unlit: 1 }),
    part('glint', octahedron, [.28, .76, 0], [.06, .11, .05], 'light', { unlit: 1 }),
    part('sub-glint', octahedron, [-.24, .30, .06], [.05, .08, .05], 'glow', { unlit: .95 })
  ] }
} satisfies Record<string, ArtModel>

/** Make an independent, editable source file for a built-in model. */
export function createArtRecipe(name: keyof typeof artModels): ArtRecipe {
  if (!Object.hasOwn(artModels, name)) throw new Error('Unknown built-in art model: ' + name)
  const recipe = recipeFromArtModel(name, artModels[name])
  if (!recipe) throw new Error('Unknown art shape in built-in model: ' + name)
  return recipe
}

/** Convert an ArtModel (rigged or static) and palette into a runtime animation Rig + AnimationClips. */
export function rigFromArtModel(model: ArtModel, palette: Partial<Record<ArtTone, string>> = {}): ArtRig {
  checkArtPalette(palette)
  const basePalette = { ...artPalette, ...palette }
  checkArtModel(model, 'model', basePalette)
  const resolved = { ...basePalette, ...model.palette }
  const toneColors = new Map(Object.entries(resolved).map(([role, hex]) => [role, color(hex)]))

  const srcJoints = model.joints ?? []
  const { parentIndex, restPos, indexById } = compileArtJoints(srcJoints)
  const partsByJoint: RigPart[][] = srcJoints.map(() => [])
  const unboundParts: RigPart[] = []

  for (const p of model.parts) {
    const jIdx = p.joint !== undefined ? indexById.get(p.joint) : undefined
    const rp = jIdx !== undefined ? restPos[jIdx] : [0, 0, 0]
    const partColor = toneColors.get(p.tone)
    if (!partColor) throw new RangeError('Unknown palette tone: ' + p.tone)
    const blend = resolvePartBlend(p)
    const rigPart: RigPart = {
      ...(p.name !== undefined ? { name: p.name } : {}),
      mesh: p.mesh,
      position: [p.position[0] - rp[0], p.position[1] - rp[1], p.position[2] - rp[2]],
      scale: [p.scale[0], p.scale[1], p.scale[2]],
      ...(p.pitch || p.yaw || p.roll ? { rotation: [p.pitch ?? 0, p.yaw ?? 0, p.roll ?? 0] as const } : {}),
      color: resolvePartColor(partColor, p),
      ...(p.unlit ? { unlit: p.unlit } : {}),
      ...(blend !== 'opaque' ? { blend } : {})
    }
    if (jIdx !== undefined) partsByJoint[jIdx].push(rigPart)
    else unboundParts.push(rigPart)
  }

  const rigJoints: RigJoint[] = srcJoints.map((j, idx) => {
    const pIdx = parentIndex[idx]
    const rp = restPos[idx]
    const prp = pIdx >= 0 ? restPos[pIdx] : [0, 0, 0]
    return {
      id: j.id,
      ...(j.parent !== undefined ? { parent: j.parent } : {}),
      pivot: [rp[0] - prp[0], rp[1] - prp[1], rp[2] - prp[2]],
      ...(partsByJoint[idx].length ? { parts: partsByJoint[idx] } : {})
    }
  })

  if (unboundParts.length || !rigJoints.length) {
    let staticId = 'root'
    if (indexById.has(staticId)) {
      staticId = '__static__'
      let suffix = 1
      while (indexById.has(staticId)) staticId = `__static_${suffix++}__`
    }
    rigJoints.unshift({ id: staticId, pivot: [0, 0, 0], parts: unboundParts })
  }

  const rig = createRig(rigJoints)
  const clips: Record<string, AnimationClip> = {}
  for (const [clipName, recipeClip] of Object.entries(model.clips ?? {})) {
    const tracks: Record<string, Keyframe[]> = Object.create(null)
    for (const frame of recipeClip.frames) {
      for (const [jointId, pose] of Object.entries(frame.poses)) {
        const list = Object.hasOwn(tracks, jointId) ? tracks[jointId] : (tracks[jointId] = [])
        list.push({
          t: frame.time,
          ...(pose.position ? { position: [pose.position[0], pose.position[1], pose.position[2]] as const } : {}),
          ...(pose.rotation ? { rotation: [pose.rotation[0], pose.rotation[1], pose.rotation[2]] as const } : {}),
          ...(pose.scale ? { scale: [pose.scale[0], pose.scale[1], pose.scale[2]] as const } : {}),
          ...(recipeClip.easing ? { ease: recipeClip.easing } : {})
        })
      }
    }
    clips[clipName] = {
      duration: recipeClip.duration,
      ...(recipeClip.loop !== undefined ? { loop: recipeClip.loop } : {}),
      tracks
    }
  }

  const clipNames = Object.keys(clips)
  const restClips: Record<string, AnimationClip> = { rest: { duration: 1, loop: true, tracks: {} } }
  return {
    rig,
    clips,
    createAnimator(initial?: string) {
      if (initial !== undefined) {
        if (!Object.hasOwn(clips, initial)) throw new RangeError('Unknown animation clip: ' + initial)
        return createAnimator(clips, initial)
      }
      if (!clipNames.length) return createAnimator(restClips, 'rest')
      const start = Object.hasOwn(clips, 'idle') ? 'idle' : clipNames[0]
      return createAnimator(clips, start)
    }
  }
}

/** Parse a `.art.json` recipe and convert it directly into a runtime Rig + AnimationClips. */
export function rigFromArtRecipe(recipe: unknown, palette?: Partial<Record<ArtTone, string>>): ArtRig {
  return rigFromArtModel(modelFromArtRecipe(recipe), palette)
}

function isArtRecipe(source: ArtModel | ArtRecipe): source is ArtRecipe {
  return source !== null && typeof source === 'object' && 'format' in source && source.format === 'ridgetop-art'
}

function resolveArtModel(source: ArtModel | ArtRecipe): ArtModel {
  if (isArtRecipe(source)) {
    return modelFromArtRecipe(source)
  }
  return source
}

const directionIndex = new Map<string, number>(spriteDirections.map((d, i) => [d, i]))

/**
 * Sample a rigged model's animation clip(s) across frames and directions into a single RGBA sprite sheet
 * without needing a DOM canvas. Rows correspond to directions and columns correspond to sequential clip frames.
 */
export function bakeAnimatedSpritePixels(source: ArtModel | ArtRecipe, options: AnimatedSpriteOptions = {}): BakedSpritePixels {
  const model = resolveArtModel(source)
  if (options.clip !== undefined && options.clips !== undefined) {
    throw new RangeError('Specify either clip or clips, not both')
  }
  const frameSize = options.frameSize ?? model.frameSize ?? 64
  checkFrameSize(frameSize)
  const elevation = options.elevation ?? SPRITE_ELEVATION
  if (!Number.isFinite(elevation) || Math.abs(elevation) >= Math.PI / 2) {
    throw new RangeError('Invalid sprite camera elevation')
  }
  if (options.fps !== undefined && !(typeof options.fps === 'number' && Number.isFinite(options.fps) && options.fps > 0)) {
    throw new RangeError('Animated sprite fps must be a positive finite number')
  }
  if (options.span !== undefined && !(typeof options.span === 'number' && Number.isFinite(options.span) && options.span > 0)) {
    throw new RangeError('Invalid sprite camera span')
  }
  if (options.centerY !== undefined && !(typeof options.centerY === 'number' && Number.isFinite(options.centerY))) {
    throw new RangeError('Invalid sprite camera centerY')
  }

  const directions = options.directions ?? spriteDirections
  if (!Array.isArray(directions) || !directions.length) {
    throw new RangeError('Expected at least one sprite direction')
  }
  const seenDirs = new Set<string>()
  const dirAngles: number[] = []
  for (const dir of directions) {
    const idx = directionIndex.get(dir)
    if (idx === undefined || seenDirs.has(dir)) throw new RangeError('Invalid or duplicate sprite direction: ' + String(dir))
    seenDirs.add(dir)
    dirAngles.push(idx * 2 * Math.PI / spriteDirections.length)
  }

  const { rig, clips: animClips } = rigFromArtModel(model, options.palette)
  let targetNames: string[]
  if (options.clip !== undefined) {
    if (!Object.hasOwn(animClips, options.clip)) throw new RangeError('Unknown animation clip: ' + options.clip)
    targetNames = [options.clip]
  } else if (options.clips !== undefined) {
    if (!Array.isArray(options.clips) || !options.clips.length) throw new RangeError('Expected at least one animation clip')
    const seenClips = new Set<string>()
    targetNames = []
    for (const cName of options.clips) {
      if (!Object.hasOwn(animClips, cName) || seenClips.has(cName)) {
        throw new RangeError('Unknown or duplicate animation clip: ' + String(cName))
      }
      seenClips.add(cName)
      targetNames.push(cName)
    }
  } else {
    const existing = Object.keys(animClips)
    targetNames = existing.length ? existing : ['rest']
  }

  const alignFeet = options.alignFeet ?? true
  const centerY = options.centerY ?? model.centerY
  const framer = options.span === undefined
    ? createOrthoFrameAccumulator({ elevation, angles: dirAngles, centerY })
    : undefined

  type SampledFrame = { poses: ReturnType<typeof sampleClip>; liftY: number }
  const plan: { name: string; startColumn: number; frameCount: number; frameMs: number; samples: SampledFrame[] }[] = []
  let totalColumns = 0

  for (const clipName of targetNames) {
    const hasClip = Object.hasOwn(animClips, clipName)
    const animClip: AnimationClip = hasClip ? animClips[clipName] : { duration: 1, loop: true, tracks: {} }
    let frameCount: number
    if (typeof options.frames === 'number') {
      frameCount = options.frames
    } else if (options.frames && typeof options.frames === 'object' && Object.hasOwn(options.frames, clipName)) {
      frameCount = options.frames[clipName]
    } else if (options.fps !== undefined) {
      frameCount = Math.max(1, Math.round(animClip.duration * options.fps))
    } else {
      frameCount = hasClip ? 4 : 1
    }
    if (!Number.isInteger(frameCount) || frameCount < 1 || frameCount > 256) {
      throw new RangeError('Animated sprite frame count must be an integer in 1–256 for ' + clipName)
    }
    const frameMs = options.fps !== undefined
      ? Math.max(1, Math.round(1000 / options.fps))
      : Math.max(1, Math.round((animClip.duration * 1000) / frameCount))

    const samples: SampledFrame[] = []
    for (let f = 0; f < frameCount; f++) {
      const t = animClip.loop === false
        ? (frameCount > 1 ? (f / (frameCount - 1)) * animClip.duration : 0)
        : (f / frameCount) * animClip.duration
      const poses = sampleClip(animClip, t)
      const b = artPoseBounds(model, poses)
      const liftY = alignFeet ? -b.min[1] : 0
      framer?.addBounds(b, liftY)
      samples.push({ poses, liftY })
    }
    plan.push({ name: clipName, startColumn: totalColumns, frameCount, frameMs, samples })
    totalColumns += frameCount
  }

  const span = options.span ?? Math.max(model.span, framer ? framer.spanAroundCenter(frameSize) : 0)
  const width = totalColumns * frameSize
  const height = directions.length * frameSize
  const pixels = new Uint8ClampedArray(width * height * 4)
  const allEightCanonical = directions.length === spriteDirections.length &&
    directions.every((d, i) => d === spriteDirections[i])

  let cameras: Matrix[] | null = null
  if (!allEightCanonical) {
    cameras = createTurntableCameras(span, [0, centerY, 0], dirAngles, elevation)
  }

  const pool = createMeshPool(Math.max(16, model.parts.length))
  const rowBytes = frameSize * 4
  const manifestClips: Record<string, SpriteClip> = {}

  for (const entry of plan) {
    for (let row = 0; row < directions.length; row++) {
      manifestClips[entry.name + '-' + directions[row]] = {
        column: entry.startColumn,
        row,
        frames: entry.frameCount,
        frameMs: entry.frameMs
      }
    }
    for (let f = 0; f < entry.samples.length; f++) {
      const col = entry.startColumn + f
      const { poses, liftY } = entry.samples[f]
      pool.clear()
      renderRig(rig, { position: [0, liftY, 0] }, poses, pool)
      if (cameras === null) {
        const strip = bakeSpritePixels(pool.batches, {
          span, center: [0, centerY, 0], frameSize, elevation, lighting: options.lighting, outline: options.outline
        })
        const stripWidth = strip.width
        for (let row = 0; row < directions.length; row++) {
          for (let y = 0; y < frameSize; y++) {
            const srcStart = (y * stripWidth + row * frameSize) * 4
            const dstStart = ((row * frameSize + y) * width + col * frameSize) * 4
            pixels.set(strip.pixels.subarray(srcStart, srcStart + rowBytes), dstStart)
          }
        }
      } else {
        for (let row = 0; row < directions.length; row++) {
          const tile = renderMeshPixels(cameras[row], pool.batches, frameSize, options.lighting)
          if (options.outline) applySpriteOutline(tile.pixels, tile.width, tile.height, frameSize, options.outline)
          for (let y = 0; y < frameSize; y++) {
            const srcStart = y * rowBytes
            const dstStart = ((row * frameSize + y) * width + col * frameSize) * 4
            pixels.set(tile.pixels.subarray(srcStart, srcStart + rowBytes), dstStart)
          }
        }
      }
    }
  }

  return {
    width,
    height,
    pixels,
    manifest: {
      src: options.src ?? 'animated-sprite.png',
      frameWidth: frameSize,
      frameHeight: frameSize,
      clips: manifestClips
    }
  }
}

/** Bake a rigged model's animation clip(s) across directions into a browser HTMLCanvasElement sprite sheet. */
export function bakeAnimatedSpriteDirections(source: ArtModel | ArtRecipe, options: AnimatedSpriteOptions = {}): BakedSpriteSheet {
  const { width, height, pixels, manifest } = bakeAnimatedSpritePixels(source, options)
  const image = canvasFromRgbaPixels(pixels, width, height, 'Could not create the animated sprite sheet')
  return { image, manifest }
}

/** A palette and named model recipes shared by mesh batches, rigs and cached, in-memory sprite sheets. */
export function createArtKit<Extra extends string = never>({
  palette = {}, models, frameSize = 64
}: { palette?: Partial<Record<ArtTone, string>>; models?: Record<Extra, ArtModel>; frameSize?: number } = {}) {
  type Name = keyof typeof artModels | Extra
  const catalog: Record<string, ArtModel> = { ...artModels, ...models }
  checkArtPalette(palette)
  checkFrameSize(frameSize)
  const rgb = { ...artPalette, ...palette }
  function colorsFor(values: typeof rgb) {
    return new Map(Object.entries(values).map(([role, hex]) => [role, color(hex)]))
  }
  const colors = colorsFor(rgb)
  const overrides = new Map<string, typeof colors>()
  for (const [name, recipe] of Object.entries(catalog)) {
    checkArtModel(recipe, name, rgb)
    if (recipe.palette) overrides.set(name, colorsFor({ ...rgb, ...recipe.palette }))
  }
  const sprites = new Map<Name, ReturnType<typeof bakeSpriteDirections>>()
  const rigs = new Map<Name, ArtRig>()
  const kitSourceSite = isTestingActive() ? captureSourceSite() : undefined

  if (isTestingActive()) {
    registerArtKitRuntime({
      palette: { ...rgb },
      models: catalog,
      recipeFor: (name: string) => Object.hasOwn(catalog, name)
        ? recipeFromArtModel(name, catalog[name], { palette: rgb, frameSize })
        : undefined,
      sourceSite: kitSourceSite
    })
  }

  function model(name: Name): ArtModel {
    if (!Object.hasOwn(catalog, name)) throw new RangeError('Unknown art model: ' + name)
    return catalog[name]
  }

  function rig(name: Name): ArtRig {
    let cached = rigs.get(name)
    if (!cached) {
      cached = rigFromArtModel(model(name), rgb)
      rigs.set(name, cached)
    }
    return cached
  }

  function group() {
    const batches: InstanceBatch[] = []
    const readonlyBatches: readonly InstanceBatch[] = batches
    const byMesh: Record<BlendMode, Map<Mesh, InstanceBatch>> = {
      opaque: new Map(), alpha: new Map(), additive: new Map()
    }
    return {
      batches: readonlyBatches,
      clear() { for (const batch of batches) batch.clear() },
      add(name: Name, [x, y, z]: Vec3, { yaw = 0, scale = 1, partTint, id }:
        { yaw?: number; scale?: number; partTint?: (part: ArtPart, index: number) => Color; id?: string } = {}) {
        if (!(scale > 0 && [x, y, z, scale, yaw].every(Number.isFinite))) throw new RangeError('Invalid art transform')
        const cos = Math.cos(yaw), sin = Math.sin(yaw)
        const tones = overrides.get(name) ?? colors
        const testing = isTestingActive()
        const groupId = testing ? nextTestingGroupId(String(name)) : undefined
        const instanceId = id ?? groupId
        let index = 0
        for (const piece of model(name).parts) {
          const blend = partTint ? 'opaque' : resolvePartBlend(piece)
          const pieceMesh = partTint ? uncoloredMesh(piece.mesh) : piece.mesh
          const bucket = byMesh[blend]
          let batch = bucket.get(pieceMesh)
          if (!batch) {
            batch = instances(pieceMesh, {
              blend,
              ...(testing ? { meta: { kind: 'model', asset: String(name), sourceSite: kitSourceSite } } : {})
            })
            bucket.set(pieceMesh, batch)
            batches.push(batch)
          }
          const [px, py, pz] = piece.position
          const [sx, sy, sz] = piece.scale
          const facing = yaw + (piece.yaw ?? 0)
          const rotation = piece.pitch || piece.roll ? quaternionFromEuler(piece.pitch, facing, piece.roll) : facing
          const baseColor = tones.get(piece.tone)
          const tint = partTint?.(piece, index) ?? (baseColor ? resolvePartColor(baseColor, piece) : undefined)
          batch.add(
            [x + (px * cos + pz * sin) * scale, y + py * scale, z + (pz * cos - px * sin) * scale],
            [sx * scale, sy * scale, sz * scale],
            rotation,
            tint,
            piece.unlit,
            testing ? {
              kind: 'model',
              asset: String(name),
              part: piece.name ?? ('part-' + (index + 1)),
              instanceId,
              groupId,
              sourceFile: kitSourceSite
            } : undefined
          )
          index++
        }
      }
    }
  }

  function animatedSpritePixels(name: Name, options: AnimatedSpriteOptions = {}): BakedSpritePixels {
    const entry = model(name)
    return bakeAnimatedSpritePixels(entry, {
      frameSize: entry.frameSize ?? frameSize,
      palette: rgb,
      src: encodeURIComponent(name) + '-animated-sheet.png',
      ...options
    })
  }

  function animatedSprite(name: Name, options: AnimatedSpriteOptions = {}): BakedSpriteSheet {
    const entry = model(name)
    return bakeAnimatedSpriteDirections(entry, {
      frameSize: entry.frameSize ?? frameSize,
      palette: rgb,
      src: encodeURIComponent(name) + '-animated-sheet.png',
      ...options
    })
  }

  function sprite(name: Name, options?: AnimatedSpriteOptions): BakedSpriteSheet {
    if (options !== undefined) return animatedSprite(name, options)
    let sheet = sprites.get(name)
    if (!sheet) {
      const { span, centerY, frameSize: size = frameSize, timings } = model(name)
      const instance = group()
      instance.add(name, [0, 0, 0])
      sheet = bakeSpriteDirections(instance.batches, { span, center: [0, centerY, 0], frameSize: size,
        src: encodeURIComponent(name) + '-sheet.png' })
      for (const [clip, ms] of Object.entries(timings ?? {})) sheet.manifest.clips[clip].frameMs = ms
      sprites.set(name, sheet)
    }
    return sheet
  }

  return { model, group, rig, sprite, animatedSprite, animatedSpritePixels, palette: { ...rgb } }
}
