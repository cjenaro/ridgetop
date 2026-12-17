import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveLayout } from 'ridgetop/ui'
import type { LayoutNode, LayoutRect } from 'ridgetop/ui'
import type { LowPolyRenderer, RenderStats } from 'ridgetop'
import {
  ARENA_CAMPAIGN_STAGES,
  createArenaStateForCampaignStage,
  getArenaCampaignStage
} from '../examples/crownshard/crownshard/arena-campaign.ts'
import type { ArenaCampaignStageSpec } from '../examples/crownshard/crownshard/arena-campaign.ts'
import {
  ARENA_CORE_CARD_IDS,
  ARENA_CORE_HERO_KEYS,
  ARENA_EXTENDED_CARDS,
  ARENA_HERO_PERKS,
  ARENA_RELICS,
  ARENA_THEMED_PACKS,
  applyArenaLoadout,
  createInitialArenaProgress
} from '../examples/crownshard/crownshard/arena-perks.ts'
import type { ArenaProgressState } from '../examples/crownshard/crownshard/arena-perks.ts'
import { ARENA_PRESETS, createArenaState } from '../examples/crownshard/crownshard/arena-sim.ts'
import type { ArenaState } from '../examples/crownshard/crownshard/arena-sim.ts'
import {
  buyPack,
  closeMechanicTip,
  computeArenaMapBoardBand,
  createArenaCampaignControllerState,
  deploySelectedStage,
  equipPerk,
  equipRelic,
  recordBattleResult,
  selectStage,
  setCampTab,
  stepArenaCampaignController,
  toggleDeck,
  toggleMechanicTip
} from '../examples/crownshard/crownshard/app/arena-campaign-controller.ts'
import type {
  ArenaCampaignHost
} from '../examples/crownshard/crownshard/app/arena-campaign-controller.ts'
import { buildArenaMapTree } from '../examples/crownshard/crownshard/screens/arena-map.ts'
import { buildArenaCampTree } from '../examples/crownshard/crownshard/screens/arena-camp.ts'
import { createCrownshardScene } from '../examples/crownshard/crownshard/scene.ts'
import { CHAPTER_BY_ID } from '../examples/crownshard/crownshard/data.ts'
import { createWorldMap3DCamera, focusDioramaOnStage } from '../examples/crownshard/crownshard/world-map-3d.ts'
import { TILE_SIZE, gridToWorld } from '../examples/crownshard/crownshard/types.ts'
import { computeViewportProfile } from '../examples/crownshard/crownshard/viewport-profile.ts'
import type { ViewportProfile } from '../examples/crownshard/crownshard/viewport-profile.ts'

interface HostLog {
  readonly buildCalls: string[]
  readonly events: string[]
  readonly sounds: string[]
  readonly entered: { readonly state: ArenaState; readonly stage: ArenaCampaignStageSpec }[]
  changed: number
  exited: number
  openedCamp: number
  openedMap: number
}

interface HostOptions {
  readonly battleState?: (stageId: string) => ArenaState | null
}

function createHost(options: HostOptions = {}): { readonly host: ArenaCampaignHost; readonly log: HostLog } {
  const log: HostLog = {
    buildCalls: [],
    events: [],
    sounds: [],
    entered: [],
    changed: 0,
    exited: 0,
    openedCamp: 0,
    openedMap: 0
  }
  const host: ArenaCampaignHost = {
    buildBattleState: (stageId: string): ArenaState | null => {
      log.buildCalls.push(stageId)
      log.events.push(`build:${stageId}`)
      if (options.battleState) return options.battleState(stageId)
      return createArenaState(0)
    },
    onChanged: () => {
      log.changed += 1
    },
    onEnterBattle: (state: ArenaState, stage: ArenaCampaignStageSpec) => {
      log.entered.push({ state, stage })
      log.events.push(`enter:${stage.stageId}`)
    },
    onExitToTitle: () => {
      log.exited += 1
      log.events.push('exit')
    },
    onOpenCamp: () => {
      log.openedCamp += 1
    },
    onOpenMap: () => {
      log.openedMap += 1
    },
    onSound: (kind) => {
      log.sounds.push(kind)
    }
  }
  return { host, log }
}

test('controller: fresh state starts on the first uncleared stage with packs tab and empty toast', () => {
  const fresh = createArenaCampaignControllerState()
  assert.equal(fresh.selectedStageId, 'border_watch')
  assert.equal(fresh.campTab, 'packs')
  assert.equal(fresh.lastPackResult, null)
  assert.equal(fresh.toastText, '')
  assert.equal(fresh.toastTimer, 0)
  assert.equal(fresh.progress.gold, 0)

  const progress = createInitialArenaProgress()
  progress.clearedStageIds.push('border_watch')
  const resumed = createArenaCampaignControllerState(progress)
  assert.equal(resumed.selectedStageId, 'miller_ford')
  assert.equal(resumed.progress, progress)
})

