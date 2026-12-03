import type { CourseId } from './game/level.ts'
import type { CharacterView } from './game/expedition.ts'
import type { Player, PlayerSnapshot } from './game/simulation.ts'
import {
  bindPlatformControls, connectRoom, createGamePage, createLowPolyRenderer, fixedLoop, STEP
} from 'ridgetop'
import { boxNode, column, createCanvasUi, createUiTheme, overlay, row, spacerNode } from 'ridgetop/ui'
import { courses } from './game/level.ts'
import { canEnterRegion, expeditionLoot, GUILD_WORLD } from './game/expedition.ts'
import { createPlayer, restartPlayer, stepPlayer } from './game/simulation.ts'
import { createCourseScene } from './game/scene.ts'
import { createSprites } from './game/sprites.ts'
import { createAudio } from './game/audio.ts'
import { campaignSummary, loadCampaign, medal, recordRelay, ROUTE, saveCampaign } from './game/campaign.ts'

const page = createGamePage()
const { element: $, url, storage, reducedMotion } = page
const requestedCourse = page.query('course')
const roomCode = page.query('room')
const progress = loadCampaign(storage)
const audio = createAudio()
const isHosted = document.body.dataset.hosted === '1' && !page.platform.isNative

function time(ticks: number) {
  const centiseconds = Math.floor(ticks * STEP * 100)
  const remainder = String(centiseconds % 6000).padStart(4, '0')
  return Math.floor(cs(ticks) / 6000) + ':' + remainder.slice(0, 2) + '.' + remainder.slice(2)
}
function cs(ticks: number) { return Math.floor(ticks * STEP * 100) }
function readSafeInsets(source: unknown) {
  if (source && typeof source === 'object' && 'safeArea' in source) {
    const s = source.safeArea
    if (s && typeof s === 'object') {
      const top = 'top' in s && typeof s.top === 'number' ? s.top : 0
      const right = 'right' in s && typeof s.right === 'number' ? s.right : 0
      const bottom = 'bottom' in s && typeof s.bottom === 'number' ? s.bottom : 0
      const left = 'left' in s && typeof s.left === 'number' ? s.left : 0
      return {
        top: Math.max(12, top),
        right: Math.max(12, right),
        bottom: Math.max(12, bottom),
        left: Math.max(12, left)
      }
    }
  }
  if (typeof document === 'undefined' || !document.documentElement) {
    return { top: 12, right: 12, bottom: 12, left: 12 }
  }
  const style = getComputedStyle(document.documentElement)
  const parse = (prop: string) => {
    const v = parseFloat(style.getPropertyValue(prop))
    return Number.isFinite(v) && v > 0 ? v : 0
  }
  return {
    top: Math.max(12, parse('--sat')),
    right: Math.max(12, parse('--sar')),
    bottom: Math.max(12, parse('--sab')),
    left: Math.max(12, parse('--sal'))
  }
}
function unlockSound() { if (progress.sound) audio.unlock() }
audio.mute(!progress.sound)

function isCourseId(value: string): value is CourseId {
  return Object.hasOwn(courses, value)
}

