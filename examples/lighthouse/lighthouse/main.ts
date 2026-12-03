import {
  bindActionControls, bindVirtualStick, createGamePage, createLowPolyRenderer, fixedLoop
} from 'ridgetop'
import type { HudPainter } from 'ridgetop'
import { boxNode, column, createCanvasUi, createUiTheme, overlay, row, spacerNode } from 'ridgetop/ui'
import { isTestingPaused } from 'ridgetop/testing'
import { createLighthouseAudio } from './audio.ts'
import { createLighthouseScene } from './scene.ts'
import {
  buyUpgrade, canBuyUpgrade, clearSave, createInitialState, loadSave, persistSave, stepGame
} from './simulation.ts'
import {
  LIGHTHOUSE_POS, PADS, UPGRADES, carryCapFor, islandHeight, upgradeCost
} from './types.ts'
import type { GameState, MoveInput, UpgradeId } from './types.ts'

type Screen = 'title' | 'playing' | 'shop' | 'paused' | 'victory'
type Action = 'left' | 'right' | 'up' | 'down' | 'shop' | 'music'

const WEATHER_LABELS = {
  clear: { text: 'CLEAR SKIES', color: '#8de2f5' },
  fog: { text: 'COASTAL FOG', color: '#cfe3e6' },
  rain: { text: 'SQUALL RAIN', color: '#8cbef2' },
  storm: { text: 'GALE STORM', color: '#ff966b' }
} as const

const TIDE_LABELS = {
  low: { text: 'LOW TIDE', color: '#84f2d8' },
  rising: { text: 'TIDE RISING', color: '#78c9eb' },
  high: { text: 'HIGH TIDE', color: '#ffd980' },
  ebbing: { text: 'TIDE EBBING', color: '#9ed9c8' }
} as const