test('controller: selectStage and deploySelectedStage enforce stage locks', () => {
  const ctrl = createArenaCampaignControllerState()
  const { host, log } = createHost()

  assert.equal(selectStage(ctrl, 'miller_ford', host), false)
  assert.equal(ctrl.selectedStageId, 'border_watch')
  assert.notEqual(ctrl.toastText, '')
  assert.equal(log.sounds.includes('error'), true)
  assert.ok(log.changed > 0)

  ctrl.selectedStageId = 'miller_ford'
  const beforeBuildCalls = log.buildCalls.length
  const beforeEntered = log.entered.length
  assert.equal(deploySelectedStage(ctrl, host), false)
  assert.equal(log.buildCalls.length, beforeBuildCalls)
  assert.equal(log.entered.length, beforeEntered)
  assert.match(ctrl.toastText, /locked/i)
  assert.equal(log.sounds[log.sounds.length - 1], 'error')
})

test('controller: deploySelectedStage builds state then enters battle with the stage spec', () => {
  const ctrl = createArenaCampaignControllerState()
  const { host, log } = createHost()

  assert.equal(deploySelectedStage(ctrl, host), true)
  assert.deepEqual(log.buildCalls, ['border_watch'])
  assert.deepEqual(log.events, ['build:border_watch', 'enter:border_watch'])
  assert.equal(log.entered.length, 1)
  assert.equal(log.entered[0]?.stage.stageId, 'border_watch')
  assert.equal(log.entered[0]?.state.phase, 'player')
  assert.equal(log.sounds.includes('tap'), true)

  ctrl.progress.clearedStageIds.push('border_watch')
  ctrl.selectedStageId = 'miller_ford'
  assert.equal(selectStage(ctrl, 'miller_ford', host), true)
  assert.equal(ctrl.selectedStageId, 'miller_ford')
  assert.equal(deploySelectedStage(ctrl, host), true)
  assert.equal(log.entered[1]?.stage.stageId, 'miller_ford')
})

test('controller: deploy fails cleanly when the host cannot build a battle state', () => {
  const ctrl = createArenaCampaignControllerState()
  const { host, log } = createHost({ battleState: () => null })
  assert.equal(deploySelectedStage(ctrl, host), false)
  assert.equal(log.entered.length, 0)
  assert.notEqual(ctrl.toastText, '')
  assert.equal(log.sounds[log.sounds.length - 1], 'error')
})

test('controller: recordBattleResult pays first-clear reward once and replay reward on repeats', () => {
  const ctrl = createArenaCampaignControllerState()
  const { host, log } = createHost()
  const stage = getArenaCampaignStage('border_watch')

  const first = recordBattleResult(ctrl, 'border_watch', true, host)
  assert.match(first, /First clear/i)
  assert.match(first, /40g/)
  assert.equal(ctrl.progress.gold, stage.rewardGold)
  assert.deepEqual(ctrl.progress.clearedStageIds, ['border_watch'])
  assert.ok(ctrl.toastTimer > 0)

  const second = recordBattleResult(ctrl, 'border_watch', true, host)
  assert.match(second, /Replay/i)
  assert.match(second, /20g/)
  assert.equal(ctrl.progress.gold, stage.rewardGold + Math.floor(stage.rewardGold / 2))
  assert.deepEqual(ctrl.progress.clearedStageIds, ['border_watch'])
  assert.equal(log.entered.length, 0)
})

test('controller: recordBattleResult grants a reward pack only on first clear and ignores losses', () => {
  const ctrl = createArenaCampaignControllerState()
  const { host } = createHost()
  ctrl.progress.clearedStageIds.push('border_watch', 'miller_ford')
  ctrl.progress.gold = 0
  const stage = getArenaCampaignStage('sunken_bridge')

  const beforeOwned = ctrl.progress.ownedCards.length + ctrl.progress.unlockedRelics.length + ctrl.progress.unlockedPerks.length
  const first = recordBattleResult(ctrl, 'sunken_bridge', true, host)
  assert.match(first, /First clear/i)
  assert.match(first, /80g/)
  assert.equal(ctrl.progress.gold, stage.rewardGold)
  assert.ok(ctrl.lastPackResult !== null)
  assert.equal(ctrl.lastPackResult?.ok, true)
  const afterFirstOwned = ctrl.progress.ownedCards.length + ctrl.progress.unlockedRelics.length + ctrl.progress.unlockedPerks.length
  assert.ok(afterFirstOwned > beforeOwned)

  const replay = recordBattleResult(ctrl, 'sunken_bridge', true, host)
  assert.match(replay, /Replay/i)
  assert.equal(ctrl.progress.gold, stage.rewardGold + Math.floor(stage.rewardGold / 2))
  const afterReplayOwned = ctrl.progress.ownedCards.length + ctrl.progress.unlockedRelics.length + ctrl.progress.unlockedPerks.length
  assert.equal(afterReplayOwned, afterFirstOwned)

  const goldBeforeLoss = ctrl.progress.gold
  const lost = recordBattleResult(ctrl, 'lantern_crypt', false, host)
  assert.match(lost, /Defeat/i)
  assert.equal(ctrl.progress.gold, goldBeforeLoss)
  assert.equal(ctrl.progress.clearedStageIds.includes('lantern_crypt'), false)
})

