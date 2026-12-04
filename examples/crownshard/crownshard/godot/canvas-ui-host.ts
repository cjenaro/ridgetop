import { stepSpring } from 'ridgetop'
import type { SpringConfig, SpringPresetName } from 'ridgetop'
import { createHudPainter, createUiTheme, resolveLayout } from 'ridgetop/ui'
import type {
  CanvasUi,
  CanvasUiExposeOptions,
  CanvasUiHit,
  CanvasUiOverlay,
  CanvasUiQuery,
  CanvasUiSyncOptions,
  CanvasUiUnderlay,
  CanvasUiViewport,
  CanvasUiWidgetSnapshot,
  CanvasWidget,
  CanvasWidgetDrawState,
  CanvasWidgetKind,
  CanvasWidgetState,
  LayoutNode,
  LayoutRect,
  LayoutTransition,
  LayoutTransitionPreset,
  Padding,
  SafeInsets,
  UiTheme
} from 'ridgetop/ui'
import type { HeroVisualLoadout, PortraitPixels, PortraitStore } from '../art.ts'
import type { EnemyArchetypeId, HeroClassId } from '../types.ts'
import { UI_THEME_PALETTE } from '../ui/tokens.ts'

// ===========================================================================
// Godot Texture Handle Portrait Store (DOM-Free)
// ===========================================================================

export interface GodotImageHandle {
  readonly __rt_image: string
  readonly width: number
  readonly height: number
}

export interface GodotCanvas2DControlHandle {
  get_context(): unknown
  set_draw_callback(cb: ((ctx: CanvasRenderingContext2D) => void) | null): void
  request_redraw(): void
  setup?(runtimeNode?: unknown): void
}

export type GodotFocusDirection = 'left' | 'right' | 'up' | 'down'

export interface GodotCanvasUiOptions {
  theme?: UiTheme
  safeArea?: SafeInsets
  width?: number
  height?: number
  keyboardEnabled?(): boolean
  onBack?(): void
  underlay?: CanvasUiUnderlay
}

export interface GodotCanvasUi extends CanvasUi {
  moveFocus(direction: GodotFocusDirection | 1 | -1): boolean
  activateFocused(): boolean
  focusedId(): string | null
  hoveredId(): string | null
  handlePointer(kind: string, x: number, y: number, dx?: number, dy?: number, button?: number): boolean
  onHover(x: number, y: number): boolean
  onPointerDown(x: number, y: number, button?: number): boolean
  onPointerUp(x: number, y: number): boolean
  onDrag(x: number, y: number, dx?: number, dy?: number): boolean
  onTap(x: number, y: number): boolean
  onWheel(x: number, y: number, deltaX: number, deltaY: number): boolean
  onBack(): void
}

const HERO_PORTRAIT_IDS: readonly HeroClassId[] = [
  'knight',
  'archer',
  'mage',
  'cleric',
  'rogue',
  'paladin',
  'cryomancer',
  'champion'
]

const ENEMY_PORTRAIT_IDS: readonly EnemyArchetypeId[] = [
  'goblin',
  'bone_archer',
  'orc_brute',
  'bog_shaman',
  'crypt_knight',
  'frost_golem',
  'eclipse_archon',
  'ember_pyromancer',
  'ice_wraith',
  'bone_necromancer',
  'bone_thrall',
  'river_troll',
  'briar_warlord',
  'mire_matriarch',
  'ash_inquisitor',
  'frost_jarl',
  'magma_warden',
  'dune_sovereign_boss',
  'astral_warden_boss',
  'unbroken_crown_boss',
  'lich_vaelen',
  'frostwyrm_rimefang',
  'ignis_titan',
  'abyssal_sentinel'
]

function isPortraitCanvasHandle(value: unknown): value is HTMLCanvasElement & GodotImageHandle {
  return typeof value === 'object' && value !== null && '__rt_image' in value
}

function makePortraitHandle(imageName: string, size: number): HTMLCanvasElement {
  const raw: unknown = {
    __rt_image: imageName,
    width: size,
    height: size
  }
  if (isPortraitCanvasHandle(raw)) return raw
  throw new Error(`Invalid Godot portrait handle: ${imageName}`)
}

function isCanvas2DContext(value: unknown): value is CanvasRenderingContext2D {
  return typeof value === 'object' && value !== null && 'fillRect' in value
}

function resolveGodotCanvasContext(ctrl: GodotCanvas2DControlHandle): CanvasRenderingContext2D {
  const raw = ctrl.get_context()
  if (isCanvas2DContext(raw)) return raw
  throw new Error('RidgetopCanvas2DControl.get_context() did not return a valid Canvas2DContext')
}

function computeHeroPortraitKey(heroId: HeroClassId, loadout?: HeroVisualLoadout): string {
  const stars = loadout?.stars ?? 1
  const weaponId = loadout?.weaponId ?? ''
  const armorId = loadout?.armorId ?? ''
  const relicId = loadout?.relicId ?? ''
  if (stars === 1 && !weaponId && !armorId && !relicId) return heroId
  return `${heroId}:${stars}:${weaponId}:${armorId}:${relicId}`
}

/**
 * DOM-free Godot portrait store returning lightweight `{ __rt_image, width, height }` texture handles
 * resolved at draw time by `ridgetop_canvas2d.gd` via `runtime.load_texture(...)`.
 */
export function createGodotPortraitStore(size = 96): PortraitStore {
  const base: Record<string, HTMLCanvasElement> = {}
  for (const heroId of HERO_PORTRAIT_IDS) {
    base[heroId] = makePortraitHandle(`portrait_${heroId}`, size)
  }
  for (const enemyId of ENEMY_PORTRAIT_IDS) {
    base[enemyId] = makePortraitHandle(`portrait_${enemyId}`, size)
  }

  const starVariantCache = new Map<string, HTMLCanvasElement>()
  const emptyPixels: PortraitPixels = {
    size,
    pixels: new Uint8ClampedArray(0)
  }

  return {
    base,
    getBase(id: string): HTMLCanvasElement | undefined {
      const existing = base[id]
      if (existing) return existing
      if (!id) return undefined
      const created = makePortraitHandle(`portrait_${id}`, size)
      base[id] = created
      return created
    },
    getHero(heroId: HeroClassId, loadout?: HeroVisualLoadout): HTMLCanvasElement | undefined {
      const rawStars = loadout?.stars ?? 1
      const stars = rawStars >= 4 ? 4 : rawStars === 3 ? 3 : rawStars === 2 ? 2 : 1
      if (stars >= 2) {
        const starImgName = `portrait_${heroId}_s${stars}`
        const hit = starVariantCache.get(starImgName)
        if (hit) return hit
        const handle = makePortraitHandle(starImgName, size)
        starVariantCache.set(starImgName, handle)
        return handle
      }
      return base[heroId]
    },
    getHeroPixels(_heroId: HeroClassId, _loadout?: HeroVisualLoadout): PortraitPixels {
      return emptyPixels
    },
    getKey: computeHeroPortraitKey,
    get cacheSize(): number {
      return Object.keys(base).length + starVariantCache.size
    }
  }
}

// ===========================================================================
// DOM-Free Godot CanvasUi Host
// ===========================================================================

type InteractiveCanvasWidget = Extract<CanvasWidget, { type: CanvasWidgetKind }>

interface CustomWidgetSpec {
  readonly type: 'custom'
  readonly label?: string
  readonly subtitle?: string
  readonly disabled?: boolean
  readonly selected?: boolean
  readonly primary?: boolean
  readonly scrim?: boolean
  readonly blocksPointer?: boolean
  draw?(ctx: CanvasRenderingContext2D, rect: LayoutRect, state: CanvasWidgetDrawState): void
  onPress?(): void
  onHold?(active: boolean): void
}

type ExtendedWidget = CanvasWidget | CustomWidgetSpec

interface ScrollRegion {
  readonly id: string
  readonly rect: LayoutRect
  readonly inner: LayoutRect
  readonly rawInner: LayoutRect
  x: number
  y: number
  maxX: number
  maxY: number
  contentW: number
  contentH: number
}

interface SafeAreaBox {
  readonly top: number
  readonly right: number
  readonly bottom: number
  readonly left: number
}

interface NodeTransitionEntry {
  readonly id: string
  phase: 'entering' | 'shown' | 'exiting'
  value: number
  velocity: number
  config: LayoutTransition
  snapshotNode: LayoutNode
  snapshotRects: Map<string, LayoutRect>
}

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isCanvasWidget(value: unknown): value is CanvasWidget {
  if (!isRecordObject(value) || !('type' in value)) return false
  const t = value.type
  return (
    t === 'panel' ||
    t === 'text' ||
    t === 'icon' ||
    t === 'button' ||
    t === 'toggle' ||
    t === 'select' ||
    t === 'slider' ||
    t === 'bar'
  )
}

function isCustomWidget(value: unknown): value is CustomWidgetSpec {
  return isRecordObject(value) && value.type === 'custom'
}

function getExtendedWidget(node: LayoutNode): ExtendedWidget | undefined {
  if (isCanvasWidget(node.widget)) return node.widget
  if (isCustomWidget(node.widget)) return node.widget
  return undefined
}

function toInteractiveWidget(widget: ExtendedWidget | undefined): InteractiveCanvasWidget | undefined {
  if (!widget) return undefined
  if (widget.type === 'button' || widget.type === 'toggle' || widget.type === 'select' || widget.type === 'slider') {
    return widget
  }
  if (widget.type === 'custom' && (typeof widget.onPress === 'function' || typeof widget.onHold === 'function')) {
    return {
      type: 'button',
      label: widget.label ?? '',
      subtitle: widget.subtitle,
      primary: widget.primary,
      disabled: widget.disabled,
      selected: widget.selected,
      draw: widget.draw,
      onPress: widget.onPress,
      onHold: widget.onHold
    }
  }
  return undefined
}

