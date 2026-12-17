import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { resolveLayout } from 'ridgetop/ui'
import type { LayoutNode, LayoutRect } from 'ridgetop/ui'
import { PLAYABLE_CHAPTERS } from '../examples/crownshard/crownshard/data.ts'
import { createInitialState, serializeBattleState, serializeSave, startChapterBattle } from '../examples/crownshard/crownshard/simulation.ts'
import { computeViewportProfile } from '../examples/crownshard/crownshard/viewport-profile.ts'
import type { ViewportProfile } from '../examples/crownshard/crownshard/viewport-profile.ts'
import { decideWebLaunch } from '../examples/crownshard/crownshard/app/session.ts'
import type { CrownshardSession } from '../examples/crownshard/crownshard/app/session.ts'
import { buildTitleTree } from '../examples/crownshard/crownshard/screens/title-story.ts'
import { buildArenaTree } from '../examples/crownshard/crownshard/screens/arena-hud.ts'
import { buildArenaMapTree } from '../examples/crownshard/crownshard/screens/arena-map.ts'
import { buildArenaCampTree } from '../examples/crownshard/crownshard/screens/arena-camp.ts'
import { createArenaStateForCampaignStage } from '../examples/crownshard/crownshard/arena-campaign.ts'
import { applyArenaLoadout, createInitialArenaProgress } from '../examples/crownshard/crownshard/arena-perks.ts'
import type { ArenaProgressState } from '../examples/crownshard/crownshard/arena-perks.ts'
import { createArenaControllerStateFromArena } from '../examples/crownshard/crownshard/app/arena-controller.ts'
import type { ArenaControllerHost } from '../examples/crownshard/crownshard/app/arena-controller.ts'
import { createArenaCampaignControllerState } from '../examples/crownshard/crownshard/app/arena-campaign-controller.ts'
import type { ArenaCampaignHost } from '../examples/crownshard/crownshard/app/arena-campaign-controller.ts'

const LANDSCAPE_TOUCH = computeViewportProfile(844, 390, { modality: 'touch' })

test('decideWebLaunch: lands on the Title Screen for fresh and returning profiles', () => {
  assert.equal(decideWebLaunch({ hasShardProgress: false }), 'title')
  assert.equal(decideWebLaunch({ hasShardProgress: true }), 'title')
})

test('decideWebLaunch: classic save and legacy ?classic override do not bypass the Title Screen', () => {
  assert.equal(decideWebLaunch({ hasShardProgress: false, hasClassicSave: true, forceClassic: true }), 'title')
  assert.equal(decideWebLaunch({ hasShardProgress: true, hasClassicSave: true, forceClassic: true }), 'title')
  assert.equal(decideWebLaunch({ hasShardProgress: false, hasClassicSave: true, arenaSupported: false }), 'title')
})