test('controller: buyPack succeeds with enough gold and fails with insufficient gold', () => {
  const ctrl = createArenaCampaignControllerState()
  const { host, log } = createHost()
  const pack = ARENA_THEMED_PACKS[0]
  if (!pack) throw new Error('missing themed pack')
  ctrl.progress.gold = pack.cost + 30

  assert.equal(buyPack(ctrl, pack.id, host), true)
  assert.equal(ctrl.progress.gold, 30)
  assert.equal(ctrl.progress.openedPackCount, 1)
  assert.equal(ctrl.lastPackResult?.ok, true)
  assert.equal(ctrl.lastPackResult?.items.length, pack.drops)
  assert.equal(log.sounds.includes('buy'), true)
  assert.notEqual(ctrl.toastText, '')

  ctrl.progress.gold = 10
  const openedBefore = ctrl.progress.openedPackCount
  const ownedBefore = ctrl.progress.ownedCards.length
  assert.equal(buyPack(ctrl, pack.id, host), false)
  assert.equal(ctrl.progress.gold, 10)
  assert.equal(ctrl.progress.openedPackCount, openedBefore)
  assert.equal(ctrl.progress.ownedCards.length, ownedBefore)
  assert.equal(ctrl.lastPackResult?.ok, false)
  assert.equal(ctrl.lastPackResult?.reason, 'insufficient_gold')
  assert.match(ctrl.toastText, /120|gold/i)
  assert.equal(log.sounds[log.sounds.length - 1], 'error')
})

test('controller: toggleDeck enforces minimum and maximum deck bounds', () => {
  const ctrl = createArenaCampaignControllerState()
  const { host, log } = createHost()
  const firstCore = ARENA_CORE_CARD_IDS[0]
  if (!firstCore) throw new Error('missing core card')

  assert.equal(toggleDeck(ctrl, firstCore, host), false)
  assert.match(ctrl.toastText, /at least 4/i)
  assert.equal(ctrl.progress.deck.length, 4)
  assert.equal(log.sounds[log.sounds.length - 1], 'error')

  ctrl.progress.ownedCards.push('twin_twist', 'phase_swap', 'aftershock')
  assert.equal(toggleDeck(ctrl, 'twin_twist', host), true)
  assert.equal(ctrl.progress.deck.length, 5)
  assert.equal(ctrl.progress.deck.includes('twin_twist'), true)
  assert.equal(toggleDeck(ctrl, 'phase_swap', host), true)
  assert.equal(ctrl.progress.deck.length, 6)
  assert.equal(toggleDeck(ctrl, 'aftershock', host), false)
  assert.equal(ctrl.progress.deck.length, 6)
  assert.match(ctrl.toastText, /full/i)
  assert.equal(log.sounds[log.sounds.length - 1], 'error')

  assert.equal(toggleDeck(ctrl, 'twin_twist', host), true)
  assert.equal(ctrl.progress.deck.length, 5)
  assert.equal(ctrl.progress.deck.includes('twin_twist'), false)
})

test('controller: equipPerk and equipRelic route through controller validation and toasts', () => {
  const ctrl = createArenaCampaignControllerState()
  const { host, log } = createHost()
  ctrl.progress.unlockedPerks.push('juggernaut_ram')
  ctrl.progress.unlockedRelics.push('iron_greaves', 'wind_charm')

  assert.equal(equipPerk(ctrl, 'aldric', 'juggernaut_ram', host), true)
  assert.equal(ctrl.progress.heroPerks.aldric, 'juggernaut_ram')
  assert.equal(log.sounds[log.sounds.length - 1], 'equip')

  assert.equal(equipPerk(ctrl, 'vesper', 'juggernaut_ram', host), false)
  assert.match(ctrl.toastText, /another hero/i)
  assert.equal(log.sounds[log.sounds.length - 1], 'error')

  assert.equal(equipPerk(ctrl, 'aldric', 'living_wall', host), false)
  assert.match(ctrl.toastText, /not unlocked/i)
  assert.equal(log.sounds[log.sounds.length - 1], 'error')

  assert.equal(equipPerk(ctrl, 'aldric', null, host), true)
  assert.equal(ctrl.progress.heroPerks.aldric, null)

  assert.equal(equipRelic(ctrl, 'aldric', 'iron_greaves', host), true)
  assert.equal(ctrl.progress.heroRelics.aldric, 'iron_greaves')
  assert.equal(equipRelic(ctrl, 'vesper', 'iron_greaves', host), true)
  assert.equal(ctrl.progress.heroRelics.vesper, 'iron_greaves')
  assert.equal(ctrl.progress.heroRelics.aldric, null)
  assert.match(ctrl.toastText, /taken from Aldric/)

  assert.equal(equipRelic(ctrl, 'aldric', 'prism_lens', host), false)
  assert.match(ctrl.toastText, /not unlocked/i)
  assert.equal(log.sounds[log.sounds.length - 1], 'error')

  assert.equal(equipRelic(ctrl, 'aldric', null, host), true)
  assert.equal(ctrl.progress.heroRelics.aldric, null)
})