async function start() {
  const [renderer, sprites] = await Promise.all([
    createLowPolyRenderer($<HTMLCanvasElement>('stage'), { backend: page.requestedBackend() }),
    createSprites($<HTMLCanvasElement>('sprites'), reducedMotion)
  ])
  const uiCanvas = $<HTMLCanvasElement>('ui')
  const portrait = new Image()
  portrait.src = './game/assets/scout.png'
  let portraitReady = false
  portrait.onload = () => { portraitReady = true; ui.invalidate() }

  let courseId: CourseId = requestedCourse && isCourseId(requestedCourse) ? requestedCourse : ROUTE[0]
  let code = /^[a-z0-9-]{1,32}$/.test(roomCode ?? '') ? roomCode : null
  const requestedMode = page.query('mode')
  let mode = requestedMode === 'expedition' ? 'expedition' :
    code ? 'online' : requestedCourse || requestedMode === 'practice' ? 'practice' : 'campaign'
  if (mode === 'expedition') code ??= GUILD_WORLD
  let screen = code || mode === 'practice' ? 'play' : 'title'
  let scene: ReturnType<typeof createCourseScene>
  let room: ReturnType<typeof connectRoom<PlayerSnapshot>> | undefined
  let player: Player
  let latest: PlayerSnapshot | undefined
  let finishRun: string | undefined
  let character: CharacterView | undefined
  let connectionLabel = 'Loading'
  let connectionOnline = false
  let bestText = 'Best —'
  let toastMessage = ''
  let finishTimeText = ''
  let finishMedalText = ''
  let standingsLines: string[] = []
  let expeditionLoading = false
  let lastFinished = false
  let lastCharacterKey = ''

  const controls = bindPlatformControls({
    enabled: () => screen === 'play' && !latest?.finished,
    onPause: togglePause,
    onGesture: unlockSound
  })
  const clearInput = () => {
    controls.clear()
    ui.clearHolds()
  }

  async function loadCharacter() {
    character = await page.requestJson<CharacterView>('/expeditions/character', { method: 'POST' }, 'Could not load your guild character.')
  }

  function nextRegion(): CourseId {
    const cleared = character?.cleared ?? []
    return ROUTE.find(id => !cleared.includes(id) && canEnterRegion(cleared, id)) ?? ROUTE[0]
  }

  if (mode === 'expedition') {
    try {
      await loadCharacter()
      if (character && !canEnterRegion(character.cleared, courseId)) {
        toastMessage = 'Restore the earlier relays to unlock ' + courses[courseId].name + '.'
        courseId = nextRegion()
      }
    } catch (error) {
      toastMessage = error.message
      mode = 'campaign'
      code = null
      screen = 'title'
    }
  }

  function shared() { return mode === 'online' || mode === 'expedition' }
  let knownFalls = 0, knownCrystals = 0, knownSignal = false, wasGrounded = false, knownRevision = -1

  function setSound(checked: boolean) {
    progress.sound = checked
    unlockSound()
    audio.mute(!checked)
    saveCampaign(storage, progress)
    ui.invalidate()
  }

  function courseOptions() {
    const nextCourse = campaignSummary(progress).next
    const unlocked = nextCourse ? ROUTE.indexOf(nextCourse) : -1
    return ROUTE.map((id, i) => ({
      value: id,
      label: courses[id].name,
      disabled: mode === 'expedition'
        ? Boolean(character && !canEnterRegion(character.cleared, id))
        : mode === 'campaign' && unlocked >= 0 && i > unlocked
    }))
  }

  const ui = createCanvasUi(uiCanvas, {
    theme: createUiTheme({
      uiSurface: '#13242beb',
      uiSurfaceAlt: '#213c44f2',
      uiTop: '#3a626688',
      uiBorder: '#6e9a8799',
      accent: '#c0ed9d',
      accentText: '#14241e',
      light: '#f1f9ef',
      muted: '#b7cec4',
      scrim: '#09141bc8'
    }),
    safeArea: { top: 12, right: 12, bottom: 12, left: 12 },
    keyboardEnabled: () => screen !== 'play' || Boolean(latest?.finished),
    onBack: togglePause
  })
  page.onTouchChange(() => ui.invalidate())

  function setScreen(value: string) {
    screen = value
    clearInput()
    ui.invalidate()
  }

  function syncUrl() {
    if (mode !== 'campaign' && courseId !== ROUTE[0]) url.searchParams.set('course', courseId)
    else url.searchParams.delete('course')
    if (mode === 'expedition') url.searchParams.set('mode', 'expedition')
    else if (mode === 'practice' && screen !== 'title') url.searchParams.set('mode', 'practice')
    else url.searchParams.delete('mode')
    if (code && (mode !== 'expedition' || code !== GUILD_WORLD)) url.searchParams.set('room', code)
    else url.searchParams.delete('room')
    page.replaceUrl(url)
  }

  function recordTime(ticks?: number) {
    const key = 'ridgetop.best.' + courseId
    let best: number | undefined
    try {
      const saved = Number(storage?.getItem(key))
      if (Number.isSafeInteger(saved) && saved > 0) best = saved
      if (ticks && (!best || ticks < best)) storage?.setItem(key, String(ticks))
    } catch { /* Ignore unavailable storage when recording best time. */ }
    const candidate = Math.min(ticks ?? Infinity, best ?? Infinity, progress.levels[courseId]?.ticks ?? Infinity)
    bestText = 'Best ' + (candidate === Infinity ? '—' : time(candidate))
  }

  function join() {
    room?.close()
    room = undefined
    if (!code) {
      connectionLabel = mode === 'campaign' ? 'Campaign' : 'Solo practice'
      connectionOnline = false
      ui.invalidate()
      return
    }
    connectionLabel = 'Joining room…'
    connectionOnline = false
    ui.invalidate()
    room = connectRoom<PlayerSnapshot>({
      endpoint: (mode === 'expedition' ? '/expeditions/' : '/rooms/') + courseId + '/' + code,
      readInput: controls.read,
      onStatus(status) {
        const labels = {
          connected: mode === 'expedition' ? 'Expedition online' : 'Room online',
          reconnecting: 'Reconnecting…',
          unavailable: 'Room unavailable'
        }
        connectionLabel = labels[status]
        connectionOnline = status === 'connected'
        if (status === 'unavailable') {
          toastMessage = mode === 'expedition'
            ? 'This expedition instance is unavailable. Return to the main menu to rejoin.'
            : 'This room is unavailable. Select Solo practice to keep playing.'
        }
        ui.invalidate()
      }
    })
  }

  function setupCourse(preserveToast = false) {
    scene?.dispose()
    scene = createCourseScene(renderer, courses[courseId], reducedMotion, sprites)
    player = createPlayer('solo', 0, courses[courseId])
    player.jump = controls.read().jump
    latest = undefined
    lastFinished = false
    finishRun = undefined
    knownRevision = -1
    standingsLines = []
    if (!preserveToast) toastMessage = ''
    syncUrl()
    join()
    recordTime()
    ui.invalidate()
  }

  function enter(nextMode: string, nextCourse: CourseId = courseId) {
    mode = nextMode
    courseId = nextCourse
    if (mode === 'expedition') code ??= GUILD_WORLD
    else if (mode !== 'online') code = null
    setScreen('play')
    setupCourse()
    $('stage').focus()
  }

  function showTitle() {
    code = null
    mode = 'campaign'
    courseId = ROUTE[0]
    setScreen('title')
    setupCourse()
  }

  function showEnding() {
    if (!campaignSummary(progress).complete) return
    setScreen('ending')
    audio.play('ending')
  }

  function togglePause() {
    if (screen === 'play') {
      if (latest?.finished) return
      setScreen('pause')
    } else if (screen === 'pause' || screen === 'journal') {
      setScreen('play')
      $('stage').focus()
    }
  }

  async function joinExpedition() {
    if (expeditionLoading) return
    expeditionLoading = true
    ui.invalidate()
    unlockSound()
    try {
      await loadCharacter()
      if (screen === 'title') enter('expedition', nextRegion())
    } catch (error) {
      if (screen === 'title') toastMessage = error.message
    } finally {
      expeditionLoading = false
      ui.invalidate()
    }
  }

  async function copyInvite() {
    unlockSound()
    if (!code) {
      code = page.roomCode()
      enter('online')
    }
    const share = new URL(url)
    share.searchParams.delete('canvas')
    share.searchParams.delete('renderer')
    try {
      await page.copy(share.href)
      toastMessage = 'Room link copied.'
    } catch {
      toastMessage = share.href
    }
    ui.invalidate()
  }

  function restartRun() {
    setScreen('play')
    if (room) room.restart()
    else player = restartPlayer(player, controls.read(), courses[courseId])
    $('stage').focus()
  }

  function advanceNext() {
    const after = ROUTE[ROUTE.indexOf(courseId) + 1]
    if (mode === 'expedition') {
      if (after && character && canEnterRegion(character.cleared, after)) enter(mode, after)
      else showTitle()
    } else if (mode === 'campaign' && !after && campaignSummary(progress).complete) showEnding()
    else enter(mode, after ?? ROUTE[0])
  }

  setupCourse(true)

  function paintRun(local: PlayerSnapshot | undefined) {
    const course = courses[courseId]
    const crystalBits = local?.crystals ?? 0
    const collected = course.crystals.filter((_, i) => crystalBits & (1 << i)).length
    const falls = (local?.falls ?? 0) + ((local?.falls ?? 0) === 1 ? ' fall' : ' falls')
    const elapsed = time(local?.ticks ?? 0)
    const chip = local?.signal ? '◆ Chip found' : '◇ Signal chip'
    const status = mode === 'expedition' ? connectionLabel : elapsed + '  ·  ' + falls
    const best = mode === 'expedition' ? '' : bestText
    const checkpoint = local?.checkpoint ? 'Checkpoint saved' : ''
    const chapter = 'Relay ' + (ROUTE.indexOf(courseId) + 1) + ' of ' + ROUTE.length
    const safe = readSafeInsets(ui)
    const key = local?.finished ? 'overlay' : [courseId, mode, collected, chip, status, best, checkpoint, safe.top, safe.left, safe.right, safe.bottom].join('|')
    ui.setUnderlay(local?.finished ? null : painter => {
      const isNarrow = painter.width < 460
      const isShort = painter.height < 480
      const pad = isNarrow || isShort ? 8 : Math.max(10, Math.min(24, painter.width * .02))
      const hudX = safe.left + pad
      const hudY = safe.top + pad
      const actionsRect = ui.rects.get('play-actions')
      const fallbackActionsW = shared() ? 152 : 78
      const actionsLeft = actionsRect && actionsRect.width > 0
        ? actionsRect.x
        : painter.width - safe.right - pad - fallbackActionsW
      const maxHudW = Math.max(140, actionsLeft - hudX - 8)
      const width = Math.min(252, Math.max(140, Math.min(maxHudW, painter.width * .46)))
      const innerPad = width < 176 ? 10 : 14
      const x = hudX + innerPad
      const right = hudX + width - innerPad
      const label = { size: width < 176 ? 10 : 11, fill: '#b8d8c7', mono: true, maxWidth: width - innerPad * 2 }
      const extraRows = (checkpoint ? 18 : 0)
      painter.panel(hudX, hudY, width, 122 + extraRows, {
        fill: '#102229ed', stroke: '#9cdbb577', radius: 8
      })
      painter.text(chapter.toUpperCase(), x, hudY + 11, { ...label, size: 10, weight: 800, fill: '#a9efb4' })
      if (mode !== 'expedition') {
        painter.text(elapsed, right, hudY + 11, { size: 11, weight: 800, fill: '#f1f9ef', align: 'right', mono: true })
      }
      painter.text(course.name, x, hudY + 26, { fill: '#f1f9ef', size: width < 176 ? 19 : 22, weight: 900, maxWidth: width - innerPad * 2 })
      painter.panel(x, hudY + 53, width - innerPad * 2, 1, { fill: '#6e9a8744', radius: 0 })
      const slotStep = width < 176 ? 19 : 22
      const slotSize = width < 176 ? 16 : 18
      for (let i = 0; i < course.crystals.length; i++) {
        const found = Boolean(crystalBits & (1 << i))
        const sx = x + i * slotStep
        painter.panel(sx, hudY + 60, slotSize, slotSize, {
          fill: found ? '#1c4a49e0' : '#0b181eb8',
          stroke: found ? '#92ffdd99' : '#5f847d55',
          radius: 4
        })
        painter.text(found ? '◆' : '◇', sx + slotSize / 2, hudY + (width < 176 ? 61 : 62), { size: width < 176 ? 11 : 13, fill: found ? '#a6ffee' : '#85a69d', align: 'center' })
      }
      painter.text(`${collected}/${course.crystals.length}`, right, hudY + 63, {
        size: 11, weight: 800, fill: collected === course.crystals.length ? '#a6ffee' : '#b8d8c7', align: 'right', mono: true
      })
      painter.text(chip, x, hudY + 85, { ...label, fill: local?.signal ? '#f8d782' : '#a8c6b9', weight: local?.signal ? 800 : 600 })
      if (mode === 'expedition') {
        painter.text(connectionLabel, x, hudY + 102, { ...label, fill: connectionOnline ? '#a9efb4' : label.fill })
      } else {
        painter.text(falls, x, hudY + 102, label)
        if (best) painter.text(best, right, hudY + 102, { ...label, align: 'right', fill: '#d6e9df' })
      }
      if (checkpoint) painter.text('● ' + checkpoint, x, hudY + 120, { ...label, fill: '#a9efb4', weight: 700 })
    }, key)
    if (!local) return

    if (local.revision === knownRevision) {
      if (local.falls > knownFalls) { audio.play('hit'); page.platform.haptic('medium') }
      else if (local.signal && !knownSignal) { audio.play('signal'); page.platform.haptic('light') }
      else if (local.crystals !== knownCrystals) { audio.play('crystal'); page.platform.haptic('light') }
      else if (wasGrounded && !local.grounded && local.vy < -250) audio.play('jump')
    }
    knownRevision = local.revision
    knownFalls = local.falls
    knownCrystals = local.crystals
    knownSignal = local.signal
    wasGrounded = local.grounded
    if (!local.finished || finishRun === local.id + '/' + local.revision) return

    finishRun = local.id + '/' + local.revision
    audio.play('finish')
    page.platform.haptic('medium')
    const medalText = ['', 'Bronze', 'Silver', 'Gold'][medal(courses[courseId], local)]
    finishTimeText = mode === 'expedition'
      ? courses[courseId].name + ' · ' + expeditionLoot[courseId]
      : courses[courseId].name + ' · ' + time(local.ticks)
    finishMedalText = medalText + (local.signal ? ' · Signal chip recovered' : '')
    if (mode === 'campaign') {
      recordRelay(progress, courseId, local)
      saveCampaign(storage, progress)
      if (campaignSummary(progress).complete) void page.platform.steam.unlockAchievement('BEACON_CAMPAIGN_COMPLETE')
    }
    recordTime(local.ticks)
    ui.invalidate()
  }

  function updateStandings(players: readonly PlayerSnapshot[], local: PlayerSnapshot | undefined) {
    const lines = [...players].sort((a, b) =>
      mode === 'expedition' ? a.slot - b.slot : Number(b.finished) - Number(a.finished) ||
        (a.finished && b.finished ? a.ticks - b.ticks : a.slot - b.slot))
      .map(item => (item.character ? item.character.name + ' · Lv ' + item.character.level +
        (item.id === local?.id ? ' (you)' : '') : item.id === local?.id ? 'You' : 'Scout ' + (item.slot + 1)) +
        ' · ' + (mode === 'expedition' ? (item.finished ? 'At the relay' : 'Exploring') :
          item.finished ? time(item.ticks) : 'On course'))
    if (lines.join('|') !== standingsLines.join('|')) {
      standingsLines = lines
      if (screen === 'journal') ui.invalidate()
    }
  }

  function buildUiTree(w: number, h: number) {
    const summary = campaignSummary(progress)
    const compact = w < 560
    const narrow = w < 420
    const short = h < 480
    const touch = page.touch.matches
    const playing = screen === 'play'
    const finished = playing && Boolean(latest?.finished)
    const showControls = playing && !finished
    const showTouch = showControls && touch
    const campaignLabel = summary.complete ? 'Replay campaign' : summary.cleared ? 'Continue campaign' : 'Start campaign'
    const campaignProgress = `${summary.cleared} / ${ROUTE.length} relays online`
    const endingStats = `${summary.signals} / ${ROUTE.length} signal chips · ${summary.gold} / ${ROUTE.length} gold · best combined ${time(summary.ticks)}`
    const nextLabel = courseId === ROUTE.at(-1)
      ? (mode === 'campaign' ? 'View ending' : mode === 'expedition' ? 'Main menu' : 'Next course')
      : mode === 'expedition' ? 'Next zone' : 'Next course'
    const guildClear = Boolean(character?.guild.includes(courseId))
    const zoneClear = Boolean(character?.cleared.includes(courseId))
    const titleGuideText = touch
      ? 'Move: ← / →  ·  Jump: Jump  ·  Menu: top-right'
      : 'Move: A/D or Arrows  ·  Jump: Space  ·  Menu: Esc'
    const pauseGuideText = touch
      ? 'Move: ← / →  ·  Jump: Jump  ·  Pause: Menu'
      : 'Move: A/D or Stick · Jump: Space or A · Menu: Esc or Start'

    return overlay({ id: 'root', style: { anchor: 'fill' } }, [
      // Top-right play actions
      row({ id: 'play-actions', hidden: !showControls, style: { anchor: 'top-right', inset: narrow || short ? 8 : 14, gap: narrow ? 6 : 8, respectSafeArea: true } }, [
        boxNode({ id: 'journal-open', hidden: !shared(), style: { width: narrow ? 76 : 88, height: 44 }, widget: { type: 'button', label: 'Journal', onPress: () => setScreen('journal') } }),
        boxNode({ id: 'pause', style: { width: narrow ? 68 : 78, height: 44 }, widget: { type: 'button', label: 'Menu', onPress: togglePause } })
      ]),

      // Multi-touch platformer deck (only on coarse-pointer touch screens)
      row({ id: 'touch-left-group', hidden: !showTouch, style: { anchor: 'bottom-left', inset: narrow || short ? 10 : 14, gap: 8, respectSafeArea: true } }, [
        boxNode({
          id: 'touch-left',
          style: { width: 58, height: 54 },
          widget: { type: 'button', label: '←', onHold: (active: boolean) => controls.setHold('left', active) }
        }),
        boxNode({
          id: 'touch-right',
          style: { width: 58, height: 54 },
          widget: { type: 'button', label: '→', onHold: (active: boolean) => controls.setHold('right', active) }
        })
      ]),
      boxNode({
        id: 'touch-jump',
        hidden: !showTouch,
        style: { anchor: 'bottom-right', width: 92, height: 54, inset: narrow || short ? 10 : 14, respectSafeArea: true },
        widget: { type: 'button', label: 'Jump', primary: true, onHold: (active: boolean) => controls.setHold('jump', active) }
      }),

      // Title screen
      boxNode({ id: 'title-scrim', hidden: screen !== 'title', style: { anchor: 'fill' }, widget: { type: 'panel', scrim: true, fill: '#08131a24' } }),
      column({
        id: 'title-card',
        hidden: screen !== 'title',
        style: {
          anchor: compact || short ? 'center' : 'top-left',
          width: Math.min(w - (compact || short ? 20 : 32), short ? 480 : 430),
          inset: compact || short ? (short ? 8 : 16) : 44,
          padding: short ? [10, 16] : compact ? 18 : 24,
          gap: short ? 5 : 11,
          overflow: 'scroll',
          respectSafeArea: true
        },
        widget: { type: 'panel' }
      }, [
        row({ id: 'hero-mark', style: { height: short ? 24 : 42, gap: short ? 8 : 10, align: 'center' } }, [
          ...(portraitReady ? [boxNode({ id: 'hero-portrait', style: { width: short ? 20 : 36, height: short ? 24 : 42 }, widget: { type: 'icon', image: portrait, pixelated: true } })] : []),
          boxNode({ id: 'hero-kicker', style: { grow: 1, height: short ? 16 : 22 }, widget: { type: 'text', text: "WAYFARERS' GUILD", size: short ? 11 : 12, weight: 800, color: ui.theme.accent, mono: true } })
        ]),
        boxNode({ id: 'hero-title', style: { height: short ? 32 : 50 }, widget: { type: 'text', text: 'BEACON RUN', size: short ? 28 : compact ? 36 : 44, weight: 900 } }),
        boxNode({ id: 'hero-desc', style: { height: short ? 28 : 42 }, widget: { type: 'text', text: 'Join the Wayfarers’ Guild and bring six island beacons back online.', size: short ? 12 : 14, color: ui.theme.muted, wrap: true } }),
        boxNode({ id: 'campaign-progress', style: { height: short ? 15 : 20 }, widget: { type: 'text', text: campaignProgress.toUpperCase(), size: short ? 11 : 12, weight: 700, color: ui.theme.accent, mono: true } }),
        boxNode({ id: 'expedition', style: { height: short ? 44 : 46 }, widget: { type: 'button', label: expeditionLoading ? 'Joining…' : 'Join expedition', primary: true, disabled: expeditionLoading, onPress: () => { void joinExpedition() } } }),
        row({ id: 'title-row-2', style: { gap: 8 } }, [
          boxNode({ id: 'campaign', style: { grow: 1, height: 44 }, widget: { type: 'button', label: campaignLabel, onPress: () => { unlockSound(); enter('campaign', campaignSummary(progress).next ?? ROUTE[0]) } } }),
          boxNode({ id: 'practice', style: { width: 112, height: 44 }, widget: { type: 'button', label: 'Practice', onPress: () => { unlockSound(); enter('practice', ROUTE[0]) } } })
        ]),
        boxNode({ id: 'view-ending', hidden: !summary.complete, style: { height: 44 }, widget: { type: 'button', label: 'View ending', onPress: () => { unlockSound(); showEnding() } } }),
        row({ id: 'title-footer', style: { gap: 8 } }, [
          boxNode({ id: 'sound', style: { grow: 1, height: 44 }, widget: { type: 'button', label: progress.sound ? 'Sound: On' : 'Sound: Off', onPress: () => setSound(!progress.sound) } }),
          boxNode({ id: 'play-racing', hidden: !isHosted, style: { grow: 1, height: 44 }, widget: { type: 'button', label: 'Play Signal Drift', onPress: () => { location.href = '/racing' } } }),
          boxNode({ id: 'quit', hidden: !page.platform.canQuit, style: { width: 88, height: 44 }, widget: { type: 'button', label: 'Quit', onPress: () => { void page.platform.quit() } } })
        ]),
        boxNode({ id: 'title-guide', style: { height: short ? 15 : 18 }, widget: { type: 'text', text: titleGuideText, size: 11, color: ui.theme.muted, mono: true } })
      ]),

      // Pause / Room menu
      boxNode({ id: 'pause-scrim', hidden: screen !== 'pause', style: { anchor: 'fill' }, widget: { type: 'panel', scrim: true } }),
      column({
        id: 'pause-card',
        hidden: screen !== 'pause',
        style: {
          anchor: 'center',
          width: Math.min(w - (compact || short ? 20 : 32), short ? 480 : 420),
          inset: short ? 8 : 16,
          padding: short ? [10, 16] : 22,
          gap: short ? 4 : 10,
          overflow: 'scroll',
          respectSafeArea: true
        },
        widget: { type: 'panel' }
      }, [
        boxNode({ id: 'menu-status', style: { height: short ? 14 : 18 }, widget: { type: 'text', text: (mode === 'expedition' ? 'Expedition menu' : shared() ? 'Room menu' : 'Paused').toUpperCase(), size: 11, weight: 800, color: ui.theme.accent, mono: true } }),
        boxNode({ id: 'course-heading', style: { height: short ? 26 : 34 }, widget: { type: 'text', text: courses[courseId].name, size: short ? 22 : 26, weight: 800 } }),
        boxNode({ id: 'briefing', style: { height: short ? 24 : 38 }, widget: { type: 'text', text: courses[courseId].description, size: short ? 12 : 13, color: ui.theme.muted, wrap: true } }),
        boxNode({
          id: 'course',
          style: { height: 44 },
          widget: {
            type: 'select',
            label: 'Course',
            value: courseId,
            valueLabel: courses[courseId].name,
            options: courseOptions(),
            onSelect: (value: string) => { if (value !== courseId && isCourseId(value)) enter(mode, value) }
          }
        }),
        row({ id: 'pause-row-1', style: { gap: 8 } }, [
          boxNode({ id: 'resume', style: { grow: 1, height: 44 }, widget: { type: 'button', label: 'Resume', primary: true, onPress: togglePause } }),
          boxNode({ id: 'reset', style: { grow: 1, height: 44 }, widget: { type: 'button', label: 'Restart', onPress: restartRun } })
        ]),
        row({ id: 'pause-row-2', style: { gap: 8 } }, [
          boxNode({ id: 'invite', style: { grow: 1, height: 44 }, widget: { type: 'button', label: code ? 'Copy room link' : 'Invite players', onPress: () => { void copyInvite() } } }),
          boxNode({ id: 'pause-sound', style: { grow: 1, height: 44 }, widget: { type: 'toggle', label: 'Sound', checked: progress.sound, onToggle: setSound } })
        ]),
        row({ id: 'pause-row-3', style: { gap: 8 } }, [
          boxNode({ id: 'mode', hidden: !shared(), style: { grow: 1, height: 44 }, widget: { type: 'button', label: mode === 'expedition' ? 'Main menu' : 'Solo practice', onPress: () => { if (mode === 'expedition') showTitle(); else enter('practice') } } }),
          boxNode({ id: 'pause-menu', hidden: mode === 'expedition', style: { grow: 1, height: 44 }, widget: { type: 'button', label: 'Main menu', onPress: showTitle } })
        ]),
        boxNode({ id: 'pause-guide', style: { height: short ? 15 : 18 }, widget: { type: 'text', text: pauseGuideText, size: 11, color: ui.theme.muted, mono: true, align: 'center' } })
      ]),

      // Journal & Room Standings
      boxNode({ id: 'journal-scrim', hidden: screen !== 'journal', style: { anchor: 'fill' }, widget: { type: 'panel', scrim: true } }),
      column({
        id: 'journal-card',
        hidden: screen !== 'journal',
        style: {
          anchor: 'center',
          width: Math.min(w - (compact || short ? 20 : 32), 460),
          inset: short ? 8 : 16,
          padding: short ? [12, 16] : 22,
          gap: short ? 6 : 10,
          overflow: 'scroll',
          respectSafeArea: true
        },
        widget: { type: 'panel' }
      }, [
        row({ id: 'journal-head', style: { height: 44, align: 'center' } }, [
          boxNode({ id: 'journal-title', style: { grow: 1, height: 32 }, widget: { type: 'text', text: mode === 'expedition' ? 'Journal' : 'Room standings', size: short ? 20 : 24, weight: 800 } }),
          boxNode({ id: 'journal-close', style: { width: 82, height: 44 }, widget: { type: 'button', label: 'Close', onPress: togglePause } })
        ]),
        ...(mode === 'expedition' && character ? [
          row({ id: 'char-row', style: { height: short ? 40 : 46, gap: 10, align: 'center' } }, [
            ...(portraitReady ? [boxNode({ id: 'char-icon', style: { width: short ? 32 : 38, height: short ? 38 : 44 }, widget: { type: 'icon', image: portrait, pixelated: true } })] : []),
            column({ id: 'char-info', style: { grow: 1, gap: 2 } }, [
              boxNode({ id: 'character-name', style: { height: short ? 20 : 22 }, widget: { type: 'text', text: character.name, size: short ? 15 : 16, weight: 800 } }),
              boxNode({ id: 'character-rank', style: { height: 18 }, widget: { type: 'text', text: `Level ${character.level} · ${character.xp} XP`, size: 12, color: ui.theme.accent, mono: true } })
            ])
          ]),
          boxNode({ id: 'zone-quest', style: { height: short ? 28 : 34 }, widget: { type: 'text', text: zoneClear ? `Relay restored · ${expeditionLoot[courseId]} earned` : 'Gather five crystals and reach the relay for 100 XP and a relic.', size: short ? 12 : 13, color: ui.theme.muted, wrap: true } }),
          boxNode({ id: 'guild-quest', style: { height: short ? 28 : 34 }, widget: { type: 'text', text: guildClear ? 'Guild contract complete · +60 XP' : 'Guild contract · Reach the relay with another wayfarer.', size: short ? 12 : 13, color: ui.theme.muted, wrap: true } }),
          boxNode({ id: 'relics', style: { height: 20 }, widget: { type: 'text', text: character.cleared.map(id => expeditionLoot[id]).join(' · ') || 'No relics yet', size: 12, color: ui.theme.accent, mono: true } })
        ] : []),
        boxNode({ id: 'roster-heading', style: { height: 18 }, widget: { type: 'text', text: (mode === 'expedition' ? 'Nearby wayfarers' : 'Room standings').toUpperCase(), size: 11, weight: 800, color: ui.theme.accent, mono: true } }),
        ...standingsLines.slice(0, 6).map((line, i) =>
          boxNode({ id: 'standing-' + i, style: { height: short ? 20 : 22 }, widget: { type: 'text', text: `${i + 1}. ${line}`, size: 13, mono: true } })
        )
      ]),

      // Finish dialog
      boxNode({ id: 'finish-scrim', hidden: !finished, style: { anchor: 'fill' }, widget: { type: 'panel', scrim: true } }),
      column({
        id: 'finish-card',
        hidden: !finished,
        style: {
          anchor: 'center',
          width: Math.min(w - (compact || short ? 20 : 32), 410),
          inset: short ? 8 : 16,
          padding: short ? [14, 18] : 24,
          gap: short ? 8 : 10,
          overflow: 'scroll',
          respectSafeArea: true
        },
        widget: { type: 'panel' }
      }, [
        boxNode({ id: 'finish-kicker', style: { height: 18 }, widget: { type: 'text', text: 'RELAY RESTORED', size: 12, weight: 800, color: ui.theme.accent, mono: true, align: 'center' } }),
        boxNode({ id: 'finish-time', style: { height: short ? 28 : 34 }, widget: { type: 'text', text: finishTimeText, size: short ? 20 : 22, weight: 800, align: 'center' } }),
        boxNode({ id: 'finish-medal', style: { height: 24 }, widget: { type: 'text', text: mode === 'expedition' && character ? (guildClear ? 'Guild contract complete' : 'Stay at the relay for a second wayfarer to finish.') : finishMedalText, size: 14, color: ui.theme.muted, align: 'center' } }),
        spacerNode(0),
        row({ id: 'finish-actions', style: { gap: 8 } }, [
          boxNode({ id: 'again', style: { grow: 1, height: 44 }, widget: { type: 'button', label: 'Play again', onPress: restartRun } }),
          boxNode({ id: 'next', style: { grow: 1, height: 44 }, widget: { type: 'button', label: nextLabel, primary: true, onPress: advanceNext } })
        ])
      ]),

      // Campaign ending
      boxNode({ id: 'ending-scrim', hidden: screen !== 'ending', style: { anchor: 'fill' }, widget: { type: 'panel', scrim: true } }),
      column({
        id: 'ending-card',
        hidden: screen !== 'ending',
        style: {
          anchor: 'center',
          width: Math.min(w - (compact || short ? 20 : 32), 430),
          inset: short ? 8 : 16,
          padding: short ? [14, 18] : 26,
          gap: short ? 8 : 12,
          align: 'center',
          overflow: 'scroll',
          respectSafeArea: true
        },
        widget: { type: 'panel' }
      }, [
        ...(portraitReady ? [boxNode({ id: 'ending-portrait', style: { width: short ? 36 : 48, height: short ? 44 : 60 }, widget: { type: 'icon', image: portrait, pixelated: true } })] : []),
        boxNode({ id: 'ending-title', style: { height: short ? 30 : 36, width: Math.min(w - 84, 360) }, widget: { type: 'text', text: 'Signal restored', size: short ? 24 : 28, weight: 900, align: 'center' } }),
        boxNode({ id: 'ending-desc', style: { height: short ? 32 : 40, width: Math.min(w - 84, 360) }, widget: { type: 'text', text: 'All six relays are lit. The valley can see its way home.', size: short ? 13 : 14, color: ui.theme.muted, align: 'center', wrap: true } }),
        boxNode({ id: 'ending-stats', style: { height: 22, width: Math.min(w - 84, 380) }, widget: { type: 'text', text: endingStats, size: 12, color: ui.theme.accent, mono: true, align: 'center' } }),
        boxNode({ id: 'ending-menu', style: { width: 180, height: 44 }, widget: { type: 'button', label: 'Main menu', primary: true, onPress: showTitle } })
      ]),

      // Toast notice
      row({ id: 'toast-box', hidden: !toastMessage, style: { anchor: 'bottom', width: Math.min(w - 24, 460), height: 40, inset: 20, padding: [0, 14], align: 'center', respectSafeArea: true }, widget: { type: 'panel' } }, [
        boxNode({ id: 'message', style: { grow: 1, height: 24 }, widget: { type: 'text', text: toastMessage, size: 13, align: 'center' } })
      ])
    ])
  }

  const syncUi = (force = false) => ui.sync(buildUiTree, { force })
  ui.exposeGlobal({
    renderNow: phase => syncUi(phase === 'after'),
    getState: () => {
      const summary = campaignSummary(progress)
      return {
        screen,
        mode,
        courseId,
        courseName: courses[courseId].name,
        backend: renderer.name,
        connection: connectionLabel,
        online: connectionOnline,
        falls: (latest?.falls ?? 0) + ((latest?.falls ?? 0) === 1 ? ' fall' : ' falls'),
        finished: Boolean(latest?.finished),
        finishMedal: finishMedalText,
        campaignProgress: `${summary.cleared} / ${ROUTE.length} relays online`,
        endingStats: `${summary.signals} / ${ROUTE.length} signal chips · ${summary.gold} / ${ROUTE.length} gold · best combined ${time(summary.ticks)}`,
        sound: progress.sound ? 'Sound on' : 'Sound off',
        standings: [...standingsLines],
        character: character ? { ...character } : null,
        message: toastMessage,
        courseDisabled: Object.fromEntries(ROUTE.map(id => {
          const unlocked = summary.next ? ROUTE.indexOf(summary.next) : -1
          const disabled = mode === 'expedition'
            ? Boolean(character && !canEnterRegion(character.cleared, id))
            : mode === 'campaign' && unlocked >= 0 && ROUTE.indexOf(id) > unlocked
          return [id, disabled]
        }))
      }
    }
  })

  syncUi(true)
  const viewportAbort = new AbortController()
  const viewportTimers = new Set<ReturnType<typeof setTimeout>>()
  const markViewportChanged = () => {
    renderer.canvas.getBoundingClientRect()
    ui.invalidate()
    syncUi(true)
  }
  const onOrientationViewportChange = () => {
    markViewportChanged()
    for (const delayMs of [120, 350, 600]) {
      const id = setTimeout(() => {
        viewportTimers.delete(id)
        markViewportChanged()
      }, delayMs)
      viewportTimers.add(id)
    }
  }
  window.addEventListener('resize', markViewportChanged, { signal: viewportAbort.signal })
  window.addEventListener('orientationchange', onOrientationViewportChange, { signal: viewportAbort.signal })
  window.visualViewport?.addEventListener('resize', markViewportChanged, { signal: viewportAbort.signal })
  const stageResizeObserver = typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => { markViewportChanged() })
    : null
  stageResizeObserver?.observe(renderer.canvas)
  page.onDispose(() => {
    viewportAbort.abort()
    for (const id of viewportTimers) clearTimeout(id)
    viewportTimers.clear()
    stageResizeObserver?.disconnect()
  })

  const stop = fixedLoop({
    update(dt) {
      if (screen === 'play' && !room) stepPlayer(player, controls.read(), dt, courses[courseId])
    },
    render(_alpha, now) {
      const activeRoom = room
      activeRoom?.flush(now)
      const players = activeRoom ? activeRoom.sample(now) : [player]
      const local = activeRoom ? players.find(candidate => candidate.id === activeRoom.id) : player
      latest = local
      const nowFinished = Boolean(local?.finished)
      if (nowFinished !== lastFinished) {
        lastFinished = nowFinished
        ui.invalidate()
      }
      scene.render(players, local, now)
      if (screen === 'play') paintRun(local)
      else ui.setUnderlay(null, 'overlay')
      if (room) updateStandings(players, local)
      if (mode === 'expedition' && local && 'character' in local && local.character) {
        const nextChar = local.character
        const charKey = `${nextChar.name}|${nextChar.level}|${nextChar.xp}|${nextChar.cleared.join(',')}|${nextChar.guild.join(',')}`
        if (charKey !== lastCharacterKey) {
          lastCharacterKey = charKey
          character = nextChar
          ui.invalidate()
        }
      }
      syncUi()
    }
  })

  const stopLifecycle = page.platform.onLifecycle({
    pause(reason) {
      clearInput()
      audio.suspend()
      if (reason === 'page') room?.close()
    },
    resume(reason) {
      audio.resume()
      if (reason === 'page') join()
    },
    dispose() {
      room?.close()
      clearInput()
      stop()
      stopLifecycle()
      page.dispose()
      ui.dispose()
      controls.dispose()
      scene.dispose()
      renderer.dispose()
      audio.close()
    }
  })
}

start().catch(error => console.error(error))
