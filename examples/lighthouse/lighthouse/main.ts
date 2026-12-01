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

  function buildUiTree(w: number) {
    const compact = w < 640
    const canBuy = hasAffordableUpgrade()

    if (screen === 'title') {
      const hasSave = Boolean(existingSave && (existingSave.totalEarned ?? 0) > 25)
      const titleAlign = compact ? 'center' : 'left'
      return overlay({ id: 'root', style: { anchor: 'fill' } }, [
        column({
          id: 'title-card',
          style: {
            anchor: compact ? 'center' : 'top-left',
            width: Math.min(w - 32, 396),
            inset: compact ? 16 : 44,
            padding: 24,
            gap: 10,
            respectSafeArea: true
          },
          widget: { type: 'panel' }
        }, [
          boxNode({ id: 't-kicker', style: { height: 18 }, widget: { type: 'text', text: 'COASTAL LIGHTHOUSE KEEPER', size: 11, weight: 800, color: '#84f2d8', align: titleAlign, mono: true } }),
          boxNode({ id: 't-title', style: { height: 42 }, widget: { type: 'text', text: 'TIDEWATCH', size: compact ? 30 : 36, weight: 900, align: titleAlign } }),
          boxNode({
            id: 't-desc',
            style: { height: 56 },
            widget: {
              type: 'text',
              text: 'Gather coastal salvage at low tide, keep the lighthouse lit through fog and gales, guide passing ships, and upgrade your gear.',
              size: 13,
              color: ui.theme.muted,
              align: titleAlign,
              wrap: true
            }
          }),
          spacerNode(4),
          boxNode({
            id: 'lh-play',
            style: { height: 46 },
            widget: { type: 'button', label: hasSave ? `Continue Watch (Day ${state.day} · ${state.coins}g)` : 'Begin Watch', primary: true, onPress: () => startWatch(false) }
          }),
          boxNode({
            id: 'lh-new',
            hidden: !hasSave,
            style: { height: 40 },
            widget: { type: 'button', label: 'Start Fresh Watch', onPress: () => startWatch(true) }
          }),
          spacerNode(2),
          boxNode({
            id: 't-controls',
            style: { height: 34 },
            widget: { type: 'text', text: 'WASD / Arrows / Drag to Move\nE Workshop  ·  M Music  ·  Esc Pause', size: 11, color: ui.theme.muted, align: titleAlign, wrap: true, mono: true }
          })
        ])
      ])
    }

    if (screen === 'shop') {
      const cardW = Math.min(w - 28, 620)
      const rows = []
      for (let i = 0; i < UPGRADES.length; i += 2) {
        const pair = UPGRADES.slice(i, i + 2)
        rows.push(row({ id: `shop-row-${i}`, style: { gap: 10 } }, pair.map(spec => {
          const lv = state.upgrades[spec.id]
          const maxed = lv >= spec.maxLevel
          const cost = upgradeCost(spec, lv)
          const affordable = !maxed && state.coins >= cost
          return boxNode({
            id: `lh-upg-${spec.id}`,
            style: { grow: 1, height: 66 },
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
          style: { anchor: 'center', width: cardW, padding: 20, gap: 10 },
          widget: { type: 'panel' }
        }, [
          row({ id: 'shop-head', style: { height: 32, align: 'center', gap: 10 } }, [
            boxNode({ id: 'shop-title', style: { grow: 1, height: 28 }, widget: { type: 'text', text: 'KEEPER WORKSHOP & GEAR', size: 19, weight: 800 } }),
            boxNode({ id: 'shop-coins', style: { width: 120, height: 28 }, widget: { type: 'text', text: `${state.coins}g`, size: 18, weight: 800, color: '#ffe17a', align: 'right', mono: true } })
          ]),
          boxNode({
            id: 'shop-sub',
            style: { height: 20 },
            widget: { type: 'text', text: `Goal: Upgrade Fresnel Lens to Lv 5 or guide 8 ships (Guided: ${state.shipsGuided}/8)`, size: 12, color: ui.theme.muted }
          }),
          ...rows,
          spacerNode(2),
          boxNode({
            id: 'lh-shop-close',
            style: { height: 42 },
            widget: { type: 'button', label: 'Back to Island (E)', onPress: () => setScreen('playing') }
          })
        ])
      ])
    }

    if (screen === 'paused' || screen === 'victory') {
      const isWin = screen === 'victory'
      return overlay({ id: 'root', style: { anchor: 'fill' } }, [
        boxNode({ id: 'pause-scrim', style: { anchor: 'fill' }, widget: { type: 'panel', scrim: true } }),
        column({
          id: 'pause-card',
          style: { anchor: 'center', width: Math.min(w - 32, 370), padding: 22, gap: 10 },
          widget: { type: 'panel' }
        }, [
          boxNode({ id: 'p-head', style: { height: 32 }, widget: { type: 'text', text: isWin ? 'MASTER KEEPER!' : 'WATCH PAUSED', size: 22, weight: 800, align: 'center', color: isWin ? '#ffe588' : ui.theme.text } }),
          boxNode({
            id: 'p-stats',
            style: { height: 42 },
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
          boxNode({
            id: 'lh-mute',
            style: { height: 40 },
            widget: { type: 'button', label: audio.isMuted() ? 'Audio: MUTED' : 'Audio: ON', onPress: toggleMute }
          }),
          boxNode({
            id: 'lh-music',
            style: { height: 40 },
            widget: { type: 'button', label: audio.isMusicEnabled() ? 'Music: ON' : 'Music: OFF', onPress: toggleMusic }
          }),
          boxNode({
            id: 'lh-new',
            style: { height: 40 },
            widget: { type: 'button', label: 'Reset & New Watch', onPress: () => startWatch(true) }
          })
        ])
      ])
    }

    // Playing HUD buttons (top-right corner — gauges & world popups paint on #lh-ui underlay)
    const btnH = compact ? 38 : 42
    return overlay({ id: 'root', style: { anchor: 'fill' } }, [
      row({
        id: 'top-actions',
        style: { anchor: 'top-right', inset: 12, gap: 8, align: 'center', respectSafeArea: true }
      }, [
        boxNode({
          id: 'lh-shop',
          style: { width: compact ? 88 : 118, height: btnH },
          widget: {
            type: 'button',
            label: canBuy ? 'Gear * (E)' : 'Gear (E)',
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
          style: { width: compact ? 76 : 96, height: btnH },
          widget: { type: 'button', label: audio.isMusicEnabled() ? 'Music ON' : 'Music OFF', onPress: toggleMusic }
        }),
        boxNode({
          id: 'lh-menu',
          style: { width: compact ? 62 : 74, height: btnH },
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

    // 2. Top-left Keeper Status Card (Coins, Pack, Ships, Fuel, Warmth)
    const cardW = compact ? Math.min(w - 24, 248) : 348
    const cardH = compact ? 96 : 92
    p.panel(12, 12, cardW, cardH, { fill: '#10222ceb', stroke: '#76aeb099', radius: 8 })
    const cap = carryCapFor(state.upgrades.pack)
    p.text('GOLD', 24, 20, { fill: '#9bc0c2', size: 9, weight: 800, mono: true })
    p.text(`${state.coins}g`, 24, 31, { fill: '#ffe17a', size: 15, weight: 800, mono: true })

    const packX = compact ? 132 : 136
    p.text('PACK', packX, 20, { fill: '#9bc0c2', size: 9, weight: 800, mono: true })
    p.text(`${state.player.carry.length}/${cap}`, packX, 31, {
      fill: state.player.carry.length >= cap ? '#ff937d' : '#9cf2dc', size: 15, weight: 800, mono: true
    })

    if (!compact) {
      p.text('SHIPS', 246, 20, { fill: '#9bc0c2', size: 9, weight: 800, mono: true })
      p.text(`${state.shipsGuided}/8`, 246, 31, { fill: '#c8eef5', size: 15, weight: 800, mono: true })
    }

    p.panel(24, 52, cardW - 24, 1, { fill: '#5a889044', radius: 0 })

    const barW = compact ? 106 : 148
    const fuelColor = state.fuel < 25 ? '#e85d4a' : '#f2bb52'
    paintGauge(p, 24, 60, barW, state.fuel / 100, fuelColor, 'LAMP', `${Math.round(state.fuel)}%`, state.fuel < 25 ? '#ff9c8a' : '#f5d48a')

    const warmColor = state.player.warmth < 30 ? '#6bb7f5' : '#f0894a'
    paintGauge(p, 24 + barW + 16, 60, barW, state.player.warmth / 100, warmColor, 'WARMTH', `${Math.round(state.player.warmth)}%`, state.player.warmth < 30 ? '#9cd3ff' : '#f6b48a')

    // 3. Bottom-left Tide & Weather Telemetry Card
    const weatherMeta = WEATHER_LABELS[state.weather]
    const tideMeta = TIDE_LABELS[state.tidePhase]
    const tideNorm = Math.max(0, Math.min(1, (state.tideLevel + 0.22) / 0.72))
    const envW = compact ? 212 : 258
    p.panel(12, h - 82, envW, 70, { fill: '#10222ceb', stroke: '#76aeb099', radius: 8 })
    p.text(`DAY ${state.day}`, 24, h - 72, { fill: '#f5f2e1', size: 11, weight: 800, mono: true })
    p.text(weatherMeta.text, 12 + envW - 12, h - 72, { fill: weatherMeta.color, size: 11, weight: 800, align: 'right', mono: true })
    p.panel(24, h - 55, envW - 24, 1, { fill: '#5a889044', radius: 0 })
    paintGauge(p, 24, h - 47, envW - 24, tideNorm, tideMeta.color, tideMeta.text, `${Math.round(tideNorm * 100)}%`, tideMeta.color)

    // 4. Centered Event Banner (top-center on wide viewports so it never covers the lighthouse lantern)
    if (state.banner && screen === 'playing') {
      const wide = w >= 980
      const bw = Math.min(wide ? w - 700 : w - 40, Math.max(260, state.banner.text.length * 8.2 + 32))
      const bx = (w - bw) / 2
      const by = wide ? 16 : compact ? 116 : 112
      p.panel(bx, by, bw, 32, { fill: '#10212bed', stroke: state.banner.color, radius: 7 })
      p.text(state.banner.text, w / 2, by + 9, { fill: state.banner.color, size: 12, weight: 800, align: 'center', mono: true, maxWidth: bw - 20 })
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
    ui.sync(w => buildUiTree(w), {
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