test('controller: setCampTab and toast stepping work as expected', () => {
  const ctrl = createArenaCampaignControllerState()
  const { host, log } = createHost()
  const pack = ARENA_THEMED_PACKS[0]
  if (!pack) throw new Error('missing themed pack')

  setCampTab(ctrl, 'deck', host)
  assert.equal(ctrl.campTab, 'deck')
  assert.equal(log.sounds[log.sounds.length - 1], 'tap')
  assert.ok(log.changed > 0)

  buyPack(ctrl, pack.id, host)
  assert.ok(ctrl.toastTimer > 0)
  assert.notEqual(ctrl.toastText, '')
  assert.equal(stepArenaCampaignController(ctrl, 0.1), false)
  assert.ok(ctrl.toastTimer > 0)
  assert.equal(stepArenaCampaignController(ctrl, 10), true)
  assert.equal(ctrl.toastText, '')
  assert.equal(stepArenaCampaignController(ctrl, 1), false)
})

// ---------------------------------------------------------------------------
// Layout + Codex mystery masking tests
// ---------------------------------------------------------------------------

const IDLE_WIDGET = {
  hovered: false,
  pressed: false,
  focused: false,
  selected: false,
  disabled: false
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
    createLinearGradient() {
      return gradient
    },
    createRadialGradient() {
      return gradient
    },
    measureText(text: string) {
      return { width: text.length * 6 }
    },
    fillText(text: string) {
      texts.push(String(text))
    },
    strokeText() {}
  }
  return { ctx, texts }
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
      if (rect) {
        buttons.push({ id: node.id, node, widget: node.widget, rect })
      }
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
    assert.ok(
      button.rect.height >= 44,
      `${label}: ${button.id} height ${button.rect.height} < 44`
    )
    assert.ok(
      button.rect.width >= 44,
      `${label}: ${button.id} width ${button.rect.width} < 44`
    )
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
      assert.equal(
        rectsOverlap(a.rect, b.rect),
        false,
        `${label}: ${a.id} overlaps ${b.id}`
      )
    }
  }
  return rects
}

function collectDrawnTexts(tree: LayoutNode, rects: Map<string, LayoutRect>): string {
  const { ctx, texts } = createTextCtx()
  const visit = (node: LayoutNode): void => {
    if (node.hidden) return
    if (node.widget && node.id) {
      const rect = rects.get(node.id)
      const draw = node.widget.draw
      if (rect && typeof draw === 'function') {
        draw(ctx, rect, IDLE_WIDGET)
      }
    }
    for (const child of node.children ?? []) visit(child)
  }
  visit(tree)
  return texts.join(' ')
}

function getPackItemRealName(itemId: string): string {
  const card = ARENA_EXTENDED_CARDS.find((entry) => entry.id === itemId)
  if (card) return card.name
  const relic = ARENA_RELICS.find((entry) => entry.id === itemId)
  if (relic) return relic.name
  for (const hero of ARENA_CORE_HERO_KEYS) {
    const perk = ARENA_HERO_PERKS[hero].find((entry) => entry.id === itemId)
    if (perk) return perk.name
  }
  return ''
}

const LANDSCAPE = computeViewportProfile(844, 390, { modality: 'touch' })