function isWidgetDisabled(widget: ExtendedWidget | undefined): boolean {
  if (!widget) return false
  if (widget.type === 'button' || widget.type === 'toggle' || widget.type === 'select' || widget.type === 'slider' || widget.type === 'custom') {
    return Boolean(widget.disabled)
  }
  return false
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0))
}

function sliderStep(widget: Extract<CanvasWidget, { type: 'slider' }>): number {
  return widget.step !== undefined && Number.isFinite(widget.step) && widget.step > 0 ? widget.step : 0.1
}

function stepSelectOption(widget: Extract<CanvasWidget, { type: 'select' }>, direction: 1 | -1): boolean {
  if (direction > 0 && widget.onNext) {
    widget.onNext()
    return true
  }
  if (direction < 0 && widget.onPrev) {
    widget.onPrev()
    return true
  }
  const options = widget.options
  if (!options?.length || !widget.onSelect) return false
  const current = widget.value !== undefined
    ? options.findIndex(opt => opt.value === widget.value)
    : options.findIndex(opt => opt.label === widget.valueLabel)
  const len = options.length
  const start = current < 0 ? (direction > 0 ? -1 : len) : current
  for (let step = 1; step <= len; step++) {
    const idx = ((start + direction * step) % len + len) % len
    const opt = options[idx]
    if (opt && !opt.disabled) {
      if (opt.value !== widget.value) widget.onSelect(opt.value)
      return true
    }
  }
  return false
}

function selectOptionValue(widget: Extract<CanvasWidget, { type: 'select' }>, value: string): boolean {
  if (!widget.onSelect) return false
  if (widget.options) {
    const opt = widget.options.find(item => item.value === value)
    if (!opt || opt.disabled) return false
    widget.onSelect(opt.value)
    return true
  }
  widget.onSelect(value)
  return true
}

function chamferPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, bevel: number) {
  const b = Math.min(bevel, w / 3, h / 3)
  ctx.beginPath()
  ctx.moveTo(x + b, y)
  ctx.lineTo(x + w - b, y)
  ctx.lineTo(x + w, y + b)
  ctx.lineTo(x + w, y + h - b)
  ctx.lineTo(x + w - b, y + h)
  ctx.lineTo(x + b, y + h)
  ctx.lineTo(x, y + h - b)
  ctx.lineTo(x, y + b)
  ctx.closePath()
}

function drawFacetedBox(
  ctx: CanvasRenderingContext2D,
  rect: LayoutRect,
  opts: { fill: string; stroke: string; topHighlight?: string; bevel: number; innerGlow?: string }
) {
  chamferPath(ctx, rect.x, rect.y, rect.width, rect.height, opts.bevel)
  ctx.fillStyle = opts.fill
  ctx.fill()
  if (opts.topHighlight && rect.height >= 16) {
    ctx.save()
    ctx.clip()
    ctx.fillStyle = opts.topHighlight
    ctx.fillRect(rect.x, rect.y, rect.width, Math.max(2, Math.round(rect.height * 0.16)))
    ctx.fillStyle = '#00000028'
    const botH = Math.max(2, Math.round(rect.height * 0.1))
    ctx.fillRect(rect.x, rect.y + rect.height - botH, rect.width, botH)
    ctx.restore()
  }
  if (opts.innerGlow && rect.width >= 24 && rect.height >= 24) {
    chamferPath(ctx, rect.x + 3, rect.y + 3, rect.width - 6, rect.height - 6, Math.max(2, opts.bevel - 2))
    ctx.strokeStyle = opts.innerGlow
    ctx.lineWidth = 1
    ctx.stroke()
  }
  chamferPath(ctx, rect.x + 0.5, rect.y + 0.5, rect.width - 1, rect.height - 1, opts.bevel)
  ctx.strokeStyle = opts.stroke
  ctx.lineWidth = 1.75
  ctx.stroke()
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  rect: LayoutRect,
  size: number,
  align: CanvasTextAlign
) {
  const lines: string[] = []
  for (const paragraph of text.split('\n')) {
    const trimmed = paragraph.trim()
    if (!trimmed) {
      lines.push('')
      continue
    }
    const words = trimmed.split(/\s+/)
    let current = ''
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word
      if (ctx.measureText(candidate).width <= rect.width || !current) {
        current = candidate
      } else {
        lines.push(current)
        current = word
      }
    }
    if (current) lines.push(current)
  }
  const lineHeight = Math.round(size * 1.32)
  const maxLines = Math.max(1, Math.floor(rect.height / lineHeight))
  const shown = lines.slice(0, maxLines)
  const totalH = shown.length * lineHeight
  const startY = rect.y + Math.max(0, (rect.height - totalH) / 2) + lineHeight / 2
  const tx = align === 'center' ? rect.x + rect.width / 2 : align === 'right' ? rect.x + rect.width : rect.x
  for (const [i, line] of shown.entries()) {
    if (line) ctx.fillText(line, tx, startY + i * lineHeight, rect.width)
  }
}

function collectNodes(node: LayoutNode, out: LayoutNode[]) {
  if (node.hidden) return
  out.push(node)
  for (const child of node.children ?? []) collectNodes(child, out)
}

