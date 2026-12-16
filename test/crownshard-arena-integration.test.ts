import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { resolveLayout } from 'ridgetop/ui'
import type { LayoutNode, LayoutRect } from 'ridgetop/ui'
import {
  ARENA_CAMPAIGN_STAGES,
  createArenaStateForCampaignStage,
  isArenaCampaignStageUnlocked
} from '../examples/crownshard/crownshard/arena-campaign.ts'
import {
  applyArenaLoadout,
  createInitialArenaProgress
} from '../examples/crownshard/crownshard/arena-perks.ts'
import {
  cloneArenaState,
  createArenaState,
  executeArenaAction,
  listLegalArenaActions
} from '../examples/crownshard/crownshard/arena-sim.ts'
import type { ArenaAction, ArenaState } from '../examples/crownshard/crownshard/arena-sim.ts'
import {
  createArenaCampaignControllerState,
  recordBattleResult,
  setMapMode
} from '../examples/crownshard/crownshard/app/arena-campaign-controller.ts'
import type {
  ArenaCampaignHost
} from '../examples/crownshard/crownshard/app/arena-campaign-controller.ts'
import {
  createArenaControllerStateFromArena,
  maybeReportArenaBattleEnd
} from '../examples/crownshard/crownshard/app/arena-controller.ts'
import type {
  ArenaControllerHost
} from '../examples/crownshard/crownshard/app/arena-controller.ts'
import { buildArenaTree } from '../examples/crownshard/crownshard/screens/arena-hud.ts'
import { buildArenaMapTree } from '../examples/crownshard/crownshard/screens/arena-map.ts'
import { buildArenaCampTree } from '../examples/crownshard/crownshard/screens/arena-camp.ts'
import {
  DISCOVERY_TIPS,
  DISCOVERY_TIP_BY_ID
} from '../examples/crownshard/crownshard/discovery-tips.ts'
import { computeViewportProfile } from '../examples/crownshard/crownshard/viewport-profile.ts'
import type { ViewportProfile } from '../examples/crownshard/crownshard/viewport-profile.ts'
import type { ArenaProgressState } from '../examples/crownshard/crownshard/arena-perks.ts'

const LANDSCAPE = computeViewportProfile(844, 390, { modality: 'touch' })