test('layout: map at 844x390 touch has valid touch targets, selected-stage detail, and states', () => {
  assert.equal(LANDSCAPE.isLandscapePhone, true)
  assert.equal(LANDSCAPE.showKeycaps, false)
  const ctrl = createArenaCampaignControllerState()
  const { host } = createHost()
  const tree = buildArenaMapTree(ctrl, host, LANDSCAPE, 844, 390)
  const rects = assertTouchLayout('map-landscape', tree, LANDSCAPE, 844, 390)
  const buttons = collectButtons(tree, rects)

  for (const stage of ARENA_CAMPAIGN_STAGES) {
    const button = buttons.find((entry) => entry.id === `arena-map-stage-${stage.stageId}`)
    assert.ok(button, `missing stage node ${stage.stageId}`)
    if (!button) continue
    const label = buttonLabel(button)
    assert.ok(label.includes(stage.title), `stage label missing title ${stage.title}`)
    if (stage.stageId === 'border_watch') {
      assert.match(label, /Available/)
      assert.equal(buttonDisabled(button), false)
    } else {
      assert.match(label, /Locked/)
      assert.equal(buttonDisabled(button), true)
    }
  }

  const deploy = buttons.find((entry) => entry.id === 'arena-map-deploy')
  assert.ok(deploy)
  if (deploy) {
    assert.equal(buttonLabel(deploy), 'Deploy')
    assert.equal(buttonDisabled(deploy), false)
  }
  const back = buttons.find((entry) => entry.id === 'arena-map-back')
  const camp = buttons.find((entry) => entry.id === 'arena-map-camp')
  assert.equal(back ? buttonLabel(back) : '', 'Back')
  assert.equal(camp ? buttonLabel(camp) : '', 'Camp')

  const texts = collectDrawnTexts(tree, rects)
  const selected = getArenaCampaignStage('border_watch')
  assert.ok(texts.includes(selected.title))
  assert.ok(texts.includes(selected.subtitle))
  assert.ok(texts.includes('Teaching'))
  assert.match(texts, /0 Gold/)
  assert.match(texts, /1 Hero · \+40g/)
  for (const stage of ARENA_CAMPAIGN_STAGES) {
    assert.equal(
      texts.includes(stage.mechanicIntroTitle),
      false,
      `map bottom strip should not show mechanic tip spoiler ${stage.mechanicIntroTitle}`
    )
  }
  assert.equal(texts.includes('Click'), false)
  assert.equal(texts.includes('Hover'), false)
  assert.equal(buttons.some((entry) => entry.id === 'arena-map-mechanic-title'), false)

  const clearedProgress = createInitialArenaProgress()
  clearedProgress.clearedStageIds.push('border_watch')
  const clearedCtrl = createArenaCampaignControllerState(clearedProgress)
  const clearedTree = buildArenaMapTree(clearedCtrl, host, LANDSCAPE, 844, 390)
  const clearedRects = resolveLayout(clearedTree, { width: 844, height: 390 })
  const clearedButtons = collectButtons(clearedTree, clearedRects)
  const borderButton = clearedButtons.find((entry) => entry.id === 'arena-map-stage-border_watch')
  const millerButton = clearedButtons.find((entry) => entry.id === 'arena-map-stage-miller_ford')
  assert.match(borderButton ? buttonLabel(borderButton) : '', /Cleared/)
  assert.match(millerButton ? buttonLabel(millerButton) : '', /Available/)

  const lockedCtrl = createArenaCampaignControllerState()
  lockedCtrl.selectedStageId = 'sunken_bridge'
  const lockedTree = buildArenaMapTree(lockedCtrl, host, LANDSCAPE, 844, 390)
  const lockedRects = resolveLayout(lockedTree, { width: 844, height: 390 })
  const lockedDeploy = collectButtons(lockedTree, lockedRects).find((entry) => entry.id === 'arena-map-deploy')
  assert.ok(lockedDeploy)
  assert.equal(lockedDeploy ? buttonDisabled(lockedDeploy) : false, true)
})

test('layout: camp Packs tab at 844x390 touch renders foil booster packs and masks locked pool items', () => {
  const ctrl = createArenaCampaignControllerState()
  const { host } = createHost()
  const tree = buildArenaCampTree(ctrl, host, LANDSCAPE, 844, 390)
  const rects = assertTouchLayout('camp-packs-landscape', tree, LANDSCAPE, 844, 390)
  const texts = collectDrawnTexts(tree, rects)
  const buttons = collectButtons(tree, rects)

  for (const pack of ARENA_THEMED_PACKS) {
    assert.ok(texts.includes(pack.name), `missing pack name ${pack.name}`)
    assert.ok(texts.includes(`${pack.cost}g`), `missing pack cost for ${pack.id}`)
    assert.ok(
      texts.includes(`0/${pack.pool.length} collected`),
      `missing collected progress for ${pack.id}`
    )
    const openButton = buttons.find((entry) => entry.id === `arena-pack-open-${pack.id}`)
    assert.ok(openButton, `missing open button for ${pack.id}`)
    if (openButton) {
      assert.ok(buttonLabel(openButton).includes('Open'))
      assert.equal(buttonLabel(openButton).includes(pack.name), true)
    }
    for (const itemId of pack.pool) {
      const realName = getPackItemRealName(itemId)
      if (realName.length === 0) continue
      assert.equal(
        texts.includes(realName),
        false,
        `locked pack item name leaked: ${realName}`
      )
    }
  }
  assert.ok(texts.includes('No pack opened yet'))
  assert.equal(texts.includes('Click'), false)
  assert.equal(texts.includes('Hover'), false)

  // Desktop bottom glass sheet leaves the upper ~48% open for the 3D campfire diorama
  const desktopVp = computeViewportProfile(1280, 720)
  const desktopTree = buildArenaCampTree(ctrl, host, desktopVp, 1280, 720)
  const desktopRects = resolveLayout(desktopTree, { width: 1280, height: 720 })
  const sheetRect = desktopRects.get('arena-camp-sheet')
  assert.ok(sheetRect, 'expected bottom glass sheet arena-camp-sheet on desktop')
  if (sheetRect) {
    assert.ok(sheetRect.y >= Math.round(720 * 0.45), `desktop sheet top ${sheetRect.y} should leave upper 3D campfire open`)
    assert.ok(sheetRect.height <= 380, `desktop sheet height ${sheetRect.height} should stay compact`)
  }
})

