import { isTestingPaused } from 'ridgetop/testing'
import { CHAPTERS, CHAPTER_BY_ID } from '../data.ts'
import { completeDioramaFlyIn, focusDioramaOnStage, resetDioramaCamera, startDioramaFlyIn } from '../world-map-3d.ts'
import { isStageCleared, resolveStageChallenge } from '../simulation.ts'
import type { ChapterSpec, StageDifficultyTier, StageMutatorId } from '../types.ts'
import type { CrownshardSession } from './session-state.ts'

  export function getStageChallenge(s: CrownshardSession, stageId: string): { tier: StageDifficultyTier; mutators: StageMutatorId[] } {
    const raw = s.stageChallengePrefs.get(stageId)
    const resolved = resolveStageChallenge(s.state.campaign, stageId, raw?.tier, raw?.mutators, 0)
    return { tier: resolved.tier, mutators: resolved.mutators.slice() }
  }

  export function setStageTier(s: CrownshardSession, stageId: string, tier: StageDifficultyTier) {
    if (!isStageCleared(s.state.campaign, stageId)) return
    const cur = getStageChallenge(s, stageId)
    s.stageChallengePrefs.set(stageId, { tier, mutators: cur.mutators })
    s.state.sounds.push({ kind: 'card', pitch: tier === 'mythic' ? 1.28 : tier === 'veteran' ? 1.15 : 0.98 })
    s.uiDirty = true
  }

  export function toggleStageMutator(s: CrownshardSession, stageId: string, mutatorId: StageMutatorId) {
    if (!isStageCleared(s.state.campaign, stageId)) return
    const cur = getStageChallenge(s, stageId)
    const exists = cur.mutators.includes(mutatorId)
    const nextMutators = exists
      ? cur.mutators.filter(m => m !== mutatorId)
      : [...cur.mutators, mutatorId]
    s.stageChallengePrefs.set(stageId, { tier: cur.tier, mutators: nextMutators })
    s.state.sounds.push({ kind: 'card', pitch: exists ? 0.92 : 1.22 })
    s.uiDirty = true
  }

  export function dismissWorldMapInspector(s: CrownshardSession) {
    if (!s.worldMapInspectorOpen && s.selectedWorldEventId === null) return
    s.worldMapInspectorOpen = false
    s.selectedWorldEventId = null
    s.state.sounds.push({ kind: 'card', pitch: 0.92 })
    s.uiDirty = true
  }

  export function readWorldMapPinch(s: CrownshardSession): { dist: number; midX: number; midY: number; angle: number } | null {
    const pts = Array.from(s.worldMapTouches.values())
    if (pts.length < 2) return null
    const a = pts[0]
    const b = pts[1]
    return {
      dist: Math.max(12, Math.hypot(b.x - a.x, b.y - a.y)),
      midX: (a.x + b.x) * 0.5,
      midY: (a.y + b.y) * 0.5,
      angle: Math.atan2(b.y - a.y, b.x - a.x)
    }
  }

  export function defaultWorldMapZoom(s: CrownshardSession): number {
    const fallbackW = typeof window !== 'undefined' ? window.innerWidth : 1280
    const fallbackH = typeof window !== 'undefined' ? window.innerHeight : 720
    const vw = s.renderer.canvas.clientWidth || fallbackW
    const vh = s.renderer.canvas.clientHeight || fallbackH
    if (vw < 900 || vh < 520) return 1.48
    if (vw < 1200 || vh < 700) return 1.18
    return 0.96
  }

  export function focusWorldMapOnPoint(s: CrownshardSession, mapX: number, mapY: number, instant = false, targetZoom?: number) {
    // Bias slightly right on desktop/landscape so the floating right-hand inspector never covers the selected 3D landmark
    const fallbackW = typeof window !== 'undefined' ? window.innerWidth : 1280
    const vw = s.renderer.canvas.clientWidth || fallbackW
    const mobile = vw < 780
    const z = Math.max(0.85, targetZoom ?? s.worldMap3DCam.goalZoom)
    const offsetX = mobile ? 0 : 0.11 / z
    const offsetY = mobile ? 0.07 / z : 0
    focusDioramaOnStage(s.worldMap3DCam, mapX + offsetX, mapY + offsetY, targetZoom, instant)
  }

  export function focusWorldMapOn(s: CrownshardSession, stage: ChapterSpec, instant = false, targetZoom?: number) {
    focusWorldMapOnPoint(s, stage.mapX, stage.mapY, instant, targetZoom)
  }

  export function resetWorldMapOverview(s: CrownshardSession, instant = false) {
    s.pendingWorldFlyIn = null
    resetDioramaCamera(s.worldMap3DCam, instant)
  }

  export function cancelWorldDeployFlyIn(s: CrownshardSession) {
    if (!s.pendingWorldFlyIn && !s.worldMap3DCam.flyIn?.active) return
    s.pendingWorldFlyIn = null
    s.worldMap3DCam.flyIn = null
    s.uiDirty = true
  }

  export function finishWorldDeployFlyInNow(s: CrownshardSession) {
    const action = s.pendingWorldFlyIn
    s.pendingWorldFlyIn = null
    completeDioramaFlyIn(s.worldMap3DCam)
    if (action) action()
  }

  export function triggerWorldDeployFlyIn(s: CrownshardSession, stageId: string, mapX: number, mapY: number, onComplete: () => void) {
    s.audio.unlock()
    // Complete immediately if paused for testing or if player taps again mid-swoop
    if (isTestingPaused() || (s.worldMap3DCam.flyIn && s.worldMap3DCam.flyIn.active)) {
      s.pendingWorldFlyIn = null
      completeDioramaFlyIn(s.worldMap3DCam)
      onComplete()
      return
    }
    s.pendingWorldFlyIn = onComplete
    const cw = Math.max(1, s.renderer.canvas.clientWidth)
    const ch = Math.max(1, s.renderer.canvas.clientHeight)
    startDioramaFlyIn(s.worldMap3DCam, stageId, mapX, mapY, undefined, cw / ch)
    s.state.sounds.push({ kind: 'card', pitch: 1.24 })
    s.uiDirty = true
  }

  export function getSelectedStage(s: CrownshardSession): ChapterSpec {
    return CHAPTER_BY_ID[s.state.campaign.selectedStageId] ?? CHAPTERS[s.pendingChapter] ?? CHAPTERS[0]
  }