async function start() {
  const page = createGamePage()
  const { element } = page

  const stage = element<HTMLCanvasElement>('lh-stage')
  const uiCanvas = element<HTMLCanvasElement>('lh-ui')

  const renderer = await createLowPolyRenderer(stage, {
    backend: page.requestedBackend(),
    canvasDepth: true,
    lighting: { direction: [-0.45, 0.82, 0.36], ambient: 0.50 }
  })
  const scene = createLighthouseScene(renderer)
  const audio = createLighthouseAudio()

  const existingSave = loadSave(page.storage)
  let state: GameState = createInitialState(1337, existingSave)
  let screen: Screen = 'title'
  let hudRev = 0
  let saveTimer = 0
  let victoryShown = state.victoryClaimed

  function hasAffordableUpgrade(): boolean {
    return UPGRADES.some(spec => canBuyUpgrade(state, spec.id))
  }

  function setScreen(next: Screen) {
    screen = next
    controls.clear()
    stick.clear()
    ui.invalidate()
    hudRev++
  }

  function startWatch(fresh = false) {
    audio.unlock()
    if (fresh) {
      clearSave(page.storage)
      state = createInitialState((Date.now() & 0xffff) || 1337)
      victoryShown = false
      persistSave(page.storage, state)
    }
    setScreen('playing')
    renderer.canvas.focus()
  }

  function togglePause() {
    if (screen === 'playing') setScreen('paused')
    else if (screen === 'paused' || screen === 'shop' || screen === 'victory') {
      setScreen('playing')
      renderer.canvas.focus()
    }
  }

  const controls = bindActionControls<Action>({
    keys: {
      ArrowLeft: 'left', KeyA: 'left',
      ArrowRight: 'right', KeyD: 'right',
      ArrowUp: 'up', KeyW: 'up',
      ArrowDown: 'down', KeyS: 'down',
      KeyE: 'shop',
      KeyM: 'music'
    },
    gamepad: {
      left: [{ button: 14 }, { axis: 0, direction: -1, threshold: 0.25 }],
      right: [{ button: 15 }, { axis: 0, direction: 1, threshold: 0.25 }],
      up: [{ button: 12 }, { axis: 1, direction: -1, threshold: 0.25 }],
      down: [{ button: 13 }, { axis: 1, direction: 1, threshold: 0.25 }],
      shop: [{ button: 2 }, { button: 3 }]
    },
    enabled: () => screen === 'playing',
    onPause: togglePause,
    onGesture: audio.unlock,
    onPress(action) {
      if (action === 'shop') {
        if (screen === 'playing') setScreen('shop')
      } else if (action === 'music') {
        audio.setMusic(!audio.isMusicEnabled())
        ui.invalidate()
      }
    }
  })

  const shopKeyController = new AbortController()
  window.addEventListener('keydown', event => {
    if (event.defaultPrevented || isTestingPaused() || event.repeat || screen !== 'shop') return
    if (event.code === 'KeyE' && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault()
      setScreen('playing')
      renderer.canvas.focus()
    }
  }, { signal: shopKeyController.signal })

  function purchaseUpgrade(id: UpgradeId) {
    audio.unlock()
    if (buyUpgrade(state, id)) {
      persistSave(page.storage, state)
      hudRev++
      ui.invalidate()
      if (state.victory && !victoryShown) {
        victoryShown = true
        setScreen('victory')
      }
    }
  }

  function toggleMusic() {
    audio.unlock()
    audio.setMusic(!audio.isMusicEnabled())
    ui.invalidate()
  }

  function toggleMute() {
    audio.unlock()
    audio.setMuted(!audio.isMuted())
    ui.invalidate()
  }

  const ui = createCanvasUi(uiCanvas, {
    theme: createUiTheme({
      uiSurface: '#13252ee8',
      uiSurfaceAlt: '#1e3945f4',
      uiTop: '#3a627088',
      uiBorder: '#6ea3a699',
      accent: '#f0b154',
      accentText: '#142026',
      light: '#f5f2e1',
      muted: '#b5d0d1',
      scrim: '#09141cc4'
    }),
    safeArea: { top: 10, right: 10, bottom: 10, left: 10 },
    keyboardEnabled: () => screen !== 'playing',
    onBack: () => {
      if (screen === 'shop' || screen === 'paused' || screen === 'victory') setScreen('playing')
    }
  })

  // Drag / virtual stick steering powered by Ridgetop's `bindVirtualStick`
  const stick = bindVirtualStick(uiCanvas, {
    enabled: () => screen === 'playing',
    isBlocked: (x, y) => Boolean(ui.hitTest(x, y)),
    onGesture: audio.unlock,
    cameraYaw: 0.42
  })

  function readMoveInput(): MoveInput {
    let x = 0, z = 0
    if (controls.active('left')) x -= 1
    if (controls.active('right')) x += 1
    if (controls.active('up')) z -= 1
    if (controls.active('down')) z += 1
    if (x === 0 && z === 0) {
      const sv = stick.vector()
      if (sv.x !== 0 || sv.z !== 0) return sv
    }
    return { x, z }
  }

  function buildUiTree(w: number, h: number) {
    const compact = w < 640
    const short = h <= 450
    const canBuy = hasAffordableUpgrade()

    if (screen === 'title') {
      const hasSave = Boolean(existingSave && (existingSave.totalEarned ?? 0) > 25)
      const titleAlign = compact || short ? 'center' : 'left'
      return overlay({ id: 'root', style: { anchor: 'fill' } }, [
        column({
          id: 'title-card',
          style: {
            anchor: compact || short ? 'center' : 'top-left',
            width: Math.min(w - 24, short ? 460 : 396),
            inset: compact || short ? 10 : 44,
            padding: short ? 14 : 24,
            gap: short ? 6 : 10,
            respectSafeArea: true,
            overflow: 'scroll'
          },
          widget: { type: 'panel' }
        }, [
          boxNode({ id: 't-kicker', style: { height: 18 }, widget: { type: 'text', text: 'COASTAL LIGHTHOUSE KEEPER', size: 11, weight: 800, color: '#84f2d8', align: titleAlign, mono: true } }),
          boxNode({ id: 't-title', style: { height: short ? 34 : 42 }, widget: { type: 'text', text: 'TIDEWATCH', size: short ? 28 : compact ? 30 : 36, weight: 900, align: titleAlign } }),
          boxNode({
            id: 't-desc',
            style: { height: short ? 38 : 56 },
            widget: {
              type: 'text',
              text: 'Gather coastal salvage at low tide, keep the lighthouse lit through fog and gales, guide passing ships, and upgrade your gear.',
              size: short ? 12 : 13,
              color: ui.theme.muted,
              align: titleAlign,
              wrap: true
            }
          }),
          ...(short ? [] : [spacerNode(4)]),
          boxNode({
            id: 'lh-play',
            style: { height: 46 },
            widget: { type: 'button', label: hasSave ? `Continue Watch (Day ${state.day} · ${state.coins}g)` : 'Begin Watch', primary: true, onPress: () => startWatch(false) }
          }),
          boxNode({
            id: 'lh-new',
            hidden: !hasSave,
            style: { height: 44 },
            widget: { type: 'button', label: 'Start Fresh Watch', onPress: () => startWatch(true) }
          }),
          ...(short ? [] : [spacerNode(2)]),
          boxNode({
            id: 't-controls',
            style: { height: short ? 28 : 34 },
            widget: { type: 'text', text: 'WASD / Arrows / Drag to Move\nE Workshop  ·  M Music  ·  Esc Pause', size: 11, color: ui.theme.muted, align: titleAlign, wrap: true, mono: true }
          })
        ])
      ])
    }

    if (screen === 'shop') {
      const cols = short && w >= 540 ? 3 : 2
      const cardW = Math.min(w - 20, cols === 3 ? 740 : 620)
      const upgH = short ? 58 : 66
      const rows = []
      for (let i = 0; i < UPGRADES.length; i += cols) {
        const group = UPGRADES.slice(i, i + cols)
        rows.push(row({ id: `shop-row-${i}`, style: { gap: short ? 8 : 10 } }, group.map(spec => {
          const lv = state.upgrades[spec.id]
          const maxed = lv >= spec.maxLevel
          const cost = upgradeCost(spec, lv)
          const affordable = !maxed && state.coins >= cost
          return boxNode({
            id: `lh-upg-${spec.id}`,
            style: { grow: 1, height: upgH },
            widget: {
              type: 'button',
              label: `${spec.name} ${maxed ? 'MAX' : `Lv${lv}→${lv + 1}`}`,
              subtitle: maxed ? spec.describe(lv) : `${cost}g · ${spec.short}`,
              pips: { filled: lv, total: spec.maxLevel },
              primary: affordable,
              disabled: !affordable,
              onPress: () => purchaseUpgrade(spec.id)
            }
          })
        })))
      }

      return overlay({ id: 'root', style: { anchor: 'fill' } }, [
        boxNode({ id: 'shop-scrim', style: { anchor: 'fill' }, widget: { type: 'panel', scrim: true } }),
        column({
          id: 'shop-modal',
          style: {
            anchor: 'center',
            width: cardW,
            inset: 8,
            padding: short ? 12 : compact ? 14 : 20,
            gap: short ? 6 : 10,
            respectSafeArea: true,
            overflow: 'scroll'
          },
          widget: { type: 'panel' }
        }, [
          row({ id: 'shop-head', style: { height: short ? 26 : 32, align: 'center', gap: 10 } }, [
            boxNode({ id: 'shop-title', style: { grow: 1, height: short ? 24 : 28 }, widget: { type: 'text', text: compact ? 'WORKSHOP & GEAR' : 'KEEPER WORKSHOP & GEAR', size: compact ? 15 : short ? 17 : 19, weight: 800 } }),
            boxNode({ id: 'shop-coins', style: { width: compact ? 84 : 120, height: short ? 24 : 28 }, widget: { type: 'text', text: `${state.coins}g`, size: compact ? 16 : 18, weight: 800, color: '#ffe17a', align: 'right', mono: true } })
          ]),
          boxNode({
            id: 'shop-sub',
            style: { height: compact ? 28 : short ? 18 : 20 },
            widget: { type: 'text', text: `Goal: Upgrade Fresnel Lens to Lv 5 or guide 8 ships (Guided: ${state.shipsGuided}/8)`, size: compact || short ? 11 : 12, color: ui.theme.muted, wrap: true }
          }),
          ...rows,
          ...(short ? [] : [spacerNode(2)]),
          boxNode({
            id: 'lh-shop-close',
            style: { height: 44 },
            widget: { type: 'button', label: 'Back to Island (E)', onPress: () => setScreen('playing') }
          })
        ])
      ])
    }

    if (screen === 'paused' || screen === 'victory') {
      const isWin = screen === 'victory'
      const muteBtn = boxNode({
        id: 'lh-mute',
        style: { ...(short ? { grow: 1 } : {}), height: 44 },
        widget: { type: 'button', label: audio.isMuted() ? 'Audio: MUTED' : 'Audio: ON', onPress: toggleMute }
      })
      const musicBtn = boxNode({
        id: 'lh-music',
        style: { ...(short ? { grow: 1 } : {}), height: 44 },
        widget: { type: 'button', label: audio.isMusicEnabled() ? 'Music: ON' : 'Music: OFF', onPress: toggleMusic }
      })
      return overlay({ id: 'root', style: { anchor: 'fill' } }, [
        boxNode({ id: 'pause-scrim', style: { anchor: 'fill' }, widget: { type: 'panel', scrim: true } }),
        column({
          id: 'pause-card',
          style: {
            anchor: 'center',
            width: Math.min(w - 24, 370),
            inset: 8,
            padding: short ? 14 : 22,
            gap: short ? 8 : 10,
            respectSafeArea: true,
            overflow: 'scroll'
          },
          widget: { type: 'panel' }
        }, [
          boxNode({ id: 'p-head', style: { height: short ? 28 : 32 }, widget: { type: 'text', text: isWin ? 'MASTER KEEPER!' : 'WATCH PAUSED', size: short ? 20 : 22, weight: 800, align: 'center', color: isWin ? '#ffe588' : ui.theme.text } }),
          boxNode({
            id: 'p-stats',
            style: { height: short ? 34 : 42 },
            widget: {
              type: 'text',
              text: isWin
                ? `You guided ${state.shipsGuided} ships and earned ${state.totalEarned}g across ${state.day} tides!`
                : `Day ${state.day} · Gold: ${state.coins}g · Ships Guided: ${state.shipsGuided}`,
              size: 13,
              color: ui.theme.muted,
              align: 'center',
              wrap: true
            }
          }),
          boxNode({
            id: isWin ? 'lh-continue' : 'lh-resume',
            style: { height: 44 },
            widget: { type: 'button', label: isWin ? 'Keep Watching (Endless)' : 'Resume Watch', primary: true, onPress: () => setScreen('playing') }
          }),
          ...(short
            ? [row({ id: 'pause-audio-row', style: { gap: 8 } }, [muteBtn, musicBtn])]
            : [muteBtn, musicBtn]),
          boxNode({
            id: 'lh-new',
            style: { height: 44 },
            widget: { type: 'button', label: 'Reset & New Watch', onPress: () => startWatch(true) }
          })
        ])
      ])
    }

    // Playing HUD buttons (full-width top bar on narrow portrait so it never overlaps Keeper Status Card)
    const btnH = 44
    const tightLandscape = !compact && w < 760
    return overlay({ id: 'root', style: { anchor: 'fill' } }, [
      row({
        id: 'top-actions',
        style: compact
          ? { anchor: 'top', width: Math.min(w - 16, 420), inset: 8, gap: 6, align: 'center', respectSafeArea: true }
          : { anchor: 'top-right', inset: short ? 8 : 12, gap: short ? 6 : 8, align: 'center', respectSafeArea: true }
      }, [
        boxNode({
          id: 'lh-shop',
          style: compact
            ? { grow: 1, height: btnH }
            : { width: tightLandscape ? 96 : 118, height: btnH },
          widget: {
            type: 'button',
            label: compact || tightLandscape
              ? (canBuy ? 'Gear *' : 'Gear')
              : (canBuy ? 'Gear * (E)' : 'Gear (E)'),
            primary: canBuy || state.activePad === 'shop',
            onPress: () => {
              audio.unlock()
              if (screen === 'playing') setScreen('shop')
              else if (screen === 'shop') setScreen('playing')
            }
          }
        }),
        boxNode({
          id: 'lh-music',
          style: { width: compact ? 92 : tightLandscape ? 88 : 96, height: btnH },
          widget: { type: 'button', label: audio.isMusicEnabled() ? 'Music ON' : 'Music OFF', onPress: toggleMusic }
        }),
        boxNode({
          id: 'lh-menu',
          style: { width: compact ? 72 : tightLandscape ? 68 : 74, height: btnH },
          widget: { type: 'button', label: 'Menu', onPress: () => { audio.unlock(); togglePause() } }
        })
      ])
    ])
  }

  function paintGauge(p: HudPainter, x: number, y: number, w: number, ratio: number, fill: string, label: string, valueText: string, labelColor = '#d6e9e8') {
    const clamped = Math.max(0, Math.min(1, ratio))
    p.text(label, x, y, { fill: labelColor, size: 10, weight: 800, mono: true })
    if (valueText) {
      p.text(valueText, x + w, y, { fill: '#f7f5e8', size: 10, weight: 800, align: 'right', mono: true })
    }
    const barY = y + 14
    const barH = 9
    p.panel(x, barY, w, barH, { fill: '#08151cd9', stroke: '#5a889066', radius: 4 })
    if (clamped > 0.01) {
      p.panel(x + 1.5, barY + 1.5, Math.max(5, (w - 3) * clamped), barH - 3, { fill, radius: 3 })
    }
  }

  function paintHud(p: HudPainter) {
    if (screen === 'title') return
    const w = p.width
    const h = p.height
    const compact = w < 640
    const short = h <= 450
    const rawSafe = 'safeArea' in ui ? ui.safeArea : undefined
    const safe = rawSafe && typeof rawSafe === 'object'
      ? {
          top: 'top' in rawSafe && typeof rawSafe.top === 'number' ? rawSafe.top : 10,
          right: 'right' in rawSafe && typeof rawSafe.right === 'number' ? rawSafe.right : 10,
          bottom: 'bottom' in rawSafe && typeof rawSafe.bottom === 'number' ? rawSafe.bottom : 10,
          left: 'left' in rawSafe && typeof rawSafe.left === 'number' ? rawSafe.left : 10
        }
      : { top: 10, right: 10, bottom: 10, left: 10 }

    // 1. Diegetic world-space pad labels & floating popups (projected via `worldToScreen`!)
    if (screen === 'playing') {
      for (const pad of PADS) {
        const lift = pad.id === 'brazier' ? 1.55 : pad.id === 'fuel' ? 1.15 : 0.95
        const py = islandHeight(pad.x, pad.z) + lift
        const pt = scene.projectScreen(pad.x, py, pad.z, w, h)
        if (!pt) continue
        const active = pad.id === 'shop' && state.activePad === 'shop'
        const label = active ? '[E] OPEN GEAR' : pad.label
        const tw = Math.max(70, label.length * 7.2 + 16)
        p.panel(pt.x - tw / 2, pt.y - 11, tw, 21, {
          fill: active ? '#1b3540e8' : '#0e1f28cc',
          stroke: active ? '#f0b154cc' : '#85babaa0',
          radius: 5
        })
        p.text(label, pt.x, pt.y - 5, { fill: active ? '#ffe8a8' : '#f2f7ec', size: 10, weight: 700, align: 'center', mono: true })
      }

      // Low fuel alert floating near lighthouse top
      if (state.fuel < 28) {
        const pt = scene.projectScreen(LIGHTHOUSE_POS.x, 7.6, LIGHTHOUSE_POS.z, w, h)
        if (pt) {
          const flash = Math.sin(state.time * 8) > 0
          p.panel(pt.x - 56, pt.y - 12, 112, 22, { fill: flash ? '#c93f32e0' : '#4a1d1ae0', stroke: '#ffaa88', radius: 5 })
          p.text(state.lampLit ? 'LOW FUEL!' : 'BEACON DARK!', pt.x, pt.y - 6, { fill: '#fff5e4', size: 11, weight: 800, align: 'center', mono: true })
        }
      }

      // Floating resource/coin popups
      for (const pop of state.popups) {
        const pt = scene.projectScreen(pop.x, pop.y, pop.z, w, h)
        if (!pt) continue
        p.text(pop.text, pt.x + 1, pt.y + 1, { fill: '#09131acc', size: 13, weight: 800, align: 'center', mono: true })
        p.text(pop.text, pt.x, pt.y, { fill: pop.color, size: 13, weight: 800, align: 'center', mono: true })
      }
    }

    // 2. Keeper Status Card (Coins, Pack, Ships, Fuel, Warmth)
    // On narrow portrait (<640px), stacked cleanly below `top-actions` so they never collide.
    const margin = compact || short ? 8 : 12
    const availW = Math.max(200, w - safe.left - safe.right - margin * 2)
    const cardW = compact ? Math.min(availW, 420) : w < 760 ? Math.min(248, availW) : 348
    const cardH = compact ? 88 : short ? 86 : 92
    const cardX = compact ? Math.round(safe.left + (w - safe.left - safe.right - cardW) / 2) : safe.left + margin
    const cardY = compact ? safe.top + 60 : safe.top + margin
    p.panel(cardX, cardY, cardW, cardH, { fill: '#10222ceb', stroke: '#76aeb099', radius: 8 })
    const cap = carryCapFor(state.upgrades.pack)
    const showShips = cardW >= 290
    const colStep = showShips ? Math.floor((cardW - 24) / 3) : Math.floor((cardW - 24) / 2)
    p.text('GOLD', cardX + 12, cardY + 8, { fill: '#9bc0c2', size: 9, weight: 800, mono: true })
    p.text(`${state.coins}g`, cardX + 12, cardY + 19, { fill: '#ffe17a', size: 15, weight: 800, mono: true })

    const packX = cardX + 12 + colStep
    p.text('PACK', packX, cardY + 8, { fill: '#9bc0c2', size: 9, weight: 800, mono: true })
    p.text(`${state.player.carry.length}/${cap}`, packX, cardY + 19, {
      fill: state.player.carry.length >= cap ? '#ff937d' : '#9cf2dc', size: 15, weight: 800, mono: true
    })

    if (showShips) {
      const shipsX = cardX + 12 + colStep * 2
      p.text('SHIPS', shipsX, cardY + 8, { fill: '#9bc0c2', size: 9, weight: 800, mono: true })
      p.text(`${state.shipsGuided}/8`, shipsX, cardY + 19, { fill: '#c8eef5', size: 15, weight: 800, mono: true })
    }

    p.panel(cardX + 12, cardY + 40, cardW - 24, 1, { fill: '#5a889044', radius: 0 })

    const barGap = 16
    const barW = Math.max(72, Math.floor((cardW - 24 - barGap) / 2))
    const gaugeY = cardY + 48
    const fuelColor = state.fuel < 25 ? '#e85d4a' : '#f2bb52'
    paintGauge(p, cardX + 12, gaugeY, barW, state.fuel / 100, fuelColor, 'LAMP', `${Math.round(state.fuel)}%`, state.fuel < 25 ? '#ff9c8a' : '#f5d48a')

    const warmColor = state.player.warmth < 30 ? '#6bb7f5' : '#f0894a'
    paintGauge(p, cardX + 12 + barW + barGap, gaugeY, barW, state.player.warmth / 100, warmColor, 'WARMTH', `${Math.round(state.player.warmth)}%`, state.player.warmth < 30 ? '#9cd3ff' : '#f6b48a')

    // 3. Bottom-left Tide & Weather Telemetry Card
    const weatherMeta = WEATHER_LABELS[state.weather]
    const tideMeta = TIDE_LABELS[state.tidePhase]
    const tideNorm = Math.max(0, Math.min(1, (state.tideLevel + 0.22) / 0.72))
    const envW = compact ? Math.min(220, availW) : short ? 228 : 258
    const envH = short ? 64 : 70
    const envX = safe.left + margin
    const envY = h - safe.bottom - margin - envH
    p.panel(envX, envY, envW, envH, { fill: '#10222ceb', stroke: '#76aeb099', radius: 8 })
    p.text(`DAY ${state.day}`, envX + 12, envY + 10, { fill: '#f5f2e1', size: 11, weight: 800, mono: true })
    p.text(weatherMeta.text, envX + envW - 12, envY + 10, { fill: weatherMeta.color, size: 11, weight: 800, align: 'right', mono: true })
    p.panel(envX + 12, envY + 27, envW - 24, 1, { fill: '#5a889044', radius: 0 })
    paintGauge(p, envX + 12, envY + (short ? 32 : 35), envW - 24, tideNorm, tideMeta.color, tideMeta.text, `${Math.round(tideNorm * 100)}%`, tideMeta.color)

    // 4. Centered Event Banner (top-center on wide viewports so it never covers the lighthouse lantern)
    if (state.banner && screen === 'playing') {
      const wide = w >= 980
      const bw = Math.min(wide ? w - 700 : availW, Math.max(220, state.banner.text.length * 8.2 + 32))
      const bx = safe.left + (w - safe.left - safe.right - bw) / 2
      const by = wide ? safe.top + 16 : cardY + cardH + 8
      p.panel(bx, by, bw, 32, { fill: '#10212bed', stroke: state.banner.color, radius: 7 })
      p.text(state.banner.text, bx + bw / 2, by + 9, { fill: state.banner.color, size: 12, weight: 800, align: 'center', mono: true, maxWidth: bw - 20 })
    }

    // 5. Virtual Drag Joystick indicator (when pointer-dragging)
    const drag = stick.state()
    if (drag.active && screen === 'playing') {
      p.panel(drag.originX - 30, drag.originY - 30, 60, 60, { fill: '#162d3855', stroke: '#9cf2dc99', radius: 30 })
      const dx = drag.currentX - drag.originX
      const dy = drag.currentY - drag.originY
      const d = Math.hypot(dx, dy)
      const clamp = Math.min(28, d)
      const kx = drag.originX + (d > 1 ? (dx / d) * clamp : 0)
      const ky = drag.originY + (d > 1 ? (dy / d) * clamp : 0)
      p.panel(kx - 14, ky - 14, 28, 28, { fill: '#f0b154cc', stroke: '#fff2cc', radius: 14 })
    }
  }

  let lastUiCoins = -1
  let lastUiPad: string | null = null
  let hudTick = 0
  let lastRenderAt: number | undefined

  function syncUi(force = false) {
    const canvas = renderer.canvas
    ui.sync((w, h) => buildUiTree(w, h), {
      width: canvas.clientWidth || canvas.width || 960,
      height: canvas.clientHeight || canvas.height || 540,
      force
    })
  }

  syncUi(true)

  ui.exposeGlobal({
    renderNow: () => syncUi(true),
    getState: () => ({
      screen,
      day: state.day,
      coins: state.coins,
      fuel: Math.round(state.fuel),
      warmth: Math.round(state.player.warmth),
      carry: state.player.carry.length,
      weather: state.weather,
      tidePhase: state.tidePhase,
      shipsGuided: state.shipsGuided,
      upgrades: state.upgrades
    })
  })

  const stop = fixedLoop({
    update(dt) {
      if (screen === 'title') {
        // Animate gentle world preview behind title card
        state.time += dt
        state.beamYaw = (state.beamYaw + dt * 1.1) % (Math.PI * 2)
        audio.update(state, dt, false)
        return
      }
      if (screen !== 'playing') {
        audio.update(state, dt, false)
        return
      }

      stepGame(state, readMoveInput(), dt)
      scene.consumeVfx(state)
      audio.update(state, dt, true)

      if (state.victory && !victoryShown) {
        victoryShown = true
        persistSave(page.storage, state)
        setScreen('victory')
        return
      }

      saveTimer += dt
      if (saveTimer >= 6) {
        saveTimer = 0
        persistSave(page.storage, state)
      }

      if (state.coins !== lastUiCoins || state.activePad !== lastUiPad) {
        lastUiCoins = state.coins
        lastUiPad = state.activePad
        ui.invalidate()
      }
    },
    render(_alpha, now) {
      const rawDt = lastRenderAt === undefined ? 1 / 60 : Math.min(0.05, Math.max(0, (now - lastRenderAt) / 1000))
      lastRenderAt = now
      const renderDt = screen === 'paused' ? 0 : rawDt
      scene.render(state, renderDt, screen === 'title')

      if (screen === 'playing') hudTick++
      const hudKey = screen === 'title'
        ? 'title'
        : screen === 'playing'
          ? `playing:${hudRev}:${hudTick >> 1}`
          : `${screen}:${hudRev}`
      ui.setUnderlay(screen === 'title' ? null : paintHud, hudKey)

      syncUi()
    }
  })

  const stopLifecycle = page.platform.onLifecycle({
    pause() {
      persistSave(page.storage, state)
      controls.clear()
      stick.clear()
      audio.suspend()
    },
    resume() {
      audio.resume()
    },
    dispose() {
      persistSave(page.storage, state)
      shopKeyController.abort()
      stop()
      stopLifecycle()
      page.dispose()
      ui.dispose()
      stick.dispose()
      controls.dispose()
      scene.dispose()
      renderer.dispose()
      audio.close()
    }
  })
}

start().catch(error => console.error(error))
