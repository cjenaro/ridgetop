import type { BattleWeatherId, EquipSlot, SkillSpec, TimeOfDayId } from '../types.ts'
import { drawStarShape, drawApCrystal, rr } from './primitives.ts'

// ===========================================================================
// Illustrations (tactic card art, skill glyphs, equipment icons)
// ===========================================================================

export function drawTacticIllustration(
  ctx: CanvasRenderingContext2D,
  tacticId: string,
  x: number,
  y: number,
  w: number,
  h: number
) {
  const cx = x + w * 0.5
  const cy = y + h * 0.5
  const s = Math.min(w, h) * 0.44

  ctx.save()
  // Atmospheric art window backdrop
  const bg = ctx.createRadialGradient(cx, cy - s * 0.15, s * 0.12, cx, cy, Math.max(w, h) * 0.78)
  if (tacticId === 'healing_draught') {
    bg.addColorStop(0, '#2a6e54')
    bg.addColorStop(1, '#0d221c')
  } else if (tacticId === 'phoenix_sigil') {
    bg.addColorStop(0, '#a64d14')
    bg.addColorStop(1, '#2b100c')
  } else if (tacticId === 'rally_banner') {
    bg.addColorStop(0, '#783324')
    bg.addColorStop(1, '#240f12')
  } else if (tacticId === 'iron_ward') {
    bg.addColorStop(0, '#33587a')
    bg.addColorStop(1, '#121b2b')
  } else if (tacticId === 'flame_scroll') {
    bg.addColorStop(0, '#8c3114')
    bg.addColorStop(1, '#290d0c')
  } else if (tacticId === 'wind_step') {
    bg.addColorStop(0, '#1e6e73')
    bg.addColorStop(1, '#0c232b')
  } else if (tacticId === 'gale_gust') {
    bg.addColorStop(0, '#1c7c85')
    bg.addColorStop(1, '#0a202c')
  } else if (tacticId === 'frost_nova_scroll') {
    bg.addColorStop(0, '#22598a')
    bg.addColorStop(1, '#0c1c33')
  } else if (tacticId === 'arcane_surge') {
    bg.addColorStop(0, '#5a328a')
    bg.addColorStop(1, '#1a0e30')
  } else if (tacticId === 'lightning_chain') {
    bg.addColorStop(0, '#4c2c82')
    bg.addColorStop(1, '#140c29')
  } else {
    // solar_blessing
    bg.addColorStop(0, '#9e6c19')
    bg.addColorStop(1, '#2e1a0a')
  }
  ctx.fillStyle = bg
  ctx.fillRect(x, y, w, h)

  // Clip artwork neatly inside window
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()

  if (tacticId === 'healing_draught') {
    // Glowing emerald alchemist flask
    ctx.beginPath()
    ctx.arc(cx, cy + s * 0.22, s * 0.68, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(72, 232, 148, 0.22)'
    ctx.fill()

    // Flask body
    ctx.beginPath()
    ctx.arc(cx, cy + s * 0.24, s * 0.56, 0, Math.PI * 2)
    const fl = ctx.createRadialGradient(cx - s * 0.16, cy + s * 0.08, s * 0.06, cx, cy + s * 0.24, s * 0.56)
    fl.addColorStop(0, '#b5ffd8')
    fl.addColorStop(0.5, '#3cd482')
    fl.addColorStop(1, '#135e3a')
    ctx.fillStyle = fl
    ctx.fill()
    ctx.strokeStyle = '#d9ffea'
    ctx.lineWidth = 1.6
    ctx.stroke()

    // Neck + cork
    ctx.fillStyle = '#c8eee0'
    ctx.fillRect(cx - s * 0.18, cy - s * 0.52, s * 0.36, s * 0.3)
    ctx.fillStyle = '#b57b42'
    ctx.fillRect(cx - s * 0.14, cy - s * 0.72, s * 0.28, s * 0.22)
    ctx.strokeStyle = '#5c3818'
    ctx.lineWidth = 1
    ctx.strokeRect(cx - s * 0.14, cy - s * 0.72, s * 0.28, s * 0.22)

    // Healing cross gleam
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(cx - s * 0.07, cy + s * 0.05, s * 0.14, s * 0.38)
    ctx.fillRect(cx - s * 0.19, cy + s * 0.17, s * 0.38, s * 0.14)
    // Sparkles
    drawStarShape(ctx, cx + s * 0.62, cy - s * 0.36, 4.5, 1.8, 4)
    ctx.fillStyle = '#fff4a8'
    ctx.fill()
  } else if (tacticId === 'rally_banner') {
    // Golden war standard banner on spear pole
    ctx.strokeStyle = '#f5d278'
    ctx.lineWidth = 2.4
    ctx.beginPath()
    ctx.moveTo(cx - s * 0.45, cy - s * 0.82)
    ctx.lineTo(cx - s * 0.45, cy + s * 0.85)
    ctx.stroke()
    // Spear finial
    ctx.beginPath()
    ctx.moveTo(cx - s * 0.45, cy - s * 0.96)
    ctx.lineTo(cx - s * 0.32, cy - s * 0.72)
    ctx.lineTo(cx - s * 0.58, cy - s * 0.72)
    ctx.closePath()
    ctx.fillStyle = '#fff1b5'
    ctx.fill()

    // Swallowtail crimson & gold banner
    ctx.beginPath()
    ctx.moveTo(cx - s * 0.42, cy - s * 0.62)
    ctx.quadraticCurveTo(cx + s * 0.12, cy - s * 0.74, cx + s * 0.78, cy - s * 0.56)
    ctx.lineTo(cx + s * 0.46, cy - s * 0.12)
    ctx.lineTo(cx + s * 0.78, cy + s * 0.34)
    ctx.quadraticCurveTo(cx + s * 0.12, cy + s * 0.22, cx - s * 0.42, cy + s * 0.36)
    ctx.closePath()
    const bg2 = ctx.createLinearGradient(cx - s * 0.4, cy - s * 0.6, cx + s * 0.7, cy + s * 0.3)
    bg2.addColorStop(0, '#d93842')
    bg2.addColorStop(0.6, '#9e1c28')
    bg2.addColorStop(1, '#5e0e18')
    ctx.fillStyle = bg2
    ctx.fill()
    ctx.strokeStyle = '#ffda75'
    ctx.lineWidth = 1.6
    ctx.stroke()

    // Golden sun crest on banner
    drawStarShape(ctx, cx + s * 0.05, cy - s * 0.12, s * 0.3, s * 0.13, 6)
    ctx.fillStyle = '#ffe582'
    ctx.fill()
  } else if (tacticId === 'iron_ward') {
    // Radiant winged kite shield
    for (const dir of [-1, 1]) {
      ctx.beginPath()
      ctx.moveTo(cx + dir * s * 0.35, cy - s * 0.22)
      ctx.quadraticCurveTo(cx + dir * s * 0.98, cy - s * 0.65, cx + dir * s * 0.88, cy - s * 0.05)
      ctx.quadraticCurveTo(cx + dir * s * 0.75, cy + s * 0.25, cx + dir * s * 0.35, cy + s * 0.2)
      ctx.closePath()
      ctx.fillStyle = '#8ad8ff'
      ctx.fill()
      ctx.strokeStyle = '#e0f6ff'
      ctx.lineWidth = 1.1
      ctx.stroke()
    }
    // Kite shield body
    ctx.beginPath()
    ctx.moveTo(cx, cy - s * 0.76)
    ctx.lineTo(cx + s * 0.58, cy - s * 0.48)
    ctx.lineTo(cx + s * 0.48, cy + s * 0.22)
    ctx.lineTo(cx, cy + s * 0.78)
    ctx.lineTo(cx - s * 0.48, cy + s * 0.22)
    ctx.lineTo(cx - s * 0.58, cy - s * 0.48)
    ctx.closePath()
    const sg = ctx.createLinearGradient(cx - s * 0.5, cy - s * 0.7, cx + s * 0.5, cy + s * 0.7)
    sg.addColorStop(0, '#e3eef7')
    sg.addColorStop(0.5, '#7e9bb5')
    sg.addColorStop(1, '#324459')
    ctx.fillStyle = sg
    ctx.fill()
    ctx.strokeStyle = '#ffdc7a'
    ctx.lineWidth = 2
    ctx.stroke()
    // Center boss cross
    ctx.strokeStyle = '#ffe9a6'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(cx, cy - s * 0.52)
    ctx.lineTo(cx, cy + s * 0.52)
    ctx.moveTo(cx - s * 0.34, cy - s * 0.08)
    ctx.lineTo(cx + s * 0.34, cy - s * 0.08)
    ctx.stroke()
  } else if (tacticId === 'flame_scroll') {
    // Blazing ember fireball + scroll
    ctx.beginPath()
    ctx.arc(cx, cy + s * 0.1, s * 0.78, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(255, 118, 40, 0.28)'
    ctx.fill()

    // Outer flame tongue
    ctx.beginPath()
    ctx.moveTo(cx, cy - s * 0.85)
    ctx.bezierCurveTo(cx + s * 0.72, cy - s * 0.22, cx + s * 0.68, cy + s * 0.58, cx, cy + s * 0.76)
    ctx.bezierCurveTo(cx - s * 0.68, cy + s * 0.58, cx - s * 0.72, cy - s * 0.22, cx, cy - s * 0.85)
    const fg = ctx.createLinearGradient(cx, cy - s * 0.85, cx, cy + s * 0.75)
    fg.addColorStop(0, '#fff4a3')
    fg.addColorStop(0.42, '#ff8629')
    fg.addColorStop(1, '#b81d18')
    ctx.fillStyle = fg
    ctx.fill()

    // Inner white-hot flame core
    ctx.beginPath()
    ctx.moveTo(cx, cy - s * 0.36)
    ctx.bezierCurveTo(cx + s * 0.34, cy + s * 0.05, cx + s * 0.3, cy + s * 0.5, cx, cy + s * 0.58)
    ctx.bezierCurveTo(cx - s * 0.3, cy + s * 0.5, cx - s * 0.34, cy + s * 0.05, cx, cy - s * 0.36)
    ctx.fillStyle = '#fff9d6'
    ctx.fill()

    // Embers
    for (const [ex, ey, er] of [[-0.58, -0.45, 2.2], [0.56, -0.52, 2.6], [0.64, 0.1, 1.8]]) {
      ctx.beginPath()
      ctx.arc(cx + ex * s, cy + ey * s, er, 0, Math.PI * 2)
      ctx.fillStyle = '#ffd566'
      ctx.fill()
    }
  } else if (tacticId === 'wind_step') {
    // Turquoise feathered gale wing & wind currents
    ctx.strokeStyle = '#7bf5ea'
    ctx.lineWidth = 2
    ctx.lineCap = 'round'
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath()
      ctx.moveTo(cx - s * 0.85, cy + i * s * 0.34)
      ctx.quadraticCurveTo(cx - s * 0.1, cy + i * s * 0.26 - 6, cx + s * 0.42, cy + i * s * 0.3)
      ctx.stroke()
    }
    // Feathered wing
    ctx.beginPath()
    ctx.moveTo(cx - s * 0.45, cy + s * 0.56)
    ctx.quadraticCurveTo(cx - s * 0.15, cy - s * 0.55, cx + s * 0.82, cy - s * 0.68)
    ctx.quadraticCurveTo(cx + s * 0.55, cy - s * 0.05, cx + s * 0.58, cy + s * 0.08)
    ctx.quadraticCurveTo(cx + s * 0.22, cy + s * 0.18, cx + s * 0.28, cy + s * 0.34)
    ctx.quadraticCurveTo(cx - s * 0.1, cy + s * 0.48, cx - s * 0.45, cy + s * 0.56)
    ctx.closePath()
    const wg = ctx.createLinearGradient(cx - s * 0.4, cy + s * 0.5, cx + s * 0.8, cy - s * 0.7)
    wg.addColorStop(0, '#2bb8a8')
    wg.addColorStop(0.6, '#9cfcf2')
    wg.addColorStop(1, '#ffffff')
    ctx.fillStyle = wg
    ctx.fill()
    ctx.strokeStyle = '#0d474a'
    ctx.lineWidth = 1.2
    ctx.stroke()
  } else if (tacticId === 'gale_gust') {
    // Roaring cyan-white cyclone vortex + surging horizontal knockback chevrons
    ctx.beginPath()
    ctx.arc(cx, cy, s * 0.78, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(72, 236, 224, 0.18)'
    ctx.fill()

    // Sweeping gale streams
    ctx.lineCap = 'round'
    for (let i = -1; i <= 1; i++) {
      const yOff = i * s * 0.34
      ctx.strokeStyle = i === 0 ? '#e6ffff' : '#6ef5ea'
      ctx.lineWidth = i === 0 ? 2.6 : 1.9
      ctx.beginPath()
      ctx.moveTo(cx - s * 0.88, cy + yOff + s * 0.1)
      ctx.bezierCurveTo(
        cx - s * 0.28,
        cy + yOff - s * 0.28,
        cx + s * 0.15,
        cy + yOff + s * 0.24,
        cx + s * 0.62,
        cy + yOff - s * 0.04
      )
      ctx.stroke()
    }

    // Twin forward-push wind chevrons (conveying 2-tile knockback!)
    for (let k = 0; k < 2; k++) {
      const ax = cx + s * (0.28 + k * 0.32)
      ctx.strokeStyle = k === 1 ? '#ffffff' : '#9cfcf2'
      ctx.lineWidth = 2.4
      ctx.beginPath()
      ctx.moveTo(ax - s * 0.2, cy - s * 0.32)
      ctx.lineTo(ax + s * 0.12, cy)
      ctx.lineTo(ax - s * 0.2, cy + s * 0.32)
      ctx.stroke()
    }

    // Swirling breeze motes
    for (const [mx, my, mr] of [[-0.56, -0.44, 2.2], [0.05, -0.52, 2.5], [-0.42, 0.48, 2.0], [0.46, 0.46, 1.9]]) {
      ctx.beginPath()
      ctx.arc(cx + mx * s, cy + my * s, mr, 0, Math.PI * 2)
      ctx.fillStyle = '#c8fffb'
      ctx.fill()
    }
  } else if (tacticId === 'frost_nova_scroll') {
    // Ornate 6-point crystal snowflake
    ctx.strokeStyle = '#b5eeff'
    ctx.lineWidth = 2.2
    ctx.lineCap = 'round'
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3
      const ex = cx + Math.cos(a) * s * 0.78
      const ey = cy + Math.sin(a) * s * 0.78
      ctx.beginPath()
      ctx.moveTo(cx, cy)
      ctx.lineTo(ex, ey)
      ctx.stroke()
      const bx = cx + Math.cos(a) * s * 0.46
      const by = cy + Math.sin(a) * s * 0.46
      for (const da of [-0.6, 0.6]) {
        ctx.beginPath()
        ctx.moveTo(bx, by)
        ctx.lineTo(bx + Math.cos(a + da) * s * 0.26, by + Math.sin(a + da) * s * 0.26)
        ctx.stroke()
      }
    }
    drawApCrystal(ctx, cx, cy, s * 0.34, true)
  } else if (tacticId === 'arcane_surge') {
    // Crown Surge: radiant mana crystal burst with orbiting gold crown ring
    ctx.beginPath()
    ctx.ellipse(cx, cy + s * 0.08, s * 0.76, s * 0.28, -0.25, 0, Math.PI * 2)
    ctx.strokeStyle = '#ffd970'
    ctx.lineWidth = 2
    ctx.stroke()

    drawApCrystal(ctx, cx, cy, s * 0.62, true)
    drawStarShape(ctx, cx + s * 0.58, cy - s * 0.48, 5, 2, 4)
    ctx.fillStyle = '#fff3b8'
    ctx.fill()
    drawStarShape(ctx, cx - s * 0.6, cy + s * 0.42, 4.5, 1.8, 4)
    ctx.fillStyle = '#9ce2ff'
    ctx.fill()
  } else if (tacticId === 'lightning_chain') {
    // Storm Decree: glowing amethyst orb with forked lightning bolts
    ctx.beginPath()
    ctx.arc(cx, cy, s * 0.65, 0, Math.PI * 2)
    const lg = ctx.createRadialGradient(cx, cy, s * 0.08, cx, cy, s * 0.65)
    lg.addColorStop(0, '#f2dbff')
    lg.addColorStop(0.5, '#9d5cff')
    lg.addColorStop(1, 'rgba(64, 24, 128, 0)')
    ctx.fillStyle = lg
    ctx.fill()

    // Forked lightning bolt
    ctx.beginPath()
    ctx.moveTo(cx + s * 0.24, cy - s * 0.82)
    ctx.lineTo(cx - s * 0.26, cy - s * 0.06)
    ctx.lineTo(cx + s * 0.12, cy - s * 0.02)
    ctx.lineTo(cx - s * 0.28, cy + s * 0.82)
    ctx.lineTo(cx + s * 0.34, cy + s * 0.02)
    ctx.lineTo(cx - s * 0.04, cy - s * 0.02)
    ctx.closePath()
    ctx.fillStyle = '#fff9c4'
    ctx.fill()
    ctx.strokeStyle = '#7cdbff'
    ctx.lineWidth = 1.4
    ctx.stroke()
  } else if (tacticId === 'taunt_banner') {
    // Vanguard Challenge: crimson-gold aggro crest & radiating battle ring
    ctx.beginPath()
    ctx.arc(cx, cy, s * 0.78, 0, Math.PI * 2)
    ctx.strokeStyle = '#ff6d52'
    ctx.lineWidth = 2.2
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(cx, cy - s * 0.72)
    ctx.lineTo(cx + s * 0.54, cy - s * 0.42)
    ctx.lineTo(cx + s * 0.44, cy + s * 0.24)
    ctx.lineTo(cx, cy + s * 0.74)
    ctx.lineTo(cx - s * 0.44, cy + s * 0.24)
    ctx.lineTo(cx - s * 0.54, cy - s * 0.42)
    ctx.closePath()
    const tg = ctx.createLinearGradient(cx, cy - s * 0.7, cx, cy + s * 0.7)
    tg.addColorStop(0, '#ff7354')
    tg.addColorStop(0.55, '#b82525')
    tg.addColorStop(1, '#5e1118')
    ctx.fillStyle = tg
    ctx.fill()
    ctx.strokeStyle = '#ffdb73'
    ctx.lineWidth = 2
    ctx.stroke()
    drawStarShape(ctx, cx, cy - s * 0.04, s * 0.28, s * 0.12, 4)
    ctx.fillStyle = '#fff0a6'
    ctx.fill()
  } else if (tacticId === 'venom_vial') {
    // Venom Flask: bubbling acid-green & toxic-violet alchemical bottle
    ctx.beginPath()
    ctx.arc(cx, cy + s * 0.16, s * 0.62, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(130, 255, 72, 0.22)'
    ctx.fill()
    ctx.beginPath()
    ctx.arc(cx, cy + s * 0.20, s * 0.48, 0, Math.PI * 2)
    const vg = ctx.createRadialGradient(cx - s * 0.12, cy + s * 0.08, s * 0.05, cx, cy + s * 0.2, s * 0.52)
    vg.addColorStop(0, '#e0ff8c')
    vg.addColorStop(0.55, '#68d92e')
    vg.addColorStop(1, '#265c14')
    ctx.fillStyle = vg
    ctx.fill()
    ctx.strokeStyle = '#d49eff'
    ctx.lineWidth = 1.8
    ctx.stroke()
    rr(ctx, cx - s * 0.16, cy - s * 0.54, s * 0.32, s * 0.34, 3)
    ctx.fillStyle = '#c8f0c0'
    ctx.fill()
    ctx.strokeStyle = '#1d3616'
    ctx.lineWidth = 1.4
    ctx.stroke()
    for (const [bx, by, br, col] of [[-0.42, -0.34, 3.2, '#a3ff5c'], [0.44, -0.42, 2.8, '#c578ff'], [0.24, -0.68, 2.2, '#b8ff7a']] as const) {
      ctx.beginPath()
      ctx.arc(cx + bx * s, cy + by * s, br, 0, Math.PI * 2)
      ctx.fillStyle = col
      ctx.fill()
    }
  } else {
    // solar_blessing: radiant golden sunflare crown
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6
      ctx.beginPath()
      ctx.moveTo(cx, cy)
      ctx.lineTo(cx + Math.cos(a) * s * 0.92, cy + Math.sin(a) * s * 0.92)
      ctx.strokeStyle = i % 2 === 0 ? 'rgba(255, 224, 118, 0.55)' : 'rgba(255, 180, 62, 0.28)'
      ctx.lineWidth = i % 2 === 0 ? 2.4 : 1.2
      ctx.stroke()
    }
    ctx.beginPath()
    ctx.arc(cx, cy, s * 0.44, 0, Math.PI * 2)
    const sg = ctx.createRadialGradient(cx, cy, s * 0.05, cx, cy, s * 0.44)
    sg.addColorStop(0, '#ffffff')
    sg.addColorStop(0.5, '#ffe06b')
    sg.addColorStop(1, '#d47c15')
    ctx.fillStyle = sg
    ctx.fill()
    // Mini crown silhouette on top
    ctx.beginPath()
    ctx.moveTo(cx - s * 0.45, cy + s * 0.15)
    ctx.lineTo(cx - s * 0.52, cy - s * 0.35)
    ctx.lineTo(cx - s * 0.18, cy - s * 0.05)
    ctx.lineTo(cx, cy - s * 0.48)
    ctx.lineTo(cx + s * 0.18, cy - s * 0.05)
    ctx.lineTo(cx + s * 0.52, cy - s * 0.35)
    ctx.lineTo(cx + s * 0.45, cy + s * 0.15)
    ctx.closePath()
    ctx.fillStyle = '#fff0b2'
    ctx.fill()
    ctx.strokeStyle = '#6e3d0a'
    ctx.lineWidth = 1.3
    ctx.stroke()
  }
  if (tacticId === 'phoenix_sigil') {
    // Rising phoenix feather wings framing the radiant sun core
    ctx.beginPath()
    ctx.moveTo(cx, cy + s * 0.35)
    ctx.quadraticCurveTo(cx - s * 0.85, cy + s * 0.05, cx - s * 0.72, cy - s * 0.62)
    ctx.quadraticCurveTo(cx - s * 0.25, cy - s * 0.22, cx, cy - s * 0.68)
    ctx.quadraticCurveTo(cx + s * 0.25, cy - s * 0.22, cx + s * 0.72, cy - s * 0.62)
    ctx.quadraticCurveTo(cx + s * 0.85, cy + s * 0.05, cx, cy + s * 0.35)
    ctx.closePath()
    ctx.fillStyle = 'rgba(255, 196, 72, 0.86)'
    ctx.fill()
    ctx.strokeStyle = '#fff4c2'
    ctx.lineWidth = 1.5
    ctx.stroke()
  }

  ctx.restore()
}

export function drawSkillIcon(
  ctx: CanvasRenderingContext2D,
  kind: 'strike' | SkillSpec['vfx'],
  skillId: string,
  cx: number,
  cy: number,
  r: number
) {
  ctx.save()
  if (kind === 'strike' || skillId === 'solar_cleave' || skillId === 'aegis_judgment' || skillId === 'solar_slash' || skillId === 'crownbreaker' || skillId === 'radiant_tempest') {
    // Diagonal steel/gold sword slash
    ctx.strokeStyle = kind === 'strike' ? '#e8f0f7' : '#ffe073'
    ctx.lineWidth = 2.6
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(cx - r * 0.65, cy + r * 0.65)
    ctx.lineTo(cx + r * 0.72, cy - r * 0.72)
    ctx.stroke()
    // Crossguard
    ctx.strokeStyle = '#e8b343'
    ctx.lineWidth = 2.4
    ctx.beginPath()
    ctx.moveTo(cx - r * 0.52, cy + r * 0.14)
    ctx.lineTo(cx - r * 0.14, cy + r * 0.52)
    ctx.stroke()
    if (skillId !== 'strike') {
      // Radiant slash crescent
      ctx.beginPath()
      ctx.arc(cx, cy, r * 0.72, -Math.PI * 0.75, Math.PI * 0.15)
      ctx.strokeStyle = '#ffcb57'
      ctx.lineWidth = 1.8
      ctx.stroke()
    }
  } else if (kind === 'slash' || skillId === 'shield_bash') {
    // Shield + impact lines
    ctx.beginPath()
    ctx.moveTo(cx, cy - r * 0.72)
    ctx.lineTo(cx + r * 0.58, cy - r * 0.42)
    ctx.lineTo(cx + r * 0.46, cy + r * 0.25)
    ctx.lineTo(cx, cy + r * 0.76)
    ctx.lineTo(cx - r * 0.46, cy + r * 0.25)
    ctx.lineTo(cx - r * 0.58, cy - r * 0.42)
    ctx.closePath()
    ctx.fillStyle = '#8aa8c2'
    ctx.fill()
    ctx.strokeStyle = '#ffe082'
    ctx.lineWidth = 1.5
    ctx.stroke()
  } else if (kind === 'arrow') {
    // Drawn bow & arrow
    ctx.strokeStyle = '#d9a45b'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.arc(cx - r * 0.12, cy, r * 0.68, -Math.PI * 0.45, Math.PI * 0.45)
    ctx.stroke()
    ctx.strokeStyle = '#e6f5ff'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(cx - r * 0.65, cy + r * 0.35)
    ctx.lineTo(cx + r * 0.7, cy - r * 0.45)
    ctx.stroke()
    ctx.fillStyle = '#ffe27a'
    ctx.beginPath()
    ctx.moveTo(cx + r * 0.82, cy - r * 0.52)
    ctx.lineTo(cx + r * 0.42, cy - r * 0.5)
    ctx.lineTo(cx + r * 0.62, cy - r * 0.16)
    ctx.closePath()
    ctx.fill()
  } else if (kind === 'fire') {
    // Blazing flame icon
    ctx.beginPath()
    ctx.moveTo(cx, cy - r * 0.82)
    ctx.bezierCurveTo(cx + r * 0.72, cy - r * 0.15, cx + r * 0.62, cy + r * 0.65, cx, cy + r * 0.78)
    ctx.bezierCurveTo(cx - r * 0.62, cy + r * 0.65, cx - r * 0.72, cy - r * 0.15, cx, cy - r * 0.82)
    ctx.fillStyle = '#ff7d2e'
    ctx.fill()
    ctx.beginPath()
    ctx.arc(cx, cy + r * 0.24, r * 0.3, 0, Math.PI * 2)
    ctx.fillStyle = '#fff2a6'
    ctx.fill()
  } else if (kind === 'frost') {
    // Six-point frost crystal
    ctx.strokeStyle = '#8ce6ff'
    ctx.lineWidth = 2
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3
      ctx.beginPath()
      ctx.moveTo(cx, cy)
      ctx.lineTo(cx + Math.cos(a) * r * 0.78, cy + Math.sin(a) * r * 0.78)
      ctx.stroke()
    }
    ctx.beginPath()
    ctx.arc(cx, cy, r * 0.24, 0, Math.PI * 2)
    ctx.fillStyle = '#ffffff'
    ctx.fill()
  } else if (kind === 'holy') {
    // Radiant golden sun / chalice cross
    drawStarShape(ctx, cx, cy, r * 0.78, r * 0.32, 4)
    ctx.fillStyle = '#ffe173'
    ctx.fill()
    ctx.beginPath()
    ctx.arc(cx, cy, r * 0.24, 0, Math.PI * 2)
    ctx.fillStyle = '#ffffff'
    ctx.fill()
  } else if (kind === 'shadow') {
    // Twin crescent violet daggers
    ctx.strokeStyle = '#c880ff'
    ctx.lineWidth = 2.4
    ctx.beginPath()
    ctx.arc(cx, cy, r * 0.62, -Math.PI * 0.8, Math.PI * 0.25)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(cx - r * 0.55, cy + r * 0.55)
    ctx.lineTo(cx + r * 0.65, cy - r * 0.65)
    ctx.strokeStyle = '#f0d8ff'
    ctx.stroke()
  } else {
    // arcane orb & star
    ctx.beginPath()
    ctx.arc(cx, cy, r * 0.55, 0, Math.PI * 2)
    ctx.fillStyle = '#5bb8ff'
    ctx.fill()
    ctx.strokeStyle = '#e0f6ff'
    ctx.lineWidth = 1.6
    ctx.stroke()
    drawStarShape(ctx, cx, cy, r * 0.4, r * 0.16, 4)
    ctx.fillStyle = '#ffffff'
    ctx.fill()
  }
  ctx.restore()
}

