import { bindActionControls, createGamePage, createLowPolyRenderer, fixedLoop } from 'ridgetop'
import { boxNode, column, createCanvasUi, createUiTheme, overlay, row } from 'ridgetop/ui'
import { createRaceAudio } from './audio.ts'
import { createRace, recover, standings, stepRace } from './race.ts'
import { createRaceScene } from './scene.ts'
import { circuits } from './track.ts'
import { leadingEvent, loadChampionship, recordResult, saveChampionship, unlocked } from './progression.ts'
import { createGarageState } from './garage.ts'
import { createGarageBay } from './garage-art.ts'
import { createSaveBackup } from './save-menu.ts'

const page = createGamePage()
const { element } = page
type Screen = 'home' | 'events' | 'garage' | 'saves' | 'racing' | 'paused' | 'results'
type Action = 'left' | 'right' | 'throttle' | 'brake' | 'drift' | 'recover' | 'pulse' | 'snare'
const resultLabel = ['', '1st', '2nd', '3rd', '4th']
const isHosted = document.body.dataset.hosted === '1' && !page.platform.isNative

function time(seconds: number) {
  const cs = Math.floor(seconds * 100)
  const tail = String(cs % 6000).padStart(4, '0')
  return Math.floor(cs / 6000) + ':' + tail.slice(0, 2) + '.' + tail.slice(2)
}

