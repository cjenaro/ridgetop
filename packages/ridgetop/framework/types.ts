import type { ProceduralShader } from './shaders.ts'

export type Vec3 = readonly [number, number, number]

export type Quaternion = readonly [number, number, number, number]
export type Color = readonly [number, number, number, number]

export type Matrix = Float32Array<ArrayBuffer>

export type Backend = 'auto' | 'webgpu' | 'webgl2' | 'canvas'

export type RendererName = 'WebGPU' | 'WebGL 2' | 'Canvas 2D'

export type BlendMode = 'opaque' | 'alpha' | 'additive'

export type TextureFilter = 'linear' | 'nearest'

export type TextureWrap = 'repeat' | 'clamp'

export interface Texture {
  readonly width: number
  readonly height: number
  /** Row-major RGBA8 pixel data (`width * height * 4` bytes, top-to-bottom where row 0 is UV `v = 0`). */
  readonly data: Uint8Array<ArrayBuffer>
  readonly filter?: TextureFilter
  readonly wrap?: TextureWrap
  readonly id?: number
}

export interface PointLight {
  readonly position: Vec3
  readonly color: Vec3 | Color
  readonly radius: number
  readonly intensity?: number
}

export interface ShadowMapOptions {
  /** Enable GPU directional shadow mapping on WebGPU & WebGL 2 (gracefully falls back to contact shadows on Canvas 2D). */
  readonly enabled?: boolean
  /** World-space focus point for the shadow frustum. Default `[0, 0, 0]`. */
  readonly center?: Vec3
  /** Half-width of the orthographic shadow volume in world units. Default `24`. */
  readonly extent?: number
  /** Depth bias to prevent shadow acne. Default `0.0025`. */
  readonly bias?: number
  /** Shadow darkening strength (`0–1`). Default `0.48`. */
  readonly strength?: number
  /** Stylized RGB shadow tint blended into shadowed areas (cool blue-violet looks handcrafted vs flat black). */
  readonly color?: Vec3
  /** Shadow map width/height in texels (`128–4096`). Default `2048`. */
  readonly resolution?: number
  /** World-space normal-offset bias in shadow texels (`0–8`) to reduce grazing-slope acne without peter-panning. Default `1.5`. */
  readonly normalBias?: number
}

export interface LightingOptions {
  readonly direction?: Vec3
  readonly ambient?: number
  readonly color?: Vec3 | Color
  readonly fogColor?: Vec3 | Color
  readonly fogNear?: number
  readonly fogFar?: number
  readonly points?: readonly PointLight[]
  /** Upper-hemisphere ambient bounce color (enables sky/ground hemisphere lighting when set alongside or instead of flat ambient). */
  readonly skyColor?: Vec3 | Color
  /** Lower-hemisphere ground bounce color (warms/darkens downward-facing facets). */
  readonly groundColor?: Vec3 | Color
  /** Stylized silhouette rim light color. */
  readonly rimColor?: Vec3 | Color
  /** Rim light strength (`0–1`). Default `0` (disabled). */
  readonly rimStrength?: number
  /** Optional cel/toon diffuse banding steps (`>= 2` quantizes sun shading; `0` disables). */
  readonly toonSteps?: number
  /** Stylized Blinn-Phong sun specular intensity (`0–1`, disabled in toon/unlit modes). Default `0.14`. */
  readonly specularStrength?: number
  /** Specular highlight sharpness exponent (`2–256`). Default `32`. */
  readonly specularPower?: number
  /** Soft-shoulder filmic highlight rolloff threshold (`0–1`; identity below threshold, smooth compression above; `0` or `1` disables). Default `0.85`. */
  readonly filmicThreshold?: number
  /** Optional GPU directional shadow map configuration (WebGPU & WebGL 2). */
  readonly shadows?: ShadowMapOptions
}

export interface SkinData {
  /** 4 joint indices per vertex (`vertexCount * 4`), values in `0..127`. */
  readonly joints: Uint8Array<ArrayBuffer>
  /** 4 normalized weights per vertex (`vertexCount * 4`), summing to `1`. */
  readonly weights: Float32Array<ArrayBuffer>
}