export function drawEquipIcon(
  ctx: CanvasRenderingContext2D,
  slot: EquipSlot,
  equipId: string,
  accentHex: string,
  cx: number,
  cy: number,
  r: number
) {
  ctx.save()
  if (slot === 'weapon') {
    if (equipId.includes('bow')) {
      ctx.strokeStyle = accentHex
      ctx.lineWidth = 2.4
      ctx.beginPath()
      ctx.arc(cx - r * 0.15, cy, r * 0.72, -Math.PI * 0.45, Math.PI * 0.45)
      ctx.stroke()
      ctx.strokeStyle = '#e8f4ff'
      ctx.lineWidth = 1.6
      ctx.beginPath()
      ctx.moveTo(cx - r * 0.5, cy + r * 0.25)
      ctx.lineTo(cx + r * 0.7, cy - r * 0.35)
      ctx.stroke()
    } else if (equipId.includes('wand') || equipId.includes('staff')) {
      ctx.strokeStyle = '#a87c4b'
      ctx.lineWidth = 2.5
      ctx.beginPath()
      ctx.moveTo(cx - r * 0.65, cy + r * 0.65)
      ctx.lineTo(cx + r * 0.48, cy - r * 0.48)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(cx + r * 0.5, cy - r * 0.5, r * 0.32, 0, Math.PI * 2)
      ctx.fillStyle = accentHex
      ctx.fill()
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = 1.1
      ctx.stroke()
    } else if (equipId.includes('spear')) {
      ctx.strokeStyle = '#c49456'
      ctx.lineWidth = 2.3
      ctx.beginPath()
      ctx.moveTo(cx - r * 0.7, cy + r * 0.7)
      ctx.lineTo(cx + r * 0.5, cy - r * 0.5)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(cx + r * 0.82, cy - r * 0.82)
      ctx.lineTo(cx + r * 0.2, cy - r * 0.55)
      ctx.lineTo(cx + r * 0.55, cy - r * 0.2)
      ctx.closePath()
      ctx.fillStyle = accentHex
      ctx.fill()
    } else {
      // Sword / Crownblade
      ctx.strokeStyle = accentHex
      ctx.lineWidth = 3.2
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.moveTo(cx - r * 0.58, cy + r * 0.58)
      ctx.lineTo(cx + r * 0.68, cy - r * 0.68)
      ctx.stroke()
      ctx.strokeStyle = '#ffe38a'
      ctx.lineWidth = 2.4
      ctx.beginPath()
      ctx.moveTo(cx - r * 0.5, cy + r * 0.08)
      ctx.lineTo(cx - r * 0.08, cy + r * 0.5)
      ctx.stroke()
    }
  } else if (slot === 'armor') {
    if (equipId.includes('cloak') || equipId.includes('garb')) {
      // Flowing ranger cloak / shroud
      ctx.beginPath()
      ctx.moveTo(cx, cy - r * 0.72)
      ctx.lineTo(cx + r * 0.62, cy + r * 0.65)
      ctx.quadraticCurveTo(cx, cy + r * 0.45, cx - r * 0.62, cy + r * 0.65)
      ctx.closePath()
      ctx.fillStyle = accentHex
      ctx.fill()
      ctx.strokeStyle = '#ffe6a3'
      ctx.lineWidth = 1.4
      ctx.stroke()
    } else if (equipId.includes('robe') || equipId.includes('vestment') || equipId.includes('raiment') || equipId.includes('mantle')) {
      // Arcane robe with flared sleeves and gold collar trim
      ctx.beginPath()
      ctx.moveTo(cx - r * 0.28, cy - r * 0.72)
      ctx.lineTo(cx + r * 0.28, cy - r * 0.72)
      ctx.lineTo(cx + r * 0.72, cy - r * 0.15)
      ctx.lineTo(cx + r * 0.46, cy - r * 0.02)
      ctx.lineTo(cx + r * 0.56, cy + r * 0.76)
      ctx.lineTo(cx - r * 0.56, cy + r * 0.76)
      ctx.lineTo(cx - r * 0.46, cy - r * 0.02)
      ctx.lineTo(cx - r * 0.72, cy - r * 0.15)
      ctx.closePath()
      ctx.fillStyle = accentHex
      ctx.fill()
      ctx.strokeStyle = '#ffe6a3'
      ctx.lineWidth = 1.3
      ctx.stroke()
      ctx.strokeStyle = '#fff1b8'
      ctx.lineWidth = 1.6
      ctx.beginPath()
      ctx.moveTo(cx, cy - r * 0.58)
      ctx.lineTo(cx, cy + r * 0.72)
      ctx.stroke()
    } else {
      // Cuirass / Breastplate / Light Jerkin
      ctx.beginPath()
      ctx.moveTo(cx - r * 0.55, cy - r * 0.65)
      ctx.lineTo(cx - r * 0.2, cy - r * 0.45)
      ctx.lineTo(cx + r * 0.2, cy - r * 0.45)
      ctx.lineTo(cx + r * 0.55, cy - r * 0.65)
      ctx.lineTo(cx + r * 0.65, cy - r * 0.1)
      ctx.lineTo(cx + r * 0.45, cy + r * 0.68)
      ctx.lineTo(cx, cy + r * 0.8)
      ctx.lineTo(cx - r * 0.45, cy + r * 0.68)
      ctx.lineTo(cx - r * 0.65, cy - r * 0.1)
      ctx.closePath()
      ctx.fillStyle = accentHex
      ctx.fill()
      ctx.strokeStyle = '#ffe6a3'
      ctx.lineWidth = 1.4
      ctx.stroke()
    }
  } else {
    if (equipId.includes('boots')) {
      // Winged Strider Boot
      ctx.beginPath()
      ctx.moveTo(cx - r * 0.35, cy - r * 0.62)
      ctx.lineTo(cx + r * 0.12, cy - r * 0.62)
      ctx.lineTo(cx + r * 0.18, cy + r * 0.2)
      ctx.lineTo(cx + r * 0.7, cy + r * 0.35)
      ctx.lineTo(cx + r * 0.7, cy + r * 0.68)
      ctx.lineTo(cx - r * 0.45, cy + r * 0.68)
      ctx.closePath()
      ctx.fillStyle = accentHex
      ctx.fill()
      ctx.strokeStyle = '#ffe6a3'
      ctx.lineWidth = 1.3
      ctx.stroke()
    } else if (equipId.includes('signet')) {
      // Gold Signet Ring
      ctx.beginPath()
      ctx.arc(cx, cy + r * 0.1, r * 0.52, 0, Math.PI * 2)
      ctx.strokeStyle = '#ffd96b'
      ctx.lineWidth = 3.2
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(cx, cy - r * 0.42, r * 0.24, 0, Math.PI * 2)
      ctx.fillStyle = accentHex
      ctx.fill()
    } else {
      // Radiant Amulet / Crest / Heart of Solis
      drawStarShape(ctx, cx, cy, r * 0.7, r * 0.36, 6)
      ctx.fillStyle = accentHex
      ctx.fill()
      ctx.strokeStyle = '#fff3c4'
      ctx.lineWidth = 1.3
      ctx.stroke()
    }
  }
  ctx.restore()
}

