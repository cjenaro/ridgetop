export * from './low-poly.ts'
export {
  bakeShaderPixels, bakeShaderSheet, composeGlslSources, createEmissiveBloomShader, createShader,
  EMISSIVE_BLOOM_GLSL, GlslTranspileError, reflectGlslShader, transpileGlslShader
} from './shaders.ts'
export type {
  BakedShaderPixels, BakeShaderOptions, CompiledShaderResult, EmissiveBloomOptions, ProceduralShader,
  ProceduralShaderOptions, ShaderMode, ShaderReflection, ShaderTarget,
  ShaderUniformInfo, ShaderUniformType, ShaderUniformValue
} from './shaders.ts'
export { fixedLoop, STEP } from './loop.ts'
export { connectRoom } from './room-client.ts'
export { createRng, nextRandom } from './rng.ts'
export { evaluateDecisions, verifyBounded, verifyTrace } from './verification.ts'
export { bindActionControls, bindPlatformControls, bindVirtualStick, readConnectedGamepads } from './input.ts'
export type { GamepadBinding, VirtualStickState } from './input.ts'
export { createGamePage } from './page.ts'
export type { GamePage, GamePageOptions, MediaQueryLike } from './page.ts'
export { createPlatform, resolveStorage } from './platform.ts'
export type {
  LifecycleReason, PlatformKind, PlatformLifecycleHandlers,
  PlatformOtaChannel, PlatformOtaCheckResult, PlatformOtaStatus,
  RidgetopNativeBridge, RidgetopPlatform
} from './platform.ts'
export { BACKUP_FORMAT, BACKUP_SCHEMA_VERSION, createSaveBackup } from './backup.ts'
export type {
  SaveBackupEnvelope, SaveBackupInspectResult, SaveBackupManager, SaveBackupOptions,
  SaveBackupRestoreResult, SaveBackupStorage
} from './backup.ts'
export {
  ANALYTICS_SCHEMA_VERSION, createAnalytics, createConsoleAnalyticsTransport,
  createHttpAnalyticsTransport, createMemoryAnalyticsTransport
} from './analytics.ts'
export type {
  AnalyticsBatch, AnalyticsClient, AnalyticsConsent, AnalyticsConsentMode, AnalyticsEvent,
  AnalyticsFlushResult, AnalyticsIdentityMode, AnalyticsOptions, AnalyticsPrimitive,
  AnalyticsProperties, AnalyticsStorage, AnalyticsTransport, AnalyticsTransportSendOptions,
  HttpAnalyticsTransportOptions, MemoryAnalyticsTransport
} from './analytics.ts'
export { createSoundscape, createStepSequencer, createSynthAudio } from './audio.ts'
export type {
  AudioBus, AudioMotif, MotifInput, MotifNote, NoiseBedSpec, NoiseBurstOptions, PlayMotifOptions,
  SequencerTrack, Soundscape, SoundscapeBus, SoundscapeBuses, SoundscapeOptions, SoundscapeSamplePlayOptions,
  StepSequencer, StepSequencerOptions, StepSequencerStepEvent, StepSequencerStepOverrides, StepSequencerTarget,
  SynthAudio, SynthAudioOptions, SynthWaveform, ToneOptions
} from './audio.ts'
export { createAudioBank, parseWav } from './audio-assets.ts'
export type {
  AudioBank, AudioBankOptions, AudioBufferSourceNodeLike, AudioContextLike, AudioNodeLike, AudioParamLike,
  AudioPlayHandle, AudioPlayOptions, AudioSampleSource, BiquadFilterNodeLike, GainNodeLike, OscillatorNodeLike,
  ParsedWav
} from './audio-assets.ts'
export { createTexture, decodeImage, decodePng, isPngBytes, sampleTexture } from './texture.ts'
export type { TextureOptions } from './texture.ts'
export { loadMesh, parseGlb, parseGlbScene, parseObj } from './import-mesh.ts'
export type { ImportedMeshPart, ParsedGlbScene } from './import-mesh.ts'
export { createSpriteAtlas, spriteColumn } from './sprites.ts'
export type { SpriteAtlasSource, SpriteClip, SpriteSheetImage } from './sprites.ts'
export { auditSpriteSheet, createSpriteSheet, hueShiftRamp, outlinePixelRegion, parseHexRgba } from './sprite-sheet.ts'
export type { HueRamp, SpriteAuditReport, SpriteFrame, SpriteOutlineMode, SpriteOutlineOptions } from './sprite-sheet.ts'
export { createPixelRig, pixelClips, renderPixelRig } from './pixel-rig.ts'
export type { PixelJoint, PixelJointPose, PixelRig, PixelStampSpec, WorldPixelJoint } from './pixel-rig.ts'
export {
  archMesh, bakeVertexAO, bakeZoneColors, bevelBox, capsuleMesh, chamferedPrism, crescentMesh,
  extrudeMesh, gableMesh, intersectRayPlane, invertMatrix, mergeMeshes, normalTiltQuaternion,
  projectPoint, quaternionFromEuler, revolvedMesh, rotateVec3, scallopedCone, screenToRay,
  sculptLoft, smoothMesh, tubeMesh, wedgeMesh, worldToScreen
} from './geometry.ts'
export type {
  MergeMeshInput, SculptLoftOptions, SculptLoftParamRing, SculptLoftPolygonRing, SculptLoftRing
} from './geometry.ts'
export {
  blendPoses, createAnimator, createMeshPool, createParticles, createRig, createSpring,
  mirrorClip, multiplyQuat, renderRig, resolveSpringConfig, retimeClip, sampleClip,
  SPRING_PRESETS, stepSpring
} from './animation.ts'
export type {
  AnimationClip, Easing, JointPose, Keyframe, MeshPool, ResolvedSpringConfig,
  Rig, RigJoint, RigPart, Spring, SpringConfig, SpringPresetName, SpringState, WorldJoint
} from './animation.ts'
export {
  attachSkin, createSkeletalAnimator, createSkeleton, getBoneWorldMatrix,
  mat4FromTrsInto, mat4MulInto, MAX_SKIN_BONES, packSkinVertices, skinMeshCpu, slerpQuatInto
} from './skinning.ts'
export type {
  CreateSkeletonInput, SkeletalAnimator, SkeletalClip, SkeletalInterpolation,
  SkeletalPoseOptions, SkeletalTrack, SkeletalTrackPath, Skeleton, SkeletonJoint
} from './skinning.ts'
export {
  CHARACTER_JOINT_PIVOTS, CHARACTER_SOCKETS, createCharacterBuilder, createCharacterPalette,
  DEFAULT_CHARACTER_PALETTE, mixColor, renderCharacterTurntablePixels, shadeColor
} from './character-builder.ts'
export type {
  CharacterBodyFactory, CharacterBuilder, CharacterJointId, CharacterPalette, CharacterPaletteRole,
  CharacterPartFactory, CharacterSocket, CharacterSocketInfo, CharacterSpec, CharacterTurntableOptions
} from './character-builder.ts'
export { createPlatformer } from './platformer.ts'
export type * from './types.ts'
export { angleDelta, createArcadeDriver, createCircuit } from './vehicle.ts'
export type { DriveInput, VehicleBody, TrackPoint } from './vehicle.ts'
export { createHud, createHudPainter, readSafeAreaInsets } from './ui-canvas.ts'
export type { HudPainter, ResolvedSafeInsets } from './ui-canvas.ts'
export { createPerfLogger, createPerfMonitor } from './perf.ts'
export type { PerfLogEntry, PerfLogger, PerfLoggerOptions, PerfMonitor, PerfSnapshot } from './perf.ts'
export {
  artModels, artPalette, artShapes, bakeAnimatedSpriteDirections, bakeAnimatedSpritePixels, createArtKit,
  createArtRecipe, modelFromArtRecipe, recipeFromArtModel, rigFromArtModel, rigFromArtRecipe
} from './art.ts'
export type {
  AnimatedSpriteOptions, ArtBounds, ArtModel, ArtPart, ArtRecipe, ArtRecipeClip, ArtRecipeClipFrame,
  ArtRecipeJoint, ArtRecipeJointPose, ArtRecipePart, ArtRig, ArtShape, ArtTone, ArtTubeSpec,
  BakedSpriteManifest, BakedSpritePixels, BakedSpriteSheet, SpriteDirection
} from './art.ts'
export { artBases, artPartBounds, artPoseBounds, createArtBuilder, fitArtRecipe } from './art-builder.ts'
export type { ArtBase, ArtBuilderOptions, ArtFace, ArtPartStyle } from './art-builder.ts'
export { auditArtModel } from './art-review.ts'
export type { ArtAuditReport } from './art-review.ts'
export * from './physics3d.ts'
export {
  isTestingActive, isTestingPaused, onTestingPause, registerDecisionAgent, registerHudRegion, registerTestingHooks,
  setTestingActive, setTestingPaused
} from './testing-runtime.ts'
export type {
  ArtSourceInfo, CapturedFrame, DecisionAgentAdapter, DecisionAgentEvidence, DecisionAgentObservation,
  DecisionAgentOption, DecisionAgentResult, HudRegion, Picked3DInstance, RecognizedAsset, RecognizedMember,
  SpriteAtlasMeta, SpriteDrawRecord, TestingHooks
} from './testing-runtime.ts'