test('layout: camp Deck tab at 844x390 touch shows deck count and masks locked extended cards', () => {
  const ctrl = createArenaCampaignControllerState()
  ctrl.campTab = 'deck'
  const { host } = createHost()
  const tree = buildArenaCampTree(ctrl, host, LANDSCAPE, 844, 390)
  const rects = assertTouchLayout('camp-deck-landscape', tree, LANDSCAPE, 844, 390)
  const texts = collectDrawnTexts(tree, rects)

  assert.ok(texts.includes('Deck: 4 / 6 (min 4)'))
  assert.ok(texts.includes('???'))
  for (const card of ARENA_EXTENDED_CARDS) {
    if (ctrl.progress.ownedCards.includes(card.id)) {
      assert.ok(texts.includes(card.name), `missing owned card ${card.name}`)
      assert.ok(texts.includes(`${card.cost} AP`), `missing card cost for ${card.id}`)
      assert.ok(
        texts.includes(card.desc.split(' ').slice(0, 2).join(' ')),
        `missing card description for ${card.id}`
      )
    } else {
      assert.equal(
        texts.includes(card.name),
        false,
        `locked extended card name leaked: ${card.name}`
      )
    }
  }
  assert.equal(texts.includes('Click'), false)
})

test('layout: camp Perks & Relics tab at 844x390 touch shows branches/relics and masks locked items', () => {
  const ctrl = createArenaCampaignControllerState()
  ctrl.campTab = 'perks'
  const { host } = createHost()
  const tree = buildArenaCampTree(ctrl, host, LANDSCAPE, 844, 390)
  const rects = assertTouchLayout('camp-perks-landscape', tree, LANDSCAPE, 844, 390)
  const texts = collectDrawnTexts(tree, rects)

  assert.ok(texts.includes('PERK BRANCH'))
  assert.ok(texts.includes('RELIC'))
  assert.ok(texts.includes('???'))
  assert.ok(texts.includes('Aldric'))
  assert.ok(texts.includes('Vesper'))
  assert.ok(texts.includes('Lyra'))

  const perkButtons = collectButtons(tree, rects)
  assert.equal(perkButtons.some((entry) => entry.id === 'arena-relic-aldric-prism_lens'), false, 'Prism Lens is Lyra-only')
  assert.equal(perkButtons.some((entry) => entry.id === 'arena-relic-vesper-prism_lens'), false, 'Prism Lens is Lyra-only')
  assert.equal(perkButtons.some((entry) => entry.id === 'arena-relic-lyra-prism_lens'), true, 'Lyra can equip Prism Lens')

  for (const hero of ARENA_CORE_HERO_KEYS) {
    for (const perk of ARENA_HERO_PERKS[hero]) {
      assert.equal(texts.includes(perk.name), false, `locked perk name leaked: ${perk.name}`)
    }
  }
  for (const relic of ARENA_RELICS) {
    assert.equal(texts.includes(relic.name), false, `locked relic name leaked: ${relic.name}`)
  }
  assert.equal(texts.includes('Click'), false)

  const ownedState: ArenaProgressState = ctrl.progress
  ownedState.unlockedPerks.push('juggernaut_ram', 'swift_beacon')
  ownedState.unlockedRelics.push('iron_greaves')
  ownedState.heroPerks.aldric = 'juggernaut_ram'
  ownedState.heroRelics.lyra = 'iron_greaves'
  const ownedTree = buildArenaCampTree(ctrl, host, LANDSCAPE, 844, 390)
  const ownedRects = resolveLayout(ownedTree, { width: 844, height: 390 })
  const ownedTexts = collectDrawnTexts(ownedTree, ownedRects)
  assert.ok(ownedTexts.includes('Juggernaut Ram'))
  assert.ok(ownedTexts.includes('Swift Beacon'))
  assert.ok(ownedTexts.includes('Iron Greaves'))
  const juggernaut = ARENA_HERO_PERKS.aldric[0]
  if (juggernaut) {
    assert.ok(ownedTexts.includes(juggernaut.desc.split(' ').slice(0, 2).join(' ')))
  }
  assert.equal(ownedTexts.includes('Living Wall'), false)
  assert.equal(ownedTexts.includes('Wind Charm'), false)
})

declare const fakeRendererCanvas: HTMLCanvasElement

function createFakeArenaRenderer(): LowPolyRenderer {
  const stats: RenderStats = { drawCalls: 0, triangles: 0, instances: 0, uploadBytes: 0, culledBatches: 0 }
  return {
    name: 'Canvas 2D',
    get canvas() {
      return fakeRendererCanvas
    },
    render() {
      return stats
    },
    setLighting() {},
    setBackdrop() {},
    setPostProcess() {},
    release() {},
    releaseMesh() {},
    dispose() {}
  }
}

