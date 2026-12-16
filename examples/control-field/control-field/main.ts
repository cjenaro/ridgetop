import {
  createGamePage,
  createHud,
  createPerfMonitor,
  fixedLoop,
  readSafeAreaInsets
} from 'ridgetop'
import { createControlFieldScene } from './scene.ts'
import {
  cardsAcross,
  createControlFieldState,
  panByNormalized,
  queueZoom,
  resetView,
  setZoomImmediate,
  spawnWaveAtScreen,
  stepControlField,
  visibleCardCount
} from './simulation.ts'
import { CARD_ASPECT, type ControlFieldState } from './types.ts'

function formatCardCount(n: number): string {
  if (n >= 1000) return n.toLocaleString('en-US')
  return String(n)
}

function clientToNormalized(canvas: HTMLCanvasElement, clientX: number, clientY: number): { nx: number; ny: number } {
  const rect = canvas.getBoundingClientRect()
  const w = Math.max(1, rect.width)
  const h = Math.max(1, rect.height)
  const nx = (clientX - rect.left - 0.5 * w) / w
  const ny = (0.5 * h - (clientY - rect.top)) / w
  return { nx, ny }
}

async function boot(): Promise<void> {
  const stage = document.getElementById('cf-stage')
  const hudCanvas = document.getElementById('cf-hud')
  if (!(stage instanceof HTMLCanvasElement) || !(hudCanvas instanceof HTMLCanvasElement)) {
    throw new Error('Control Field canvases not found')
  }

  const page = createGamePage()
  const backend = page.requestedBackend()
  const scene = await createControlFieldScene(stage, backend)
  const activeCanvas = scene.renderer.canvas
  const hud = createHud(hudCanvas)
  const perf = createPerfMonitor()

  const initW = Math.max(1, activeCanvas.clientWidth || window.innerWidth)
  const initH = Math.max(1, activeCanvas.clientHeight || window.innerHeight)
  const state: ControlFieldState = createControlFieldState(20261216, initW / initH)

  // Input state
  const keys = new Set<string>()
  const pointers = new Map<number, { x: number; y: number }>()
  let dragPointerId: number | null = null
  let dragStartX = 0
  let dragStartY = 0
  let lastDragX = 0
  let lastDragY = 0
  let dragMoved = false
  let lastDragTime = 0
  let pinchDist = 0

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    keys.add(e.code)
    if (e.code === 'Space') {
      e.preventDefault()
      spawnWaveAtScreen(state, 0, 0)
    } else if (e.code === 'KeyR') {
      resetView(state)
    }
  }
  const onKeyUp = (e: KeyboardEvent) => {
    keys.delete(e.code)
  }

  const onWheel = (e: WheelEvent) => {
    e.preventDefault()
    const scale = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? 260 : 1
    const dy = e.deltaY * scale
    const deltaLogZoom = Math.max(-0.7, Math.min(0.7, dy * 0.0022))
    const { nx, ny } = clientToNormalized(activeCanvas, e.clientX, e.clientY)
    queueZoom(state, deltaLogZoom, nx, ny)
  }

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    activeCanvas.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })

    if (pointers.size === 1) {
      dragPointerId = e.pointerId
      dragStartX = e.clientX
      dragStartY = e.clientY
      lastDragX = e.clientX
      lastDragY = e.clientY
      lastDragTime = performance.now()
      dragMoved = false
      state.velX = 0
      state.velY = 0
      activeCanvas.classList.add('dragging')
    } else if (pointers.size === 2) {
      dragPointerId = null
      dragMoved = true
      const pts = [...pointers.values()]
      pinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
    }
  }

  const onPointerMove = (e: PointerEvent) => {
    if (!pointers.has(e.pointerId)) return
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })

    if (pointers.size === 2) {
      const pts = [...pointers.values()]
      const nextDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
      if (pinchDist > 4 && nextDist > 4) {
        const midX = 0.5 * (pts[0].x + pts[1].x)
        const midY = 0.5 * (pts[0].y + pts[1].y)
        const { nx, ny } = clientToNormalized(activeCanvas, midX, midY)
        const deltaLog = Math.log(pinchDist / nextDist)
        setZoomImmediate(state, state.logZoom + deltaLog, nx, ny)
      }
      pinchDist = nextDist
      return
    }

    if (e.pointerId !== dragPointerId) return
    const dx = e.clientX - lastDragX
    const dy = e.clientY - lastDragY
    if (!dragMoved && Math.hypot(e.clientX - dragStartX, e.clientY - dragStartY) > 5) {
      dragMoved = true
    }

    const rect = activeCanvas.getBoundingClientRect()
    const w = Math.max(1, rect.width)
    const dnx = dx / w
    const dny = -dy / w
    panByNormalized(state, dnx, dny)

    const now = performance.now()
    const dtSec = Math.max(0.004, (now - lastDragTime) * 0.001)
    const cols = cardsAcross(state)
    state.velX = (-dnx * cols) / dtSec * 0.35
    state.velY = (-dny * cols * CARD_ASPECT) / dtSec * 0.35

    lastDragX = e.clientX
    lastDragY = e.clientY
    lastDragTime = now
  }

  const onPointerUp = (e: PointerEvent) => {
    const wasDrag = e.pointerId === dragPointerId
    pointers.delete(e.pointerId)
    if (activeCanvas.hasPointerCapture(e.pointerId)) {
      activeCanvas.releasePointerCapture(e.pointerId)
    }

    if (wasDrag) {
      dragPointerId = null
      activeCanvas.classList.remove('dragging')
      if (!dragMoved) {
        state.velX = 0
        state.velY = 0
        const { nx, ny } = clientToNormalized(activeCanvas, e.clientX, e.clientY)
        spawnWaveAtScreen(state, nx, ny)
      }
    }
    if (pointers.size < 2) pinchDist = 0
  }

  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  activeCanvas.addEventListener('wheel', onWheel, { passive: false })
  activeCanvas.addEventListener('pointerdown', onPointerDown)
  activeCanvas.addEventListener('pointermove', onPointerMove)
  activeCanvas.addEventListener('pointerup', onPointerUp)
  activeCanvas.addEventListener('pointercancel', onPointerUp)

  // Expose deterministic inspection API for headless browser testing & benchmarking
  const debugApi = {
    state,
    get backend() { return scene.renderer.name },
    get visibleCards() { return visibleCardCount(state) },
    get cardsAcross() { return cardsAcross(state) },
    get fps() { return perf.snapshot().fps },
    setZoom(targetCardsAcross: number) {
      setZoomImmediate(state, Math.log(Math.max(1.5, targetCardsAcross)), 0, 0)
    },
    spawnWave(nx = 0, ny = 0) {
      return spawnWaveAtScreen(state, nx, ny)
    },
    reset() {
      resetView(state)
    }
  }
  Object.assign(globalThis, { __controlField: debugApi })

  const stopLoop = fixedLoop({
    update(dt) {
      const w = Math.max(1, activeCanvas.clientWidth || window.innerWidth)
      const h = Math.max(1, activeCanvas.clientHeight || window.innerHeight)
      state.aspect = w / h

      const panAxisX = (keys.has('ArrowRight') || keys.has('KeyD') ? 1 : 0)
        - (keys.has('ArrowLeft') || keys.has('KeyA') ? 1 : 0)
      const panAxisY = (keys.has('ArrowUp') || keys.has('KeyW') ? 1 : 0)
        - (keys.has('ArrowDown') || keys.has('KeyS') ? 1 : 0)
      const zoomAxis = (keys.has('Minus') || keys.has('NumpadSubtract') ? 1 : 0)
        - (keys.has('Equal') || keys.has('NumpadAdd') ? 1 : 0)

      stepControlField(state, dt, {
        panAxisX,
        panAxisY,
        zoomAxis,
        dragging: dragPointerId !== null || pointers.size > 0
      })
    },
    render(_alpha, now) {
      const frameStart = performance.now()
      scene.render(state)
      const renderMs = performance.now() - frameStart
      const snap = perf.record({
        now,
        renderMs,
        backend: scene.renderer.name,
        width: activeCanvas.width,
        height: activeCanvas.height,
        dpr: scene.renderer.pixelRatio
      })

      const fpsText = snap.fps > 0 ? `${Math.round(snap.fps)} fps` : '-- fps'
      const countText = `${formatCardCount(visibleCardCount(state))} cards`
      const backendText = scene.renderer.name
      const hudKey = `${countText}|${fpsText}|${backendText}`

      hud.render(activeCanvas, hudKey, (p) => {
        const safe = readSafeAreaInsets()
        const padX = Math.max(16, safe.left + 12)
        const padY = Math.max(14, safe.top + 10)
        const pillW = 264
        const pillH = 52

        p.panel(padX, padY, pillW, pillH, {
          fill: 'rgba(11, 13, 18, 0.74)',
          stroke: 'rgba(180, 198, 230, 0.16)',
          radius: 10
        })
        p.text('CONTROL FIELD', padX + 14, padY + 11, {
          fill: 'rgba(235, 242, 255, 0.92)',
          size: 11,
          weight: 700,
          mono: true
        })
        p.text(`${countText}  |  ${fpsText}  |  ${backendText}`, padX + 14, padY + 30, {
          fill: 'rgba(164, 182, 212, 0.85)',
          size: 11,
          weight: 500,
          mono: true
        })

        // Subtle bottom-left interaction hint
        const hintY = p.height - Math.max(18, safe.bottom + 14) - 26
        const hintW = 356
        p.panel(padX, hintY, hintW, 26, {
          fill: 'rgba(11, 13, 18, 0.58)',
          stroke: 'rgba(180, 198, 230, 0.10)',
          radius: 7
        })
        p.text('Scroll zoom  |  Drag pan  |  Click wave  |  R reset', padX + 12, hintY + 7, {
          fill: 'rgba(170, 186, 214, 0.76)',
          size: 11,
          weight: 500,
          mono: true
        })
      })
    }
  })

  window.addEventListener('beforeunload', () => {
    stopLoop()
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('keyup', onKeyUp)
    scene.dispose()
  })
}

boot().catch((err) => {
  console.error('Control Field failed to start:', err)
})