export interface Mesh {
  /** Interleaved XYZ position and flat normal. Treat this array as read-only. */
  readonly data: Float32Array<ArrayBuffer>
  /** Optional per-vertex RGB color / baked AO (`vertexCount * 3`, values in 0–1). */
  readonly colors?: Float32Array<ArrayBuffer>
  /** Optional per-vertex UV texture coordinates (`vertexCount * 2`, `[u, v]` with `(0, 0)` at top-left). */
  readonly uvs?: Float32Array<ArrayBuffer>
  /** Optional per-vertex skeletal skinning influences (4 joints + 4 normalized weights per vertex). */
  readonly skin?: SkinData
  readonly vertexCount: number
  readonly radius: number
}

export interface InstanceTag {
  readonly kind?: 'model' | 'rig' | 'mesh'
  readonly asset?: string
  readonly part?: string
  readonly instanceId?: string
  readonly joint?: string
  readonly groupId?: string
  readonly sourceFile?: string
}

export interface BatchMeta {
  label?: string
  kind?: 'model' | 'rig' | 'mesh'
  asset?: string
  sourceSite?: string
  sourceFile?: string
  /** Optional per-instance tags aligned with batch slots; reset on batch.clear(). */
  tags?: (InstanceTag | undefined)[]
}

export interface InstanceBatch {
  readonly mesh: Mesh
  readonly blend: BlendMode
  /** Optional RGBA texture sampled using `mesh.uvs` and multiplied with albedo color. */
  readonly texture?: Texture
  readonly data: Float32Array<ArrayBuffer>
  readonly min: readonly number[]
  readonly max: readonly number[]
  readonly count: number
  readonly revision: number
  /** False when every instance in the batch is unlit (`unlit > 0.65`) and casts no directional shadow. */
  readonly castsShadows?: boolean
  /** Optional column-major bone matrix palette (`boneCount * 16` floats, up to 128 bones) for skinned meshes. */
  readonly jointMatrices?: Float32Array<ArrayBuffer> | null
  /** Monotonically increasing revision for `jointMatrices` updates. */
  readonly jointRevision?: number
  readonly meta?: BatchMeta
  /** Reset the batch while retaining allocated capacity. */
  clear(): void
  /** Attach or update the bone matrix palette for a skinned mesh batch. Pass `null` to clear. */
  setJointMatrices?(matrices: Float32Array<ArrayBuffer> | null): void
  /** Scale components must be positive. Yaw is in radians around the Y axis. Fourth color component sets opacity for alpha/additive batches. `material` reserves per-instance slot `data[at + 7]` (default `0`). */
  add(position?: Vec3, scale?: Vec3, rotation?: number | Quaternion, color?: Vec3 | Color, unlit?: number, tag?: InstanceTag, material?: number): void
}

export interface RenderStats {
  drawCalls: number
  triangles: number
  instances: number
  uploadBytes: number
  culledBatches: number
}

export interface AdaptiveResolutionOptions {
  /** Lowest pixel ratio the renderer may drop to under load. Default `0.75`. */
  readonly minPixelRatio?: number
  /** Frame rate to hold; the ratio drops when frames run 20% over this budget. Default `60`. */
  readonly targetFps?: number
}

export interface LowPolyRendererOptions {
  /** `auto` tries WebGPU, then WebGL 2, then Canvas 2D. */
  readonly backend?: Backend
  /** Maximum device pixel ratio to render at. Default `2`. */
  readonly pixelRatio?: number
  readonly lighting?: LightingOptions
  /** Software depth testing on Canvas 2D (caps Canvas 2D at 1x pixel ratio). */
  readonly canvasDepth?: boolean
  /** Multisample anti-aliasing on WebGPU and WebGL 2. Default `true`. Disable to save fill rate on high-DPR phones. */
  readonly antialias?: boolean
  /**
   * Dynamic resolution: lower the pixel ratio (down to `minPixelRatio`) when frames miss the target rate
   * and probe back up when there is headroom. Default `false`.
   */
  readonly adaptiveResolution?: boolean | AdaptiveResolutionOptions
}