function projectArenaBoardRect(
  scene: ReturnType<typeof createCrownshardScene>,
  arena: ArenaState,
  w: number,
  h: number
): LayoutRect {
  const half = TILE_SIZE * 0.5
  const topYOffset = 2.35
  let minX = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  const addCellCorners = (col: number, row: number): void => {
    const cell = arena.cells[row]?.[col]
    if (!cell) return
    const elev = cell.terrain === 'void' ? 0 : cell.elevation
    const [cx, , cz] = gridToWorld(col, row, elev, arena.cols, arena.rows)
    for (const dx of [-half, half]) {
      for (const dz of [-half, half]) {
        for (const lift of [0, topYOffset]) {
          const pt = scene.project(cx + dx, elev + lift, cz + dz, w, h)
          if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue
          minX = Math.min(minX, pt.x)
          maxX = Math.max(maxX, pt.x)
          minY = Math.min(minY, pt.y)
          maxY = Math.max(maxY, pt.y)
        }
      }
    }
  }
  for (let col = 0; col < arena.cols; col += 1) {
    addCellCorners(col, 0)
    if (arena.rows > 1) addCellCorners(col, arena.rows - 1)
  }
  for (let row = 0; row < arena.rows; row += 1) {
    addCellCorners(0, row)
    if (arena.cols > 1) addCellCorners(arena.cols - 1, row)
  }
  return {
    x: Math.floor(minX),
    y: Math.floor(minY),
    width: Math.ceil(maxX) - Math.floor(minX),
    height: Math.ceil(maxY) - Math.floor(minY)
  }
}

function collectPanelRects(tree: LayoutNode, rects: Map<string, LayoutRect>): { readonly id: string; readonly rect: LayoutRect }[] {
  const panels: { readonly id: string; readonly rect: LayoutRect }[] = []
  const visit = (node: LayoutNode): void => {
    if (node.hidden) return
    if (node.widget && node.widget.type === 'panel' && node.id) {
      const rect = rects.get(node.id)
      if (rect && rect.width > 0 && rect.height > 0) panels.push({ id: node.id, rect })
    }
    for (const child of node.children ?? []) visit(child)
  }
  visit(tree)
  return panels
}

test('layout: map at 844x390 keeps the live 3D board clear of every opaque panel', () => {
  const W = 844
  const H = 390
  const band = computeArenaMapBoardBand(LANDSCAPE, W, H)
  assert.ok(band.height >= 190, `clear board band should be >= 190px, got ${band.height}`)
  assert.equal(band.y, 110)
  assert.equal(band.y + band.height, 308)

  const scene = createCrownshardScene(createFakeArenaRenderer())
  const progress = createInitialArenaProgress()
  const arenas: { readonly label: string; readonly arena: ArenaState }[] = [
    ...ARENA_CAMPAIGN_STAGES.map((stage) => ({
      label: stage.stageId,
      arena: applyArenaLoadout(createArenaStateForCampaignStage(stage.stageId), progress, stage.stageId)
    })),
    ...ARENA_PRESETS.map((preset) => ({
      label: `sandbox-${preset.index}`,
      arena: createArenaState(preset.index)
    }))
  ]

  const ctrl = createArenaCampaignControllerState(progress)
  const { host } = createHost()

  for (const entry of arenas) {
    scene.renderArena(entry.arena, 0, W, H, {
      hoveredCell: null,
      selectedHeroId: entry.arena.selectedHeroId,
      moveTiles: [],
      targetTiles: [],
      preview: null,
      pendingDirOrigin: null,
      framingRect: band
    })
    const boardRect = projectArenaBoardRect(scene, entry.arena, W, H)
    assert.ok(boardRect.width > 0 && boardRect.height > 0, `${entry.label}: board should project on screen`)
    assert.ok(boardRect.height >= 150, `${entry.label}: board should fill the clear band well (${boardRect.height}px)`)
    assert.equal(rectInside(boardRect, band), true, `${entry.label}: board should fit inside clear band ${JSON.stringify(boardRect)}`)

    ctrl.mapMode = 'campaign'
    ctrl.selectedStageId = 'border_watch'
    const campaignTree = buildArenaMapTree(ctrl, host, LANDSCAPE, W, H)
    const campaignRects = resolveLayout(campaignTree, { width: W, height: H })
    for (const panel of collectPanelRects(campaignTree, campaignRects)) {
      assert.equal(
        rectsOverlap(panel.rect, boardRect),
        false,
        `${entry.label}: map panel ${panel.id} covers board`
      )
    }
  }
})

