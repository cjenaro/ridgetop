import { boxNode, column, overlay, row, spacerNode } from 'ridgetop/ui'
import type { CanvasWidgetDrawState, LayoutNode, LayoutRect } from 'ridgetop/ui'
import { getBestiaryEntries, getCodexProgress, getEquipCodexEntries, getHeroCodexEntries } from '../simulation.ts'
import { drawButton, drawChip, drawCodexEnemyDetail, drawCodexEntryCard, drawCodexEquipDetail, drawCodexHeader, drawCodexHeroDetail, drawCodexSilhouetteTile, drawEmptyNote, drawLabel, drawModal, drawPanel, drawSegmentTrack, drawTab, drawText, COLOR, RADIUS } from '../ui-art.ts'
import type { CodexListEntry } from '../ui-art.ts'
import { checkDiscoveryTipForCodex, getActiveScreenDiscoveryTip } from '../discovery-tips.ts'
import { getViewportProfile, heroCardPortrait, closeCodex, selectCodexTab } from '../app/session.ts'
import type { CrownshardSession } from '../app/session.ts'
import { buildScreenDiscoveryTipNode } from './overlays.ts'

export type ScreenSession = CrownshardSession

  // =========================================================================
  // CODEX / BESTIARY MODAL
  // =========================================================================

  export function buildCodexTree(s: ScreenSession, w: number, h: number): LayoutNode {
    const vp = getViewportProfile(s, w, h)
    const camp = s.state.campaign
    const mobile = vp.isPhone
    const tablet = vp.isTablet
    const shortH = vp.isLandscapePhone || h < 660
    const progress = getCodexProgress(camp)

    const enemyEntries = getBestiaryEntries(camp)
    const heroEntries = getHeroCodexEntries(camp)
    const equipEntries = getEquipCodexEntries(camp)

    const listItems: CodexListEntry[] = s.codexTab === 'enemies'
      ? enemyEntries.map(data => ({ kind: 'enemy' as const, data }))
      : s.codexTab === 'heroes'
        ? heroEntries.map(data => ({ kind: 'hero' as const, data }))
        : equipEntries.map(data => ({ kind: 'gear' as const, data }))

    // Ensure a valid entry is selected for the active tab
    if (!s.codexSelectedId || !listItems.some(it => it.data.id === s.codexSelectedId)) {
      s.codexSelectedId = listItems[0]?.data.id ?? null
    }
    const selectedItem = listItems.find(it => it.data.id === s.codexSelectedId) ?? listItems[0]

    const safeHoriz = vp.safeArea.left + vp.safeArea.right
    const safeVert = vp.safeArea.top + vp.safeArea.bottom
    const modalW = mobile ? Math.max(300, w - Math.max(12, safeHoriz + 8)) : Math.min(1080, w - Math.max(32, safeHoriz + 16))
    const modalH = mobile ? Math.max(260, h - Math.max(12, safeVert + 8)) : Math.min(664, h - Math.max(28, safeVert + 12))
    const modalPad = mobile ? 6 : 14
    const headerH = mobile ? 34 : 48
    const tabsH = mobile ? 32 : 38
    const bodyH = Math.max(180, modalH - modalPad * 2 - headerH - tabsH - 18)

    const pageSize = vp.isPortraitPhone
      ? 4
      : vp.isLandscapePhone
        ? 3
        : Math.max(4, Math.min(8, Math.floor((bodyH - 38) / 56)))
    const totalPages = Math.max(1, Math.ceil(listItems.length / pageSize))
    if (s.codexPage >= totalPages) s.codexPage = totalPages - 1
    if (s.codexPage < 0) s.codexPage = 0
    const pageStart = s.codexPage * pageSize
    const visibleItems = listItems.slice(pageStart, pageStart + pageSize)

    const portraitForItem = (item: CodexListEntry): HTMLCanvasElement | undefined => {
      if (item.kind === 'enemy') {
        return item.data.discovered ? s.portraits[item.data.id] : undefined
      }
      if (item.kind === 'hero') {
        if (item.data.masked) return undefined
        const owned = camp.heroes
          .filter(h => h.heroId === item.data.id)
          .sort((a, b) => b.stars - a.stars)[0]
        return owned ? heroCardPortrait(s, owned) : s.portraits[item.data.id]
      }
      return undefined
    }

    const paginationBar = row({
      id: 'codex-pager',
      style: { height: mobile ? 26 : 30, gap: 6, align: 'center' }
    }, [
      boxNode({
        id: 'cs-codex-prev',
        style: { width: mobile ? 76 : 82, height: mobile ? 26 : 28 },
        widget: {
          type: 'button',
          label: 'Prev',
          disabled: s.codexPage <= 0,
          onPress: () => {
            if (s.codexPage > 0) {
              s.codexPage -= 1
              s.state.sounds.push({ kind: 'card', pitch: 0.96 })
              s.uiDirty = true
            }
          },
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
            ctx, rect, 'Prev', st, { variant: 'secondary', icon: 'chevron-left', size: 10.5 }
          )
        }
      }),
      boxNode({
        id: 'codex-page-label',
        style: { grow: 1, height: mobile ? 26 : 28 },
        widget: {
          type: 'panel',
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
            drawText(
              ctx,
              `Page ${s.codexPage + 1} / ${totalPages} (${listItems.length})`,
              rect.x + rect.width * 0.5,
              rect.y + rect.height * 0.5 + 0.5,
              { size: 10.5, weight: 800, color: COLOR.muted, align: 'center' }
            )
          }
        }
      }),
      boxNode({
        id: 'cs-codex-next',
        style: { width: mobile ? 76 : 82, height: mobile ? 26 : 28 },
        widget: {
          type: 'button',
          label: 'Next',
          disabled: s.codexPage >= totalPages - 1,
          onPress: () => {
            if (s.codexPage < totalPages - 1) {
              s.codexPage += 1
              s.state.sounds.push({ kind: 'card', pitch: 1.06 })
              s.uiDirty = true
            }
          },
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
            ctx, rect, 'Next', st, { variant: 'secondary', icon: 'chevron-right', size: 10.5 }
          )
        }
      })
    ])

    const drawMaskedCodexEntryCard = (
      ctx: CanvasRenderingContext2D,
      rect: LayoutRect,
      kind: 'hero' | 'gear',
      st: CanvasWidgetDrawState,
      compactCard: boolean
    ) => {
      const selected = Boolean(st.selected)
      const hovered = Boolean(st.hovered)
      drawPanel(ctx, rect, {
        r: RADIUS.md,
        lipH: selected ? 4 : 3,
        fill: selected ? '#384d82' : hovered ? '#2e3e69' : '#212d4d',
        fillBot: selected ? '#233259' : hovered ? '#1c2847' : '#151e36'
      })
      const pad = compactCard ? 5 : 7
      const tileSz = Math.max(26, Math.min(compactCard ? 32 : 42, rect.height - pad * 2 - 2))
      const tx = rect.x + pad
      const ty = rect.y + Math.floor((rect.height - 3 - tileSz) * 0.5)
      drawCodexSilhouetteTile(ctx, tx, ty, tileSz, '#5a6b92')
      const textX = tx + tileSz + (compactCard ? 6 : 9)
      const rightPad = compactCard ? 6 : 8
      const textMaxW = Math.max(36, rect.x + rect.width - textX - rightPad)
      const titleY = rect.y + rect.height * 0.35
      const subY = rect.y + rect.height * 0.68
      let badgeW = 0
      if (!compactCard || rect.width >= 155) {
        badgeW = drawChip(ctx, rect.x + rect.width - rightPad, titleY - 8, 'LOCKED', {
          h: 16,
          size: 8.5,
          color: COLOR.faint,
          bg: '#0e1529',
          align: 'right'
        }) + 6
      }
      drawText(ctx, '???', textX, titleY, {
        size: compactCard ? 11.5 : 13,
        weight: 900,
        color: '#96a8cc',
        maxW: Math.max(30, textMaxW - badgeW),
        display: true
      })
      drawText(ctx, kind === 'hero' ? 'Undiscovered Hero' : 'Undiscovered Relic', textX, subY, {
        size: compactCard ? 9.5 : 10.5,
        weight: 700,
        color: COLOR.faint,
        maxW: textMaxW
      })
    }

    const drawMaskedCodexDetail = (
      ctx: CanvasRenderingContext2D,
      rect: LayoutRect,
      item: Extract<CodexListEntry, { kind: 'hero' | 'gear' }>,
      compactPane: boolean
    ) => {
      drawPanel(ctx, rect, { r: RADIUS.lg, lipH: 4, fill: '#222f52f2', fillBot: '#141c34f5' })
      const pad = compactPane ? 10 : 14
      const innerX = rect.x + pad
      const innerW = Math.max(60, rect.width - pad * 2)
      const cy = rect.y + pad
      const pSize = compactPane ? 50 : 66
      drawCodexSilhouetteTile(ctx, innerX, cy, pSize, '#62749c')
      const infoX = innerX + pSize + (compactPane ? 10 : 14)
      const infoW = Math.max(60, innerX + innerW - infoX)
      drawText(ctx, '???', infoX, cy + (compactPane ? 13 : 16), {
        size: compactPane ? 15.5 : 20,
        weight: 900,
        color: '#9cb0d6',
        display: true,
        stroke: true,
        strokeWidth: 2.8,
        maxW: infoW
      })
      drawChip(ctx, infoX, cy + (compactPane ? 26 : 34), 'UNDISCOVERED', {
        h: 18,
        size: 9.5,
        color: COLOR.faint,
        bg: '#121a30'
      })
      const unlockHint = item.kind === 'hero'
        ? `Recruit this hero from Card Packs (${item.data.packSources.join(', ') || 'Any'}), campaign rewards, or the Forge to reveal their full stats, passive, and skills.`
        : `Acquire this ${item.data.spec.slot} from battle drops, Card Packs (${item.data.packSources.join(', ') || 'Any'}), or the Forge to reveal its stats and set bonuses.`
      drawLabel(
        ctx,
        { x: innerX, y: cy + pSize + 14, width: innerW, height: Math.max(40, rect.height - pSize - pad * 2 - 14) },
        unlockHint,
        { size: compactPane ? 11 : 12.5, weight: 600, color: COLOR.muted, wrap: true, lineHeight: compactPane ? 15 : 18 }
      )
    }

    const detailNode = boxNode({
      id: 'codex-detail-pane',
      style: { grow: 1 },
      widget: {
        type: 'panel',
        blocksPointer: true,
        draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
          if (!selectedItem) {
            drawEmptyNote(ctx, rect, 'Select an entry to inspect its dossier.')
            return
          }
          if (selectedItem.kind === 'enemy') {
            drawCodexEnemyDetail(ctx, rect, selectedItem.data, portraitForItem(selectedItem), mobile || shortH)
          } else if (selectedItem.kind === 'hero') {
            if (selectedItem.data.masked) {
              drawMaskedCodexDetail(ctx, rect, selectedItem, mobile || shortH)
            } else {
              drawCodexHeroDetail(ctx, rect, selectedItem.data, portraitForItem(selectedItem), mobile || shortH)
            }
          } else {
            if (selectedItem.data.masked) {
              drawMaskedCodexDetail(ctx, rect, selectedItem, mobile || shortH)
            } else {
              drawCodexEquipDetail(ctx, rect, selectedItem.data, mobile || shortH)
            }
          }
        }
      }
    })

    const makeEntryButton = (item: CodexListEntry, slotIdx: number, rowH: number, compactCard: boolean): LayoutNode => {
      const itemId = item.data.id
      const isSelected = itemId === s.codexSelectedId
      const isMaskedHeroOrGear = (item.kind === 'hero' || item.kind === 'gear') && item.data.masked
      const label = isMaskedHeroOrGear
        ? '???'
        : item.kind === 'enemy'
          ? item.data.displayName
          : item.data.spec.name
      return boxNode({
        id: `cs-codex-entry-${slotIdx}`,
        style: compactCard ? { grow: 1, height: rowH } : { height: rowH },
        widget: {
          type: 'button',
          label,
          selected: isSelected,
          onPress: () => {
            s.codexSelectedId = itemId
            s.state.sounds.push({ kind: 'card', pitch: 1.04 })
            s.uiDirty = true
          },
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => {
            if (isMaskedHeroOrGear && (item.kind === 'hero' || item.kind === 'gear')) {
              drawMaskedCodexEntryCard(ctx, rect, item.kind, { ...st, selected: isSelected }, compactCard)
              return
            }
            drawCodexEntryCard(ctx, rect, item, { ...st, selected: isSelected }, portraitForItem(item), compactCard)
          }
        }
      })
    }

    let bodyNode: LayoutNode
    if (vp.isPortraitPhone) {
      const cardH = shortH ? 42 : 46
      const rowA = visibleItems.slice(0, 2)
      const rowB = visibleItems.slice(2, 4)
      const gridRows: LayoutNode[] = []
      if (rowA.length > 0) {
        gridRows.push(row({ id: 'codex-grid-r0', style: { height: cardH, gap: 5 } }, [
          makeEntryButton(rowA[0], 0, cardH, true),
          rowA[1] ? makeEntryButton(rowA[1], 1, cardH, true) : spacerNode()
        ]))
      }
      if (rowB.length > 0) {
        gridRows.push(row({ id: 'codex-grid-r1', style: { height: cardH, gap: 5 } }, [
          makeEntryButton(rowB[0], 2, cardH, true),
          rowB[1] ? makeEntryButton(rowB[1], 3, cardH, true) : spacerNode()
        ]))
      }
      const listSectionH = gridRows.length * cardH + Math.max(0, gridRows.length - 1) * 5 + 32
      bodyNode = column({ id: 'codex-mobile-body', style: { grow: 1, gap: 6 } }, [
        column({ id: 'codex-mobile-list', style: { height: listSectionH, gap: 5 } }, [
          ...gridRows,
          paginationBar
        ]),
        detailNode
      ])
    } else {
      const listW = vp.isLandscapePhone ? Math.round(modalW * 0.36) : tablet ? Math.round(modalW * 0.39) : 344
      const cardH = vp.isLandscapePhone
        ? Math.max(42, Math.min(48, Math.floor((bodyH - 34 - (pageSize - 1) * 4) / pageSize)))
        : Math.max(46, Math.min(54, Math.floor((bodyH - 36 - (pageSize - 1) * 5) / pageSize)))
      const entryNodes = visibleItems.map((it, idx) => makeEntryButton(it, idx, cardH, vp.isLandscapePhone))
      bodyNode = row({ id: 'codex-desktop-body', style: { grow: 1, gap: vp.isLandscapePhone ? 6 : 10, align: 'stretch' } }, [
        column({ id: 'codex-left-pane', style: { width: listW, gap: vp.isLandscapePhone ? 4 : 5 } }, [
          column({ id: 'codex-list-items', style: { grow: 1, gap: vp.isLandscapePhone ? 4 : 5 } }, entryNodes),
          paginationBar
        ]),
        detailNode
      ])
    }

    const codexTip = checkDiscoveryTipForCodex(camp) ?? getActiveScreenDiscoveryTip(camp, 'codex')
    const codexTipNodes: LayoutNode[] = codexTip
      ? [buildScreenDiscoveryTipNode(s, 'codex', codexTip, vp, {
          anchor: 'bottom-right',
          width: Math.min(w - 20, mobile ? 304 : 336),
          inset: [10, 10]
        })]
      : []

    return overlay({ id: 'root', style: { anchor: 'fill' } }, [
      boxNode({
        id: 'codex-scrim',
        transition: { preset: 'fade', spring: 'gentle' },
        style: { anchor: 'fill' },
        widget: {
          type: 'panel',
          blocksPointer: true,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => {
            ctx.fillStyle = '#070b16d8'
            ctx.fillRect(rect.x, rect.y, rect.width, rect.height)
          }
        }
      }),
      column({
        id: 'codex-modal',
        transition: { preset: 'pop', spring: 'snappy', scale: 0.94 },
        style: {
          anchor: 'center',
          width: modalW,
          height: modalH,
          padding: modalPad,
          gap: mobile ? 6 : 8,
          respectSafeArea: true
        },
        widget: {
          type: 'panel',
          blocksPointer: true,
          draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawModal(ctx, rect, COLOR.accent)
        }
      }, [
        // Top Header + Progress + Back button
        row({ id: 'codex-header-row', style: { height: headerH, gap: 8, align: 'center' } }, [
          boxNode({
            id: 'codex-header-info',
            style: { grow: 1, height: headerH },
            widget: {
              type: 'panel',
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawCodexHeader(ctx, rect, progress, mobile)
            }
          }),
          boxNode({
            id: 'cs-codex-close',
            style: { width: mobile ? 84 : shortH ? 88 : 108, height: mobile ? 32 : 36 },
            widget: {
              type: 'button',
              label: 'Back',
              onPress: () => closeCodex(s),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawButton(
                ctx, rect, 'Back', st, { variant: 'secondary', icon: 'close', trailing: !vp.showKeycaps || mobile || shortH ? undefined : 'Esc', size: mobile ? 11.5 : 12.5 }
              )
            }
          })
        ]),

        // 3 Tabs: Bestiary | Heroes | Gear & Drops
        row({
          id: 'codex-tab-bar',
          style: { height: tabsH, padding: [3, 4], gap: 4, align: 'center' },
          widget: {
            type: 'panel',
            draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect) => drawSegmentTrack(ctx, rect)
          }
        }, [
          boxNode({
            id: 'cs-codex-tab-enemies',
            style: { grow: 1, height: tabsH - 6 },
            widget: {
              type: 'button',
              label: 'Bestiary',
              selected: s.codexTab === 'enemies',
              onPress: () => selectCodexTab(s, 'enemies'),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawTab(
                ctx, rect, 'Bestiary', { ...st, selected: s.codexTab === 'enemies' },
                { icon: 'skull', count: `${progress.enemiesDiscovered}/${progress.enemiesTotal}` }
              )
            }
          }),
          boxNode({
            id: 'cs-codex-tab-heroes',
            style: { grow: 1, height: tabsH - 6 },
            widget: {
              type: 'button',
              label: 'Heroes',
              selected: s.codexTab === 'heroes',
              onPress: () => selectCodexTab(s, 'heroes'),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawTab(
                ctx, rect, 'Heroes', { ...st, selected: s.codexTab === 'heroes' },
                { icon: 'users', count: `${progress.heroesOwned}/${progress.heroesTotal}` }
              )
            }
          }),
          boxNode({
            id: 'cs-codex-tab-gear',
            style: { grow: 1, height: tabsH - 6 },
            widget: {
              type: 'button',
              label: 'Gear & Drops',
              selected: s.codexTab === 'gear',
              onPress: () => selectCodexTab(s, 'gear'),
              draw: (ctx: CanvasRenderingContext2D, rect: LayoutRect, st: CanvasWidgetDrawState) => drawTab(
                ctx, rect, mobile ? 'Gear' : 'Gear & Drops', { ...st, selected: s.codexTab === 'gear' },
                { icon: 'bag', count: `${progress.equipmentOwned}/${progress.equipmentTotal}` }
              )
            }
          })
        ]),

        bodyNode
      ]),
      ...codexTipNodes
    ])
  }
