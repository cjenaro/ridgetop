import { boxNode, column, overlay, row, spacerNode } from 'ridgetop/ui'
import type { CanvasWidgetDrawState, LayoutNode, LayoutRect } from 'ridgetop/ui'
import { drawButton, drawDiscoveryTipCard, drawIconButton, drawLabel, drawModal, drawOtaUpdateBanner, drawPanel, drawParagraph, drawTutorialSpotlightBackdrop, measureText, COLOR, RADIUS } from '../ui-art.ts'
import { uiCopy } from '../viewport-profile.ts'
import type { ViewportProfile } from '../viewport-profile.ts'
import { TILE_SIZE, gridToWorld } from '../types.ts'
import { getGuidedStepActionPrompt, getGuidedStepBody, getGuidedStepHotkey, getTutorialSteps } from '../discovery-tips.ts'
import type { DiscoveryTipScreen, DiscoveryTipSpec, GuidedTutorialStep } from '../discovery-tips.ts'
import { dismissOtaBanner, formatShortOtaVersion, getVisibleOtaUpdate } from '../ota-ui.ts'
import { advanceGuidedTutorial, chooseArenaTutorialPlay, chooseArenaTutorialSkip, getViewportProfile, prefersReducedMotion, retreatGuidedTutorial, skipAllTipsNow, syncGuidedTutorialStep, triggerOtaRestart } from '../app/session.ts'
import type { CrownshardSession } from '../app/session.ts'

