import { boxNode, column, row, spacerNode } from 'ridgetop/ui'
import type { CanvasWidgetDrawState, LayoutNode, LayoutRect } from 'ridgetop/ui'
import { drawButton, drawDiscoveryTipCard, drawIconButton, drawOtaUpdateBanner, drawPanel, COLOR, RADIUS } from '../ui-art.ts'
import { uiCopy } from '../viewport-profile.ts'
import type { ViewportProfile } from '../viewport-profile.ts'
import { dismissScreenDiscoveryTip, getDiscoveryTipBody, getDiscoveryTipHotkey } from '../discovery-tips.ts'
import type { DiscoveryTipScreen, DiscoveryTipSpec } from '../discovery-tips.ts'
import { dismissOtaBanner, formatShortOtaVersion, getVisibleOtaUpdate } from '../ota-ui.ts'
import { skipAllTipsNow, saveNow, getViewportProfile, triggerOtaRestart } from '../app/session.ts'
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

  export function buildScreenDiscoveryTipNode(s: ScreenSession, 
    screenKey: DiscoveryTipScreen,
    tip: DiscoveryTipSpec,
    vp: ViewportProfile,
    opts: {
      anchor: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'top' | 'bottom'
      width: number
      inset: [number, number]
    }
  ): LayoutNode {
    const compact = vp.isPhone
    const tipBtnH = vp.isTouchPrimary || vp.isPhone ? 32 : 26
    const tipH = compact ? 120 : 126
    const localizedTip: DiscoveryTipSpec = {
      ...tip,
      body: getDiscoveryTipBody(tip, vp.isTouchPrimary),
      hotkeyHint: getDiscoveryTipHotkey(tip, vp.isTouchPrimary)
    }
    return column({
      id: 'discovery-tip-card',
      transition: { preset: 'pop', spring: 'snappy', scale: 0.94 },
      style: {
        anchor: opts.anchor,
        width: opts.width,
        height: tipH,
        inset: opts.inset,
        padding: compact ? [6, 10] : [6, 12],
        gap: 0,
        respectSafeArea: true
      },
      widget: {
        type: 'panel',
        blocksPointer: true,
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawDiscoveryTipCard(ctx, rect, localizedTip, {
          compact,
          queuedCount: s.state.campaign.screenTipQueue?.length ?? 0,
          isTouch: vp.isTouchPrimary
        })
      }
    }, [
      spacerNode(1),
      row({
        id: 'discovery-tip-actions',
        style: { height: tipBtnH, gap: 6, align: 'center' }
      }, [
        boxNode({
          id: 'cs-tip-skip-all',
          style: { width: compact ? 86 : 92, height: tipBtnH },
          widget: {
            type: 'button',
            label: 'Skip Tips',
            onPress: () => {
              s.audio.unlock()
              skipAllTipsNow(s)
            },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
              ctx, rect, 'Skip Tips', st, { variant: 'ghost', size: compact ? 10.5 : 11 }
            )
          }
        }),
        spacerNode(1),
        boxNode({
          id: 'cs-tip-dismiss',
          style: { width: compact ? 84 : 96, height: tipBtnH },
          widget: {
            type: 'button',
            label: 'Got it',
            primary: true,
            onPress: () => {
              s.audio.unlock()
              dismissScreenDiscoveryTip(s.state.campaign, screenKey)
              s.state.sounds.push({ kind: 'card', pitch: 1.06 })
              saveNow(s)
              s.uiDirty = true
              s.hudRev++
            },
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
              ctx,
              rect,
              uiCopy(vp.isTouchPrimary, 'Got it (↵)', 'Got it'),
              st,
              { variant: 'primary', size: compact ? 10.5 : 11.5 }
            )
          }
        })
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