export interface LowPolyRenderer {
  readonly name: RendererName
  readonly gpuInfo?: string
  readonly canvas: HTMLCanvasElement
  /** Pixel ratio used for the most recent frame (after the device, `pixelRatio`, and adaptive-resolution clamps). */
  readonly pixelRatio?: number
  /** Returns the same statistics object each frame. Copy it to retain a sample. */
  render(matrix: Matrix, batches: Iterable<InstanceBatch>, clear?: Color): Readonly<RenderStats>
  /** Update directional light, ambient, light tint, distance fog, and up to 4 point lights at runtime without rebuilding batches. */
  setLighting(lighting: LightingOptions): void
  /** Set or clear a procedural GLSL backdrop shader rendered behind 3D geometry (supports `resolutionScale` and `fps` throttling). */
  setBackdrop(shader: ProceduralShader | null): void
  /** Set or clear one or more screen-space post-processing GLSL shaders sampling `uScene`. */
  setPostProcess(shaders: ProceduralShader | readonly ProceduralShader[] | null): void
  release(batch: InstanceBatch): void
  releaseMesh(mesh: Mesh): void
  dispose(): void
}

export interface RoomInput { left: boolean; right: boolean; jump: number }

export interface RoomEntity {
  id: string
  slot?: number
  revision?: number
  lastProcessedSeq?: number
}

export interface RoomPlayer extends RoomEntity {
  x: number
  y: number
  falls: number
}

export type RoomTransport = 'sse' | 'ws' | 'auto'

export type RoomStatus = 'connected' | 'reconnecting' | 'unavailable'

export interface RoomWelcome {
  id: string
  token: string
}

export interface RoomPrediction<T, Input = RoomInput> {
  step(state: T, input: Input, dt: number): T
  equals?(a: T, b: T): boolean
}

export interface VerificationFrame<S, A> {
  readonly tick: number
  readonly before: Readonly<S>
  readonly after: Readonly<S>
  readonly action?: Readonly<A>
}

export interface VerificationCheck<S, A> {
  id: string
  test(frame: VerificationFrame<S, A>): boolean
}

export interface VerificationModel<S, A> {
  initial: S
  step(state: S, action: A): S | void
  checks: readonly VerificationCheck<S, A>[]
}

export interface Counterexample<S, A> {
  status: 'fail'
  rule: string
  frame: VerificationFrame<S, A>
  actions: readonly A[]
}

export interface DecisionInput<I, E> {
  id: string
  input: I
  evidence: readonly { id: string; value: E }[]
}

export interface Decision<L extends string> { label: L; evidence: readonly string[] }

export interface DecisionUsage {
  readonly inputTokens?: number
  readonly outputTokens?: number
}

export interface DecisionDetailed<L extends string> extends Decision<L> {
  readonly confidence?: number
  readonly probabilities?: Readonly<Record<string, number>>
  readonly evidenceProbabilities?: Readonly<Record<string, number>>
  readonly bugProbability?: number
  readonly bugSuspected?: boolean
  readonly model?: string
  readonly usage?: DecisionUsage
  readonly latencyMs: number
  readonly cached: boolean
}

export type DecisionOutcome<L extends string> = { id: string } & (
  { status: 'error'; message: string } |
  { status: 'invalid' } |
  { status: 'pass' | 'fail'; label: L; expected: L; evidence: string[]; missingEvidence: string[] }
)

export interface PlatformerBody {
  x: number
  y: number
  vy: number
  grounded: boolean
  moving: boolean
  facing: number
  jump: number
  coyote: number
  buffer: number
}

export interface PreparedPointLight {
  readonly x: number
  readonly y: number
  readonly z: number
  readonly invRadiusSq: number
  readonly r: number
  readonly g: number
  readonly b: number
  readonly intensity: number
}

export interface PreparedLighting {
  readonly sunDir: readonly [number, number, number]
  readonly ambient: number
  readonly sunColor: readonly [number, number, number]
  readonly fogColor: readonly [number, number, number]
  readonly fogNear: number
  readonly invFogSpan: number
  readonly pointCount: number
  readonly points: readonly PreparedPointLight[]
  readonly hasHemi: boolean
  readonly skyColor: readonly [number, number, number]
  readonly groundColor: readonly [number, number, number]
  readonly toonSteps: number
  readonly rimColor: readonly [number, number, number]
  readonly rimStrength: number
  readonly specularStrength: number
  readonly specularPower: number
  readonly filmicThreshold: number
  readonly shadowsEnabled: boolean
  readonly shadowCenter: readonly [number, number, number]
  readonly shadowExtent: number
  readonly shadowBias: number
  readonly shadowStrength: number
  readonly shadowResolution: number
  readonly shadowNormalBias: number
  readonly shadowColor: readonly [number, number, number]
  readonly lightMatrix: Matrix
  readonly lightPlanes: Float32Array<ArrayBuffer>
  readonly packed: Float32Array<ArrayBuffer>
  readonly gpuUniforms: Float32Array<ArrayBuffer>
  readonly views: {
    readonly sunDir: Float32Array<ArrayBuffer>
    readonly sunColor: Float32Array<ArrayBuffer>
    readonly fog: Float32Array<ArrayBuffer>
    readonly fogExtra: Float32Array<ArrayBuffer>
    readonly pointPos: Float32Array<ArrayBuffer>
    readonly pointCol: Float32Array<ArrayBuffer>
    readonly skyHemi: Float32Array<ArrayBuffer>
    readonly groundToon: Float32Array<ArrayBuffer>
    readonly rimLight: Float32Array<ArrayBuffer>
    readonly shadowParams: Float32Array<ArrayBuffer>
    readonly shadowColor: Float32Array<ArrayBuffer>
  }
  readonly revision: number
}

