import { boxNode, column, overlay, row, spacerNode } from 'ridgetop/ui'
import type { CanvasWidgetDrawState, LayoutNode, LayoutRect } from 'ridgetop/ui'
import { drawButton, drawDiscoveryTipCard, drawIconButton, drawOtaUpdateBanner, drawPanel, drawTutorialSpotlightBackdrop, measureText, COLOR, RADIUS } from '../ui-art.ts'
import { uiCopy } from '../viewport-profile.ts'
import type { ViewportProfile } from '../viewport-profile.ts'
import { getGuidedStepActionPrompt, getGuidedStepBody, getGuidedStepHotkey, getTutorialSteps } from '../discovery-tips.ts'
import type { DiscoveryTipScreen, DiscoveryTipSpec, GuidedTutorialStep } from '../discovery-tips.ts'
import { dismissOtaBanner, formatShortOtaVersion, getVisibleOtaUpdate } from '../ota-ui.ts'
import { advanceGuidedTutorial, getViewportProfile, prefersReducedMotion, retreatGuidedTutorial, skipAllTipsNow, syncGuidedTutorialStep, triggerOtaRestart } from '../app/session.ts'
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

  function resolveTutorialSpotlightRect(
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

  function computeTutorialCardPlacement(
    w: number,
    h: number,
    cardW: number,
    cardH: number,
    spotlight: LayoutRect | null,
    vp: ViewportProfile
  ): { x: number; y: number } {
    const padX = vp.isPortraitPhone ? Math.max(8, vp.safeArea.left + 2) : Math.max(10, vp.safeArea.left + 8)
    const padRight = vp.isPortraitPhone ? Math.max(8, vp.safeArea.right + 2) : Math.max(10, vp.safeArea.right + 8)
    const padTop = Math.max(10, vp.safeArea.top + 8)
    const padBot = Math.max(10, vp.safeArea.bottom + 8)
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

    const gap = 16
    const spotCx = spotlight.x + spotlight.width * 0.5
    const spotCy = spotlight.y + spotlight.height * 0.5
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
    const cardH = Math.min(h - 24, baseH + (actionPrompt ? (compact ? 26 : 30) : 0))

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

    const cardPos = computeTutorialCardPlacement(w, h, cardW, cardH, initialSpotlight, vp)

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
          type: 'panel',
          scrim: true,
          blocksPointer: true,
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
              actionPrompt: fittedPrompt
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