async function start() {
  const stage = element<HTMLCanvasElement>('race-stage')
  const renderer = await createLowPolyRenderer(stage, { backend: page.requestedBackend() })
  const uiCanvas = element<HTMLCanvasElement>('race-ui')
  const audio = createRaceAudio()

  const progress = loadChampionship(page.storage)
  let saveFailed = !page.storage
  const garage = createGarageState(progress, () => { persist(); ui.invalidate() })
  const saves = createSaveBackup(
    element<HTMLInputElement>('race-save-file'),
    progress,
    next => {
      Object.assign(progress, next)
      prepare(Math.max(0, leadingEvent(progress)))
      const saved = persist()
      ui.invalidate()
      return saved
    },
    () => { ui.invalidate() }
  )
  const preview = createGarageBay(renderer)
  let selected = Math.max(0, leadingEvent(progress))
  let race = createRace(circuits[selected], progress.build)
  let scene = createRaceScene(renderer, race.circuit)
  let screen: Screen = 'home'
  let garageReturn: 'home' | 'events' | 'results' = 'home'
  let result: { place: number; seconds: number; payout: number; qualified: boolean } | undefined
  let countdown = 0
  let queuedPulse = false
  let queuedSnare = false

  function persist() {
    saveFailed = !saveChampionship(page.storage, progress)
    return !saveFailed
  }

  const controls = bindActionControls<Action>({
    keys: {
      ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
      ArrowUp: 'throttle', KeyW: 'throttle', ArrowDown: 'brake', KeyS: 'brake',
      Space: 'drift', KeyR: 'recover', KeyJ: 'pulse', KeyK: 'snare'
    },
    gamepad: {
      left: [{ button: 14 }, { axis: 0, direction: -1, threshold: .3 }],
      right: [{ button: 15 }, { axis: 0, direction: 1, threshold: .3 }],
      throttle: [{ button: 7, threshold: .2 }, { button: 0 }],
      brake: [{ button: 6, threshold: .2 }, { button: 13 }],
      drift: [{ button: 4 }, { button: 1 }],
      pulse: [{ button: 5 }, { button: 2 }],
      snare: [{ button: 3 }],
      recover: [{ button: 8 }]
    },
    enabled: () => screen === 'racing',
    onPause: togglePause,
    onGesture: audio.unlock,
    onPress(action) {
      if (countdown) return
      if (action === 'recover') recover(race.drivers[0], race.circuit)
      else if (action === 'pulse') queuedPulse = true
      else if (action === 'snare') queuedSnare = true
    }
  })

  function setScreen(value: Screen) {
    const wasGarage = screen === 'garage'
    if (value === 'garage' && !wasGarage) preview.invalidate()
    else if (wasGarage && value !== 'garage') scene.invalidate()
    screen = value
    controls.clear()
    ui.clearHolds()
    queuedPulse = queuedSnare = false
    if (screen === 'garage') garage.open()
    if (screen !== 'saves') saves.clear()
    ui.invalidate()
  }

  function prepare(index: number) {
    selected = index
    const circuit = circuits[index]
    if (race.circuit !== circuit) {
      scene.dispose()
      scene = createRaceScene(renderer, circuit)
    }
    race = createRace(circuit, progress.build)
    result = undefined
  }

  function startRace(index = selected) {
    if (!unlocked(progress, index)) return
    audio.unlock()
    prepare(index)
    countdown = 2.5
    setScreen('racing')
    element('race-stage').focus()
  }

  function goHome() {
    const next = leadingEvent(progress)
    prepare(next === -1 ? selected : next)
    setScreen('home')
  }

  function leaveGarage() {
    setScreen(garageReturn)
  }

  function togglePause() {
    if (screen === 'racing') setScreen('paused')
    else if (screen === 'paused') { setScreen('racing'); element('race-stage').focus() }
    else if (screen === 'garage') leaveGarage()
    else if (screen === 'events' || screen === 'results' || screen === 'saves') goHome()
  }

  function openGarage() {
    if (screen === 'home' || screen === 'events' || screen === 'results') {
      garageReturn = screen
      setScreen('garage')
    }
  }

  const ui = createCanvasUi(uiCanvas, {
    theme: createUiTheme({
      uiSurface: '#221a19ee',
      uiSurfaceAlt: '#382924f4',
      uiTop: '#6b473b88',
      uiBorder: '#e2a77380',
      accent: '#f8aa4e',
      accentText: '#1e1410',
      light: '#fff2e2',
      muted: '#d8beaa',
      scrim: '#120e0ec4'
    }),
    safeArea: { top: 12, right: 12, bottom: 12, left: 12 },
    keyboardEnabled: () => screen !== 'racing',
    onBack: togglePause
  })
  page.onTouchChange(() => ui.invalidate())

  function overlayTitleText() {
    if (screen === 'home') return 'Signal Drift'
    if (screen === 'events') return 'Events'
    if (screen === 'paused') return 'Race paused'
    if (screen === 'saves') return 'Save backup'
    if (screen === 'results' && result) {
      return result.qualified && selected === circuits.length - 1 ? 'Champion' : 'Race complete'
    }
    return 'Signal Drift'
  }

  function buildUiTree(w: number, h: number) {
    const compact = w < 620
    const circuit = circuits[selected]
    const status = leadingEvent(progress)
    const racing = screen === 'racing'
    const inGarage = screen === 'garage'
    const inSaves = screen === 'saves'
    const home = screen === 'home'
    const events = screen === 'events'
    const paused = screen === 'paused'
    const results = screen === 'results'
    const qualified = Boolean(results && result?.qualified)
    const showOverlay = home || events || paused || results
    const showTouch = racing && page.touch.matches
    const g = garage.view()

    const overlayKicker = home ? (status < 0 ? 'CHAMPIONSHIP WON' : 'CHAMPIONSHIP')
      : events ? 'CHAMPIONSHIP SCHEDULE'
      : circuit.name.toUpperCase()
    const overlayDesc = home
      ? (status < 0 ? 'You won the Signal Drift Championship. Replay any event from the schedule.' : `${circuit.name} · ${circuit.laps} laps. ${circuit.description}`)
      : events ? 'Meet each event’s finish target to unlock the next circuit.'
      : paused ? `${circuit.name} · ${circuit.laps} laps`
      : result
        ? `${resultLabel[result.place]} place · ${time(result.seconds)} · +${result.payout} credits. ` +
          (qualified ? (selected < circuits.length - 1 ? `${circuits[selected + 1].name} unlocked.` : 'Championship won.') : `Finish ${resultLabel[circuit.qualify]} or better to qualify.`)
        : ''

    return overlay({ id: 'root', style: { anchor: 'fill' } }, [
      // In-race top-right controls
      row({ id: 'race-actions', hidden: !racing, style: { anchor: 'top-right', inset: 14, gap: 8, respectSafeArea: true } }, [
        boxNode({ id: 'race-recover', style: { width: 88, height: 40 }, widget: { type: 'button', label: 'Recover', onPress: () => { if (!countdown) recover(race.drivers[0], race.circuit) } } }),
        boxNode({ id: 'race-pause', style: { width: 78, height: 40 }, widget: { type: 'button', label: 'Pause', onPress: togglePause } })
      ]),

      // Multi-touch driving controls (only on touch devices during racing)
      column({ id: 'touch-left-deck', hidden: !showTouch, style: { anchor: 'bottom-left', inset: 12, gap: 8, respectSafeArea: true } }, [
        row({ id: 'touch-weapons', style: { gap: 8 } }, [
          boxNode({ id: 'touch-pulse', style: { width: 66, height: 46 }, widget: { type: 'button', label: 'Pulse', onHold: (on: boolean) => controls.setHold('pulse', on) } }),
          boxNode({ id: 'touch-snare', style: { width: 66, height: 46 }, widget: { type: 'button', label: 'Snare', onHold: (on: boolean) => controls.setHold('snare', on) } })
        ]),
        row({ id: 'touch-steer', style: { gap: 8 } }, [
          boxNode({ id: 'touch-left', style: { width: 66, height: 54 }, widget: { type: 'button', label: '←', onHold: (on: boolean) => controls.setHold('left', on) } }),
          boxNode({ id: 'touch-right', style: { width: 66, height: 54 }, widget: { type: 'button', label: '→', onHold: (on: boolean) => controls.setHold('right', on) } })
        ])
      ]),
      row({ id: 'touch-right-deck', hidden: !showTouch, style: { anchor: 'bottom-right', inset: 12, gap: 8, respectSafeArea: true } }, [
        boxNode({ id: 'touch-drift', style: { width: 62, height: 54 }, widget: { type: 'button', label: 'Drift', onHold: (on: boolean) => controls.setHold('drift', on) } }),
        boxNode({ id: 'touch-brake', style: { width: 62, height: 54 }, widget: { type: 'button', label: 'Brake', onHold: (on: boolean) => controls.setHold('brake', on) } }),
        boxNode({ id: 'touch-throttle', style: { width: 66, height: 54 }, widget: { type: 'button', label: 'Go', primary: true, onHold: (on: boolean) => controls.setHold('throttle', on) } })
      ]),

      // Home / Events / Paused / Results overlay
      boxNode({ id: 'overlay-scrim', hidden: !showOverlay, style: { anchor: 'fill' }, widget: { type: 'panel', scrim: true, fill: home ? '#140f1224' : '#120e0ec4' } }),
      column({
        id: 'race-overlay-card',
        hidden: !showOverlay,
        style: {
          anchor: home && !compact ? 'top-left' : 'center',
          width: Math.min(w - 32, events ? 520 : 440),
          inset: home && !compact ? 44 : 16,
          padding: 24,
          gap: 10,
          respectSafeArea: true
        },
        widget: { type: 'panel' }
      }, [
        boxNode({ id: 'race-overlay-kicker', style: { height: 18 }, widget: { type: 'text', text: overlayKicker, size: 12, weight: 800, color: ui.theme.accent, mono: true } }),
        boxNode({ id: 'race-overlay-title', style: { height: 46 }, widget: { type: 'text', text: overlayTitleText().toUpperCase(), size: compact ? 30 : 38, weight: 900 } }),
        boxNode({ id: 'race-overlay-description', style: { height: 44 }, widget: { type: 'text', text: overlayDesc, size: 13, color: ui.theme.muted, wrap: true } }),
        boxNode({ id: 'race-purse', hidden: !(home || results), style: { height: 20 }, widget: { type: 'text', text: `${progress.credits} CREDITS`, size: 13, weight: 800, color: '#8df5d5', mono: true } }),

        ...(events ? circuits.map((ev, index) => {
          const rec = progress.records[ev.id]
          const open = unlocked(progress, index)
          const sub = `${ev.laps} laps · Top ${ev.qualify}` + (rec ? ` · Best ${resultLabel[rec.place]} (${time(rec.seconds)})` : '')
          return boxNode({
            id: 'event-' + ev.id,
            style: { height: 50 },
            widget: {
              type: 'button',
              label: open ? `${ev.name} — Race` : `${ev.name} (Locked)`,
              subtitle: sub,
              disabled: !open,
              onPress: () => startRace(index)
            }
          })
        }) : []),

        boxNode({
          id: 'race-next',
          hidden: !(qualified && selected < circuits.length - 1),
          style: { height: 44 },
          widget: { type: 'button', label: 'Next event', primary: true, onPress: () => startRace(selected + 1) }
        }),
        boxNode({
          id: 'race-start',
          hidden: !(home || paused || results),
          style: { height: 44 },
          widget: {
            type: 'button',
            label: home ? `Race ${circuit.name}` : paused ? 'Resume race' : 'Race again',
            primary: !(qualified && selected < circuits.length - 1),
            onPress: () => screen === 'paused' ? togglePause() : startRace()
          }
        }),
        row({ id: 'race-nav-row', style: { gap: 8 } }, [
          boxNode({ id: 'race-events', hidden: !(home || results), style: { grow: 1, height: 40 }, widget: { type: 'button', label: 'Events', onPress: () => setScreen('events') } }),
          boxNode({ id: 'race-garage', hidden: !(home || events || results), style: { grow: 1, height: 40 }, widget: { type: 'button', label: 'Garage', onPress: openGarage } }),
          boxNode({ id: 'race-restart', hidden: !paused, style: { grow: 1, height: 40 }, widget: { type: 'button', label: 'Restart race', onPress: () => startRace() } }),
          boxNode({ id: 'race-home', hidden: !(!home && !racing), style: { grow: 1, height: 40 }, widget: { type: 'button', label: 'Main menu', onPress: goHome } })
        ]),
        row({ id: 'race-home-footer', hidden: !home, style: { gap: 8 } }, [
          boxNode({ id: 'race-saves', style: { grow: 1, height: 38 }, widget: { type: 'button', label: 'Save backup', onPress: () => setScreen('saves') } }),
          boxNode({ id: 'race-beacon', hidden: !isHosted, style: { grow: 1, height: 38 }, widget: { type: 'button', label: 'Play Beacon Run', onPress: () => { location.href = '/' } } }),
          boxNode({ id: 'race-quit', hidden: !page.platform.canQuit, style: { width: 88, height: 38 }, widget: { type: 'button', label: 'Quit', onPress: () => { void page.platform.quit() } } })
        ]),
        boxNode({
          id: 'race-save-warning',
          hidden: !(home && saveFailed),
          style: { height: 22 },
          widget: { type: 'text', text: 'Automatic saving is unavailable. Use Save backup to keep progress.', size: 12, color: '#ff957c' }
        }),
        boxNode({
          id: 'race-guide',
          hidden: !(home || paused),
          style: { height: 34 },
          widget: { type: 'text', text: 'W/S Gas & Brake  ·  A/D Steer  ·  Space Drift\nJ Pulse  ·  K Snare  ·  R Recover  ·  Esc Pause', size: 11, color: ui.theme.muted, mono: true, wrap: true }
        })
      ]),

      // Save backup modal
      boxNode({ id: 'saves-scrim', hidden: !inSaves, style: { anchor: 'fill' }, widget: { type: 'panel', scrim: true } }),
      column({
        id: 'saves-card',
        hidden: !inSaves,
        style: { anchor: 'center', width: Math.min(w - 32, 430), padding: 24, gap: 10 },
        widget: { type: 'panel' }
      }, [
        boxNode({ id: 'saves-kicker', style: { height: 18 }, widget: { type: 'text', text: 'PORTABLE CHAMPIONSHIP', size: 11, weight: 800, color: ui.theme.accent, mono: true } }),
        boxNode({ id: 'saves-title', style: { height: 34 }, widget: { type: 'text', text: 'Save backup', size: 26, weight: 800 } }),
        row({ id: 'saves-buttons', style: { gap: 8 } }, [
          boxNode({ id: 'race-save-export', style: { grow: 1, height: 42 }, widget: { type: 'button', label: 'Download backup', onPress: () => saves.exportBackup() } }),
          boxNode({ id: 'race-save-import', style: { grow: 1, height: 42 }, widget: { type: 'button', label: 'Choose backup…', onPress: () => saves.chooseFile() } })
        ]),
        boxNode({ id: 'race-save-status', hidden: !saves.status, style: { height: 38 }, widget: { type: 'text', text: saves.status, size: 13, color: '#8df5d5', wrap: true } }),
        boxNode({ id: 'race-save-restore', hidden: !saves.hasCandidate, style: { height: 44 }, widget: { type: 'button', label: 'Replace current progress', primary: true, onPress: () => saves.applyRestore() } }),
        boxNode({ id: 'saves-back', style: { height: 40 }, widget: { type: 'button', label: 'Back', onPress: goHome } })
      ]),

      // Live 3D Garage overlay (3D rally car renders directly on #race-stage behind!)
      row({
        id: 'garage-header',
        hidden: !inGarage,
        style: { anchor: 'top', width: Math.min(w - 24, 960), height: 54, inset: 14, padding: [6, 14], gap: 12, align: 'center', respectSafeArea: true },
        widget: { type: 'panel' }
      }, [
        boxNode({ id: 'garage-heading', style: { grow: 1, height: 28 }, widget: { type: 'text', text: 'SIGNAL DRIFT · GARAGE', size: 18, weight: 900 } }),
        boxNode({ id: 'garage-credits', style: { width: 130, height: 24 }, widget: { type: 'text', text: `${g.creditsText} CR`, size: 16, weight: 800, color: '#8df5d5', mono: true, align: 'right' } }),
        boxNode({ id: 'garage-back', style: { width: 82, height: 38 }, widget: { type: 'button', label: 'Back', onPress: leaveGarage } })
      ]),
      column({
        id: 'garage-parts',
        hidden: !inGarage,
        style: { anchor: compact ? 'bottom-left' : 'bottom-left', width: compact ? Math.floor((w - 30) / 2) : 250, inset: 14, gap: 8, respectSafeArea: true }
      }, g.tiles.map(tile => boxNode({
        id: 'upgrade-' + tile.id,
        style: { height: h < 540 ? 48 : 56 },
        widget: {
          type: 'button',
          label: tile.name,
          subtitle: tile.costLabel,
          icon: tile.icon,
          selected: tile.selected,
          pips: { filled: tile.fitted, total: tile.total },
          onPress: () => { garage.select(tile.id); ui.invalidate() }
        }
      }))),
      column({
        id: 'garage-inspector',
        hidden: !inGarage,
        style: { anchor: 'bottom-right', width: compact ? Math.floor((w - 30) / 2) : 320, inset: 14, padding: 16, gap: 8, respectSafeArea: true },
        widget: { type: 'panel' }
      }, [
        boxNode({ id: 'garage-tier', style: { height: 18 }, widget: { type: 'text', text: g.tierText.toUpperCase(), size: 11, weight: 800, color: ui.theme.accent, mono: true } }),
        boxNode({ id: 'garage-part-name', style: { height: 28 }, widget: { type: 'text', text: g.partName, size: 22, weight: 800 } }),
        ...g.statLines.map((line, i) => boxNode({
          id: 'garage-stat-' + i,
          style: { height: 20 },
          widget: { type: 'text', text: line, size: 12, color: ui.theme.text, mono: true }
        })),
        boxNode({
          id: 'garage-install',
          style: { height: 42 },
          widget: { type: 'button', label: g.installLabel, primary: g.canInstall, disabled: !g.canInstall, onPress: () => { garage.install(); ui.invalidate() } }
        }),
        boxNode({ id: 'garage-feedback', hidden: !g.feedback, style: { height: 28 }, widget: { type: 'text', text: g.feedback, size: 11, color: '#8df5d5', wrap: true } })
      ])
    ])
  }

  const syncUi = (force = false) => ui.sync(buildUiTree, { force })
  ui.exposeGlobal({
    renderNow: phase => syncUi(phase === 'after'),
    getState: () => {
      const player = race.drivers[0]
      const g = garage.view()
      return {
        screen,
        backend: renderer.name,
        hosted: isHosted,
        overlayTitle: overlayTitleText(),
        purse: `${progress.credits} credits`,
        speed: `${Math.round(Math.hypot(player.vx, player.vz) * 3.6)} km/h`,
        shield: `Shield ${player.shield} / ${player.maxShield}`,
        ammo: `Pulse ${player.pulses}  ·  Snare ${player.snares}`,
        eventsLocked: circuits.map((_, i) => !unlocked(progress, i)),
        garageCredits: g.creditsText,
        garagePart: g.partName,
        garageTier: g.tierText,
        garageStats: g.statLines.join(' | '),
        saveStatus: saves.status,
        hasSaveCandidate: saves.hasCandidate
      }
    }
  })

  syncUi(true)
  const stop = fixedLoop({
    update(dt) {
      if (screen !== 'racing') return
      if (countdown > 0) {
        countdown = Math.max(0, countdown - dt)
        if (!countdown) {
          queuedPulse = queuedSnare = false
          audio.play('go')
        }
        return
      }
      const player = race.drivers[0]
      const previous = { pulses: player.pulses, snares: player.snares, shield: player.shield }
      stepRace(race, {
        throttle: Number(controls.active('throttle')) - Number(controls.active('brake')),
        steer: Number(controls.active('right')) - Number(controls.active('left')),
        drift: controls.active('drift'),
        pulse: queuedPulse || controls.active('pulse'),
        snare: queuedSnare || controls.active('snare')
      }, dt)
      queuedPulse = queuedSnare = false
      if (player.pulses < previous.pulses) { audio.play('pulse'); page.platform.haptic('light') }
      if (player.snares < previous.snares) { audio.play('snare'); page.platform.haptic('light') }
      if (player.shield < previous.shield) { audio.play('hit'); page.platform.haptic('heavy') }
      if (player.finish !== null) {
        const place = standings(race).indexOf(player) + 1
        const qualified = place <= race.circuit.qualify
        const payout = recordResult(progress, race.circuit, place, player.finish)
        result = { place, seconds: player.finish, qualified, payout }
        persist()
        if (qualified) {
          audio.play('podium')
          page.platform.haptic('medium')
          if (selected === circuits.length - 1) void page.platform.steam.unlockAchievement('SIGNAL_DRIFT_CHAMPION')
        }
        setScreen('results')
      }
    },
    render() {
      if (screen === 'garage') {
        preview.render(garage.part, progress.build)
        ui.setUnderlay(null, 'garage')
      } else {
        const player = race.drivers[0]
        const circuit = race.circuit
        scene.render(race, page.reducedMotion.matches, screen === 'racing' || screen === 'paused' || screen === 'results')
        const lap = 'Lap ' + Math.min(circuit.laps, player.lap + 1) + ' / ' + circuit.laps
        const position = (standings(race).indexOf(player) + 1) + ' / ' + race.drivers.length
        const speed = String(Math.round(Math.hypot(player.vx, player.vz) * 3.6))
        const elapsed = time(race.elapsed)
        const surface = player.disabled ? 'Rebooting' : player.offroad ? 'Off track' : player.drift ? 'Drifting' : 'On track'
        const shield = player.shield + ' / ' + player.maxShield
        const ammo = 'Pulse ' + player.pulses + '  ·  Snare ' + player.snares
        const racing = screen === 'racing'
        const count = Math.ceil(countdown)
        const key = racing ? [circuit.id, lap, position, speed, elapsed, surface, shield, ammo, count, page.touch.matches].join('|') : 'overlay'
        ui.setUnderlay(racing ? painter => {
          const inset = Math.max(10, Math.min(24, painter.width * .02))
          const width = painter.width <= 520 ? 168 : 212
          const left = inset + 14
          const right = inset + width - 14
          const label = { size: 10, weight: 800, mono: true, fill: '#e8b689' }
          const number = { size: 26, weight: 900, mono: true, fill: '#fff2e2' }
          const panel = { fill: '#221816ef', stroke: '#f0b17588', radius: 8 }

          // Top-left Race Position & Lap Card
          painter.panel(inset, inset, width, 92, panel)
          painter.text('POSITION', left, inset + 11, label)
          painter.text(lap.toUpperCase(), right, inset + 11, { ...label, align: 'right' })
          const placeNum = standings(race).indexOf(player) + 1
          painter.text(String(placeNum), left, inset + 26, { ...number, fill: placeNum === 1 ? '#ffe07a' : '#f8aa4e' })
          painter.text(`/ ${race.drivers.length}`, left + 22, inset + 34, { size: 14, weight: 800, mono: true, fill: '#d6beaa' })
          painter.text(elapsed, right, inset + 34, { size: 13, weight: 800, mono: true, align: 'right', fill: '#fff2e2' })
          painter.panel(left, inset + 60, width - 28, 1, { fill: '#e2a77344', radius: 0 })
          painter.text(circuit.name.toUpperCase(), left, inset + 69, { ...label, fill: '#f3c699' })

          // Bottom-left Speedometer, Shield & Weapon Charges Card
          const bottom = page.touch.matches || painter.width <= 520 ? inset + 100 : painter.height - inset - 124
          painter.panel(inset, bottom, width, 124, panel)
          painter.text(speed, left, bottom + 9, { ...number, size: 32, fill: '#fff2e2' })
          painter.text('KM/H', left + (speed.length > 2 ? 62 : speed.length > 1 ? 44 : 26), bottom + 24, { ...label, fill: '#c9a68b' })

          const surfaceColor = player.offroad || player.disabled ? '#ff957c' : player.drift ? '#8df5d5' : '#f3bd88'
          const surfaceFill = player.offroad || player.disabled ? '#4d221ee0' : player.drift ? '#163d3be0' : '#35241de0'
          const pillW = Math.min(82, surface.length * 7 + 14)
          painter.panel(right - pillW, bottom + 14, pillW, 20, { fill: surfaceFill, stroke: surfaceColor + '88', radius: 4 })
          painter.text(surface.toUpperCase(), right - pillW / 2, bottom + 19, { size: 9, weight: 800, mono: true, align: 'center', fill: surfaceColor })

          painter.panel(left, bottom + 48, width - 28, 1, { fill: '#e2a77344', radius: 0 })
          painter.text('SHIELD', left, bottom + 56, label)
          painter.text(shield, right, bottom + 56, { ...label, align: 'right', fill: '#fff2e2' })
          const barW = width - 28
          painter.panel(left, bottom + 71, barW, 8, { fill: '#140e0dd9', stroke: '#7a544566', radius: 4 })
          if (player.shield > 0) {
            const shieldRatio = Math.max(0, Math.min(1, player.shield / player.maxShield))
            const shieldFill = shieldRatio < 0.35 ? '#ff7d6b' : '#8df5d5'
            painter.panel(left + 1.5, bottom + 72.5, Math.max(5, (barW - 3) * shieldRatio), 5, { fill: shieldFill, radius: 3 })
          }

          const chargeW = Math.floor((barW - 8) / 2)
          painter.panel(left, bottom + 89, chargeW, 24, {
            fill: player.pulses > 0 ? '#3b281ce6' : '#1b1412b8',
            stroke: player.pulses > 0 ? '#f8aa4e99' : '#68473c66',
            radius: 5
          })
          painter.text(`PULSE ${player.pulses}`, left + chargeW / 2, bottom + 96, {
            size: 10, weight: 800, mono: true, align: 'center', fill: player.pulses > 0 ? '#ffd79b' : '#8f7568'
          })
          painter.panel(left + chargeW + 8, bottom + 89, chargeW, 24, {
            fill: player.snares > 0 ? '#1b3532e6' : '#1b1412b8',
            stroke: player.snares > 0 ? '#8df5d599' : '#68473c66',
            radius: 5
          })
          painter.text(`SNARE ${player.snares}`, left + chargeW + 8 + chargeW / 2, bottom + 96, {
            size: 10, weight: 800, mono: true, align: 'center', fill: player.snares > 0 ? '#9ef5dd' : '#8f7568'
          })

          if (count) {
            const cw = 112
            const ch = 84
            const cx = painter.width / 2 - cw / 2
            const cy = painter.height * .26 - ch / 2
            painter.panel(cx, cy, cw, ch, { fill: '#221715f2', stroke: '#f8aa4ee0', radius: 10 })
            painter.text('GET READY', painter.width / 2, cy + 12, { size: 10, weight: 800, mono: true, align: 'center', fill: '#f8aa4e' })
            painter.text(String(count), painter.width / 2, cy + 27, { ...number, size: 46, align: 'center', fill: '#fff4e3' })
          }
        } : null, key)
      }

      syncUi()
    }
  })

  const stopLifecycle = page.platform.onLifecycle({
    pause() {
      if (screen === 'racing') setScreen('paused')
      else {
        controls.clear()
        ui.clearHolds()
      }
      audio.suspend()
    },
    resume() { audio.resume() },
    dispose() {
      controls.clear()
      ui.clearHolds()
      stop()
      stopLifecycle()
      page.dispose()
      ui.dispose()
      controls.dispose()
      preview.dispose()
      scene.dispose()
      renderer.dispose()
      audio.close()
    }
  })
}

start().catch(error => console.error(error))