export type ScreenSession = CrownshardSession

  export function buildExitFocusPill(s: ScreenSession, vp: ViewportProfile): LayoutNode {
    const pillH = Math.max(44, vp.minTouchTarget)
    const pillW = 132
    return boxNode({
      id: 'cs-exit-focus',
      style: {
        anchor: 'top-right',
        width: pillW,
        height: pillH,
        inset: [8, 8],
        respectSafeArea: true
      },
      widget: {
        type: 'button',
        label: 'Exit Focus',
        primary: true,
        onPress: () => {
          s.audio.unlock()
          s.focusMode = false
          s.state.sounds.push({ kind: 'card', pitch: 0.96 })
          s.uiDirty = true
          s.hudRev++
        },
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
          ctx,
          rect,
          uiCopy(vp.isTouchPrimary, 'Exit Focus (H)', 'Exit Focus'),
          st,
          { variant: 'primary', icon: 'close', size: 12 }
        )
      }
    })
  }

  function getArenaClearBand(vp: ViewportProfile, h: number, hasCardRow: boolean): { readonly top: number; readonly bottom: number } {
    const rowH = vp.isPhone || vp.isTouchPrimary ? 44 : 42
    const topBarH = vp.isPortraitPhone
      ? rowH + (rowH + 4) + 4
      : vp.isLandscapePhone
        ? rowH + 2
        : rowH
    const heroBtnH = vp.isPhone ? 44 : 52
    const actionBtnH = vp.isPhone ? 44 : 52
    const cardBtnH = 44
    const dockH = vp.isPortraitPhone
      ? heroBtnH + actionBtnH + 5 + 14 + (hasCardRow ? cardBtnH + 5 : 0)
      : vp.isLandscapePhone
        ? actionBtnH + 6 + (hasCardRow ? cardBtnH + 3 : 0)
        : actionBtnH + 20 + (hasCardRow ? cardBtnH + 8 : 0)
    return {
      top: vp.safeArea.top + topBarH + 4,
      bottom: h - vp.safeArea.bottom - dockH - 4
    }
  }

  function projectArenaBoardSpotlightRect(
    s: ScreenSession,
    w: number,
    h: number,
    vp: ViewportProfile
  ): LayoutRect | null {
    if (s.screen !== 'arena' || !s.arenaCtrl) return null
    const arena = s.arenaCtrl.arena
    if (arena.cols <= 0 || arena.rows <= 0) return null
    const half = TILE_SIZE * 0.5
    const topYOffset = 2.35
    let minX = Number.POSITIVE_INFINITY
    let maxX = Number.NEGATIVE_INFINITY
    let minY = Number.POSITIVE_INFINITY
    let maxY = Number.NEGATIVE_INFINITY
    const addCellCorners = (col: number, row: number): boolean => {
      const cell = arena.cells[row]?.[col]
      if (!cell) return true
      const elev = cell.terrain === 'void' ? 0 : cell.elevation
      const [cx, , cz] = gridToWorld(col, row, elev, arena.cols, arena.rows)
      for (const dx of [-half, half]) {
        for (const dz of [-half, half]) {
          for (const lift of [0, topYOffset]) {
            const pt = s.scene.project(cx + dx, elev + lift, cz + dz, w, h)
            if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return false
            minX = Math.min(minX, pt.x)
            maxX = Math.max(maxX, pt.x)
            minY = Math.min(minY, pt.y)
            maxY = Math.max(maxY, pt.y)
          }
        }
      }
      return true
    }
    for (let col = 0; col < arena.cols; col += 1) {
      if (!addCellCorners(col, 0)) return null
      if (arena.rows > 1 && !addCellCorners(col, arena.rows - 1)) return null
    }
    for (let row = 0; row < arena.rows; row += 1) {
      if (!addCellCorners(0, row)) return null
      if (arena.cols > 1 && !addCellCorners(arena.cols - 1, row)) return null
    }
    if (!Number.isFinite(minX) || !Number.isFinite(maxX) || !Number.isFinite(minY) || !Number.isFinite(maxY)) {
      return null
    }
    const pad = 8
    const band = getArenaClearBand(vp, h, arena.usableCardIds.length > 0)
    const x1 = Math.max(vp.safeArea.left + 2, Math.floor(minX - pad))
    const y1 = Math.max(band.top, Math.floor(minY - pad))
    const x2 = Math.min(w - vp.safeArea.right - 2, Math.ceil(maxX + pad))
    const y2 = Math.min(band.bottom, Math.ceil(maxY + pad))
    if (x2 - x1 < 24 || y2 - y1 < 24) return null
    return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 }
  }

  export function resolveTutorialSpotlightRect(
    s: ScreenSession,
    step: GuidedTutorialStep,
    w: number,
    h: number,
    vp: ViewportProfile
  ): LayoutRect | null {
    if (step.spotlightIds && step.spotlightIds.length > 0) {
      for (const id of step.spotlightIds) {
        const found = s.ui.rects.get(id)
        if (found && found.width > 4 && found.height > 4) {
          return found
        }
      }
    }
    if (step.spotlightKind === 'board') {
      const arenaSpot = projectArenaBoardSpotlightRect(s, w, h, vp)
      if (arenaSpot) return arenaSpot
      if (vp.isPortraitPhone) {
        return {
          x: Math.round(w * 0.08),
          y: Math.round(h * 0.20),
          width: Math.round(w * 0.84),
          height: Math.round(h * 0.36)
        }
      }
      if (vp.isLandscapePhone) {
        return {
          x: Math.round(w * 0.04),
          y: Math.round(h * 0.14),
          width: Math.round(w * 0.46),
          height: Math.round(h * 0.56)
        }
      }
      return {
        x: Math.round(w * 0.18),
        y: Math.round(h * 0.16),
        width: Math.round(w * 0.64),
        height: Math.round(h * 0.48)
      }
    }
    if (step.spotlightKind === 'map') {
      if (vp.isPhone) {
        return {
          x: Math.round(w * 0.08),
          y: Math.round(h * 0.14),
          width: Math.round(w * 0.84),
          height: Math.round(h * 0.34)
        }
      }
      return {
        x: Math.round(w * 0.08),
        y: Math.round(h * 0.16),
        width: Math.round(w * 0.52),
        height: Math.round(h * 0.62)
      }
    }
    return null
  }

  export interface TutorialCardPlacementOptions {
    readonly arenaBoard?: boolean
    readonly gap?: number
    readonly bottomClearance?: number
  }

  export function computeTutorialCardPlacement(
    w: number,
    h: number,
    cardW: number,
    cardH: number,
    spotlight: LayoutRect | null,
    vp: ViewportProfile,
    opts: TutorialCardPlacementOptions = {}
  ): { x: number; y: number } {
    const padX = vp.isPortraitPhone ? Math.max(8, vp.safeArea.left + 2) : Math.max(10, vp.safeArea.left + 8)
    const padRight = vp.isPortraitPhone ? Math.max(8, vp.safeArea.right + 2) : Math.max(10, vp.safeArea.right + 8)
    const padTop = Math.max(10, vp.safeArea.top + 8)
    const padBot = Math.max(10, vp.safeArea.bottom + 8, opts.bottomClearance ?? 0)
    const minX = padX
    const maxX = Math.max(minX, w - padRight - cardW)
    const minY = padTop
    const maxY = Math.max(minY, h - padBot - cardH)
    const clampX = (v: number) => Math.round(Math.max(minX, Math.min(maxX, v)))
    const clampY = (v: number) => Math.round(Math.max(minY, Math.min(maxY, v)))

    if (!spotlight) {
      return {
        x: clampX((w - cardW) * 0.5),
        y: clampY((h - cardH) * 0.5)
      }
    }

    const spotCx = spotlight.x + spotlight.width * 0.5
    const spotCy = spotlight.y + spotlight.height * 0.5

    if (opts.arenaBoard) {
      const gap = opts.gap ?? 12
      const spaceBelow = (h - padBot) - (spotlight.y + spotlight.height + gap)
      const spaceAbove = (spotlight.y - gap) - padTop
      const spaceRight = (w - padRight) - (spotlight.x + spotlight.width + gap)
      const spaceLeft = (spotlight.x - gap) - padX
      const leftX = clampX(spotlight.x - gap - cardW)
      const rightX = clampX(spotlight.x + spotlight.width + gap)
      const centerX = clampX(spotCx - cardW * 0.5)
      const sideY = clampY(spotCy - cardH * 0.5)
      if (spaceRight >= cardW) return { x: rightX, y: sideY }
      if (spaceLeft >= cardW) return { x: leftX, y: sideY }
      if (spaceBelow >= cardH) return { x: centerX, y: clampY(spotlight.y + spotlight.height + gap) }
      if (spaceAbove >= cardH) return { x: centerX, y: clampY(spotlight.y - gap - cardH) }
      const candidates: readonly { readonly x: number; readonly y: number }[] = [
        { x: centerX, y: maxY },
        { x: centerX, y: minY },
        { x: rightX, y: sideY },
        { x: leftX, y: sideY }
      ]
      const overlapArea = (x: number, y: number): number => {
        const ox = Math.max(0, Math.min(x + cardW, spotlight.x + spotlight.width) - Math.max(x, spotlight.x))
        const oy = Math.max(0, Math.min(y + cardH, spotlight.y + spotlight.height) - Math.max(y, spotlight.y))
        return ox * oy
      }
      let best = candidates[0]
      if (!best) return { x: centerX, y: maxY }
      let bestArea = overlapArea(best.x, best.y)
      for (let i = 1; i < candidates.length; i += 1) {
        const candidate = candidates[i]
        if (!candidate) continue
        const area = overlapArea(candidate.x, candidate.y)
        if (area < bestArea) {
          best = candidate
          bestArea = area
        }
      }
      return best
    }

    const gap = 16
    const spaceBelow = (h - padBot) - (spotlight.y + spotlight.height + gap)
    const spaceAbove = (spotlight.y - gap) - padTop
    const spaceRight = (w - padRight) - (spotlight.x + spotlight.width + gap)
    const spaceLeft = (spotlight.x - gap) - padX

    if (spaceBelow >= cardH) {
      return { x: clampX(spotCx - cardW * 0.5), y: clampY(spotlight.y + spotlight.height + gap) }
    }
    if (spaceAbove >= cardH) {
      return { x: clampX(spotCx - cardW * 0.5), y: clampY(spotlight.y - gap - cardH) }
    }
    if (spaceRight >= cardW) {
      return { x: clampX(spotlight.x + spotlight.width + gap), y: clampY(spotCy - cardH * 0.5) }
    }
    if (spaceLeft >= cardW) {
      return { x: clampX(spotlight.x - gap - cardW), y: clampY(spotCy - cardH * 0.5) }
    }

    // Fallback when spotlight is large: pick whichever of the 4 sides has the most room
    if (spaceLeft >= spaceRight && spaceLeft >= 240 && spaceLeft >= Math.max(spaceBelow, spaceAbove)) {
      return { x: minX, y: clampY(spotCy - cardH * 0.5) }
    }
    if (spaceRight >= 240 && spaceRight >= Math.max(spaceBelow, spaceAbove)) {
      return { x: maxX, y: clampY(spotCy - cardH * 0.5) }
    }
    if (spaceBelow >= spaceAbove) {
      return { x: clampX(spotCx - cardW * 0.5), y: maxY }
    }
    return { x: clampX(spotCx - cardW * 0.5), y: minY }
  }