export type LightingInput = PreparedLighting | Float32Array<ArrayBuffer>

export interface MeshBackend {
  name: RendererName
  gpuInfo?: string
  lost?: Promise<unknown>
  restored?: Promise<void>
  cancelRestore?: () => void
  maxDimension: number
  /** Opt-in flag for non-GPU backends (such as Canvas 2D) that consume `shadowCasters`. */
  readonly supportsShadows?: boolean
  draw(
    matrix: Matrix,
    clear: Color,
    visible: readonly InstanceBatch[],
    stats: RenderStats,
    shadowCasters?: readonly InstanceBatch[],
    alphaBatchesSorted?: boolean
  ): void
  setLighting?(light: LightingInput): void
  setBackdrop?(shader: ProceduralShader | null): void
  setPostProcess?(shaders: readonly ProceduralShader[]): void
  release(batch: InstanceBatch): void
  releaseMesh(mesh: Mesh): void
  dispose(): void
}

/** Options for projecting a contact or directional ground shadow onto a horizontal plane. */
export interface ShadowProjectionOptions {
  /** World-space Y height of the receiving ground plane. Default: `0`. */
  readonly groundY?: number
  /** World-space shadow radius (or X semi-axis) at ground level. Default: `0.5`. */
  readonly radius?: number
  /** Optional Z semi-axis before directional stretching. Defaults to `radius`. */
  readonly radiusZ?: number
  /** Directional light vector pointing toward the light source (same convention as `LightingOptions.direction`). */
  readonly direction?: Vec3
  /** Maximum shadow opacity when resting on the ground (`0–1`). Default: `0.38`. */
  readonly opacity?: number
  /** Height above `groundY` at which the shadow fully fades out. Default: `12`. */
  readonly maxHeight?: number
  /** Minimum relative shadow scale at `maxHeight` (`0–1`). Default: `0.55`. */
  readonly minScale?: number
  /** Maximum elongation factor along the light direction at low light angles. Default: `2.5`. */
  readonly maxStretch?: number
  /** Minimum effective light Y component used to prevent infinite stretch on horizontal lights. Default: `0.25`. */
  readonly minLightY?: number
  /** Multiplier for lateral shadow offset along the light direction (`0` keeps shadow directly beneath caster). Default: `1`. */
  readonly offsetScale?: number
  /** Small upward Y offset above `groundY` to prevent Z-fighting across WebGPU, WebGL 2, and Canvas 2D. Default: `0.015`. */
  readonly bias?: number
}

/** Computed ground-plane transform and visibility for a projected shadow instance. */
export interface ShadowProjection {
  readonly position: [number, number, number]
  readonly scale: [number, number, number]
  readonly yaw: number
  readonly opacity: number
  readonly visible: boolean
}

/** Options for projecting an arbitrary mesh onto the local `y = 0` plane along a directional light. */
export interface ProjectShadowMeshOptions {
  /** Directional light vector pointing toward the light source. Default: `[-0.48, 0.8, 0.36]`. */
  readonly direction?: Vec3
  /** Optional scale applied to the source mesh before projection. Default: `[1, 1, 1]`. */
  readonly scale?: Vec3
  /** Optional yaw (radians) or quaternion applied to the source mesh before projection. Default: `0`. */
  readonly rotation?: number | Quaternion
  /** Local Y coordinate treated as the base resting on the ground plane. Defaults to the mesh's minimum Y. */
  readonly baseY?: number
  /** Minimum effective light Y component used to avoid infinite shear on horizontal lights. Default: `0.25`. */
  readonly minLightY?: number
  /** When true, also flips away-facing projected triangles upward (useful for open single-sided meshes). Default: `false`. */
  readonly doubleSided?: boolean
}