test('source guards: main ignores classic param and enables arena capability; Godot disables it', () => {
  const mainSrc = readFileSync(new URL('../examples/crownshard/crownshard/main.ts', import.meta.url), 'utf8')
  const godotSrc = readFileSync(new URL('../examples/crownshard/crownshard/godot-entry.ts', import.meta.url), 'utf8')
  assert.equal(mainSrc.includes("searchParams.get('classic')"), false)
  assert.equal(mainSrc.includes('forceClassic'), false)
  assert.equal(mainSrc.includes('hasClassicSave'), false)
  assert.match(mainSrc, /arenaSupported:\s*true/)
  assert.match(mainSrc, /decideWebLaunch\(/)
  assert.match(mainSrc, /searchParams\.get\('campaign'\)/)
  assert.match(mainSrc, /searchParams\.get\('arena'\)/)
  assert.match(godotSrc, /arenaSupported:\s*false/)
})

interface TitleButtonEntry {
  readonly id: string
  readonly label: string
  readonly primary: boolean
  readonly rect: LayoutRect
  readonly widget: Record<string, unknown>
}

function createTitleSession(options: { readonly classicSave: boolean; readonly classicBattleSave?: boolean; readonly arenaSupported?: boolean }): CrownshardSession {
  const state = createInitialState(1337)
  let existingSave: ReturnType<typeof serializeSave> | null = null
  let resumableBattle: ReturnType<typeof serializeBattleState> | null = null
  if (options.classicSave) {
    state.campaign.battlesWon = 2
    state.campaign.clearedStageIds = ['border_watch', 'miller_ford']
    existingSave = serializeSave(state)
  }
  if (options.classicBattleSave) {
    startChapterBattle(state, 0, 0)
    resumableBattle = state.battle ? serializeBattleState(state.battle, state.campaign.seed) : null
    state.battle = null
    existingSave = serializeSave(state)
  }
  const session: CrownshardSession = Object.create(null)
  Object.assign(session, {
    arenaSupported: options.arenaSupported ?? true,
    state,
    existingSave,
    resumableBattle,
    modalityTracker: { getModality: () => 'touch' },
    liveSafeArea: { top: 8, right: 8, bottom: 8, left: 8 },
    otaState: { status: null, pending: null, dismissedVersion: null, applying: false, checking: false },
    isLocalWebHost: true,
    audio: { unlock() {}, isMusicEnabled: () => true, isMuted: () => false },
    scene: { setActionCameraEnabled() {} }
  })
  return session
}

function collectButtons(
  tree: LayoutNode,
  rects: Map<string, LayoutRect>
): TitleButtonEntry[] {
  const buttons: TitleButtonEntry[] = []
  const visit = (node: LayoutNode): void => {
    if (node.hidden) return
    if (node.widget && node.widget.type === 'button' && node.id) {
      const rect = rects.get(node.id)
      const widget = node.widget
      if (rect) {
        buttons.push({
          id: node.id,
          label: typeof widget.label === 'string' ? widget.label : '',
          primary: widget.primary === true,
          rect,
          widget
        })
      }
    }
    for (const child of node.children ?? []) visit(child)
  }
  visit(tree)
  return buttons
}

function collectAllNodeIds(tree: LayoutNode): string[] {
  const ids: string[] = []
  const visit = (node: LayoutNode): void => {
    if (node.id) ids.push(node.id)
    for (const child of node.children ?? []) visit(child)
  }
  visit(tree)
  return ids
}

function rectsOverlap(a: LayoutRect, b: LayoutRect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

function rectInside(inner: LayoutRect, outer: LayoutRect): boolean {
  return (
    inner.x >= outer.x - 0.5 &&
    inner.y >= outer.y - 0.5 &&
    inner.x + inner.width <= outer.x + outer.width + 0.5 &&
    inner.y + inner.height <= outer.y + outer.height + 0.5
  )
}

function createTextCtx() {
  const texts: string[] = []
  const gradient = { addColorStop() {} }
  const ctx = {
    font: '12px sans-serif',
    fillStyle: '#fff',
    strokeStyle: '#000',
    lineWidth: 1,
    lineJoin: 'round',
    lineCap: 'round',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    save() {},
    restore() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    arcTo() {},
    ellipse() {},
    quadraticCurveTo() {},
    bezierCurveTo() {},
    rect() {},
    roundRect() {},
    fill() {},
    stroke() {},
    clip() {},
    fillRect() {},
    strokeRect() {},
    translate() {},
    rotate() {},
    scale() {},
    setLineDash() {},
    createLinearGradient() { return gradient },
    createRadialGradient() { return gradient },
    measureText(text: string) {
      const sizeMatch = /(\d+(?:\.\d+)?)px/.exec(ctx.font)
      const size = sizeMatch ? Number(sizeMatch[1]) : 12
      return { width: text.length * size * 0.55 }
    },
    fillText(text: string) { texts.push(String(text)) },
    strokeText() {}
  }
  return { ctx, texts }
}

function drawnTextForButton(button: TitleButtonEntry): string {
  const { ctx, texts } = createTextCtx()
  const idle = { hovered: false, pressed: false, focused: false, selected: false, disabled: false }
  const draw = button.widget.draw
  if (typeof draw === 'function') {
    draw(ctx, button.rect, idle)
  }
  return texts.join(' ')
}

function assertTitleTouchLayout(label: string, session: CrownshardSession): TitleButtonEntry[] {
  const w = 844
  const h = 390
  const tree = buildTitleTree(session, w, h)
  const rects = resolveLayout(tree, { width: w, height: h })
  const buttons = collectButtons(tree, rects)
  assert.ok(buttons.length > 0, `${label}: expected title buttons`)

  const safe = LANDSCAPE_TOUCH.safeArea
  const safeRect: LayoutRect = {
    x: safe.left,
    y: safe.top,
    width: w - safe.left - safe.right,
    height: h - safe.top - safe.bottom
  }
  for (const button of buttons) {
    assert.ok(button.rect.height >= 44, `${label}: ${button.id} height ${button.rect.height} < 44`)
    assert.ok(button.rect.width >= 44, `${label}: ${button.id} width ${button.rect.width} < 44`)
    assert.equal(rectInside(button.rect, safeRect), true, `${label}: ${button.id} out of bounds ${JSON.stringify(button.rect)}`)

    const drawn = drawnTextForButton(button)
    assert.equal(drawn.includes('...'), false, `${label}: ${button.id} label truncated: ${drawn}`)
    assert.ok(drawn.length > 0, `${label}: ${button.id} drew no text`)
  }
  for (let i = 0; i < buttons.length; i += 1) {
    for (let j = i + 1; j < buttons.length; j += 1) {
      const a = buttons[i]
      const b = buttons[j]
      if (!a || !b) continue
      assert.equal(rectsOverlap(a.rect, b.rect), false, `${label}: ${a.id} overlaps ${b.id}`)
    }
  }

  const banner = rects.get('title-banner')
  const card = rects.get('title-card')
  if (banner && card) {
    assert.equal(rectsOverlap(banner, card), false, `${label}: title card overlaps logo banner`)
  }
  return buttons
}

test('title layout at 844x390 touch (web, no classic save): Shard Campaign primary, Campaign Map shortcut, settings, no classic entries', () => {
  const session = createTitleSession({ classicSave: false })
  const buttons = assertTitleTouchLayout('web-fresh', session)
  const shard = buttons.find((b) => b.id === 'cs-arena-campaign')
  const mapBtn = buttons.find((b) => b.id === 'cs-arena-map-shortcut')
  assert.ok(shard, 'Shard Campaign button present')
  assert.ok(mapBtn, 'Campaign Map shortcut button present')
  assert.equal(shard.primary, true)
  assert.equal(shard.label, 'Shard Campaign')
  assert.equal(drawnTextForButton(shard).includes('Shard Campaign'), true)
  assert.equal(buttons.filter((b) => b.primary).length, 1, 'only the primary campaign button is primary on web')
  for (const classicId of ['cs-play', 'cs-new', 'cs-resume-battle', 'cs-abandon-battle']) {
    assert.equal(buttons.some((b) => b.id === classicId), false, `web title must not show ${classicId}`)
    assert.equal(collectAllNodeIds(buildTitleTree(session, 844, 390)).includes(classicId), false, `web title must not define ${classicId}`)
  }
  for (const settingId of ['cs-music', 'cs-mute', 'cs-tips-toggle', 'cs-setting-action-camera', 'cs-dev-version']) {
    assert.ok(buttons.some((b) => b.id === settingId), `web title keeps ${settingId}`)
  }
})

test('title layout at 844x390 touch (web, classic save + classic battle save): classic save is ignored and fits', () => {
  const session = createTitleSession({ classicSave: true, classicBattleSave: true })
  const buttons = assertTitleTouchLayout('web-classic-save', session)
  const shard = buttons.find((b) => b.id === 'cs-arena-campaign')
  assert.ok(shard, 'Shard Campaign button present')
  assert.equal(shard.primary, true)
  assert.equal(shard.label, 'Shard Campaign')
  assert.equal(buttons.filter((b) => b.primary).length, 1, 'only the primary campaign button is primary on web')
  for (const classicId of ['cs-play', 'cs-new', 'cs-resume-battle', 'cs-abandon-battle']) {
    assert.equal(buttons.some((b) => b.id === classicId), false, `web title must not show ${classicId} even with a classic save`)
    assert.equal(collectAllNodeIds(buildTitleTree(session, 844, 390)).includes(classicId), false, `web title must not define ${classicId}`)
  }
})

test('title layout at 844x390 touch (web, with Shard progress): exposes New Campaign alongside Continue and Campaign Map', () => {
  const session = createTitleSession({})
  const progress = createInitialArenaProgress()
  progress.clearedStageIds.push('border_watch', 'miller_ford')
  progress.gold = 90
  session.arenaCampaign = createArenaCampaignControllerState(progress)

  const buttons = assertTitleTouchLayout('web-shard-progress', session)
  const cont = buttons.find((b) => b.id === 'cs-arena-campaign')
  const mapBtn = buttons.find((b) => b.id === 'cs-arena-map-shortcut')
  const newBtn = buttons.find((b) => b.id === 'cs-arena-new')
  assert.ok(cont && mapBtn && newBtn, 'Continue, Campaign Map, and New Campaign buttons all present')
  assert.equal(cont.primary, true)
  assert.match(cont.label, /^Continue \(2\//)
  assert.equal(newBtn.label, 'New Campaign')
})

test('title layout at 844x390 touch (Godot): classic campaign stays and defines classic entries', () => {
  const buttons = assertTitleTouchLayout('godot-title', createTitleSession({ classicSave: false, arenaSupported: false }))
  const shard = buttons.find((b) => b.id === 'cs-arena-campaign')
  const classic = buttons.find((b) => b.id === 'cs-play')
  assert.equal(shard, undefined, 'Shard Campaign hidden when arena capability is false')
  assert.ok(classic, 'Classic Begin Campaign button present')
  assert.equal(classic.primary, true)
  assert.equal(classic.label, 'Begin Campaign')

  const savedSession = createTitleSession({ classicSave: true, classicBattleSave: true, arenaSupported: false })
  const savedTree = buildTitleTree(savedSession, 844, 390)
  const savedIds = collectAllNodeIds(savedTree)
  for (const classicId of ['cs-play', 'cs-new', 'cs-resume-battle', 'cs-abandon-battle']) {
    assert.ok(savedIds.includes(classicId), `Godot title still defines ${classicId}`)
  }
  assert.equal(savedIds.includes('cs-arena-campaign'), false)
  const savedButtons = assertTitleTouchLayout('godot-classic-save', savedSession)
  const classicContinue = savedButtons.find((b) => b.id === 'cs-play')
  assert.ok(classicContinue, 'Classic continue button present on Godot')
  assert.equal(classicContinue.label, `Continue (2/${PLAYABLE_CHAPTERS.length})`)
})

function createArenaCampaignHostForReachability(): ArenaCampaignHost {
  return {
    buildBattleState: (stageId: string): ReturnType<typeof createArenaStateForCampaignStage> | null => {
      const state = createArenaStateForCampaignStage(stageId)
      return applyArenaLoadout(state, createInitialArenaProgress(), stageId)
    },
    onChanged: () => {},
    onEnterBattle: () => {},
    onExitToTitle: () => {},
    onOpenCamp: () => {},
    onOpenMap: () => {},
    onEnterSandbox: () => {},
    onSound: () => {}
  }
}

function createArenaHostForReachability(progress: ArenaProgressState): ArenaControllerHost {
  return {
    isTouchPrimary: true,
    onChanged: () => {},
    onExitToTitle: () => {},
    onBattleEnd: () => null,
    onCampaignContinue: () => {},
    onCampaignReplay: () => {},
    onCampaignNext: () => {},
    onCampaignCamp: () => {},
    onCampaignMap: () => {},
    getCampaignProgress: () => progress,
    onSound: () => {}
  }
}

test('reachability on web: title, Shard map, Shard camp and Shard battle trees expose no classic button', () => {
  const titleSession = createTitleSession({ classicSave: true, classicBattleSave: true })
  const progress = createInitialArenaProgress()
  const campaignHost = createArenaCampaignHostForReachability()
  const mapCtrl = createArenaCampaignControllerState(progress)
  const campCtrl = createArenaCampaignControllerState(progress)
  const arenaCtrl = createArenaControllerStateFromArena(
    applyArenaLoadout(createArenaStateForCampaignStage('border_watch'), progress, 'border_watch')
  )
  const trees: readonly { readonly label: string; readonly tree: LayoutNode; readonly rects: Map<string, LayoutRect> }[] = [
    { label: 'title', tree: buildTitleTree(titleSession, 844, 390), rects: resolveLayout(buildTitleTree(titleSession, 844, 390), { width: 844, height: 390 }) },
    { label: 'map', tree: buildArenaMapTree(mapCtrl, campaignHost, LANDSCAPE_TOUCH, 844, 390), rects: resolveLayout(buildArenaMapTree(mapCtrl, campaignHost, LANDSCAPE_TOUCH, 844, 390), { width: 844, height: 390 }) },
    { label: 'camp', tree: buildArenaCampTree(campCtrl, campaignHost, LANDSCAPE_TOUCH, 844, 390), rects: resolveLayout(buildArenaCampTree(campCtrl, campaignHost, LANDSCAPE_TOUCH, 844, 390), { width: 844, height: 390 }) },
    { label: 'battle', tree: buildArenaTree(arenaCtrl, createArenaHostForReachability(progress), LANDSCAPE_TOUCH, 844, 390, titleSession), rects: resolveLayout(buildArenaTree(arenaCtrl, createArenaHostForReachability(progress), LANDSCAPE_TOUCH, 844, 390, titleSession), { width: 844, height: 390 }) }
  ]
  const classicIds = ['cs-play', 'cs-new', 'cs-resume-battle', 'cs-abandon-battle', 'cs-story-back', 'cs-story-go', 'cs-retreat']
  const classicLabels = [/classic campaign/i, /new run/i, /^abandon$/i, /world map/i, /deploy squad/i]
  for (const entry of trees) {
    const ids = collectAllNodeIds(entry.tree)
    for (const classicId of classicIds) {
      assert.equal(ids.includes(classicId), false, `${entry.label}: must not define classic control ${classicId}`)
    }
    const buttons = collectButtons(entry.tree, entry.rects)
    for (const button of buttons) {
      for (const pattern of classicLabels) {
        assert.equal(pattern.test(button.label), false, `${entry.label}: button ${button.id} (${button.label}) looks like a classic entry`)
      }
    }
  }
})