/** Crisp vector icon for Crownshard Dynamic Weather & Time-of-Day badges. */
export function drawWeatherIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  weather: BattleWeatherId,
  timeOfDay: TimeOfDayId = 'day'
): void {
  const r = size * 0.44
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  if (weather === 'clear') {
    if (timeOfDay === 'night') {
      ctx.fillStyle = '#d4e2ff'
      ctx.beginPath()
      ctx.arc(cx, cy, r * 0.78, 0.35, Math.PI * 1.85)
      ctx.arc(cx + r * 0.35, cy - r * 0.16, r * 0.56, Math.PI * 1.65, 0.55, true)
      ctx.closePath()
      ctx.fill()
    } else {
      ctx.strokeStyle = timeOfDay === 'dusk' ? '#ff9d5c' : '#ffe17d'
      ctx.fillStyle = timeOfDay === 'dusk' ? '#ffb06b' : '#ffe885'
      ctx.lineWidth = Math.max(1.3, size * 0.1)
      ctx.beginPath()
      ctx.arc(cx, cy, r * 0.46, 0, Math.PI * 2)
      ctx.fill()
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2
        ctx.beginPath()
        ctx.moveTo(cx + Math.cos(a) * r * 0.66, cy + Math.sin(a) * r * 0.66)
        ctx.lineTo(cx + Math.cos(a) * r * 0.98, cy + Math.sin(a) * r * 0.98)
        ctx.stroke()
      }
    }
    ctx.restore()
    return
  }

  if (weather === 'rain') {
    // Cloud puff
    ctx.fillStyle = '#9ec6e6'
    ctx.beginPath()
    ctx.arc(cx - r * 0.28, cy - r * 0.12, r * 0.42, 0, Math.PI * 2)
    ctx.arc(cx + r * 0.12, cy - r * 0.28, r * 0.48, 0, Math.PI * 2)
    ctx.arc(cx + r * 0.44, cy - r * 0.08, r * 0.34, 0, Math.PI * 2)
    ctx.fill()
    // Slanted raindrops
    ctx.strokeStyle = '#69c9ff'
    ctx.lineWidth = Math.max(1.4, size * 0.1)
    for (const dx of [-0.42, 0.02, 0.44]) {
      ctx.beginPath()
      ctx.moveTo(cx + dx * r, cy + r * 0.32)
      ctx.lineTo(cx + (dx - 0.18) * r, cy + r * 0.84)
      ctx.stroke()
    }
    ctx.restore()
    return
  }

  if (weather === 'blizzard') {
    // 6-point frost crystal snowflake
    ctx.strokeStyle = '#a8f0ff'
    ctx.lineWidth = Math.max(1.4, size * 0.1)
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI
      const dx = Math.cos(a) * r * 0.92
      const dy = Math.sin(a) * r * 0.92
      ctx.beginPath()
      ctx.moveTo(cx - dx, cy - dy)
      ctx.lineTo(cx + dx, cy + dy)
      ctx.stroke()
    }
    ctx.fillStyle = '#e6fbff'
    ctx.beginPath()
    ctx.arc(cx, cy, r * 0.24, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
    return
  }

  // Dusk: setting sun half-disc + horizon bar + twilight star
  ctx.fillStyle = '#ff9c63'
  ctx.beginPath()
  ctx.arc(cx, cy + r * 0.2, r * 0.62, Math.PI, Math.PI * 2)
  ctx.closePath()
  ctx.fill()
  ctx.strokeStyle = '#ffd18c'
  ctx.lineWidth = Math.max(1.4, size * 0.1)
  ctx.beginPath()
  ctx.moveTo(cx - r * 0.92, cy + r * 0.28)
  ctx.lineTo(cx + r * 0.92, cy + r * 0.28)
  ctx.stroke()
  ctx.fillStyle = '#e2b8ff'
  ctx.beginPath()
  ctx.arc(cx + r * 0.56, cy - r * 0.52, r * 0.18, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}