test('layout: map and camp trees also resolve without errors in portrait and desktop', () => {
  const viewports: readonly { readonly name: string; readonly vp: ViewportProfile; readonly w: number; readonly h: number }[] = [
    { name: 'portrait', vp: computeViewportProfile(390, 844, { modality: 'touch' }), w: 390, h: 844 },
    { name: 'desktop', vp: computeViewportProfile(1280, 720), w: 1280, h: 720 }
  ]
  for (const entry of viewports) {
    const ctrl = createArenaCampaignControllerState()
    const { host } = createHost()
    const mapTree = buildArenaMapTree(ctrl, host, entry.vp, entry.w, entry.h)
    const mapRects = resolveLayout(mapTree, { width: entry.w, height: entry.h })
    assert.ok(collectButtons(mapTree, mapRects).length >= 10, `${entry.name} map buttons`)
    const tabs: readonly ('packs' | 'deck' | 'perks')[] = ['packs', 'deck', 'perks']
    for (const tab of tabs) {
      ctrl.campTab = tab
      const campTree = buildArenaCampTree(ctrl, host, entry.vp, entry.w, entry.h)
      const campRects = resolveLayout(campTree, { width: entry.w, height: entry.h })
      assert.ok(collectButtons(campTree, campRects).length >= 4, `${entry.name} ${tab} buttons`)
    }
  }
})

test('layout: camp Back and map Camp buttons invoke navigation callbacks', () => {
  const ctrl = createArenaCampaignControllerState()
  const { host, log } = createHost()
  const mapTree = buildArenaMapTree(ctrl, host, LANDSCAPE, 844, 390)
  const mapRects = resolveLayout(mapTree, { width: 844, height: 390 })
  const campButton = collectButtons(mapTree, mapRects).find((entry) => entry.id === 'arena-map-camp')
  assert.ok(campButton)
  if (campButton) pressButton(campButton)
  assert.equal(ctrl.campTab, 'packs')
  assert.equal(log.openedCamp, 1)

  const campTree = buildArenaCampTree(ctrl, host, LANDSCAPE, 844, 390)
  const campRects = resolveLayout(campTree, { width: 844, height: 390 })
  const backButton = collectButtons(campTree, campRects).find((entry) => entry.id === 'arena-camp-back')
  assert.ok(backButton)
  if (backButton) pressButton(backButton)
  assert.equal(log.openedMap, 1)
})

test('3D campaign world map: projects all 10 Shard stage pins without top route bar and supports 3D node picking', () => {
  const W = 1280
  const H = 720
  const desktopVp = computeViewportProfile(W, H)
  const scene = createCrownshardScene(createFakeArenaRenderer())
  const cam = createWorldMap3DCamera()
  focusDioramaOnStage(cam, 0.40, 0.44, 1.08, true)

  const ctrl = createArenaCampaignControllerState()
  ctrl.progress.clearedStageIds.push('border_watch')
  const { host } = createHost()
  let resetCalls = 0
  const worldMapView = {
    projectPoint: (normX: number, normY: number, vw: number, vh: number, yOffset?: number) =>
      scene.projectWorldMapPoint(normX, normY, cam, vw, vh, yOffset),
    cam,
    time: 1.5,
    onResetCamera: () => {
      resetCalls += 1
    }
  }

  const tree = buildArenaMapTree(ctrl, host, desktopVp, W, H, worldMapView)
  const rects = resolveLayout(tree, { width: W, height: H })
  assert.equal(rects.has('arena-map-route-strip'), false, '3D campaign map should not render the heavy top route bar')
  assert.equal(rects.has('arena-world-map-overlay'), true, '3D campaign map should render cartographic world map overlay')

  const buttons = collectButtons(tree, rects)
  const resetBtn = buttons.find((b) => b.id === 'arena-map-reset-cam')
  assert.ok(resetBtn, 'expected reset camera button on 3D campaign map')
  if (resetBtn) pressButton(resetBtn)
  assert.equal(resetCalls, 1)

  const stageIds = ARENA_CAMPAIGN_STAGES.map((stage) => stage.stageId)
  const seenCoords = new Set<string>()
  for (const stage of ARENA_CAMPAIGN_STAGES) {
    const pin = buttons.find((b) => b.id === `arena-map-stage-${stage.stageId}`)
    assert.ok(pin, `expected projected 3D pin for ${stage.stageId}`)
    if (pin) {
      seenCoords.add(`${Math.round(pin.rect.x)},${Math.round(pin.rect.y)}`)
    }
    const ch = CHAPTER_BY_ID[stage.stageId]
    assert.ok(ch, `expected chapter entry for ${stage.stageId}`)
    if (ch) {
      const pt = scene.projectWorldMapPoint(ch.mapX, ch.mapY, cam, W, H, 0.52)
      assert.ok(pt, `expected projected point for ${stage.stageId}`)
      if (pt) {
        const picked = scene.pickWorldMapNodeAt(stageIds, cam, pt.x, pt.y, W, H)
        assert.equal(picked, stage.stageId, `pickWorldMapNodeAt should pick ${stage.stageId}`)
      }
    }
  }
  assert.equal(seenCoords.size, 10, 'all 10 projected 3D stage pins should occupy distinct positions')
  assert.equal(rects.has('arena-map-mode-sandbox'), false, 'player-facing campaign map should not expose sandbox toggle')
})