function normalizeSafeInset(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

function padSides(padding: Padding = 0): readonly [number, number, number, number] {
  if (typeof padding === 'number') return [padding, padding, padding, padding]
  if (padding.length === 2) return [padding[0], padding[1], padding[0], padding[1]]
  return padding
}

function innerRectOf(node: LayoutNode, rect: LayoutRect): LayoutRect {
  const [pt, pr, pb, pl] = padSides(node.style?.padding)
  return {
    x: rect.x + pl,
    y: rect.y + pt,
    width: Math.max(0, rect.width - pl - pr),
    height: Math.max(0, rect.height - pt - pb)
  }
}

function intersectRect(a: LayoutRect, b: LayoutRect): LayoutRect {
  const x1 = Math.max(a.x, b.x)
  const y1 = Math.max(a.y, b.y)
  const x2 = Math.min(a.x + a.width, b.x + b.width)
  const y2 = Math.min(a.y + a.height, b.y + b.height)
  return { x: x1, y: y1, width: Math.max(0, x2 - x1), height: Math.max(0, y2 - y1) }
}

function springForTransition(config: LayoutTransition, isExit: boolean): SpringConfig | SpringPresetName {
  if (isExit) return config.exitSpring ?? 'stiff'
  if (config.spring !== undefined) return config.spring
  const preset: LayoutTransitionPreset = config.preset ?? 'fade'
  if (preset === 'pop') return 'bouncy'
  if (preset === 'fade') return 'gentle'
  return 'sheet'
}

function snapshotSubtreeRects(node: LayoutNode, source: ReadonlyMap<string, LayoutRect>, out: Map<string, LayoutRect>) {
  if (node.hidden) return
  if (node.id) {
    const r = source.get(node.id)
    if (r) out.set(node.id, r)
  }
  for (const child of node.children ?? []) snapshotSubtreeRects(child, source, out)
}

function collectTransitionNodes(node: LayoutNode, out: Map<string, LayoutNode>) {
  if (node.hidden) return
  if (node.id && node.transition) out.set(node.id, node)
  for (const child of node.children ?? []) collectTransitionNodes(child, out)
}

function applyTransitionTransform(ctx: CanvasRenderingContext2D, entry: NodeTransitionEntry, rect: LayoutRect) {
  const p = entry.value
  const alpha = Math.max(0, Math.min(1, p))
  ctx.globalAlpha *= alpha
  const preset: LayoutTransitionPreset = entry.config.preset ?? 'fade'
  const inv = 1 - p
  const dist = entry.config.distance ?? 24
  if (preset === 'slideUp') {
    ctx.translate(0, inv * dist)
  } else if (preset === 'slideDown') {
    ctx.translate(0, -inv * dist)
  } else if (preset === 'slideLeft') {
    ctx.translate(inv * dist, 0)
  } else if (preset === 'slideRight') {
    ctx.translate(-inv * dist, 0)
  } else if (preset === 'pop') {
    const minScale = entry.config.scale ?? 0.92
    const s = Math.max(0.5, minScale + (1 - minScale) * p)
    const cx = rect.x + rect.width * 0.5
    const cy = rect.y + rect.height * 0.5
    ctx.translate(cx, cy)
    ctx.scale(s, s)
    ctx.translate(-cx, -cy)
  }
}

function measureContentExtent(
  node: LayoutNode,
  rawRects: ReadonlyMap<string, LayoutRect>,
  out: { maxRight: number; maxBottom: number }
) {
  for (const child of node.children ?? []) {
    if (child.hidden) continue
    const r = child.id ? rawRects.get(child.id) : undefined
    if (r) {
      if (r.x + r.width > out.maxRight) out.maxRight = r.x + r.width
      if (r.y + r.height > out.maxBottom) out.maxBottom = r.y + r.height
    }
    if (!r || child.style?.overflow !== 'scroll') {
      measureContentExtent(child, rawRects, out)
    }
  }
}

interface ScrollHitPassState {
  readonly rawRects: ReadonlyMap<string, LayoutRect>
  readonly hitRects: Map<string, LayoutRect>
  readonly unclippedRects: Map<string, LayoutRect>
  readonly nodeScrollParent: Map<string, string>
  readonly scrollOffsets: Map<string, { x: number; y: number }>
  readonly scrollRegions: ScrollRegion[]
  readonly scrollRegionById: Map<string, ScrollRegion>
  readonly seenScrollIds: Set<string>
}

function computeScrollAndHitRectsTree(
  st: ScrollHitPassState,
  node: LayoutNode,
  clip: LayoutRect | null,
  offX: number,
  offY: number,
  enclosingScrollId: string | null
) {
  if (node.hidden) return
  const raw = node.id ? st.rawRects.get(node.id) : undefined
  let nextClip = clip
  let nextOffX = offX
  let nextOffY = offY
  let nextScrollId = enclosingScrollId

  if (raw && node.id) {
    if (enclosingScrollId) {
      st.nodeScrollParent.set(node.id, enclosingScrollId)
    }
    const shifted: LayoutRect = {
      x: Math.round(raw.x - offX),
      y: Math.round(raw.y - offY),
      width: raw.width,
      height: raw.height
    }
    st.unclippedRects.set(node.id, shifted)
    const effective = clip ? intersectRect(shifted, clip) : shifted
    st.hitRects.set(node.id, effective)

    const overflow = node.style?.overflow
    if (overflow === 'hidden' || overflow === 'scroll') {
      const innerShifted = innerRectOf(node, shifted)
      nextClip = clip ? intersectRect(innerShifted, clip) : innerShifted
      if (overflow === 'scroll') {
        st.seenScrollIds.add(node.id)
        const rawInner = innerRectOf(node, raw)
        const extent = { maxRight: rawInner.x + rawInner.width, maxBottom: rawInner.y + rawInner.height }
        measureContentExtent(node, st.rawRects, extent)
        const contentW = Math.max(rawInner.width, extent.maxRight - rawInner.x)
        const contentH = Math.max(rawInner.height, extent.maxBottom - rawInner.y)
        const maxX = Math.max(0, Math.ceil(contentW - rawInner.width))
        const maxY = Math.max(0, Math.ceil(contentH - rawInner.height))
        const prev = st.scrollOffsets.get(node.id) ?? { x: 0, y: 0 }
        const sx = Math.max(0, Math.min(maxX, prev.x))
        const sy = Math.max(0, Math.min(maxY, prev.y))
        st.scrollOffsets.set(node.id, { x: sx, y: sy })
        const region: ScrollRegion = {
          id: node.id,
          rect: effective,
          inner: nextClip,
          rawInner,
          x: sx,
          y: sy,
          maxX,
          maxY,
          contentW,
          contentH
        }
        st.scrollRegions.push(region)
        st.scrollRegionById.set(node.id, region)
        nextOffX += sx
        nextOffY += sy
        nextScrollId = node.id
      }
    }
  }

  for (const child of node.children ?? []) {
    computeScrollAndHitRectsTree(st, child, nextClip, nextOffX, nextOffY, nextScrollId)
  }
}

interface PaintTreeEnv {
  readonly theme: UiTheme
  readonly hoveredId: string | null
  readonly focusedId: string | null
  readonly pressedId: string
  readonly transitions: ReadonlyMap<string, NodeTransitionEntry>
  readonly scrollOffsets: ReadonlyMap<string, { x: number; y: number }>
  readonly scrollRegionById: ReadonlyMap<string, ScrollRegion>
}

function paintNodeTree(
  ctx: CanvasRenderingContext2D,
  env: PaintTreeEnv,
  node: LayoutNode,
  activeRects: ReadonlyMap<string, LayoutRect>,
  isGhost: boolean
) {
  if (node.hidden) return
  const theme = env.theme
  const rect = node.id ? activeRects.get(node.id) : undefined
  const transitionEntry = !isGhost && node.id && node.transition ? env.transitions.get(node.id) : undefined
  const applyEnter = Boolean(transitionEntry && transitionEntry.phase === 'entering' && rect)
  if (applyEnter && transitionEntry && rect) {
    ctx.save()
    applyTransitionTransform(ctx, transitionEntry, rect)
  }

  const widget = getExtendedWidget(node)
  if (rect && widget) {
    if (widget.type === 'custom') {
      if (widget.draw) {
        const disabled = Boolean(widget.disabled)
        const isHovered = !isGhost && !disabled && env.hoveredId === node.id
        const isFocused = !isGhost && !disabled && env.focusedId === node.id
        const pressed = !isGhost && !disabled && Boolean(node.id && env.pressedId === node.id)
        const selected = Boolean(widget.selected)
        ctx.save()
        widget.draw(ctx, rect, { hovered: isHovered, pressed, focused: isFocused, selected, disabled })
        ctx.restore()
      } else if (widget.scrim) {
        ctx.fillStyle = theme.scrim
        ctx.fillRect(rect.x, rect.y, rect.width, rect.height)
      }
    } else if (widget.type === 'panel') {
      if (widget.draw) {
        ctx.save()
        widget.draw(ctx, rect, { hovered: false, pressed: false, focused: false, selected: false, disabled: false })
        ctx.restore()
      } else if (widget.scrim) {
        ctx.fillStyle = widget.fill ?? theme.scrim
        ctx.fillRect(rect.x, rect.y, rect.width, rect.height)
      } else {
        drawFacetedBox(ctx, rect, {
          fill: widget.fill ?? theme.surface,
          stroke: widget.stroke ?? theme.border,
          topHighlight: theme.surfaceTop,
          bevel: widget.bevel ?? theme.bevel,
          innerGlow: widget.stroke ? '#ffe8b024' : undefined
        })
      }
    } else if (widget.type === 'text') {
      const size = widget.size ?? 15
      const align = widget.align ?? 'left'
      ctx.fillStyle = widget.color ?? theme.text
      ctx.font = `${widget.weight ?? 600} ${size}px ${widget.mono ? theme.mono : theme.font}`
      ctx.textAlign = align
      ctx.textBaseline = 'middle'
      if (widget.wrap) {
        drawWrappedText(ctx, widget.text, rect, size, align)
      } else {
        const tx = align === 'center' ? rect.x + rect.width / 2 : align === 'right' ? rect.x + rect.width : rect.x
        ctx.fillText(widget.text, tx, rect.y + rect.height / 2, rect.width)
      }
    } else if (widget.type === 'icon') {
      const pad = widget.padding ?? 2
      const size = Math.max(1, Math.min(rect.width - pad * 2, rect.height - pad * 2))
      ctx.save()
      if (widget.pixelated) ctx.imageSmoothingEnabled = false
      ctx.drawImage(widget.image, rect.x + (rect.width - size) / 2, rect.y + (rect.height - size) / 2, size, size)
      ctx.restore()
    } else if (widget.type === 'button' || widget.type === 'toggle' || widget.type === 'select') {
      const disabled = Boolean(widget.disabled)
      const isHovered = !isGhost && !disabled && env.hoveredId === node.id
      const isFocused = !isGhost && !disabled && env.focusedId === node.id
      const pressed = !isGhost && !disabled && Boolean(node.id && env.pressedId === node.id)
      const selected = widget.type === 'button' && Boolean(widget.selected)
      if (widget.type === 'button' && widget.draw) {
        ctx.save()
        widget.draw(ctx, rect, { hovered: isHovered, pressed, focused: isFocused, selected, disabled })
        ctx.restore()
      } else {
        const primary = widget.type === 'button' ? Boolean(widget.primary) : widget.type === 'toggle' && widget.checked
        const customFill = widget.type === 'button' ? widget.fill : undefined
        const customStroke = widget.type === 'button' ? widget.stroke : undefined
        const customAccent = widget.type === 'button' ? widget.accent : undefined
        const fill = disabled
          ? '#152024b0'
          : customFill ?? (primary
            ? theme.accent
            : pressed
              ? theme.surfaceTop
              : selected || isHovered
                ? theme.surfaceAlt
                : theme.surface)
        const stroke = disabled
          ? '#3b4e5066'
          : selected || isFocused || isHovered
            ? (customAccent ?? theme.accent)
            : (customStroke ?? theme.border)
        const offsetY = pressed ? 1 : 0
        ctx.save()
        if (disabled) ctx.globalAlpha *= 0.62
        const highlight = customAccent && /^#[0-9a-f]{6}$/i.test(customAccent)
          ? `${customAccent}44`
          : primary
            ? '#ffffff30'
            : theme.surfaceTop
        drawFacetedBox(ctx, { ...rect, y: rect.y + offsetY }, {
          fill,
          stroke,
          topHighlight: highlight,
          bevel: theme.bevel
        })

        let textLeft = rect.x + 10
        let textRight = rect.x + rect.width - 10
        if (widget.type === 'button' && widget.icon) {
          const iconSize = Math.min(38, rect.height - 8)
          if (iconSize > 0) {
            ctx.imageSmoothingEnabled = false
            ctx.drawImage(widget.icon, textLeft - 2, rect.y + offsetY + (rect.height - iconSize) / 2, iconSize, iconSize)
            textLeft += iconSize + 8
          }
        }

        const label = widget.type === 'button'
          ? widget.label
          : widget.type === 'toggle'
            ? `${widget.label}: ${widget.checked ? 'ON' : 'OFF'}`
            : `${widget.label}: ${widget.valueLabel}`

        if (widget.type === 'button' && widget.badge && widget.badge.text) {
          ctx.font = `800 10px ${theme.mono}`
          const bw = Math.min(
            Math.max(24, Math.ceil(ctx.measureText(widget.badge.text).width) + 12),
            Math.max(24, rect.width * 0.45)
          )
          const bh = 16
          const bx = textRight - bw
          const by = rect.y + offsetY + 6
          ctx.fillStyle = widget.badge.fill ?? customAccent ?? theme.accent
          chamferPath(ctx, bx, by, bw, bh, 3)
          ctx.fill()
          ctx.fillStyle = widget.badge.color ?? theme.accentText
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(widget.badge.text, bx + bw / 2, by + bh / 2 + 0.5, bw - 4)
          textRight = Math.max(textLeft + 16, bx - 6)
        }

        ctx.fillStyle = primary && !customFill ? theme.accentText : theme.text
        if (widget.type === 'button' && (widget.subtitle || widget.pips)) {
          ctx.textAlign = 'left'
          ctx.textBaseline = 'middle'
          ctx.font = `700 13px ${theme.font}`
          ctx.fillText(label, textLeft, rect.y + offsetY + rect.height * 0.34, Math.max(1, textRight - textLeft))
          const fullRight = rect.x + rect.width - 10
          if (widget.pips) {
            const pipW = 12
            const pipH = 5
            const gap = 4
            const py = rect.y + offsetY + rect.height * 0.68 - pipH / 2
            for (let i = 0; i < widget.pips.total; i++) {
              ctx.fillStyle = i < widget.pips.filled ? (customAccent ?? theme.accent) : '#ffffff26'
              ctx.fillRect(textLeft + i * (pipW + gap), py, pipW, pipH)
            }
          }
          if (widget.subtitle) {
            ctx.fillStyle = primary && !customFill ? theme.accentText : theme.muted
            ctx.font = `600 11px ${theme.mono}`
            ctx.textAlign = widget.pips ? 'right' : 'left'
            const sx = widget.pips ? fullRight : textLeft
            ctx.fillText(widget.subtitle, sx, rect.y + offsetY + rect.height * 0.68, Math.max(1, fullRight - textLeft))
          }
        } else {
          ctx.font = `700 14px ${theme.font}`
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(label, (textLeft + textRight) / 2, rect.y + offsetY + rect.height / 2, Math.max(1, textRight - textLeft))
        }
        ctx.restore()
      }
    } else if (widget.type === 'slider') {
      const disabled = Boolean(widget.disabled)
      const isFocused = !disabled && (env.focusedId === node.id || env.hoveredId === node.id)
      ctx.save()
      if (disabled) ctx.globalAlpha *= 0.62
      drawFacetedBox(ctx, rect, {
        fill: disabled ? '#152024b0' : theme.surface,
        stroke: disabled ? '#3b4e5066' : isFocused ? theme.accent : theme.border,
        bevel: 4
      })
      const fillW = Math.max(0, Math.round((rect.width - 6) * clamp01(widget.ratio)))
      if (fillW > 0) {
        ctx.fillStyle = theme.accent
        ctx.fillRect(rect.x + 3, rect.y + 3, fillW, Math.max(2, rect.height - 6))
      }
      ctx.fillStyle = theme.text
      ctx.font = `700 12px ${theme.mono}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(widget.valueText ?? widget.label, rect.x + rect.width / 2, rect.y + rect.height / 2, Math.max(1, rect.width - 10))
      ctx.restore()
    } else if (widget.type === 'bar') {
      const clamped = clamp01(widget.ratio)
      ctx.save()
      drawFacetedBox(ctx, rect, {
        fill: widget.track ?? '#0c1b23cc',
        stroke: widget.stroke ?? theme.border,
        bevel: 4
      })
      const fillW = Math.round((rect.width - 6) * clamped)
      if (fillW > 0) {
        ctx.fillStyle = widget.fill ?? theme.accent
        ctx.fillRect(rect.x + 3, rect.y + 3, Math.max(2, fillW), Math.max(2, rect.height - 6))
      }
      const caption = widget.valueText ?? widget.label
      if (caption) {
        ctx.fillStyle = theme.text
        ctx.font = `700 11px ${theme.mono}`
        ctx.textAlign = widget.valueText && widget.label ? 'left' : 'center'
        ctx.textBaseline = 'middle'
        if (widget.valueText && widget.label) {
          ctx.fillText(widget.label, rect.x + 8, rect.y + rect.height / 2, Math.max(1, rect.width * 0.6))
          ctx.textAlign = 'right'
          ctx.fillText(widget.valueText, rect.x + rect.width - 8, rect.y + rect.height / 2, Math.max(1, rect.width * 0.4))
        } else {
          ctx.fillText(caption, rect.x + rect.width / 2, rect.y + rect.height / 2, Math.max(1, rect.width - 10))
        }
      }
      ctx.restore()
    }
  }

  const overflow = node.style?.overflow
  if ((overflow === 'hidden' || overflow === 'scroll') && rect) {
    const inner = innerRectOf(node, rect)
    const scroll = overflow === 'scroll' && node.id ? env.scrollOffsets.get(node.id) : undefined
    ctx.save()
    ctx.beginPath()
    ctx.rect(inner.x, inner.y, inner.width, inner.height)
    ctx.clip()
    if (scroll && (scroll.x || scroll.y)) {
      ctx.translate(-scroll.x, -scroll.y)
    }
    for (const child of node.children ?? []) paintNodeTree(ctx, env, child, activeRects, isGhost)
    ctx.restore()

    if (overflow === 'scroll' && node.id && !isGhost) {
      const reg = env.scrollRegionById.get(node.id)
      if (reg && reg.maxY > 1 && inner.height > 12) {
        const trackX = inner.x + inner.width - 4
        const trackH = Math.max(8, inner.height - 4)
        const thumbH = Math.max(18, Math.round(trackH * (inner.height / Math.max(inner.height + 1, reg.contentH))))
        const ratioY = reg.maxY > 0 ? reg.y / reg.maxY : 0
        const thumbY = inner.y + 2 + Math.round((trackH - thumbH) * ratioY)
        ctx.save()
        ctx.fillStyle = '#94a3b859'
        ctx.beginPath()
        if (typeof ctx.roundRect === 'function') ctx.roundRect(trackX, thumbY, 3, thumbH, 1.5)
        else ctx.rect(trackX, thumbY, 3, thumbH)
        ctx.fill()
        ctx.restore()
      }
      if (reg && reg.maxX > 1 && inner.width > 12) {
        const trackY = inner.y + inner.height - 4
        const trackW = Math.max(8, inner.width - 4)
        const thumbW = Math.max(18, Math.round(trackW * (inner.width / Math.max(inner.width + 1, reg.contentW))))
        const ratioX = reg.maxX > 0 ? reg.x / reg.maxX : 0
        const thumbX = inner.x + 2 + Math.round((trackW - thumbW) * ratioX)
        ctx.save()
        ctx.fillStyle = '#94a3b859'
        ctx.beginPath()
        if (typeof ctx.roundRect === 'function') ctx.roundRect(thumbX, trackY, thumbW, 3, 1.5)
        else ctx.rect(thumbX, trackY, thumbW, 3)
        ctx.fill()
        ctx.restore()
      }
    }
  } else {
    for (const child of node.children ?? []) paintNodeTree(ctx, env, child, activeRects, isGhost)
  }

  if (applyEnter) ctx.restore()
}

/**
 * DOM-free `CanvasUi` implementation backed by Godot 4's `RidgetopCanvas2DControl`.
 * Supports full `LayoutNode` layout resolution, custom & standard widgets, nested scroll
 * containers with `ctx.clip()`, spring transitions, pointer/drag/wheel routing, 2D spatial
 * Switch/Gamepad D-pad focus navigation with auto-scroll-into-view, and dirty-flag display-list caching.
 */
export function createGodotCanvasUi(
  canvasCtrl: GodotCanvas2DControlHandle,
  options: GodotCanvasUiOptions = {}
): GodotCanvasUi {
  const baseCtx = resolveGodotCanvasContext(canvasCtrl)
  const theme = options.theme ?? createUiTheme(UI_THEME_PALETTE)

  let viewportW = Math.max(1, options.width ?? 1280)
  let viewportH = Math.max(1, options.height ?? 720)
  let lastRatio = 1
  let hasRendered = false
  let disposed = false
  let dirty = true

  let latestTree: LayoutNode | null = null
  let rects = new Map<string, LayoutRect>()
  let hitRects = new Map<string, LayoutRect>()
  let unclippedRects = new Map<string, LayoutRect>()
  let nodeScrollParent = new Map<string, string>()
  let nodes: LayoutNode[] = []

  let hoveredId: string | null = null
  let focusedId: string | null = null

  const scrollOffsets = new Map<string, { x: number; y: number }>()
  let scrollRegions: ScrollRegion[] = []
  let scrollRegionById = new Map<string, ScrollRegion>()

  let currentUnderlay: CanvasUiUnderlay | null = options.underlay ?? null
  let underlayKey: string | undefined
  let activeUnderlay: CanvasUiUnderlay | null = currentUnderlay

  let currentOverlay: CanvasUiOverlay | null = null
  let overlayKey: string | undefined
  let activeOverlay: CanvasUiOverlay | null = null

  const transitions = new Map<string, NodeTransitionEntry>()
  let hasActiveTransitions = false
  let lastTransitionNow: number | null = null

  const globalCleanups = new Set<() => void>()

  const pointerState: {
    active: boolean
    hitId: string
    isHold: boolean
    onHold?: (active: boolean) => void
    isSlider: boolean
    onDragEnd?: () => void
    scrollRegionId: string
    startX: number
    startY: number
    startScrollX: number
    startScrollY: number
    isScrolling: boolean
    consumedByUi: boolean
    lastActivatedAt: number
  } = {
    active: false,
    hitId: '',
    isHold: false,
    onHold: undefined,
    isSlider: false,
    onDragEnd: undefined,
    scrollRegionId: '',
    startX: 0,
    startY: 0,
    startScrollX: 0,
    startScrollY: 0,
    isScrolling: false,
    consumedByUi: false,
    lastActivatedAt: -1000
  }

  function requestRedraw() {
    if (!disposed) {
      canvasCtrl.request_redraw()
    }
  }

  function resolvedSafeArea(): SafeAreaBox {
    return {
      top: normalizeSafeInset(options.safeArea?.top),
      right: normalizeSafeInset(options.safeArea?.right),
      bottom: normalizeSafeInset(options.safeArea?.bottom),
      left: normalizeSafeInset(options.safeArea?.left)
    }
  }

  function refreshSafeArea(): SafeAreaBox {
    return resolvedSafeArea()
  }

  function isPressed(id: string): boolean {
    return pointerState.active && !pointerState.isScrolling && pointerState.hitId === id
  }

  function rebuildHitAndScrollTables(tree: LayoutNode) {
    hitRects = new Map<string, LayoutRect>()
    unclippedRects = new Map<string, LayoutRect>()
    nodeScrollParent = new Map<string, string>()
    scrollRegions = []
    scrollRegionById = new Map<string, ScrollRegion>()
    const seenScrollIds = new Set<string>()
    computeScrollAndHitRectsTree(
      {
        rawRects: rects,
        hitRects,
        unclippedRects,
        nodeScrollParent,
        scrollOffsets,
        scrollRegions,
        scrollRegionById,
        seenScrollIds
      },
      tree,
      null,
      0,
      0,
      null
    )
    for (const id of Array.from(scrollOffsets.keys())) {
      if (!seenScrollIds.has(id)) scrollOffsets.delete(id)
    }
  }

  function findScrollRegion(x: number, y: number): ScrollRegion | undefined {
    for (let i = scrollRegions.length - 1; i >= 0; i--) {
      const reg = scrollRegions[i]
      if (!reg) continue
      if (reg.maxY <= 0 && reg.maxX <= 0) continue
      const r = reg.rect
      if (r.width <= 0 || r.height <= 0) continue
      if (x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height) return reg
    }
    return undefined
  }

  function getScroll(id: string) {
    const reg = scrollRegionById.get(id)
    if (reg) return { x: reg.x, y: reg.y, maxX: reg.maxX, maxY: reg.maxY }
    const saved = scrollOffsets.get(id)
    return { x: saved?.x ?? 0, y: saved?.y ?? 0, maxX: 0, maxY: 0 }
  }

  function setScroll(id: string, pos: { x?: number; y?: number }) {
    const reg = scrollRegionById.get(id)
    const prev = scrollOffsets.get(id) ?? { x: 0, y: 0 }
    const rawX = pos.x !== undefined ? pos.x : prev.x
    const rawY = pos.y !== undefined ? pos.y : prev.y
    const nextX = reg ? Math.max(0, Math.min(reg.maxX, rawX)) : Math.max(0, rawX)
    const nextY = reg ? Math.max(0, Math.min(reg.maxY, rawY)) : Math.max(0, rawY)
    if (nextX === prev.x && nextY === prev.y) return
    scrollOffsets.set(id, { x: nextX, y: nextY })
    if (latestTree) {
      rebuildHitAndScrollTables(latestTree)
    } else if (reg) {
      reg.x = nextX
      reg.y = nextY
    }
    dirty = true
    requestRedraw()
  }

  function topScrimStartIndex(): number {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const node = nodes[i]
      if (!node) continue
      const widget = getExtendedWidget(node)
      if ((widget?.type === 'panel' || widget?.type === 'custom') && widget.scrim && node.id) {
        const rect = hitRects.get(node.id) ?? rects.get(node.id)
        if (rect && rect.width > 0 && rect.height > 0) {
          return i + 1
        }
      }
    }
    return 0
  }

  function interactiveHits(includeDisabled = false, respectScrim = true, includeOffscreenScrollChildren = false): CanvasUiHit[] {
    const startIndex = respectScrim ? topScrimStartIndex() : 0
    const hits: CanvasUiHit[] = []
    for (let i = startIndex; i < nodes.length; i++) {
      const node = nodes[i]
      if (!node || !node.id) continue
      const ext = getExtendedWidget(node)
      const widget = toInteractiveWidget(ext)
      if (!widget) continue
      if (!includeDisabled && isWidgetDisabled(ext)) continue
      const rect = includeOffscreenScrollChildren
        ? (unclippedRects.get(node.id) ?? rects.get(node.id))
        : (hitRects.get(node.id) ?? rects.get(node.id))
      if (rect && rect.width > 0 && rect.height > 0) {
        hits.push({ id: node.id, rect, widget })
      }
    }
    return hits
  }

  function findHit(x: number, y: number): CanvasUiHit | undefined {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const node = nodes[i]
      if (!node || !node.id) continue
      const ext = getExtendedWidget(node)
      if (!ext) continue
      const rect = hitRects.get(node.id) ?? rects.get(node.id)
      if (!rect || rect.width <= 0 || rect.height <= 0) continue
      if (x < rect.x || x > rect.x + rect.width || y < rect.y || y > rect.y + rect.height) continue
      const interactive = toInteractiveWidget(ext)
      if (interactive) return isWidgetDisabled(ext) ? undefined : { id: node.id, rect, widget: interactive }
      if ((ext.type === 'panel' || ext.type === 'custom') && (ext.scrim || ext.blocksPointer)) return undefined
    }
    return undefined
  }

  function blocksPoint(x: number, y: number): boolean {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const node = nodes[i]
      if (!node || !node.id) continue
      const ext = getExtendedWidget(node)
      if (!ext) continue
      const rect = hitRects.get(node.id) ?? rects.get(node.id)
      if (!rect || rect.width <= 0 || rect.height <= 0) continue
      if (x < rect.x || x > rect.x + rect.width || y < rect.y || y > rect.y + rect.height) continue
      if (toInteractiveWidget(ext)) return true
      if ((ext.type === 'panel' || ext.type === 'custom') && (ext.scrim || ext.blocksPointer)) return true
    }
    return Boolean(findScrollRegion(x, y))
  }

  function scrollFocusedIntoView(targetId: string) {
    let curId: string | undefined = targetId
    let changed = false
    let guard = 0
    while (curId && guard < 6) {
      guard++
      const scrollId = nodeScrollParent.get(curId)
      if (!scrollId) break
      const reg = scrollRegionById.get(scrollId)
      const rawItem = rects.get(targetId)
      if (reg && rawItem) {
        const margin = 8
        const relTop = rawItem.y - reg.rawInner.y
        const relBottom = relTop + rawItem.height
        const relLeft = rawItem.x - reg.rawInner.x
        const relRight = relLeft + rawItem.width
        let nextY = reg.y
        let nextX = reg.x
        if (reg.maxY > 0) {
          if (relTop - margin < reg.y) {
            nextY = Math.max(0, Math.round(relTop - margin))
          } else if (relBottom + margin > reg.y + reg.rawInner.height) {
            nextY = Math.min(reg.maxY, Math.round(relBottom + margin - reg.rawInner.height))
          }
        }
        if (reg.maxX > 0) {
          if (relLeft - margin < reg.x) {
            nextX = Math.max(0, Math.round(relLeft - margin))
          } else if (relRight + margin > reg.x + reg.rawInner.width) {
            nextX = Math.min(reg.maxX, Math.round(relRight + margin - reg.rawInner.width))
          }
        }
        if (nextX !== reg.x || nextY !== reg.y) {
          scrollOffsets.set(scrollId, { x: nextX, y: nextY })
          changed = true
        }
      }
      curId = scrollId
    }
    if (changed && latestTree) {
      rebuildHitAndScrollTables(latestTree)
    }
  }

  function activateHit(hit: CanvasUiHit, direction: 1 | -1 = 1): boolean {
    const w = hit.widget
    if (w.disabled) return false
    if (w.type === 'button') {
      if (w.onPress) {
        w.onPress()
      } else if (w.onHold) {
        w.onHold(true)
        w.onHold(false)
      }
    } else if (w.type === 'toggle') {
      w.onToggle?.(!w.checked)
    } else if (w.type === 'select') {
      if (!stepSelectOption(w, direction)) return false
    } else if (w.type === 'slider') {
      w.onChange?.(clamp01(w.ratio + direction * sliderStep(w)))
    }
    dirty = true
    requestRedraw()
    return true
  }

  function navigableCandidates(): CanvasUiHit[] {
    return interactiveHits(false, true, true).filter(h => !(h.widget.type === 'button' && h.widget.onHold && !h.widget.onPress))
  }

  function defaultFocusCandidate(hits: readonly CanvasUiHit[]): CanvasUiHit | undefined {
    const selectedPrimary = hits.find(h => h.widget.type === 'button' && h.widget.primary && !h.widget.disabled)
    if (selectedPrimary) return selectedPrimary
    const selectedItem = hits.find(h => h.widget.type === 'button' && h.widget.selected && !h.widget.disabled)
    if (selectedItem) return selectedItem
    return hits[0]
  }

  function moveFocus(direction: GodotFocusDirection | 1 | -1): boolean {
    if (options.keyboardEnabled && !options.keyboardEnabled()) return false
    const hits = navigableCandidates()
    if (hits.length === 0) {
      if (focusedId !== null) {
        focusedId = null
        dirty = true
        requestRedraw()
      }
      return false
    }

    if (typeof direction === 'number') {
      const idx = focusedId ? hits.findIndex(h => h.id === focusedId) : -1
      const nextIdx = idx < 0 ? (direction > 0 ? 0 : hits.length - 1) : (idx + direction + hits.length) % hits.length
      const picked = hits[nextIdx]
      if (!picked) return false
      focusedId = picked.id
      scrollFocusedIntoView(picked.id)
      dirty = true
      requestRedraw()
      return true
    }

    const curIdx = focusedId ? hits.findIndex(h => h.id === focusedId) : -1
    if (curIdx < 0) {
      const initial = defaultFocusCandidate(hits)
      if (!initial) return false
      focusedId = initial.id
      scrollFocusedIntoView(initial.id)
      dirty = true
      requestRedraw()
      return true
    }

    const curHit = hits[curIdx]
    if (!curHit) return false

    if ((direction === 'left' || direction === 'right') && (curHit.widget.type === 'select' || curHit.widget.type === 'slider')) {
      const stepDir: 1 | -1 = direction === 'right' ? 1 : -1
      return activateHit(curHit, stepDir)
    }

    const dx = direction === 'right' ? 1 : direction === 'left' ? -1 : 0
    const dy = direction === 'down' ? 1 : direction === 'up' ? -1 : 0
    const curRect = curHit.rect
    const curCx = curRect.x + curRect.width * 0.5
    const curCy = curRect.y + curRect.height * 0.5

    let bestIdx = -1
    let bestScore = Infinity

    for (let i = 0; i < hits.length; i++) {
      if (i === curIdx) continue
      const cand = hits[i]
      if (!cand) continue
      const r = cand.rect
      const cx = r.x + r.width * 0.5
      const cy = r.y + r.height * 0.5
      const deltaX = cx - curCx
      const deltaY = cy - curCy
      const along = deltaX * dx + deltaY * dy
      if (along <= 2) continue

      const perpCenter = Math.abs(deltaX * dy - deltaY * dx)
      let perpGap = 0
      if (dx !== 0) {
        const overlapY = Math.min(curRect.y + curRect.height, r.y + r.height) - Math.max(curRect.y, r.y)
        perpGap = overlapY > 0 ? 0 : Math.max(0, -overlapY)
      } else {
        const overlapX = Math.min(curRect.x + curRect.width, r.x + r.width) - Math.max(curRect.x, r.x)
        perpGap = overlapX > 0 ? 0 : Math.max(0, -overlapX)
      }
      const perpPenalty = perpGap > 0 ? perpGap * 2.5 + perpCenter * 0.55 : perpCenter * 0.35
      const score = along + perpPenalty
      if (score < bestScore) {
        bestScore = score
        bestIdx = i
      }
    }

    if (bestIdx < 0) {
      const step = dx > 0 || dy > 0 ? 1 : -1
      bestIdx = (curIdx + step + hits.length) % hits.length
    }

    const chosen = hits[bestIdx]
    if (!chosen) return false
    focusedId = chosen.id
    scrollFocusedIntoView(chosen.id)
    dirty = true
    requestRedraw()
    return true
  }

  function activateFocused(): boolean {
    const hits = interactiveHits(false, true, true)
    if (hits.length === 0) return false
    const hit = (focusedId ? hits.find(h => h.id === focusedId) : undefined) ?? defaultFocusCandidate(hits)
    if (!hit) return false
    focusedId = hit.id
    scrollFocusedIntoView(hit.id)
    return activateHit(hit, 1)
  }

  function reconcileTransitions(tree: LayoutNode, currentRects: ReadonlyMap<string, LayoutRect>, dtOverride?: number) {
    const now = performance.now()
    const rawDt = dtOverride !== undefined
      ? dtOverride
      : (lastTransitionNow === null ? 1 / 60 : (now - lastTransitionNow) / 1000)
    lastTransitionNow = now
    const dt = Math.max(0.001, Math.min(0.05, Number.isFinite(rawDt) ? rawDt : 1 / 60))

    const present = new Map<string, LayoutNode>()
    collectTransitionNodes(tree, present)

    for (const [id, node] of present) {
      const config = node.transition
      if (!config) continue
      const subRects = new Map<string, LayoutRect>()
      snapshotSubtreeRects(node, currentRects, subRects)
      const existing = transitions.get(id)
      if (!existing) {
        transitions.set(id, {
          id,
          phase: 'entering',
          value: 0,
          velocity: 0,
          config,
          snapshotNode: node,
          snapshotRects: subRects
        })
      } else {
        existing.config = config
        existing.snapshotNode = node
        existing.snapshotRects = subRects
        if (existing.phase === 'exiting') {
          existing.phase = 'entering'
        }
      }
    }

    for (const [id, entry] of transitions) {
      if (present.has(id)) continue
      if (entry.config.exit === false) {
        transitions.delete(id)
      } else if (entry.phase !== 'exiting') {
        entry.phase = 'exiting'
      }
    }

    let active = false
    for (const [id, entry] of transitions) {
      if (entry.phase === 'shown') continue
      const isExit = entry.phase === 'exiting'
      const target = isExit ? 0 : 1
      const settled = stepSpring(entry, target, dt, springForTransition(entry.config, isExit))
      if (isExit) {
        if (settled || entry.value <= 0.004) {
          transitions.delete(id)
        } else {
          active = true
        }
      } else if (settled) {
        entry.phase = 'shown'
        entry.value = 1
        entry.velocity = 0
      } else {
        active = true
      }
    }
    hasActiveTransitions = active
  }

  function paintFrame(drawCtx: CanvasRenderingContext2D) {
    if (disposed) return
    const painter = createHudPainter(drawCtx, () => ({ width: viewportW, height: viewportH }))
    const pressedId = pointerState.active && !pointerState.isScrolling ? pointerState.hitId : ''
    const paintEnv: PaintTreeEnv = {
      theme,
      hoveredId,
      focusedId,
      pressedId,
      transitions,
      scrollOffsets,
      scrollRegionById
    }
    drawCtx.setTransform(1, 0, 0, 1, 0, 0)
    drawCtx.clearRect(0, 0, viewportW, viewportH)
    if (activeUnderlay) {
      drawCtx.save()
      activeUnderlay(painter, drawCtx)
      drawCtx.restore()
    }
    if (latestTree) {
      paintNodeTree(drawCtx, paintEnv, latestTree, rects, false)
    }
    for (const entry of transitions.values()) {
      if (entry.phase !== 'exiting') continue
      const ghostRect = entry.snapshotRects.get(entry.id)
      if (!ghostRect) continue
      drawCtx.save()
      applyTransitionTransform(drawCtx, entry, ghostRect)
      paintNodeTree(drawCtx, paintEnv, entry.snapshotNode, entry.snapshotRects, true)
      drawCtx.restore()
    }
    if (activeOverlay) {
      drawCtx.save()
      activeOverlay(painter, drawCtx)
      drawCtx.restore()
    }
  }

  canvasCtrl.set_draw_callback((drawCtx: CanvasRenderingContext2D) => {
    paintFrame(drawCtx ?? baseCtx)
  })

  function setUnderlay(paint: CanvasUiUnderlay | null, key?: string): boolean {
    if (key !== undefined && key === underlayKey) {
      currentUnderlay = paint
      activeUnderlay = paint
      return false
    }
    if (key === undefined && underlayKey === undefined && paint === currentUnderlay) {
      return false
    }
    underlayKey = key
    currentUnderlay = paint
    activeUnderlay = paint
    dirty = true
    return true
  }

  function setOverlay(paint: CanvasUiOverlay | null, key?: string): boolean {
    if (key !== undefined && key === overlayKey) {
      currentOverlay = paint
      activeOverlay = paint
      return false
    }
    if (key === undefined && overlayKey === undefined && paint === currentOverlay) {
      return false
    }
    overlayKey = key
    currentOverlay = paint
    activeOverlay = paint
    dirty = true
    return true
  }

  function clearTransitions() {
    transitions.clear()
    hasActiveTransitions = false
    dirty = true
  }

  function clearHolds() {
    if (!pointerState.active) return
    const wasHold = pointerState.isHold
    const holdCb = pointerState.onHold
    const wasSlider = pointerState.isSlider
    const dragEndCb = pointerState.onDragEnd
    pointerState.active = false
    pointerState.hitId = ''
    pointerState.isHold = false
    pointerState.onHold = undefined
    pointerState.isSlider = false
    pointerState.onDragEnd = undefined
    pointerState.scrollRegionId = ''
    pointerState.isScrolling = false
    pointerState.consumedByUi = false
    if (wasHold) holdCb?.(false)
    if (wasSlider) dragEndCb?.()
    dirty = true
    requestRedraw()
  }

  function snapshotHit(hit: CanvasUiHit): CanvasUiWidgetSnapshot {
    const w = hit.widget
    const disabled = Boolean(w.disabled)
    const hovered = !disabled && hoveredId === hit.id
    const focused = !disabled && focusedId === hit.id
    const pressed = !disabled && isPressed(hit.id)
    const state: CanvasWidgetState = disabled
      ? 'disabled'
      : pressed
        ? 'pressed'
        : hovered
          ? 'hovered'
          : focused
            ? 'focused'
            : w.type === 'toggle'
              ? (w.checked ? 'checked' : 'unchecked')
              : w.type === 'button' && w.selected
                ? 'selected'
                : 'idle'

    const actions: readonly string[] = disabled
      ? []
      : w.type === 'button'
        ? (w.onHold ? ['press', 'hold', 'focus'] : ['press', 'focus'])
        : w.type === 'toggle'
          ? ['toggle', 'set', 'focus']
          : w.type === 'select'
            ? (w.onSelect || w.options ? ['next', 'prev', 'select', 'focus'] : ['next', 'prev', 'focus'])
            : ['set', 'increment', 'decrement', 'focus']

    return {
      id: hit.id,
      kind: w.type,
      role: w.type,
      label: w.label,
      ...(w.type === 'button' && w.subtitle ? { subtitle: w.subtitle } : {}),
      state,
      ...(w.type === 'toggle'
        ? { value: w.checked, checked: w.checked }
        : w.type === 'select'
          ? { value: w.value ?? w.valueLabel }
          : w.type === 'slider'
            ? { value: clamp01(w.ratio) }
            : {}),
      disabled,
      focused,
      hovered,
      pressed,
      ...(w.type === 'button' ? { selected: Boolean(w.selected) } : {}),
      bounds: { x: hit.rect.x, y: hit.rect.y, width: hit.rect.width, height: hit.rect.height },
      actions
    }
  }

  function snapshot(): CanvasUiWidgetSnapshot[] {
    return interactiveHits(true, true, false).map(snapshotHit)
  }

  function query(filter: CanvasUiQuery = {}): CanvasUiWidgetSnapshot[] {
    return snapshot().filter(item =>
      (filter.id === undefined || item.id === filter.id) &&
      (filter.kind === undefined || item.kind === filter.kind) &&
      (filter.role === undefined || item.role === filter.role) &&
      (filter.state === undefined || item.state === filter.state) &&
      (filter.label === undefined || item.label === filter.label) &&
      (filter.disabled === undefined || item.disabled === filter.disabled)
    )
  }

  function activate(id: string, direction: 1 | -1 = 1): boolean {
    const hit = interactiveHits(false, true, true).find(h => h.id === id)
    if (!hit) return false
    return activateHit(hit, direction)
  }

  function act(id: string, action = 'press', payload?: unknown): boolean {
    const hit = interactiveHits(false, true, true).find(h => h.id === id)
    if (!hit) return false
    if (action === 'focus') {
      focusedId = hit.id
      scrollFocusedIntoView(hit.id)
      dirty = true
      requestRedraw()
      return true
    }
    if (action === 'blur') {
      if (focusedId === hit.id) {
        focusedId = null
        dirty = true
        requestRedraw()
      }
      return true
    }
    const w = hit.widget
    if (w.type === 'button') {
      if (action === 'press' || action === 'click') return activateHit(hit)
      if (action === 'hold' && typeof payload === 'boolean' && w.onHold) {
        w.onHold(payload)
        dirty = true
        requestRedraw()
        return true
      }
      return false
    }
    if (w.type === 'toggle') {
      if (action === 'toggle' || action === 'press' || action === 'click') return activateHit(hit)
      if (action === 'set' && typeof payload === 'boolean') {
        if (payload !== w.checked) w.onToggle?.(payload)
        dirty = true
        requestRedraw()
        return true
      }
      return false
    }
    if (w.type === 'select') {
      if (action === 'next' || action === 'press' || action === 'click') return activateHit(hit, 1)
      if (action === 'prev') return activateHit(hit, -1)
      if (action === 'select' && typeof payload === 'string') {
        const ok = selectOptionValue(w, payload)
        if (ok) {
          dirty = true
          requestRedraw()
        }
        return ok
      }
      return false
    }
    if (action === 'set' && typeof payload === 'number' && Number.isFinite(payload)) {
      w.onChange?.(clamp01(payload))
      dirty = true
      requestRedraw()
      return true
    }
    if (action === 'increment' || action === 'decrement') {
      const mult = payload === undefined ? 1 : (typeof payload === 'number' && Number.isFinite(payload) ? payload : Number.NaN)
      if (!Number.isFinite(mult)) return false
      const dir = action === 'increment' ? 1 : -1
      w.onChange?.(clamp01(w.ratio + dir * sliderStep(w) * mult))
      dirty = true
      requestRedraw()
      return true
    }
    if (action === 'step' && typeof payload === 'number' && Number.isFinite(payload)) {
      w.onChange?.(clamp01(w.ratio + sliderStep(w) * payload))
      dirty = true
      requestRedraw()
      return true
    }
    return false
  }

  function render(tree: LayoutNode, viewport?: CanvasUiViewport): Map<string, LayoutRect> {
    const w = Math.max(1, Math.round(viewport?.width ?? viewportW))
    const h = Math.max(1, Math.round(viewport?.height ?? viewportH))
    const ratio = viewport?.pixelRatio !== undefined && Number.isFinite(viewport.pixelRatio) && viewport.pixelRatio > 0
      ? Math.min(2, viewport.pixelRatio)
      : 1

    viewportW = w
    viewportH = h
    lastRatio = ratio
    hasRendered = true
    latestTree = tree

    nodes = []
    collectNodes(tree, nodes)
    rects = resolveLayout(tree, { width: w, height: h }, resolvedSafeArea())
    rebuildHitAndScrollTables(tree)

    const enabledVisibleIds = new Set(interactiveHits(false, true, false).map(hit => hit.id))
    const enabledScrollableIds = new Set(interactiveHits(false, true, true).map(hit => hit.id))
    if (hoveredId && !enabledVisibleIds.has(hoveredId)) {
      hoveredId = null
    }
    if (focusedId && !enabledScrollableIds.has(focusedId)) {
      focusedId = null
    }

    reconcileTransitions(tree, rects, viewport?.dt)
    activeUnderlay = viewport?.underlay !== undefined ? viewport.underlay : currentUnderlay
    activeOverlay = viewport?.overlay !== undefined ? viewport.overlay : currentOverlay

    dirty = false
    requestRedraw()
    return rects
  }

  function invalidate() {
    dirty = true
    requestRedraw()
  }

  function sync(
    buildTree: (width: number, height: number) => LayoutNode,
    syncOptions?: CanvasUiSyncOptions
  ): boolean {
    const w = Math.max(1, Math.round(syncOptions?.width ?? viewportW))
    const h = Math.max(1, Math.round(syncOptions?.height ?? viewportH))
    const ratio = syncOptions?.pixelRatio !== undefined && Number.isFinite(syncOptions.pixelRatio) && syncOptions.pixelRatio > 0
      ? Math.min(2, syncOptions.pixelRatio)
      : 1
    const needsRender = Boolean(syncOptions?.force || syncOptions?.dirty) ||
      !hasRendered ||
      dirty ||
      hasActiveTransitions ||
      w !== viewportW ||
      h !== viewportH ||
      ratio !== lastRatio

    if (!needsRender) return false

    render(buildTree(w, h), {
      width: w,
      height: h,
      pixelRatio: ratio,
      ...(syncOptions?.dt !== undefined ? { dt: syncOptions.dt } : {}),
      ...(syncOptions?.underlay !== undefined ? { underlay: syncOptions.underlay } : {}),
      ...(syncOptions?.overlay !== undefined ? { overlay: syncOptions.overlay } : {})
    })
    return true
  }

  function exposeGlobal<
    State extends Record<string, unknown> = Record<string, unknown>,
    Extra extends Record<string, unknown> = Record<string, unknown>
  >(exposeOptions: CanvasUiExposeOptions<State, Extra> = {}): () => void {
    const target = exposeOptions.target ?? globalThis
    const propList = exposeOptions.property === undefined
      ? ['__ridgetopUi']
      : typeof exposeOptions.property === 'string'
        ? [exposeOptions.property]
        : Array.from(exposeOptions.property)

    const handle = {
      ...exposeOptions.extra,
      snapshot: () => snapshot(),
      query: (filter?: CanvasUiQuery) => query(filter),
      act: (id: string, action = 'press', payload?: unknown) => {
        exposeOptions.renderNow?.('before')
        const mapped = exposeOptions.aliases?.[id]
        const ok = mapped !== undefined
          ? (act(mapped, action, payload) || (mapped !== id && act(id, action, payload)))
          : act(id, action, payload)
        if (ok) exposeOptions.onAct?.(id, action, payload)
        exposeOptions.renderNow?.('after')
        return ok
      },
      rects: () => {
        const out: Record<string, LayoutRect> = {}
        for (const [k, v] of rects) {
          out[k] = v
        }
        return out
      },
      state: () => (exposeOptions.getState ? exposeOptions.getState() : {})
    }

    const previous: Array<{ prop: string; existed: boolean; value: unknown }> = propList.map(prop => ({
      prop,
      existed: Object.hasOwn(target, prop),
      value: Reflect.get(target, prop)
    }))
    for (const prop of propList) {
      Reflect.set(target, prop, handle)
    }

    let active = true
    const cleanup = () => {
      if (!active) return
      active = false
      globalCleanups.delete(cleanup)
      for (const { prop, existed, value } of previous) {
        if (Reflect.get(target, prop) !== handle) continue
        if (existed) Reflect.set(target, prop, value)
        else if (isRecordObject(target)) delete target[prop]
        else Reflect.set(target, prop, undefined)
      }
    }
    globalCleanups.add(cleanup)
    return cleanup
  }

  // -------------------------------------------------------------------------
  // Pointer, Drag, & Wheel Dispatchers
  // -------------------------------------------------------------------------

  function onHover(x: number, y: number): boolean {
    if (disposed) return false
    if (pointerState.active && pointerState.isSlider && pointerState.hitId) {
      const hit = interactiveHits(false, false, false).find(h => h.id === pointerState.hitId)
      if (hit && hit.widget.type === 'slider') {
        const ratio = clamp01((x - hit.rect.x) / Math.max(1, hit.rect.width))
        hit.widget.onChange?.(ratio)
        dirty = true
        requestRedraw()
      }
      return true
    }
    const hit = findHit(x, y)
    const nextHover = hit?.id ?? null
    if (nextHover !== hoveredId) {
      hoveredId = nextHover
      dirty = true
      requestRedraw()
    }
    return Boolean(hit) || blocksPoint(x, y)
  }

  function onPointerDown(x: number, y: number, button = 1): boolean {
    if (disposed) return false
    if (button === 2) return blocksPoint(x, y)
    const hit = findHit(x, y)
    const scrollReg = findScrollRegion(x, y)
    const blocked = blocksPoint(x, y)
    if (!hit && !scrollReg && !blocked) {
      pointerState.active = false
      return false
    }

    const holdCb = hit?.widget.type === 'button' && typeof hit.widget.onHold === 'function'
      ? hit.widget.onHold
      : undefined
    const isHold = Boolean(holdCb)
    const isSlider = hit?.widget.type === 'slider'
    const dragEndCb = hit?.widget.type === 'slider' ? hit.widget.onDragEnd : undefined

    pointerState.active = true
    pointerState.hitId = hit?.id ?? ''
    pointerState.isHold = isHold
    pointerState.onHold = holdCb
    pointerState.isSlider = isSlider
    pointerState.onDragEnd = dragEndCb
    pointerState.scrollRegionId = scrollReg && !isSlider ? scrollReg.id : ''
    pointerState.startX = x
    pointerState.startY = y
    pointerState.startScrollX = scrollReg?.x ?? 0
    pointerState.startScrollY = scrollReg?.y ?? 0
    pointerState.isScrolling = false
    pointerState.consumedByUi = true

    if (hit) {
      focusedId = hit.id
      hoveredId = hit.id
      if (holdCb && hit.widget.type === 'button') {
        holdCb(true)
        hit.widget.onPress?.()
      } else if (hit.widget.type === 'slider') {
        const ratio = clamp01((x - hit.rect.x) / Math.max(1, hit.rect.width))
        hit.widget.onChange?.(ratio)
      }
      dirty = true
      requestRedraw()
    }
    return true
  }

  function onDrag(x: number, y: number, dx = 0, dy = 0): boolean {
    if (disposed) return false
    if (pointerState.active) {
      if (pointerState.isSlider && pointerState.hitId) {
        const hit = interactiveHits(false, false, false).find(h => h.id === pointerState.hitId)
        if (hit && hit.widget.type === 'slider') {
          const ratio = clamp01((x - hit.rect.x) / Math.max(1, hit.rect.width))
          hit.widget.onChange?.(ratio)
          dirty = true
          requestRedraw()
        }
        return true
      }

      if (pointerState.scrollRegionId) {
        const totalDx = x - pointerState.startX
        const totalDy = y - pointerState.startY
        if (pointerState.isScrolling || Math.hypot(totalDx, totalDy) >= 6) {
          const reg = scrollRegionById.get(pointerState.scrollRegionId)
          if (reg) {
            if (!pointerState.isScrolling) {
              pointerState.isScrolling = true
              if (pointerState.isHold) {
                pointerState.isHold = false
                pointerState.onHold?.(false)
              }
              pointerState.hitId = ''
              hoveredId = null
            }
            const nextX = reg.maxX > 0 ? Math.max(0, Math.min(reg.maxX, pointerState.startScrollX - totalDx)) : 0
            const nextY = reg.maxY > 0 ? Math.max(0, Math.min(reg.maxY, pointerState.startScrollY - totalDy)) : 0
            if (nextX !== reg.x || nextY !== reg.y) {
              scrollOffsets.set(reg.id, { x: nextX, y: nextY })
              if (latestTree) rebuildHitAndScrollTables(latestTree)
              else {
                reg.x = nextX
                reg.y = nextY
              }
            }
            dirty = true
            requestRedraw()
            return true
          }
        }
      }
      return pointerState.consumedByUi
    }

    // Stateless drag fallback (when host emits 'drag' without a preceding 'down')
    const reg = findScrollRegion(x - dx, y - dy) ?? findScrollRegion(x, y)
    if (reg) {
      const nextX = reg.maxX > 0 ? Math.max(0, Math.min(reg.maxX, reg.x - dx)) : 0
      const nextY = reg.maxY > 0 ? Math.max(0, Math.min(reg.maxY, reg.y - dy)) : 0
      if (nextX !== reg.x || nextY !== reg.y) {
        scrollOffsets.set(reg.id, { x: nextX, y: nextY })
        if (latestTree) rebuildHitAndScrollTables(latestTree)
        else {
          reg.x = nextX
          reg.y = nextY
        }
        dirty = true
        requestRedraw()
      }
      return true
    }
    return false
  }

  function onPointerUp(x: number, y: number): boolean {
    if (disposed || !pointerState.active) return false
    const hitId = pointerState.hitId
    const wasScrolling = pointerState.isScrolling
    const wasSlider = pointerState.isSlider
    const dragEndCb = pointerState.onDragEnd
    const wasHold = pointerState.isHold
    const holdCb = pointerState.onHold
    const consumed = pointerState.consumedByUi

    pointerState.active = false
    pointerState.hitId = ''
    pointerState.isHold = false
    pointerState.onHold = undefined
    pointerState.isSlider = false
    pointerState.onDragEnd = undefined
    pointerState.scrollRegionId = ''
    pointerState.isScrolling = false
    pointerState.consumedByUi = false

    if (wasScrolling) {
      dirty = true
      requestRedraw()
      return true
    }
    if (wasSlider) {
      dragEndCb?.()
      dirty = true
      requestRedraw()
      return true
    }
    if (wasHold) {
      holdCb?.(false)
      dirty = true
      requestRedraw()
      return true
    }
    if (hitId) {
      const hit = findHit(x, y)
      if (hit && hit.id === hitId) {
        pointerState.lastActivatedAt = performance.now()
        activateHit(hit)
        return true
      }
      dirty = true
      requestRedraw()
      return true
    }
    return consumed
  }

  function onTap(x: number, y: number): boolean {
    if (disposed) return false
    if (performance.now() - pointerState.lastActivatedAt < 32) {
      return true
    }
    const hit = findHit(x, y)
    if (hit) {
      focusedId = hit.id
      hoveredId = hit.id
      pointerState.lastActivatedAt = performance.now()
      return activateHit(hit)
    }
    return blocksPoint(x, y)
  }

  function onWheel(x: number, y: number, deltaX: number, deltaY: number): boolean {
    if (disposed) return false
    const reg = findScrollRegion(x, y)
    if (!reg) return false
    const stepX = Math.abs(deltaX) > 0 && Math.abs(deltaX) <= 2 ? deltaX * 48 : deltaX
    const stepY = Math.abs(deltaY) > 0 && Math.abs(deltaY) <= 2 ? deltaY * 48 : deltaY
    const prev = scrollOffsets.get(reg.id) ?? { x: reg.x, y: reg.y }
    const nextX = reg.maxX > 0 ? Math.max(0, Math.min(reg.maxX, prev.x + stepX)) : 0
    const nextY = reg.maxY > 0 ? Math.max(0, Math.min(reg.maxY, prev.y + stepY)) : 0
    if (nextX !== reg.x || nextY !== reg.y) {
      scrollOffsets.set(reg.id, { x: nextX, y: nextY })
      if (latestTree) rebuildHitAndScrollTables(latestTree)
      else {
        reg.x = nextX
        reg.y = nextY
      }
      dirty = true
      requestRedraw()
    }
    return true
  }

  function handlePointer(kind: string, x: number, y: number, dx = 0, dy = 0, button = 1): boolean {
    if (kind === 'hover' || kind === 'move') return onHover(x, y)
    if (kind === 'down' || kind === 'press') return onPointerDown(x, y, button)
    if (kind === 'drag') return onDrag(x, y, dx, dy)
    if (kind === 'up' || kind === 'release') return onPointerUp(x, y)
    if (kind === 'drag_end') {
      if (pointerState.active) return onPointerUp(x, y)
      return false
    }
    if (kind === 'tap' || kind === 'click') return onTap(x, y)
    if (kind === 'wheel') {
      // Godot MOUSE_BUTTON_WHEEL_UP = 4, MOUSE_BUTTON_WHEEL_DOWN = 5
      const scrollDy = button === 4 ? -48 : button === 5 ? 48 : dy
      return onWheel(x, y, dx, scrollDy)
    }
    return false
  }

  function onBack() {
    options.onBack?.()
  }

  return {
    theme,
    setUnderlay,
    setOverlay,
    clearTransitions,
    render,
    sync,
    invalidate,
    exposeGlobal,
    hitTest: findHit,
    blocksPoint,
    getScroll,
    setScroll,
    clearHolds,
    get rects(): ReadonlyMap<string, LayoutRect> {
      return rects
    },
    get safeArea(): SafeAreaBox {
      return resolvedSafeArea()
    },
    refreshSafeArea,
    get dirty(): boolean {
      return dirty
    },
    get animating(): boolean {
      return hasActiveTransitions
    },
    focus(id: string | null) {
      if (focusedId === id) return
      focusedId = id
      if (id) scrollFocusedIntoView(id)
      dirty = true
      requestRedraw()
    },
    focusedId: () => focusedId,
    hoveredId: () => hoveredId,
    moveFocus,
    activateFocused,
    activate,
    snapshot,
    query,
    act,
    handlePointer,
    onHover,
    onPointerDown,
    onPointerUp,
    onDrag,
    onTap,
    onWheel,
    onBack,
    dispose() {
      disposed = true
      for (const cleanup of Array.from(globalCleanups)) cleanup()
      hoveredId = null
      focusedId = null
      clearHolds()
      latestTree = null
      nodes = []
      rects.clear()
      hitRects.clear()
      unclippedRects.clear()
      nodeScrollParent.clear()
      scrollRegions = []
      scrollRegionById.clear()
      transitions.clear()
      currentUnderlay = null
      activeUnderlay = null
      currentOverlay = null
      activeOverlay = null
      canvasCtrl.set_draw_callback(null)
    }
  }
}