/** Options for creating a reusable cross-backend shadow batch via `createShadowBatch`. */
export interface ShadowBatchOptions {
  /** Initial instance capacity of the underlying alpha-blended batch. Default: `32`. */
  readonly capacity?: number
  /** Shadow mesh to instance. Defaults to a faceted `shadowDisc(sides)`. */
  readonly mesh?: Mesh
  /** Number of sides for the default `shadowDisc` mesh when `mesh` is omitted. Default: `12`. */
  readonly sides?: number
  /** Directional light vector pointing toward the light source. Default: `[-0.48, 0.8, 0.36]`. */
  readonly direction?: Vec3
  /** Base RGB shadow tint (rendered unlit). Default: `[0.04, 0.06, 0.1]`. */
  readonly color?: Vec3
  /** Default ground plane Y height. Default: `0`. */
  readonly groundY?: number
  /** Default shadow radius at ground level. Default: `0.5`. */
  readonly radius?: number
  /** Default maximum shadow opacity at ground level (`0–1`). Default: `0.38`. */
  readonly opacity?: number
  /** Default fade-out height above `groundY`. Default: `12`. */
  readonly maxHeight?: number
  /** Default minimum relative scale at `maxHeight`. Default: `0.55`. */
  readonly minScale?: number
  /** Default maximum directional stretch factor. Default: `2.5`. */
  readonly maxStretch?: number
  /** Default minimum effective light Y component. Default: `0.25`. */
  readonly minLightY?: number
  /** Default lateral light-offset multiplier. Default: `1`. */
  readonly offsetScale?: number
  /** Default upward Y epsilon above `groundY` to prevent Z-fighting. Default: `0.015`. */
  readonly bias?: number
  /** Optional outer soft penumbra expansion (`0` disables extra ring; e.g. `0.35` adds a softer outer ring). Default: `0`. */
  readonly penumbra?: number
  /** Optional terrain height sampler `(x, z) => groundY` for automatic slope-conforming ground shadows. */
  readonly heightAt?: (x: number, z: number) => number
  /** Optional terrain normal sampler `(x, z) => Vec3` to tilt shadows flush against hills and ramps. */
  readonly normalAt?: (x: number, z: number) => Vec3
}

/** Per-caster overrides when adding a contact/blob shadow to a `ShadowBatch`. */
export interface ShadowCasterOptions {
  readonly groundY?: number
  /** Optional ground surface normal to tilt this contact shadow flush against a slope. */
  readonly groundNormal?: Vec3
  readonly radius?: number
  readonly radiusZ?: number
  /** Optional explicit yaw override (in radians) for elongated casters such as cars or logs. */
  readonly yaw?: number
  readonly opacity?: number
  readonly color?: Vec3
  readonly maxHeight?: number
  readonly minScale?: number
  readonly maxStretch?: number
  readonly offsetScale?: number
  readonly bias?: number
  readonly penumbra?: number
}

/** Per-caster overrides when placing a pre-projected mesh shadow via `ShadowBatch.addProjected`. */
export interface ProjectedShadowOptions {
  readonly groundY?: number
  readonly scale?: Vec3
  readonly rotation?: number | Quaternion
  readonly opacity?: number
  readonly color?: Vec3
  readonly maxHeight?: number
  readonly offsetScale?: number
  readonly bias?: number
}

/** Reusable alpha-blended ground shadow batch compatible with WebGPU, WebGL 2, and Canvas 2D. */
export interface ShadowBatch {
  /** Underlying alpha-blended `InstanceBatch` to pass to `renderer.render(...)`. */
  readonly batch: InstanceBatch
  /** Reset all shadows for the current frame while retaining allocated buffer capacity. */
  clear(): void
  /** Update the directional light used for shadow offset and stretching. */
  setLighting(lighting: Pick<LightingOptions, 'direction'> | Vec3): void
  /** Project and add a contact/blob shadow for a world-space caster position. */
  add(position: Vec3, options?: ShadowCasterOptions): void
  /** Project and add a pre-projected mesh shadow (e.g. from `projectShadowMesh`) onto `groundY`. */
  addProjected(position: Vec3, options?: ProjectedShadowOptions): void
}