function createCampaignHost(): ArenaCampaignHost {
  return {
    buildBattleState: (stageId: string): ArenaState | null => {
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

function createArenaHost(progress: ArenaProgressState): ArenaControllerHost {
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

interface ButtonEntry {
  readonly id: string
  readonly node: LayoutNode
  readonly widget: Record<string, unknown>
  readonly rect: LayoutRect
}

function collectButtons(tree: LayoutNode, rects: Map<string, LayoutRect>): ButtonEntry[] {
  const buttons: ButtonEntry[] = []
  const visit = (node: LayoutNode): void => {
    if (node.hidden) return
    if (node.widget && node.widget.type === 'button' && node.id) {
      const rect = rects.get(node.id)
      if (rect) buttons.push({ id: node.id, node, widget: node.widget, rect })
    }
    for (const child of node.children ?? []) visit(child)
  }
  visit(tree)
  return buttons
}

function buttonLabel(button: ButtonEntry): string {
  const value = button.widget.label
  return typeof value === 'string' ? value : ''
}

function buttonDisabled(button: ButtonEntry): boolean {
  return button.widget.disabled === true
}

function pressButton(button: ButtonEntry): void {
  const handler = button.widget.onPress
  if (typeof handler === 'function') handler()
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

function assertTouchLayout(
  label: string,
  tree: LayoutNode,
  vp: ViewportProfile,
  w: number,
  h: number
): Map<string, LayoutRect> {
  const rects = resolveLayout(tree, { width: w, height: h })
  const buttons = collectButtons(tree, rects)
  assert.ok(buttons.length > 0, `${label}: expected interactive buttons`)
  const safeRect: LayoutRect = {
    x: vp.safeArea.left,
    y: vp.safeArea.top,
    width: w - vp.safeArea.left - vp.safeArea.right,
    height: h - vp.safeArea.top - vp.safeArea.bottom
  }
  for (const button of buttons) {
    assert.ok(button.rect.height >= 44, `${label}: ${button.id} height ${button.rect.height} < 44`)
    assert.ok(button.rect.width >= 44, `${label}: ${button.id} width ${button.rect.width} < 44`)
    assert.equal(
      rectInside(button.rect, safeRect),
      true,
      `${label}: ${button.id} out of safe bounds ${JSON.stringify(button.rect)}`
    )
  }
  for (let i = 0; i < buttons.length; i += 1) {
    for (let j = i + 1; j < buttons.length; j += 1) {
      const a = buttons[i]
      const b = buttons[j]
      if (!a || !b) continue
      assert.equal(rectsOverlap(a.rect, b.rect), false, `${label}: ${a.id} overlaps ${b.id}`)
    }
  }
  return rects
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

function collectDrawnTexts(tree: LayoutNode, rects: Map<string, LayoutRect>): string {
  const { ctx, texts } = createTextCtx()
  const idle = { hovered: false, pressed: false, focused: false, selected: false, disabled: false }
  const visit = (node: LayoutNode): void => {
    if (node.hidden) return
    if (node.widget && node.id) {
      const rect = rects.get(node.id)
      const draw = node.widget.draw
      if (rect && typeof draw === 'function') draw(ctx, rect, idle)
    }
    for (const child of node.children ?? []) visit(child)
  }
  visit(tree)
  return texts.join(' ')
}

function stateKey(state: ArenaState): string {
  return [
    state.phase,
    state.turn,
    state.ap,
    state.usedCardsThisTurn.join(','),
    state.selectedHeroId ?? '',
    state.units
      .map((u) => `${u.id}:${u.col},${u.row},${u.hp},${u.alive ? 1 : 0},${u.moved ? 1 : 0},${u.acted ? 1 : 0},${u.facing}`)
      .join(';'),
    state.shards.map((s) => `${s.id}:${s.col},${s.row},${s.facing}`).join(';')
  ].join('|')
}

function actionOrder(action: ArenaAction): number {
  if (action.kind === 'skill') return 0
  if (action.kind === 'move') return 1
  if (action.kind === 'end_turn') return 2
  return 1
}

function findWinningActions(start: ArenaState, maxDepth = 7): ArenaAction[] | null {
  const seen = new Set<string>()
  const search = (state: ArenaState, depth: number, path: ArenaAction[]): ArenaAction[] | null => {
    if (state.phase === 'victory') return path
    if (state.phase === 'defeat' || depth >= maxDepth) return null
    const key = stateKey(state)
    if (seen.has(key)) return null
    seen.add(key)
    const legal = listLegalArenaActions(state)
    const ordered = [...legal].sort((a, b) => actionOrder(a.action) - actionOrder(b.action))
    for (const item of ordered) {
      const next = cloneArenaState(state)
      const result = executeArenaAction(next, item.action)
      if (!result.valid) continue
      next.undoStack = []
      const nextPath = [...path, item.action]
      if (next.phase === 'victory') return nextPath
      const win = search(next, depth + 1, nextPath)
      if (win) return win
    }
    return null
  }
  return search(start, 0, [])
}

test('headless campaign flow: stage 0 gated loadout, DFS victory, one-time first-clear reward, stage 1 unlock', () => {
  const progress = createInitialArenaProgress()
  const stage0 = applyArenaLoadout(
    createArenaStateForCampaignStage('border_watch'),
    progress,
    'border_watch'
  )
  const legal = listLegalArenaActions(stage0)
  assert.equal(legal.some((entry) => entry.action.kind === 'card'), false)
  for (const entry of legal) {
    if (entry.action.kind === 'skill') {
      assert.notEqual(entry.action.skillIndex, 1)
    }
  }
  assert.equal(stage0.usableCardIds.length, 0)
  assert.deepEqual([...stage0.allowedSkillIndices], [0])

  const winActions = findWinningActions(stage0)
  assert.ok(winActions && winActions.length > 0, 'expected a legal winning line for border_watch')
  const played = cloneArenaState(stage0)
  for (const action of winActions) {
    const result = executeArenaAction(played, action)
    assert.equal(result.valid, true)
  }
  assert.equal(played.phase, 'victory')

  const ctrl = createArenaCampaignControllerState(progress)
  const host = createCampaignHost()
  assert.equal(isArenaCampaignStageUnlocked(ctrl.progress.clearedStageIds, 'miller_ford'), false)
  const firstSummary = recordBattleResult(ctrl, 'border_watch', true, host)
  assert.match(firstSummary, /First clear/i)
  const goldAfterFirst = ctrl.progress.gold
  assert.equal(goldAfterFirst, 40)
  assert.deepEqual(ctrl.progress.clearedStageIds, ['border_watch'])
  assert.equal(isArenaCampaignStageUnlocked(ctrl.progress.clearedStageIds, 'miller_ford'), true)
  const secondSummary = recordBattleResult(ctrl, 'border_watch', true, host)
  assert.match(secondSummary, /Replay/i)
  assert.equal(ctrl.progress.gold, goldAfterFirst + 20)
  assert.deepEqual(ctrl.progress.clearedStageIds, ['border_watch'])
})

test('battle end callback fires exactly once per arena battle', () => {
  const state = createArenaStateForCampaignStage('border_watch')
  const ctrl = createArenaControllerStateFromArena(state)
  let ended = 0
  const host: ArenaControllerHost = {
    ...createArenaHost(createInitialArenaProgress()),
    onBattleEnd: () => {
      ended += 1
      return 'recorded'
    }
  }
  state.phase = 'victory'
  assert.equal(maybeReportArenaBattleEnd(ctrl, host), true)
  assert.equal(maybeReportArenaBattleEnd(ctrl, host), false)
  assert.equal(ended, 1)
  assert.equal(ctrl.battleEndSummary, 'recorded')
})

test('layout at 844x390 touch: campaign battle HUD, both map modes, and all camp tabs fit without overlap', () => {
  assert.equal(LANDSCAPE.isLandscapePhone, true)
  assert.equal(LANDSCAPE.showKeycaps, false)

  const progress = createInitialArenaProgress()
  const stage0 = applyArenaLoadout(
    createArenaStateForCampaignStage('border_watch'),
    progress,
    'border_watch'
  )
  const arenaCtrl = createArenaControllerStateFromArena(stage0)
  const arenaHost = createArenaHost(progress)
  const hudTree = buildArenaTree(arenaCtrl, arenaHost, LANDSCAPE, 844, 390)
  const hudRects = assertTouchLayout('campaign-hud', hudTree, LANDSCAPE, 844, 390)
  const hudButtons = collectButtons(hudTree, hudRects)
  const hudTexts = collectDrawnTexts(hudTree, hudRects)

  const stageSpec = ARENA_CAMPAIGN_STAGES[0]
  assert.ok(stageSpec)
  if (stageSpec) {
    assert.ok(hudTexts.includes(stageSpec.title), 'campaign HUD should show stage title')
    assert.ok(hudTexts.includes('Teaching'), 'campaign HUD should show curve band')
  }
  assert.equal(hudButtons.some((b) => b.id.startsWith('arena-preset')), false)

  const lockedSkill = hudButtons.find((b) => b.id === 'arena-skill-1')
  assert.ok(lockedSkill, 'locked skill button present')
  if (lockedSkill) {
    assert.equal(buttonLabel(lockedSkill), '???')
    pressButton(lockedSkill)
    assert.match(arenaCtrl.toastText, /^Unlocks at /)
    assert.ok(arenaCtrl.toastText.includes('Frostspire Pass'))
  }
  assert.equal(
    hudButtons.some((b) => b.id.startsWith('arena-card-')),
    false,
    'border_watch has no usable cards, so the card row should be hidden'
  )
  assert.ok(hudTexts.includes('???'), 'locked skill slot should still be visible')

  const cardMixState = createArenaState(0)
  cardMixState.usableCardIds = ['gale_shift']
  const cardMixCtrl = createArenaControllerStateFromArena(cardMixState)
  const cardMixTree = buildArenaTree(cardMixCtrl, arenaHost, LANDSCAPE, 844, 390)
  const cardMixRects = assertTouchLayout('card-mix-hud', cardMixTree, LANDSCAPE, 844, 390)
  const cardMixButtons = collectButtons(cardMixTree, cardMixRects)
  for (const cardId of ['deploy_prism', 'deploy_pulse', 'gale_shift', 'prism_twist']) {
    const cardButton = cardMixButtons.find((b) => b.id === `arena-card-${cardId}`)
    assert.ok(cardButton, `card button present when some cards are usable: ${cardId}`)
    if (cardButton) {
      if (cardId === 'gale_shift') {
        assert.notEqual(buttonLabel(cardButton), '???')
      } else {
        assert.equal(buttonLabel(cardButton), '???')
      }
    }
  }
  const lockedPrismCard = cardMixButtons.find((b) => b.id === 'arena-card-deploy_prism')
  if (lockedPrismCard) {
    pressButton(lockedPrismCard)
    assert.match(cardMixCtrl.toastText, /^Unlocks at /)
    assert.ok(cardMixCtrl.toastText.includes('Frostspire Pass'))
  }

  const blueprintCtrl = createArenaControllerStateFromArena(createArenaState(0), 'blueprint')
  const blueprintTree = buildArenaTree(blueprintCtrl, arenaHost, LANDSCAPE, 844, 390)
  const blueprintRects = assertTouchLayout('blueprint-hud', blueprintTree, LANDSCAPE, 844, 390)
  const blueprintButtons = collectButtons(blueprintTree, blueprintRects)
  const blueprintTexts = collectDrawnTexts(blueprintTree, blueprintRects)
  assert.equal(blueprintButtons.some((b) => b.id.startsWith('arena-preset')), false)
  assert.ok(blueprintTexts.includes('Editor blueprint'))
  assert.ok(blueprintTexts.includes(blueprintCtrl.arena.title))

  arenaCtrl.arena.phase = 'victory'
  arenaCtrl.battleEndSummary = 'Border Watch — First clear! +40g'
  progress.clearedStageIds.push('border_watch')
  const victoryTree = buildArenaTree(arenaCtrl, arenaHost, LANDSCAPE, 844, 390)
  const victoryRects = assertTouchLayout('campaign-victory', victoryTree, LANDSCAPE, 844, 390)
  const victoryButtons = collectButtons(victoryTree, victoryRects)
  const victoryTexts = collectDrawnTexts(victoryTree, victoryRects)
  assert.ok(victoryTexts.includes('Border Watch — First clear! +40g'))
  for (const id of ['arena-outcome-continue', 'arena-outcome-replay', 'arena-outcome-next']) {
    assert.ok(victoryButtons.some((b) => b.id === id), `victory modal missing ${id}`)
  }

  const defeatCtrl = createArenaControllerStateFromArena(
    applyArenaLoadout(createArenaStateForCampaignStage('border_watch'), progress, 'border_watch')
  )
  defeatCtrl.arena.phase = 'defeat'
  const defeatTree = buildArenaTree(defeatCtrl, arenaHost, LANDSCAPE, 844, 390)
  const defeatRects = assertTouchLayout('campaign-defeat', defeatTree, LANDSCAPE, 844, 390)
  const defeatButtons = collectButtons(defeatTree, defeatRects)
  for (const id of ['arena-outcome-retry', 'arena-outcome-camp', 'arena-outcome-map']) {
    assert.ok(defeatButtons.some((b) => b.id === id), `defeat modal missing ${id}`)
  }

  const campaignHost = createCampaignHost()
  const mapCtrl = createArenaCampaignControllerState(createInitialArenaProgress())
  const campaignMapTree = buildArenaMapTree(mapCtrl, campaignHost, LANDSCAPE, 844, 390)
  const campaignMapRects = assertTouchLayout('map-campaign', campaignMapTree, LANDSCAPE, 844, 390)
  const campaignMapButtons = collectButtons(campaignMapTree, campaignMapRects)
  const campaignMapTexts = collectDrawnTexts(campaignMapTree, campaignMapRects)
  assert.ok(campaignMapButtons.some((b) => b.id === 'arena-map-mode-campaign'))
  assert.ok(campaignMapButtons.some((b) => b.id === 'arena-map-mode-sandbox'))
  for (const shortLabel of ['Border', "Millers'", 'Sunken', 'Lantern', 'Frostspire', 'Obsidian', 'Eclipse']) {
    assert.ok(campaignMapTexts.includes(shortLabel), `map chip short label should be drawn: ${shortLabel}`)
  }
  assert.equal(campaignMapTexts.includes('…'), false, 'map chips should not truncate labels')

  const sandboxToggle = campaignMapButtons.find((b) => b.id === 'arena-map-mode-sandbox')
  assert.ok(sandboxToggle)
  if (sandboxToggle) pressButton(sandboxToggle)
  assert.equal(mapCtrl.mapMode, 'sandbox')
  const sandboxMapTree = buildArenaMapTree(mapCtrl, campaignHost, LANDSCAPE, 844, 390)
  const sandboxMapRects = assertTouchLayout('map-sandbox', sandboxMapTree, LANDSCAPE, 844, 390)
  const sandboxMapButtons = collectButtons(sandboxMapTree, sandboxMapRects)
  for (let i = 0; i < 4; i += 1) {
    assert.ok(sandboxMapButtons.some((b) => b.id === `arena-map-preset-${i}`))
  }
  setMapMode(mapCtrl, 'campaign', campaignHost)
  assert.equal(mapCtrl.mapMode, 'campaign')

  const campCtrl = createArenaCampaignControllerState(createInitialArenaProgress())
  const tabs: readonly ('packs' | 'deck' | 'perks')[] = ['packs', 'deck', 'perks']
  for (const tab of tabs) {
    campCtrl.campTab = tab
    const campTree = buildArenaCampTree(campCtrl, campaignHost, LANDSCAPE, 844, 390)
    assertTouchLayout(`camp-${tab}`, campTree, LANDSCAPE, 844, 390)
  }
})

test('discovery tips: 7 arena tips exist with desktop and touch-clean bodies', () => {
  const arenaTips = DISCOVERY_TIPS.filter((tip) => tip.id.startsWith('arena_'))
  assert.equal(arenaTips.length, 7)
  for (const stage of ARENA_CAMPAIGN_STAGES) {
    const tip = DISCOVERY_TIPS.find((entry) => entry.id === `arena_${stage.stageId}`)
    assert.ok(tip, `missing arena tip for ${stage.stageId}`)
    if (!tip) continue
    assert.equal(DISCOVERY_TIP_BY_ID[tip.id]?.id, tip.id)
    assert.equal(tip.title, stage.mechanicIntroTitle)
    assert.ok(tip.body.length >= 20)
    assert.ok(tip.touchBody && tip.touchBody.length >= 20)
    assert.equal(/click/i.test(tip.touchBody ?? ''), false, `touchBody has Click: ${tip.id}`)
    assert.equal(/press/i.test(tip.touchBody ?? ''), false, `touchBody has Press: ${tip.id}`)
    assert.equal((tip.touchBody ?? '').includes('('), false, `touchBody has (: ${tip.id}`)
  }
})

test('source guards: editor blueprint read, campaign title entry, and arena progress persistence', () => {
  const mainSrc = readFileSync(new URL('../examples/crownshard/crownshard/main.ts', import.meta.url), 'utf8')
  const titleSrc = readFileSync(new URL('../examples/crownshard/crownshard/screens/title-story.ts', import.meta.url), 'utf8')
  const sessionSrc = readFileSync(new URL('../examples/crownshard/crownshard/app/session.ts', import.meta.url), 'utf8')
  assert.match(mainSrc, /crownshard_editor_blueprint/)
  assert.match(mainSrc, /parseBlueprint/)
  assert.match(mainSrc, /createArenaStateFromBlueprint/)
  assert.match(mainSrc, /saveArenaProgress/)
  assert.match(mainSrc, /searchParams\.get\('campaign'\)/)
  assert.match(titleSrc, /cs-arena-campaign/)
  assert.match(titleSrc, /Shard Campaign/)
  assert.match(sessionSrc, /loadArenaProgress/)
  assert.match(sessionSrc, /saveArenaProgress/)
  assert.match(sessionSrc, /createArenaStateForCampaignStage/)
  assert.match(sessionSrc, /applyArenaLoadout/)
})

test('containment guard: no Crownshard module imports packages/ridgetop or ridgetop/framework directly', () => {
  const root = fileURLToPath(new URL('../examples/crownshard/crownshard/', import.meta.url))
  const walk = (dir: string): string[] => {
    const files: string[] = []
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'godot') continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) files.push(...walk(full))
      else if (entry.isFile() && entry.name.endsWith('.ts')) files.push(full)
    }
    return files
  }
  const files = walk(root)
  assert.ok(files.length > 0)
  for (const file of files) {
    const src = readFileSync(file, 'utf8')
    const re = /(?:from\s+|import\s+)['"]([^'"]+)['"]/g
    for (let match = re.exec(src); match !== null; match = re.exec(src)) {
      const spec = match[1] ?? ''
      assert.equal(spec.includes('packages/ridgetop'), false, `${file} imports ${spec}`)
      assert.equal(spec.includes('ridgetop/framework'), false, `${file} imports ${spec}`)
    }
  }
})