const TRAILING_PROMPT_CONNECTORS = new Set([
  'and', 'or', 'to', 'for', 'of', 'the', 'a', 'an', 'in', 'on', 'with', 'at', 'by', 'from', 'as', '&'
])

function fitActionPromptToWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxW: number,
  fontSize: number
): string {
  if (measureText(ctx, text, fontSize, 800) <= maxW) return text
  const words = text.trim().split(/\s+/)
  while (words.length > 2) {
    words.pop()
    while (words.length > 2) {
      const last = words[words.length - 1]
      const cleaned = last.replace(/[,;·:–—-]+$/, '').toLowerCase()
      if (TRAILING_PROMPT_CONNECTORS.has(cleaned)) {
        words.pop()
      } else {
        break
      }
    }
    const candidate = `${words.join(' ').replace(/[,;·:–—-]+$/, '')}…`
    if (measureText(ctx, candidate, fontSize, 800) <= maxW) {
      return candidate
    }
  }
  return text
}

  /**
   * Onboarding choice modal shown before Stage 1 of the Shard Campaign.
   * Gives players a clear, respectful choice to play the progressive step-by-step
   * tutorial or skip straight into battle without being dumped cold into combat.
   */
  export function buildArenaTutorialChoiceModal(
    s: ScreenSession,
    vp: ViewportProfile,
    w: number,
    h: number
  ): LayoutNode {
    const safeW = Math.max(260, w - vp.safeArea.left - vp.safeArea.right)
    const safeH = Math.max(220, h - vp.safeArea.top - vp.safeArea.bottom)
    const compact = vp.isPhone
    const modalW = Math.min(safeW - 24, compact ? 344 : 420)
    const btnH = vp.isTouchPrimary ? Math.max(44, vp.minTouchTarget) : compact ? 38 : 42
    const stackButtons = vp.isPortraitPhone || modalW < 340
    const titleH = compact ? 28 : 34
    const bodyH = compact ? 66 : 74
    const noteH = 18
    const actionsH = stackButtons ? btnH * 2 + 8 : btnH
    const padY = compact ? 14 : 18
    const padX = compact ? 16 : 20
    const gap = compact ? 8 : 10
    const modalH = Math.min(safeH - 16, padY * 2 + titleH + bodyH + noteH + actionsH + gap * 3 + 4)

    const playLabel = uiCopy(vp.isTouchPrimary, 'Play Tutorial (↵)', 'Play Tutorial')
    const skipLabel = uiCopy(vp.isTouchPrimary, 'Skip Tutorial', 'Skip Tutorial')

    const playBtn = boxNode({
      id: 'cs-tut-choice-play',
      style: stackButtons ? { height: btnH } : { grow: 1.25, height: btnH },
      widget: {
        type: 'button',
        label: 'Play Tutorial',
        primary: true,
        onPress: () => chooseArenaTutorialPlay(s),
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
          ctx,
          rect,
          playLabel,
          st,
          { variant: 'primary', icon: 'sparkle', size: compact ? 12 : 13 }
        )
      }
    })

    const skipBtn = boxNode({
      id: 'cs-tut-choice-skip',
      style: stackButtons ? { height: btnH } : { grow: 1, height: btnH },
      widget: {
        type: 'button',
        label: 'Skip Tutorial',
        onPress: () => chooseArenaTutorialSkip(s),
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
          ctx,
          rect,
          skipLabel,
          st,
          { variant: 'secondary', icon: 'play', size: compact ? 11.5 : 12.5 }
        )
      }
    })

    const actionsNode = stackButtons
      ? column({ id: 'arena-tutorial-choice-actions', style: { height: actionsH, gap: 8, align: 'stretch' } }, [playBtn, skipBtn])
      : row({ id: 'arena-tutorial-choice-actions', style: { height: actionsH, gap: 10, align: 'center' } }, [skipBtn, playBtn])

    return overlay({ id: 'arena-tutorial-choice-overlay', style: { anchor: 'fill' } }, [
      boxNode({
        id: 'arena-tutorial-choice-scrim',
        transition: { preset: 'fade', spring: 'gentle' },
        style: { anchor: 'fill' },
        widget: {
          type: 'panel',
          blocksPointer: true,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
            ctx.fillStyle = COLOR.scrim
            ctx.fillRect(rect.x, rect.y, rect.width, rect.height)
          }
        }
      }),
      boxNode({
        id: 'arena-tutorial-choice-modal',
        transition: { preset: 'pop', spring: 'snappy', scale: 0.94 },
        style: { anchor: 'center', width: modalW, height: modalH },
        widget: {
          type: 'panel',
          blocksPointer: true,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawModal(ctx, rect, COLOR.ally)
        }
      }, [
        column({
          id: 'arena-tutorial-choice-col',
          style: { padding: [padY, padX], gap, align: 'stretch' }
        }, [
          boxNode({
            id: 'arena-tutorial-choice-title',
            style: { height: titleH },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawLabel(ctx, rect, 'TACTICAL BRIEFING', {
                size: compact ? 17 : 20,
                weight: 900,
                color: COLOR.accentHi,
                align: 'center',
                display: true,
                stroke: true,
                strokeWidth: 2.6
              })
            }
          }),
          boxNode({
            id: 'arena-tutorial-choice-body',
            style: { height: bodyH },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
                drawParagraph(
                  ctx,
                  'Learn Crownshard in short step-by-step spotlights as new heroes, Shards, and Tactic Cards appear — or skip straight into battle.',
                  rect.x + 2,
                  rect.y + 4,
                  Math.max(40, rect.width - 4),
                  Math.max(24, rect.height - 8),
                  {
                    size: compact ? 11.5 : 12.5,
                    weight: 700,
                    color: COLOR.text,
                    lineHeight: compact ? 15.5 : 17.5,
                    align: 'center'
                  }
                )
              }
            }
          }),
          boxNode({
            id: 'arena-tutorial-choice-note',
            style: { height: noteH },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawLabel(
                ctx,
                rect,
                'Toggle or replay tutorials anytime from the Title Screen.',
                {
                  size: compact ? 10 : 10.5,
                  weight: 700,
                  color: COLOR.muted,
                  align: 'center'
                }
              )
            }
          }),
          actionsNode
        ])
      ])
    ])
  }

  /**
   * Unified full-screen dimmed spotlight tutorial overlay for Battle, World Map, Camp, and Codex.
   * Dims the entire viewport with a glowing cutout around the active step's target widget/region,
   * positions the guided tutorial card without overlapping the spotlight, and offers Skip All,
   * Back (when multi-step), and Next / Got it controls.
   */
  export function buildGuidedTutorialOverlay(
    s: ScreenSession,
    screenKey: DiscoveryTipScreen,
    tip: DiscoveryTipSpec,
    vp: ViewportProfile,
    w: number,
    h: number
  ): LayoutNode {
    const steps = getTutorialSteps(tip)
    const stepIndex = syncGuidedTutorialStep(s, tip)
    const step = steps[stepIndex] ?? steps[0]
    const stepCount = steps.length
    const isLastStep = stepIndex >= stepCount - 1
    const hasPrev = stepIndex > 0
    const compact = vp.isPhone
    const actionPrompt = getGuidedStepActionPrompt(step, vp.isTouchPrimary)

    // Auto-open World Map inspector when a step specifically spotlights inspector UI
    if (
      screenKey === 'world_map' &&
      !s.worldMapInspectorOpen &&
      !s.focusMode &&
      step.spotlightIds?.some(id => id.startsWith('wm-inspector') || id.startsWith('wm-st-') || id === 'cs-world-deploy')
    ) {
      s.worldMapInspectorOpen = true
      s.uiDirty = true
    }

    const initialSpotlight = resolveTutorialSpotlightRect(s, step, w, h, vp)
    const retryKey = `${tip.id}:${stepIndex}`
    if (step.spotlightIds && step.spotlightIds.length > 0 && !initialSpotlight && s.tutorialLayoutRetryKey !== retryKey) {
      // Widget was just mounted this frame; request at most 1 extra layout pass per step
      s.tutorialLayoutRetryKey = retryKey
      s.uiDirty = true
    }

    let cardW = vp.isPortraitPhone
      ? Math.min(w - Math.max(16, vp.safeArea.left + vp.safeArea.right + 4), 348)
      : vp.isLandscapePhone
        ? Math.min(w - Math.max(24, vp.safeArea.left + vp.safeArea.right + 20), 356)
        : Math.min(w - 32, 384)
    const tipBtnH = vp.isTouchPrimary ? Math.max(44, vp.minTouchTarget) : compact ? 36 : 30
    const baseH = vp.isTouchPrimary ? (compact ? 148 : 154) : (compact ? 136 : 144)
    let cardH = Math.min(h - 24, baseH + (actionPrompt ? (compact ? 26 : 30) : 0))
    const arenaLandscape = s.screen === 'arena' && screenKey === 'battle' && vp.isLandscapePhone

    // On landscape phones, if the spotlight is tall and leaves >= 260px horizontally (e.g. Codex detail pane),
    // adapt cardW to fit cleanly beside the spotlight instead of overlapping vertically.
    if (vp.isLandscapePhone && initialSpotlight) {
      const padLeft = Math.max(10, vp.safeArea.left + 8)
      const padRight = Math.max(10, vp.safeArea.right + 8)
      const spaceBelow = (h - Math.max(10, vp.safeArea.bottom + 8)) - (initialSpotlight.y + initialSpotlight.height + 16)
      const spaceAbove = (initialSpotlight.y - 16) - Math.max(10, vp.safeArea.top + 8)
      if (spaceBelow < cardH && spaceAbove < cardH) {
        const spaceLeft = (initialSpotlight.x - 16) - padLeft
        const spaceRight = (w - padRight) - (initialSpotlight.x + initialSpotlight.width + 16)
        const bestSide = Math.max(spaceLeft, spaceRight)
        if (bestSide >= 256 && bestSide < cardW) {
          cardW = Math.floor(bestSide)
        }
      }
    }

    if (arenaLandscape && initialSpotlight) {
      const gap = 12
      const padLeft = Math.max(10, vp.safeArea.left + 8)
      const padRight = Math.max(10, vp.safeArea.right + 8)
      const padTop = Math.max(10, vp.safeArea.top + 8)
      const padBot = Math.max(10, vp.safeArea.bottom + 8)
      const spaceLeft = (initialSpotlight.x - gap) - padLeft
      const spaceRight = (w - padRight) - (initialSpotlight.x + initialSpotlight.width + gap)
      const bestSide = Math.max(spaceLeft, spaceRight)
      const minSideCardW = 200
      if (bestSide >= minSideCardW) {
        cardW = Math.min(cardW, Math.floor(bestSide))
        const bodyText = getGuidedStepBody(step, vp.isTouchPrimary)
        const charsPerLine = Math.max(10, Math.floor((cardW - 28) / 5.8))
        const bodyLines = Math.max(1, Math.ceil(bodyText.length / charsPerLine))
        const bodyTop = (compact ? 10 : 12) + (compact ? 26 : 30) + (compact ? 6 : 8)
        const footerReserve = vp.isTouchPrimary ? 56 : compact ? 48 : 44
        const promptH = actionPrompt ? (compact ? 22 : 24) + 6 : 0
        // A side column is narrow, so reserve a second title line whenever the title looks too wide.
        const titleTextW = Math.max(40, cardW - (16 + (compact ? 26 : 30) + 10) - 12)
        const titleLineH = Math.round((compact ? 12.5 : 14) * 1.3)
        const titleWraps = step.title.length * (compact ? 7 : 7.6) > titleTextW
        const neededH = bodyTop + (titleWraps ? titleLineH : 0) + bodyLines * (compact ? 14.5 : 16) + footerReserve + promptH + 14
        cardH = Math.min(h - padTop - padBot, Math.max(cardH, Math.ceil(neededH)))
      }
    }

    const arenaDesktop = s.screen === 'arena' && screenKey === 'battle' && !vp.isPhone
    const cardPos = arenaLandscape
      ? computeTutorialCardPlacement(w, h, cardW, cardH, initialSpotlight, vp, { arenaBoard: true, gap: 12 })
      : arenaDesktop
        ? computeTutorialCardPlacement(w, h, cardW, cardH, initialSpotlight, vp, { bottomClearance: 110 })
        : computeTutorialCardPlacement(w, h, cardW, cardH, initialSpotlight, vp)

    const stepSpec: DiscoveryTipSpec = {
      ...tip,
      title: step.title,
      body: getGuidedStepBody(step, vp.isTouchPrimary),
      icon: step.icon ?? tip.icon,
      accentHex: step.accentHex ?? tip.accentHex,
      hotkeyHint: getGuidedStepHotkey(step, vp.isTouchPrimary)
    }

    const queuedCount = screenKey === 'battle'
      ? (s.state.battle?.tipQueue.length ?? 0)
      : (s.state.campaign.screenTipQueue?.length ?? 0)

    const nextLabel = isLastStep
      ? uiCopy(vp.isTouchPrimary, compact ? 'Got it' : 'Got it (↵)', 'Got it')
      : uiCopy(vp.isTouchPrimary, compact ? 'Next' : 'Next (↵)', 'Next')

    return overlay({ id: 'guided-tutorial-overlay', style: { anchor: 'fill' } }, [
      boxNode({
        id: 'guided-tutorial-backdrop',
        transition: { preset: 'fade', spring: 'gentle' },
        style: { anchor: 'fill' },
        widget: {
          type: 'button',
          label: 'Dismiss tutorial',
          onPress: () => {
            s.audio.unlock()
            advanceGuidedTutorial(s, screenKey)
          },
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
            const liveSpot = resolveTutorialSpotlightRect(s, step, rect.width, rect.height, vp)
            const liveCard = s.ui.rects.get('discovery-tip-card') ?? {
              x: cardPos.x,
              y: cardPos.y,
              width: cardW,
              height: cardH
            }
            const pulse = prefersReducedMotion(s)
              ? 0.5
              : 0.5 + 0.5 * Math.sin(performance.now() * 0.0055)
            drawTutorialSpotlightBackdrop(ctx, rect, {
              spotlight: liveSpot,
              cardRect: liveCard,
              accentHex: stepSpec.accentHex,
              pulse
            })
          }
        }
      }),
      column({
        id: 'discovery-tip-card',
        transition: { preset: 'pop', spring: 'snappy', scale: 0.94 },
        style: {
          anchor: 'top-left',
          width: cardW,
          height: cardH,
          inset: [cardPos.x, cardPos.y],
          padding: compact ? [6, 10] : [8, 12],
          gap: 0
        },
        widget: {
          type: 'panel',
          blocksPointer: true,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
            const fittedPrompt = actionPrompt
              ? fitActionPromptToWidth(ctx, actionPrompt, Math.max(40, rect.width - 48), compact ? 10 : 10.5)
              : undefined
            drawDiscoveryTipCard(ctx, rect, stepSpec, {
              compact,
              queuedCount,
              isTouch: vp.isTouchPrimary,
              stepIndex,
              stepCount,
              actionPrompt: fittedPrompt,
              titleWrap: arenaLandscape
            })
          }
        }
      }, [
        spacerNode(1),
        row({
          id: 'discovery-tip-actions',
          style: { height: tipBtnH, gap: 6, align: 'center' }
        }, [
          boxNode({
            id: 'cs-tip-skip-all',
            style: { width: compact ? 84 : 92, height: tipBtnH },
            widget: {
              type: 'button',
              label: 'Skip All',
              onPress: () => {
                s.audio.unlock()
                skipAllTipsNow(s)
              },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx, rect, 'Skip All', st, { variant: 'ghost', size: compact ? 10.5 : 11 }
              )
            }
          }),
          spacerNode(1),
          ...(hasPrev ? [
            boxNode({
              id: 'cs-tip-prev',
              style: { width: compact ? 64 : 72, height: tipBtnH },
              widget: {
                type: 'button',
                label: 'Back',
                onPress: () => {
                  s.audio.unlock()
                  retreatGuidedTutorial(s)
                },
                draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                  ctx, rect, 'Back', st, { variant: 'secondary', size: compact ? 10.5 : 11 }
                )
              }
            })
          ] : []),
          boxNode({
            id: 'cs-tip-dismiss',
            style: { width: compact ? 88 : 100, height: tipBtnH },
            widget: {
              type: 'button',
              label: isLastStep ? 'Got it' : 'Next',
              primary: true,
              onPress: () => {
                s.audio.unlock()
                advanceGuidedTutorial(s, screenKey)
              },
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx,
                rect,
                nextLabel,
                st,
                { variant: 'primary', size: compact ? 11 : 11.5 }
              )
            }
          })
        ])
      ])
    ])
  }

  // =========================================================================
  // PERFORMANCE TELEMETRY OVERLAY
  // =========================================================================

  export function buildPerfDebugNode(s: ScreenSession): LayoutNode {
    const snap = s.perf.snapshot()
    const fpsColor = snap.fps >= 55 ? COLOR.good : snap.fps >= 35 ? COLOR.accent : COLOR.danger
    const logStatus = s.perfLogger.serverConnected
      ? `Log: data/perf.ndjson (${s.perfLogger.entryCount})`
      : `Log: local (${s.perfLogger.entryCount})`
    return column({
      id: 'perf-debug-panel',
      hidden: !s.showPerfPanel,
      style: {
        anchor: s.screen === 'battle' ? 'top-right' : 'bottom-right',
        width: 264,
        inset: [10, s.screen === 'battle' ? 60 : 10],
        padding: [10, 12],
        gap: 2,
        respectSafeArea: true
      },
      widget: {
        type: 'panel',
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawPanel(ctx, rect, { r: RADIUS.md, lipH: 3 })
      }
    }, [
      boxNode({ id: 'pf-1', style: { height: 15 }, widget: { type: 'text', text: `FPS ${snap.fps.toFixed(1)} (min ${snap.minFps.toFixed(0)}) [${snap.backend}]`, size: 10, weight: 800, color: fpsColor, mono: true } }),
      boxNode({ id: 'pf-2', style: { height: 14 }, widget: { type: 'text', text: `Frame ${snap.frameMs.toFixed(1)}ms | p95 ${snap.p95Ms.toFixed(1)} | max ${snap.worstMs.toFixed(1)}`, size: 10, color: COLOR.text, mono: true } }),
      boxNode({ id: 'pf-3', style: { height: 14 }, widget: { type: 'text', text: `CPU sim ${snap.simMs.toFixed(2)} | 3D ${snap.renderMs.toFixed(2)} | 2D ${(snap.hudMs + snap.uiMs).toFixed(2)}ms`, size: 10, color: COLOR.muted, mono: true } }),
      boxNode({ id: 'pf-4', style: { height: 14 }, widget: { type: 'text', text: `${snap.width}x${snap.height} | DPR ${snap.dpr.toFixed(2)} | ${snap.drawCalls} draws`, size: 10, color: '#9fd3ff', mono: true } }),
      boxNode({ id: 'pf-5', style: { height: 14 }, widget: { type: 'text', text: `${Math.round(snap.triangles)} tris | ${snap.instances} inst | ${(snap.uploadBytes / 1024).toFixed(1)}KB/f`, size: 10, color: COLOR.accentHi, mono: true } }),
      ...(snap.gpu ? [boxNode({ id: 'pf-gpu', style: { height: 13 }, widget: { type: 'text', text: `GPU ${snap.gpu.slice(0, 34)}`, size: 9, color: COLOR.muted, mono: true } })] : []),
      boxNode({ id: 'pf-6', style: { height: 14 }, widget: { type: 'text', text: logStatus, size: 9.5, color: COLOR.good, mono: true } })
    ])
  }

  export function buildOtaUpdateBannerNode(s: ScreenSession, w: number, h: number): LayoutNode | null {
    const update = getVisibleOtaUpdate(s.otaState)
    if (!update) return null
    const vp = getViewportProfile(s, w, h)
    const bannerW = Math.min(w - Math.max(20, vp.safeArea.left + vp.safeArea.right + 16), 416)
    const bannerH = vp.isTouchPrimary ? 46 : 42
    const btnH = vp.isTouchPrimary ? 32 : 30
    const subtitle = update.channel === 'prod'
      ? 'Restart now to update'
      : `Restart to apply · ${formatShortOtaVersion(update.version)}`

    return row({
      id: 'cs-ota-banner',
      style: {
        anchor: 'top',
        width: bannerW,
        height: bannerH,
        inset: 6,
        padding: [Math.round((bannerH - btnH - 3) / 2), 8, Math.round((bannerH - btnH + 3) / 2), 8],
        gap: 6,
        respectSafeArea: true
      },
      widget: {
        type: 'panel',
        blocksPointer: true,
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawOtaUpdateBanner(ctx, rect, {
          title: 'Update Available',
          subtitle
        })
      }
    }, [
      spacerNode(1),
      boxNode({
        id: 'cs-ota-restart',
        style: { width: s.otaState.applying ? 96 : 84, height: btnH },
        widget: {
          type: 'button',
          label: s.otaState.applying ? 'Restarting' : 'Restart',
          primary: true,
          disabled: s.otaState.applying,
          onPress: () => triggerOtaRestart(s),
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
            ctx, rect, s.otaState.applying ? 'Restarting...' : 'Restart', st, { variant: 'primary', size: 11.5 }
          )
        }
      }),
      boxNode({
        id: 'cs-ota-dismiss',
        style: { width: btnH, height: btnH },
        widget: {
          type: 'button',
          label: 'Dismiss update notification',
          onPress: () => {
            s.otaState = dismissOtaBanner(s.otaState)
            s.uiDirty = true
          },
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawIconButton(
            ctx, rect, 'close', st, { active: false }
          )
        }
      })
    ])
  }
