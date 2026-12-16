/**
 * Crownshard Core-Verb Benchmark Lab
 *
 * Tests the SAME 7x6 elevated skirmish ("The Broken Causeway") under three crisp,
 * deterministic core-verb anchors — inspired by FFT, Disgaea, and Spatial Chess —
 * evaluated with an automated Dual-Agent Solver (Naive Greedy vs. Tactical Search),
 * Order-of-Operations Sensitivity, and Solution Breadth (Autonomy).
 */

type Team = 'ally' | 'enemy'
type VerbId = 'fft_timeline' | 'disgaea_throw_geo' | 'spatial_telegraph'

interface Coord {
  readonly col: number
  readonly row: number
}

interface LabUnit {
  readonly id: string
  readonly name: string
  readonly team: Team
  readonly role: 'vanguard' | 'striker' | 'caster' | 'brute' | 'archer' | 'pyro'
  col: number
  row: number
  hp: number
  readonly maxHp: number
  readonly atk: number
  readonly move: number
  readonly range: number
  // FFT anchor fields
  ct: number
  readonly speed: number
  charging?: {
    readonly skillName: string
    readonly targetCol: number
    readonly targetRow: number
    readonly radius: number
    readonly dmg: number
    ticksLeft: number
  }
  // Spatial Chess anchor fields
  telegraph?: {
    readonly kind: 'line' | 'melee' | 'aoe'
    readonly targetCol: number
    readonly targetRow: number
    readonly dmg: number
  }
  acted: boolean
}

type TileRule = 'none' | 'invincible' | 'amplify2x' | 'hazard'

interface GeoShard {
  readonly id: string
  readonly rule: TileRule
  col: number
  row: number
  alive: boolean
}

interface LabBoard {
  readonly verb: VerbId
  readonly cols: number
  readonly rows: number
  readonly heights: readonly (readonly number[])[]
  readonly pits: readonly string[] // "col,row" impassable chasm/water (fatal if knocked in)
  // Disgaea Geo color zones: 0 = neutral, 1 = blue, 2 = red
  readonly geoColor: readonly (readonly number[])[]
  geoZoneRule: Record<number, TileRule>
  shards: GeoShard[]
  units: LabUnit[]
  turn: number
  comboOnTarget: Record<string, number>
  log: string[]
}

interface ActionStep {
  readonly unitId: string
  readonly label: string
  readonly strategyTag: string
  readonly apply: (board: LabBoard) => boolean
}

interface EvaluationReport {
  readonly verb: VerbId
  readonly title: string
  readonly naiveOutcome: string
  readonly tacticalOutcome: string
  readonly distinctWinningLines: number
  readonly orderSensitive: boolean
  readonly orderSwapOutcome: string
  readonly sampleWinningTranscript: readonly string[]
  readonly sampleNaiveTranscript: readonly string[]
}

function keyOf(col: number, row: number): string {
  return `${col},${row}`
}

function manhattan(c1: number, r1: number, c2: number, r2: number): number {
  return Math.abs(c1 - c2) + Math.abs(r1 - r2)
}

function inBounds(board: LabBoard, col: number, row: number): boolean {
  return col >= 0 && col < board.cols && row >= 0 && row < board.rows
}

function isPit(board: LabBoard, col: number, row: number): boolean {
  return board.pits.includes(keyOf(col, row))
}

function unitAt(board: LabBoard, col: number, row: number): LabUnit | undefined {
  return board.units.find(u => u.hp > 0 && u.col === col && u.row === row)
}

function shardAt(board: LabBoard, col: number, row: number): GeoShard | undefined {
  return board.shards.find(s => s.alive && s.col === col && s.row === row)
}

function cloneBoard(b: LabBoard): LabBoard {
  return {
    verb: b.verb,
    cols: b.cols,
    rows: b.rows,
    heights: b.heights,
    pits: b.pits,
    geoColor: b.geoColor,
    geoZoneRule: { ...b.geoZoneRule },
    shards: b.shards.map(s => ({ ...s })),
    units: b.units.map(u => ({
      ...u,
      ...(u.charging ? { charging: { ...u.charging } } : {}),
      ...(u.telegraph ? { telegraph: { ...u.telegraph } } : {})
    })),
    turn: b.turn,
    comboOnTarget: { ...b.comboOnTarget },
    log: b.log.slice()
  }
}

function recomputeGeoRules(board: LabBoard): void {
  const rules: Record<number, TileRule> = { 0: 'none', 1: 'none', 2: 'none' }
  for (const shard of board.shards) {
    if (!shard.alive) continue
    const color = board.geoColor[shard.row]?.[shard.col] ?? 0
    if (color > 0) {
      // Invincible dominates a zone until lifted/removed!
      if (rules[color] !== 'invincible') {
        rules[color] = shard.rule
      }
    }
  }
  board.geoZoneRule = rules
}

function tileRuleAt(board: LabBoard, col: number, row: number): TileRule {
  const color = board.geoColor[row]?.[col] ?? 0
  return board.geoZoneRule[color] ?? 'none'
}

function reachableTiles(board: LabBoard, unit: LabUnit): Coord[] {
  const out: Coord[] = [{ col: unit.col, row: unit.row }]
  const dist = new Map<string, number>([[keyOf(unit.col, unit.row), 0]])
  const q: { col: number; row: number; d: number }[] = [{ col: unit.col, row: unit.row, d: 0 }]
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const
  let head = 0
  while (head < q.length) {
    const cur = q[head++]
    if (cur.d >= unit.move) continue
    const h0 = board.heights[cur.row][cur.col]
    for (const [dc, dr] of dirs) {
      const nc = cur.col + dc
      const nr = cur.row + dr
      if (!inBounds(board, nc, nr) || isPit(board, nc, nr)) continue
      const h1 = board.heights[nr][nc]
      if (Math.abs(h1 - h0) > 1) continue
      if (unitAt(board, nc, nr) || shardAt(board, nc, nr)) continue
      const k = keyOf(nc, nr)
      if (!dist.has(k)) {
        dist.set(k, cur.d + 1)
        out.push({ col: nc, row: nr })
        q.push({ col: nc, row: nr, d: cur.d + 1 })
      }
    }
  }
  return out
}

// ============================================================================
// Shared 7x6 Elevated Map: "The Broken Causeway"
//   Left ridge (cols 0-1, h=1), sunken bridge/chasm center (cols 2-4, pits at top/bottom),
//   High citadel platform right (cols 4-6, h=2)
// ============================================================================

const CAUSEWAY_HEIGHTS: readonly (readonly number[])[] = [
  [1, 1, 0, 0, 1, 2, 2],
  [1, 1, 1, 1, 1, 2, 2],
  [1, 1, 1, 1, 1, 1, 2],
  [1, 1, 1, 1, 1, 2, 2],
  [1, 1, 0, 0, 1, 2, 2],
  [1, 1, 0, 0, 1, 1, 2]
]

const CAUSEWAY_PITS: readonly string[] = ['2,0', '3,0', '2,4', '3,4', '2,5', '3,5']

// Disgaea Geo Color Zones: 1 = Blue (Enemy fortress tiles), 2 = Red (Center bridge kill-zone)
const CAUSEWAY_GEO_COLORS: readonly (readonly number[])[] = [
  [0, 0, 0, 0, 1, 1, 1],
  [0, 0, 2, 2, 1, 1, 1],
  [0, 0, 2, 2, 1, 1, 1],
  [0, 0, 2, 2, 1, 1, 1],
  [0, 0, 0, 0, 1, 1, 1],
  [0, 0, 0, 0, 0, 0, 0]
]

function createBenchmarkBoard(verb: VerbId): LabBoard {
  if (verb === 'fft_timeline') {
    // FFT Verb: Enemy Pyro is CHARGING a lethal 5-DMG 3x3 Flare on (2,2) resolving at end of enemy phase!
    // Enemy Brute guards the bridge (4,2) with 6 HP; Enemy Archer perches at high ground (5,1, h=2) with 4 HP.
    // Allies: Aldric (Vanguard, Push/Bash), Lyra (Archer, High-ground snipe), Vesper (Caster, Haste/Shove-Bolt).
    // Crisp numbers: Allies have 5-7 HP. If Pyro's Flare resolves uncontested, it wipes the clustered squad!
    return {
      verb,
      cols: 7,
      rows: 6,
      heights: CAUSEWAY_HEIGHTS,
      pits: CAUSEWAY_PITS,
      geoColor: CAUSEWAY_GEO_COLORS,
      geoZoneRule: { 0: 'none', 1: 'none', 2: 'none' },
      shards: [],
      turn: 1,
      comboOnTarget: {},
      log: [],
      units: [
        { id: 'aldric', name: 'Aldric', team: 'ally', role: 'vanguard', col: 1, row: 2, hp: 7, maxHp: 7, atk: 2, move: 3, range: 1, ct: 100, speed: 10, acted: false },
        { id: 'lyra', name: 'Lyra', team: 'ally', role: 'striker', col: 1, row: 1, hp: 5, maxHp: 5, atk: 2, move: 3, range: 3, ct: 100, speed: 12, acted: false },
        { id: 'vesper', name: 'Vesper', team: 'ally', role: 'caster', col: 1, row: 3, hp: 5, maxHp: 5, atk: 2, move: 3, range: 3, ct: 100, speed: 11, acted: false },
        { id: 'brute', name: 'Iron Brute', team: 'enemy', role: 'brute', col: 3, row: 2, hp: 6, maxHp: 6, atk: 3, move: 2, range: 1, ct: 60, speed: 8, acted: false },
        { id: 'archer', name: 'Ridge Sniper', team: 'enemy', role: 'archer', col: 5, row: 1, hp: 4, maxHp: 4, atk: 3, move: 2, range: 3, ct: 70, speed: 10, acted: false },
        {
          id: 'pyro', name: 'Ash Pyro', team: 'enemy', role: 'pyro', col: 4, row: 2, hp: 4, maxHp: 4, atk: 2, move: 2, range: 3, ct: 85, speed: 9, acted: false,
          charging: { skillName: 'Solar Flare (3x3)', targetCol: 2, targetRow: 2, radius: 1, dmg: 5, ticksLeft: 1 }
        }
      ]
    }
  }

  if (verb === 'disgaea_throw_geo') {
    // Disgaea Verb: Blue fortress tiles are INVINCIBLE because of the Blue Invincible Shard at (4,1)!
    // Red bridge tiles have an AMPLIFY 2x Shard at (2,3).
    // Two enemies sit inside the Blue Invincible zone (Brute 8 HP at (4,2), Pyro 5 HP at (5,2)).
    // Naive Greedy attacks invincible enemies for 0 DMG and gets slaughtered!
    // Tactical player can:
    //   Line 1: Lift & Throw the Invincible Shard off Blue (or onto Red -> Geo Rewrite!), then Combo-chain enemies!
    //   Line 2: Lift & Throw enemies OUT of Blue onto the 2x Red bridge, then 3-hit Combo-burst (1x -> 2x -> 3x)!
    //   Line 3: Human-throw Aldric/Lyra across to destroy/relocate the shard & sweep!
    const board: LabBoard = {
      verb,
      cols: 7,
      rows: 6,
      heights: CAUSEWAY_HEIGHTS,
      pits: CAUSEWAY_PITS,
      geoColor: CAUSEWAY_GEO_COLORS,
      geoZoneRule: { 0: 'none', 1: 'invincible', 2: 'amplify2x' },
      shards: [
        { id: 'shard_inv', rule: 'invincible', col: 4, row: 1, alive: true },
        { id: 'shard_amp', rule: 'amplify2x', col: 2, row: 3, alive: true }
      ],
      turn: 1,
      comboOnTarget: {},
      log: [],
      units: [
        { id: 'aldric', name: 'Aldric', team: 'ally', role: 'vanguard', col: 1, row: 2, hp: 7, maxHp: 7, atk: 2, move: 3, range: 1, ct: 100, speed: 10, acted: false },
        { id: 'lyra', name: 'Lyra', team: 'ally', role: 'striker', col: 1, row: 1, hp: 5, maxHp: 5, atk: 2, move: 3, range: 3, ct: 100, speed: 12, acted: false },
        { id: 'vesper', name: 'Vesper', team: 'ally', role: 'caster', col: 1, row: 3, hp: 5, maxHp: 5, atk: 2, move: 3, range: 3, ct: 100, speed: 11, acted: false },
        { id: 'brute', name: 'Iron Brute', team: 'enemy', role: 'brute', col: 4, row: 2, hp: 8, maxHp: 8, atk: 4, move: 2, range: 1, ct: 60, speed: 8, acted: false },
        { id: 'pyro', name: 'Ash Pyro', team: 'enemy', role: 'pyro', col: 5, row: 2, hp: 5, maxHp: 5, atk: 4, move: 2, range: 3, ct: 70, speed: 10, acted: false }
      ]
    }
    recomputeGeoRules(board)
    return board
  }

  // Spatial Chess Verb (Telegraphed Intent + Decisive Displacement & Friendly Fire):
  //   - Brute (6 HP at 3,2) telegraphs a 4-DMG heavy cleave onto (2,2)
  //   - Sniper (4 HP at 5,1, h=2) telegraphs a 4-DMG piercing line West across row 1 toward (1,1)
  //   - Pyro (5 HP at 4,3) telegraphs a 4-DMG fire blast onto (3,3)
  //   Pits sit at (2,0),(3,0),(2,4),(3,4)!
  //   Push/Pull/Swap deals +2 collision DMG, instant pit KO, AND redirects telegraphed attacks into friendly fire!
  return {
    verb,
    cols: 7,
    rows: 6,
    heights: CAUSEWAY_HEIGHTS,
    pits: CAUSEWAY_PITS,
    geoColor: CAUSEWAY_GEO_COLORS,
    geoZoneRule: { 0: 'none', 1: 'none', 2: 'none' },
    shards: [],
    turn: 1,
    comboOnTarget: {},
    log: [],
    units: [
      { id: 'aldric', name: 'Aldric', team: 'ally', role: 'vanguard', col: 1, row: 2, hp: 6, maxHp: 6, atk: 2, move: 3, range: 1, ct: 100, speed: 10, acted: false },
      { id: 'lyra', name: 'Lyra', team: 'ally', role: 'striker', col: 1, row: 1, hp: 4, maxHp: 4, atk: 2, move: 3, range: 3, ct: 100, speed: 12, acted: false },
      { id: 'vesper', name: 'Vesper', team: 'ally', role: 'caster', col: 1, row: 3, hp: 4, maxHp: 4, atk: 2, move: 3, range: 3, ct: 100, speed: 11, acted: false },
      {
        id: 'brute', name: 'Iron Brute', team: 'enemy', role: 'brute', col: 3, row: 2, hp: 7, maxHp: 7, atk: 5, move: 2, range: 1, ct: 60, speed: 8, acted: false,
        telegraph: { kind: 'melee', targetCol: 2, targetRow: 2, dmg: 5 }
      },
      {
        id: 'archer', name: 'Ridge Sniper', team: 'enemy', role: 'archer', col: 5, row: 1, hp: 5, maxHp: 5, atk: 5, move: 2, range: 4, ct: 70, speed: 10, acted: false,
        telegraph: { kind: 'line', targetCol: 1, targetRow: 1, dmg: 5 }
      },
      {
        id: 'pyro', name: 'Ash Pyro', team: 'enemy', role: 'pyro', col: 4, row: 3, hp: 6, maxHp: 6, atk: 5, move: 2, range: 3, ct: 80, speed: 9, acted: false,
        telegraph: { kind: 'aoe', targetCol: 2, targetRow: 3, dmg: 5 }
      }
    ]
  }
}

// ============================================================================
// Core Mechanics Resolution per Verb
// ============================================================================

function dealDamage(board: LabBoard, target: LabUnit, rawDmg: number, reason: string, isComboEligible = false): number {
  if (target.hp <= 0) return 0
  if (board.verb === 'disgaea_throw_geo') {
    const color = board.geoColor[target.row]?.[target.col] ?? 0
    const zoneName = color === 1 ? 'Blue Geo' : color === 2 ? 'Red Geo' : 'Neutral'
    const rule = tileRuleAt(board, target.col, target.row)
    if (rule === 'invincible') {
      board.log.push(`  -> ${target.name} is INVINCIBLE on ${zoneName}! (0 DMG)`)
      return 0
    }
    if (rule === 'amplify2x') {
      rawDmg *= 2
    }
    if (isComboEligible) {
      const chain = (board.comboOnTarget[target.id] ?? 0) + 1
      board.comboOnTarget[target.id] = chain
      if (chain >= 2) {
        rawDmg += chain - 1
      }
    }
  }
  const dealt = Math.max(0, rawDmg)
  target.hp = Math.max(0, target.hp - dealt)
  board.log.push(`  -> ${target.name} takes ${dealt} DMG (${reason}) [HP ${target.hp}/${target.maxHp}]${target.hp === 0 ? ' KO!' : ''}`)
  return dealt
}

function pushUnit(board: LabBoard, target: LabUnit, dc: number, dr: number, steps: number, sourceLabel: string): void {
  for (let i = 0; i < steps; i++) {
    if (target.hp <= 0) return
    const nc = target.col + dc
    const nr = target.row + dr
    if (!inBounds(board, nc, nr)) {
      dealDamage(board, target, 2, `${sourceLabel} wall slam`)
      return
    }
    if (isPit(board, nc, nr)) {
      target.hp = 0
      board.log.push(`  -> ${target.name} knocked into CHASM (${nc},${nr}) by ${sourceLabel}! INSTANT KO!`)
      return
    }
    const blocker = unitAt(board, nc, nr)
    if (blocker) {
      dealDamage(board, target, 2, `${sourceLabel} collision w/ ${blocker.name}`)
      dealDamage(board, blocker, 2, `slammed by ${target.name}`)
      return
    }
    const hBefore = board.heights[target.row][target.col]
    const hAfter = board.heights[nr][nc]
    target.col = nc
    target.row = nr
    if (hBefore - hAfter >= 1) {
      dealDamage(board, target, 2, `${sourceLabel} cliff drop`)
    }
  }
  // Pushing a charging FFT caster interrupts their spell!
  if (board.verb === 'fft_timeline' && target.charging && target.hp > 0) {
    board.log.push(`  -> ${target.name}'s ${target.charging.skillName} INTERRUPTED by displacement!`)
    target.charging = undefined
  }
}

function resolveEnemyPhase(board: LabBoard): void {
  board.comboOnTarget = {}
  const enemies = board.units.filter(u => u.team === 'enemy' && u.hp > 0)
  const allies = () => board.units.filter(u => u.team === 'ally' && u.hp > 0)

  for (const enemy of enemies) {
    if (enemy.hp <= 0) continue
    const liveAllies = allies()
    if (liveAllies.length === 0) break

    if (board.verb === 'fft_timeline') {
      if (enemy.charging) {
        enemy.charging.ticksLeft -= 1
        if (enemy.charging.ticksLeft <= 0) {
          const c = enemy.charging
          board.log.push(`[ENEMY] ${enemy.name} unleashes ${c.skillName} at (${c.targetCol},${c.targetRow})!`)
          // Friendly-fire 3x3! Hits ANY unit inside radius (including enemies pushed into the lock!)
          for (const u of board.units) {
            if (u.hp <= 0) continue
            if (Math.abs(u.col - c.targetCol) <= c.radius && Math.abs(u.row - c.targetRow) <= c.radius) {
              dealDamage(board, u, c.dmg, c.skillName)
            }
          }
          enemy.charging = undefined
          continue
        }
      }
      // Normal enemy move+attack
      liveAllies.sort((a, b) => manhattan(enemy.col, enemy.row, a.col, a.row) - manhattan(enemy.col, enemy.row, b.col, b.row))
      const tgt = liveAllies[0]
      const d = manhattan(enemy.col, enemy.row, tgt.col, tgt.row)
      const hDiff = board.heights[enemy.row][enemy.col] - board.heights[tgt.row][tgt.col]
      const effRange = enemy.range + (hDiff >= 1 && enemy.range > 1 ? 1 : 0)
      if (d <= effRange) {
        const dmg = enemy.atk + (hDiff >= 1 ? 1 : 0)
        board.log.push(`[ENEMY] ${enemy.name} strikes ${tgt.name}`)
        dealDamage(board, tgt, dmg, 'enemy attack')
      } else {
        // Step closer
        const moves = reachableTiles(board, enemy)
        moves.sort((a, b) => manhattan(a.col, a.row, tgt.col, tgt.row) - manhattan(b.col, b.row, tgt.col, tgt.row))
        if (moves[0]) {
          enemy.col = moves[0].col
          enemy.row = moves[0].row
        }
        if (manhattan(enemy.col, enemy.row, tgt.col, tgt.row) <= enemy.range) {
          board.log.push(`[ENEMY] ${enemy.name} advances & strikes ${tgt.name}`)
          dealDamage(board, tgt, enemy.atk, 'enemy attack')
        }
      }
      continue
    }

    if (board.verb === 'spatial_telegraph') {
      if (enemy.telegraph) {
        const tg = enemy.telegraph
        if (tg.kind === 'line') {
          // Fires West from enemy's CURRENT row/col; hits FIRST unit in line (including allies OR enemies!)
          const hit = board.units
            .filter(u => u.hp > 0 && u.id !== enemy.id && u.row === enemy.row && u.col < enemy.col)
            .sort((a, b) => b.col - a.col)[0]
          if (hit) {
            board.log.push(`[ENEMY] ${enemy.name} fires telegraphed rail shot along row ${enemy.row}!`)
            dealDamage(board, hit, tg.dmg, hit.team === 'enemy' ? 'FRIENDLY FIRE!' : 'telegraphed shot')
          } else {
            board.log.push(`[ENEMY] ${enemy.name} fires rail shot along row ${enemy.row} — MISS!`)
          }
        } else {
          // Hits tile relative to enemy or locked cell
          const tc = tg.kind === 'melee' ? enemy.col - 1 : tg.targetCol
          const tr = tg.kind === 'melee' ? enemy.row : tg.targetRow
          const hit = unitAt(board, tc, tr)
          if (hit) {
            board.log.push(`[ENEMY] ${enemy.name} executes telegraphed strike on (${tc},${tr})!`)
            dealDamage(board, hit, tg.dmg, hit.team === 'enemy' ? 'FRIENDLY FIRE!' : 'telegraphed strike')
          } else {
            board.log.push(`[ENEMY] ${enemy.name} swings at empty (${tc},${tr}) — MISS!`)
          }
        }
        // Re-lock next turn telegraph toward nearest ally
        const remAllies = allies()
        if (remAllies.length > 0 && enemy.hp > 0) {
          remAllies.sort((a, b) => manhattan(enemy.col, enemy.row, a.col, a.row) - manhattan(enemy.col, enemy.row, b.col, b.row))
          const nt = remAllies[0]
          if (enemy.role === 'brute') {
            const moves = reachableTiles(board, enemy)
            moves.sort((a, b) => manhattan(a.col, a.row, nt.col, nt.row) - manhattan(b.col, b.row, nt.col, nt.row))
            if (moves[0] && manhattan(enemy.col, enemy.row, nt.col, nt.row) > 1) {
              enemy.col = moves[0].col
              enemy.row = moves[0].row
            }
            enemy.telegraph = { kind: 'melee', targetCol: Math.max(0, enemy.col - 1), targetRow: enemy.row, dmg: enemy.atk }
          } else if (enemy.role === 'archer') {
            enemy.telegraph = { kind: 'line', targetCol: nt.col, targetRow: enemy.row, dmg: enemy.atk }
          } else {
            enemy.telegraph = { kind: 'aoe', targetCol: nt.col, targetRow: nt.row, dmg: enemy.atk }
          }
        }
      }
      continue
    }

    // Disgaea enemy phase
    liveAllies.sort((a, b) => manhattan(enemy.col, enemy.row, a.col, a.row) - manhattan(enemy.col, enemy.row, b.col, b.row))
    const tgt = liveAllies[0]
    const moves = reachableTiles(board, enemy)
    // Prefer staying on invincible tile if in range, else close in
    moves.sort((a, b) => {
      const da = manhattan(a.col, a.row, tgt.col, tgt.row)
      const db = manhattan(b.col, b.row, tgt.col, tgt.row)
      return da - db
    })
    if (manhattan(enemy.col, enemy.row, tgt.col, tgt.row) > enemy.range && moves[0]) {
      enemy.col = moves[0].col
      enemy.row = moves[0].row
    }
    if (manhattan(enemy.col, enemy.row, tgt.col, tgt.row) <= enemy.range) {
      board.log.push(`[ENEMY] ${enemy.name} strikes ${tgt.name}`)
      dealDamage(board, tgt, enemy.atk, 'enemy attack')
    }
  }

  for (const u of board.units) {
    u.acted = false
  }
  board.turn += 1
}

// ============================================================================
// Candidate Tactical Actions per Verb
// ============================================================================

function generateAllyActions(board: LabBoard, unit: LabUnit): ActionStep[] {
  const actions: ActionStep[] = []
  const moves = reachableTiles(board, unit)
  const enemies = board.units.filter(u => u.team === 'enemy' && u.hp > 0)

  // 1. Standard move + basic strike (from nearest attack tile to keep search crisp)
  for (const e of enemies) {
    const validFrom = moves
      .filter(m => {
        const hDiff = board.heights[m.row][m.col] - board.heights[e.row][e.col]
        const effRange = unit.range + (hDiff >= 1 && unit.range > 1 ? 1 : 0)
        return manhattan(m.col, m.row, e.col, e.row) <= effRange
      })
      .sort((a, b) => {
        // Prefer high ground & safe distance from enemy telegraphs/charging locks
        const ha = board.heights[a.row][a.col]
        const hb = board.heights[b.row][b.col]
        if (hb !== ha) return hb - ha
        return manhattan(a.col, a.row, e.col, e.row) - manhattan(b.col, b.row, e.col, e.row)
      })
    const bestFrom = validFrom[0]
    if (bestFrom) {
      actions.push({
        unitId: unit.id,
        label: `${unit.name} (${bestFrom.col},${bestFrom.row}) strikes ${e.name}`,
        strategyTag: e.charging ? 'interrupt_strike' : 'basic_strike',
        apply(b) {
          const u = b.units.find(x => x.id === unit.id)
          const t = b.units.find(x => x.id === e.id)
          if (!u || !t || u.hp <= 0 || t.hp <= 0) return false
          u.col = bestFrom.col
          u.row = bestFrom.row
          u.acted = true
          const hDiff = b.heights[u.row][u.col] - b.heights[t.row][t.col]
          let dmg = u.atk + (hDiff >= 1 ? 1 : 0)
          let note = hDiff >= 1 ? 'high-ground strike' : 'strike'
          // FFT Verb: Hitting a charging caster deals +100% INTERRUPT damage and cancels cast!
          if (b.verb === 'fft_timeline' && t.charging) {
            dmg *= 2
            note = 'CHARGE INTERRUPT 2x!'
            t.charging = undefined
          }
          b.log.push(`[ALLY] ${u.name} moves (${u.col},${u.row}) & strikes ${t.name}`)
          dealDamage(b, t, dmg, note, true)
          return true
        }
      })
    }
  }

  // 2. Verb-specific signature moves!
  if (board.verb === 'fft_timeline') {
    // Pure FFT Verb:
    // - Haste / Quick (Vesper grants an ally an immediate CT surge / +1 DMG empower so they can snipe a charging caster)
    // - Rend/Break-Cast (Aldric can Taunt/Intercept or Lure, or Step onto High Ground)
    // - Wait & Bank CT (move out of charging AoE to bank +40 CT and take an extra action before enemy resolves!)
    if (unit.role === 'caster') {
      for (const ally of board.units.filter(a => a.team === 'ally' && a.hp > 0 && a.id !== unit.id && !a.acted)) {
        const from = moves.find(m => manhattan(m.col, m.row, ally.col, ally.row) <= unit.range)
        if (!from) continue
        actions.push({
          unitId: unit.id,
          label: `${unit.name} casts QUICK/HASTE on ${ally.name} (+2 DMG & double-reach window)`,
          strategyTag: 'fft_quick_haste',
          apply(b) {
            const u = b.units.find(x => x.id === unit.id)
            const a = b.units.find(x => x.id === ally.id)
            if (!u || !a || u.hp <= 0 || a.hp <= 0) return false
            u.col = from.col
            u.row = from.row
            u.acted = true
            a.ct += 50
            b.log.push(`[ALLY] ${u.name} casts QUICK on ${a.name} (CT surged -> immediate double-strike window!)`)
            return true
          }
        })
      }
      // Friendly-Fire Lure: Vesper can cast Gravity-Pull 1 tile to drag Brute INTO Pyro's own charging Solar Flare!
      for (const e of enemies) {
        if (e.charging) continue
        const pyro = enemies.find(x => x.charging)
        if (!pyro?.charging) continue
        const from = moves.find(m => manhattan(m.col, m.row, e.col, e.row) <= unit.range)
        if (!from) continue
        const dc = Math.sign(pyro.charging.targetCol - e.col)
        const dr = Math.sign(pyro.charging.targetRow - e.row)
        const destC = e.col + dc
        const destR = e.row + dr
        if ((dc !== 0 || dr !== 0) && inBounds(board, destC, destR) && !isPit(board, destC, destR) && !unitAt(board, destC, destR)) {
          actions.push({
            unitId: unit.id,
            label: `${unit.name} lures ${e.name} into ${pyro.name}'s charging ${pyro.charging.skillName}!`,
            strategyTag: 'fft_lure_into_charge',
            apply(b) {
              const u = b.units.find(x => x.id === unit.id)
              const t = b.units.find(x => x.id === e.id)
              if (!u || !t || u.hp <= 0 || t.hp <= 0 || unitAt(b, destC, destR)) return false
              u.col = from.col
              u.row = from.row
              u.acted = true
              t.col = destC
              t.row = destR
              b.log.push(`[ALLY] ${u.name} lures ${t.name} onto (${destC},${destR}) INSIDE enemy's charging Flare!`)
              return true
            }
          })
        }
      }
    }

    // Evade charging Flare & bank CT
    const safeTile = moves.find(m => !enemies.some(e => e.charging && Math.abs(m.col - e.charging.targetCol) <= e.charging.radius && Math.abs(m.row - e.charging.targetRow) <= e.charging.radius))
    if (safeTile && (safeTile.col !== unit.col || safeTile.row !== unit.row)) {
      actions.push({
        unitId: unit.id,
        label: `${unit.name} evades Flare to (${safeTile.col},${safeTile.row}) & banks CT`,
        strategyTag: 'evade_wait',
        apply(b) {
          const u = b.units.find(x => x.id === unit.id)
          if (!u || u.hp <= 0) return false
          u.col = safeTile.col
          u.row = safeTile.row
          u.acted = true
          u.ct += 40
          b.log.push(`[ALLY] ${u.name} steps clear of Flare to (${u.col},${u.row}) & banks +40 CT`)
          return true
        }
      })
    }
  }

  if (board.verb === 'spatial_telegraph') {
    // Signature Push / Shove / Pull (Aldric knocks 1-2 tiles; Vesper telekinetic push/pull 1 tile in cardinal dir; Lyra knockback shot)
    for (const e of enemies) {
      const pushDist = unit.role === 'vanguard' ? 2 : 1
      const validFrom = moves.filter(m => {
        const d = manhattan(m.col, m.row, e.col, e.row)
        if (unit.role === 'vanguard') return d === 1
        return d <= unit.range && (m.col === e.col || m.row === e.row)
      })
      const byDir = new Map<string, { from: Coord; dc: number; dr: number }>()
      for (const m of validFrom) {
        const dc = Math.sign(e.col - m.col)
        const dr = Math.sign(e.row - m.row)
        if (dc === 0 && dr === 0) continue
        const dk = `${dc},${dr}`
        if (!byDir.has(dk)) byDir.set(dk, { from: m, dc, dr })
      }
      for (const { from, dc, dr } of byDir.values()) {
        const dirName = dc > 0 ? 'E' : dc < 0 ? 'W' : dr > 0 ? 'S' : 'N'
        actions.push({
          unitId: unit.id,
          label: `${unit.name} (${from.col},${from.row}) PUSHES ${e.name} ${dirName}x${pushDist}`,
          strategyTag: `push_${dirName}`,
          apply(b) {
            const u = b.units.find(x => x.id === unit.id)
            const t = b.units.find(x => x.id === e.id)
            if (!u || !t || u.hp <= 0 || t.hp <= 0) return false
            u.col = from.col
            u.row = from.row
            u.acted = true
            b.log.push(`[ALLY] ${u.name} (${u.col},${u.row}) PUSHES ${t.name} ${dirName}x${pushDist}!`)
            dealDamage(b, t, Math.max(1, u.atk - 1), 'push impact')
            if (t.hp > 0) pushUnit(b, t, dc, dr, pushDist, `${u.name}'s push`)
            return true
          }
        })
      }

      // Vesper can also SHIFT an enemy 1 tile in any cardinal dir (into friendly fire / chasm!)
      if (unit.role === 'caster') {
        const from = moves.find(m => manhattan(m.col, m.row, e.col, e.row) <= unit.range)
        if (from) {
          for (const [dc, dr, dirName] of [[0, -1, 'N'], [0, 1, 'S'], [-1, 0, 'W'], [1, 0, 'E']] as const) {
            actions.push({
              unitId: unit.id,
              label: `${unit.name} (${from.col},${from.row}) SHIFTS ${e.name} ${dirName}`,
              strategyTag: `shift_${dirName}`,
              apply(b) {
                const u = b.units.find(x => x.id === unit.id)
                const t = b.units.find(x => x.id === e.id)
                if (!u || !t || u.hp <= 0 || t.hp <= 0) return false
                u.col = from.col
                u.row = from.row
                u.acted = true
                b.log.push(`[ALLY] ${u.name} telekinetically SHIFTS ${t.name} ${dirName}!`)
                pushUnit(b, t, dc, dr, 1, `${u.name}'s shift`)
                return true
              }
            })
          }
        }
      }
    }
  }

  if (board.verb === 'disgaea_throw_geo') {
    // Signature Disgaea Verb 1: LIFT & THROW a Geo Shard (off Blue zone, or into Red/Blue to rewrite!)
    for (const shard of board.shards) {
      if (!shard.alive) continue
      const adj = moves.find(m => manhattan(m.col, m.row, shard.col, shard.row) === 1)
      if (!adj) continue
      // Throw destinations: neutral safe tile (1,0), chasm (destroy!), or Red zone (3,2) / Blue zone (4,2)
      const dests: { col: number; row: number; desc: string; tag: string }[] = [
        { col: 2, row: 0, desc: 'into CHASM (destroys shard!)', tag: 'throw_shard_destroy' },
        { col: 2, row: 1, desc: 'onto Red Geo (rewrites zone!)', tag: 'throw_shard_rewrite' },
        { col: 4, row: 3, desc: 'onto Blue Geo (rewrites zone!)', tag: 'throw_shard_to_blue' }
      ]
      for (const dest of dests) {
        if (manhattan(adj.col, adj.row, dest.col, dest.row) > 4) continue
        actions.push({
          unitId: unit.id,
          label: `${unit.name} LIFTS & THROWS ${shard.rule} Shard ${dest.desc}`,
          strategyTag: dest.tag,
          apply(b) {
            const u = b.units.find(x => x.id === unit.id)
            const s = b.shards.find(x => x.id === shard.id)
            if (!u || !s || u.hp <= 0 || !s.alive) return false
            u.col = adj.col
            u.row = adj.row
            u.acted = true
            if (isPit(b, dest.col, dest.row)) {
              s.alive = false
              recomputeGeoRules(b)
              b.log.push(`[ALLY] ${u.name} LIFTS & THROWS ${s.rule} Shard into CHASM -> Geo Rule REMOVED!`)
              return true
            }
            if (unitAt(b, dest.col, dest.row) || shardAt(b, dest.col, dest.row)) return false
            s.col = dest.col
            s.row = dest.row
            recomputeGeoRules(b)
            b.log.push(`[ALLY] ${u.name} LIFTS & THROWS ${s.rule} Shard to (${dest.col},${dest.row}) -> Geo Rules REWRITTEN!`)
            return true
          }
        })
      }
    }

    // Signature Disgaea Verb 2: LIFT & THROW an Enemy out of Blue Invincible onto Red 2x Amplify (or into Chasm!)
    for (const e of enemies) {
      const adj = moves.find(m => manhattan(m.col, m.row, e.col, e.row) === 1)
      if (!adj) continue
      const redTargets: Coord[] = [
        { col: 3, row: 2 },
        { col: 2, row: 2 },
        { col: 3, row: 1 }
      ]
      for (const dest of redTargets) {
        if (manhattan(adj.col, adj.row, dest.col, dest.row) > 3) continue
        if (unitAt(board, dest.col, dest.row) || shardAt(board, dest.col, dest.row)) continue
        actions.push({
          unitId: unit.id,
          label: `${unit.name} LIFTS & THROWS ${e.name} onto Red 2x Geo (${dest.col},${dest.row})`,
          strategyTag: 'throw_enemy_to_red',
          apply(b) {
            const u = b.units.find(x => x.id === unit.id)
            const t = b.units.find(x => x.id === e.id)
            if (!u || !t || u.hp <= 0 || t.hp <= 0) return false
            if (unitAt(b, dest.col, dest.row)) return false
            u.col = adj.col
            u.row = adj.row
            u.acted = true
            t.col = dest.col
            t.row = dest.row
            b.log.push(`[ALLY] ${u.name} LIFTS & THROWS ${t.name} onto Red 2x Geo (${dest.col},${dest.row})!`)
            return true
          }
        })
      }
    }

    // Signature Disgaea Verb 3: LIFT & THROW an Ally forward to reach the Blue Shard on Turn 1!
    for (const ally of board.units.filter(a => a.team === 'ally' && a.hp > 0 && a.id !== unit.id && !a.acted)) {
      const adj = moves.find(m => manhattan(m.col, m.row, ally.col, ally.row) === 1)
      if (!adj) continue
      const launchPad: Coord = { col: 3, row: 1 }
      if (!unitAt(board, launchPad.col, launchPad.row) && !shardAt(board, launchPad.col, launchPad.row) && manhattan(adj.col, adj.row, launchPad.col, launchPad.row) <= 3) {
        actions.push({
          unitId: unit.id,
          label: `${unit.name} LIFTS & THROWS ${ally.name} onto (${launchPad.col},${launchPad.row})!`,
          strategyTag: 'throw_ally_launch',
          apply(b) {
            const u = b.units.find(x => x.id === unit.id)
            const a = b.units.find(x => x.id === ally.id)
            if (!u || !a || u.hp <= 0 || a.hp <= 0 || unitAt(b, launchPad.col, launchPad.row)) return false
            u.col = adj.col
            u.row = adj.row
            u.acted = true
            a.col = launchPad.col
            a.row = launchPad.row
            b.log.push(`[ALLY] ${u.name} LIFTS & THROWS ${a.name} across bridge to (${launchPad.col},${launchPad.row})!`)
            return true
          }
        })
      }
    }
  }

  return actions
}

// ============================================================================
// Dual-Agent Evaluator (Naive Greedy vs. Tactical Lookahead Solver)
// ============================================================================

function boardStateScore(board: LabBoard): number {
  const allies = board.units.filter(u => u.team === 'ally' && u.hp > 0)
  const enemies = board.units.filter(u => u.team === 'enemy' && u.hp > 0)
  if (allies.length === 0) return -10000
  if (enemies.length === 0) return 10000 + allies.reduce((s, u) => s + u.hp * 20, 0) + allies.length * 500
  const allyHp = allies.reduce((s, u) => s + u.hp, 0)
  const enemyHp = enemies.reduce((s, u) => s + u.hp, 0)
  const enemyAlivePenalty = enemies.length * 45
  const allyAliveBonus = allies.length * 90
  const invPenalty = board.verb === 'disgaea_throw_geo' && board.geoZoneRule[1] === 'invincible' ? -80 : 0
  return allyAliveBonus + allyHp * 18 - enemyAlivePenalty - enemyHp * 22 + invPenalty
}

function runNaiveAgent(initial: LabBoard): { outcome: string; board: LabBoard } {
  const b = cloneBoard(initial)
  for (let round = 0; round < 6; round++) {
    const allies = b.units.filter(u => u.team === 'ally' && u.hp > 0)
    const enemies = b.units.filter(u => u.team === 'enemy' && u.hp > 0)
    if (allies.length === 0) return { outcome: `LOSS (0/3, T${b.turn})`, board: b }
    if (enemies.length === 0) return { outcome: `WIN (${allies.length}/3, T${b.turn})`, board: b }

    for (const u of allies) {
      const liveEnemies = b.units.filter(e => e.team === 'enemy' && e.hp > 0)
      if (liveEnemies.length === 0) break
      liveEnemies.sort((a, c) => manhattan(u.col, u.row, a.col, a.row) - manhattan(u.col, u.row, c.col, c.row))
      const nearest = liveEnemies[0]
      const moves = reachableTiles(b, u)
      moves.sort((a, c) => manhattan(a.col, a.row, nearest.col, nearest.row) - manhattan(c.col, c.row, nearest.col, nearest.row))
      const inRange = moves.find(m => manhattan(m.col, m.row, nearest.col, nearest.row) <= u.range)
      if (inRange) {
        u.col = inRange.col
        u.row = inRange.row
        b.log.push(`[NAIVE] ${u.name} walks to (${u.col},${u.row}) & basic-attacks ${nearest.name}`)
        dealDamage(b, nearest, u.atk, 'basic attack', true)
      } else if (moves[0]) {
        u.col = moves[0].col
        u.row = moves[0].row
        b.log.push(`[NAIVE] ${u.name} advances to (${u.col},${u.row})`)
      }
      u.acted = true
    }

    if (b.units.every(e => e.team !== 'enemy' || e.hp <= 0)) {
      const alive = b.units.filter(a => a.team === 'ally' && a.hp > 0).length
      return { outcome: `WIN (${alive}/3, T${b.turn})`, board: b }
    }
    resolveEnemyPhase(b)
  }
  const alive = b.units.filter(a => a.team === 'ally' && a.hp > 0).length
  const eAlive = b.units.filter(e => e.team === 'enemy' && e.hp > 0).length
  return { outcome: eAlive === 0 ? `WIN (${alive}/3, T${b.turn})` : `LOSS/STALL (${alive}/3 vs ${eAlive} foes)`, board: b }
}

interface SearchPlan {
  readonly steps: readonly ActionStep[]
  readonly finalBoard: LabBoard
  readonly score: number
  readonly strategySignature: string
}

/**
 * Search ALL hero turn orderings + verb combinations for Turn 1 (then finish Turn 2-3 greedily with full verb toolkit)
 * to discover clean winning lines, distinct strategies, and order-of-operations sensitivity.
 */
function solveTurnWithOrdering(initial: LabBoard): {
  readonly best: SearchPlan | null
  readonly distinctWinningLines: number
  readonly bestTurn1Steps: readonly ActionStep[]
} {
  const allyIds = initial.units.filter(u => u.team === 'ally' && u.hp > 0).map(u => u.id)
  const permutations: string[][] = []
  const permute = (arr: string[], cur: string[]): void => {
    if (arr.length === 0) {
      permutations.push(cur)
      return
    }
    for (let i = 0; i < arr.length; i++) {
      permute([...arr.slice(0, i), ...arr.slice(i + 1)], [...cur, arr[i]])
    }
  }
  permute(allyIds, [])

  const bestHolder: { plan: SearchPlan | null } = { plan: null }
  const winningSignatures = new Set<string>()

  const dfsTurn1 = (b: LabBoard, order: string[], idx: number, steps: ActionStep[]): void => {
    const enemiesAlive = b.units.some(u => u.team === 'enemy' && u.hp > 0)
    if (!enemiesAlive || idx >= order.length) {
      const afterEnemy = cloneBoard(b)
      if (enemiesAlive) resolveEnemyPhase(afterEnemy)
      // Simulate up to 2 follow-up tactical rounds using greedy 1-ply verb search
      const rollout = finishWithTacticalRollout(afterEnemy, 2)
      const alliesAlive = rollout.units.filter(u => u.team === 'ally' && u.hp > 0).length
      const foesLeft = rollout.units.filter(u => u.team === 'enemy' && u.hp > 0).length
      const sc = boardStateScore(rollout)
      const sig = steps.map(s => `${s.unitId}:${s.strategyTag}`).join(' -> ')
      if (foesLeft === 0 && alliesAlive === 3) {
        winningSignatures.add(sig)
      }
      if (!bestHolder.plan || sc > bestHolder.plan.score) {
        bestHolder.plan = { steps: steps.slice(), finalBoard: rollout, score: sc, strategySignature: sig }
      }
      return
    }

    const u = b.units.find(x => x.id === order[idx])
    if (!u || u.hp <= 0) {
      dfsTurn1(b, order, idx + 1, steps)
      return
    }
    const candidates = generateAllyActions(b, u)
    // Prune to top 6 distinct candidates per hero step to keep search instant
    const scored = candidates
      .map(act => {
        const next = cloneBoard(b)
        const ok = act.apply(next)
        return ok ? { act, next, quickScore: boardStateScore(next) + (act.strategyTag !== 'basic_strike' ? 15 : 0) } : null
      })
      .filter((x): x is { act: ActionStep; next: LabBoard; quickScore: number } => x !== null)
      .sort((a, c) => c.quickScore - a.quickScore)
      .slice(0, 5)

    for (const cand of scored) {
      steps.push(cand.act)
      dfsTurn1(cand.next, order, idx + 1, steps)
      steps.pop()
    }
  }

  for (const order of permutations) {
    dfsTurn1(cloneBoard(initial), order, 0, [])
  }

  return {
    best: bestHolder.plan,
    distinctWinningLines: winningSignatures.size,
    bestTurn1Steps: bestHolder.plan ? bestHolder.plan.steps : []
  }
}

function finishWithTacticalRollout(start: LabBoard, maxExtraRounds: number): LabBoard {
  const b = cloneBoard(start)
  for (let r = 0; r < maxExtraRounds; r++) {
    if (!b.units.some(u => u.team === 'enemy' && u.hp > 0)) break
    if (!b.units.some(u => u.team === 'ally' && u.hp > 0)) break
    const allies = b.units.filter(u => u.team === 'ally' && u.hp > 0)
    for (const u of allies) {
      if (!b.units.some(e => e.team === 'enemy' && e.hp > 0)) break
      const cands = generateAllyActions(b, u)
      let bestNext: LabBoard | null = null
      let bestSc = -Infinity
      for (const c of cands) {
        const tmp = cloneBoard(b)
        if (!c.apply(tmp)) continue
        const sc = boardStateScore(tmp)
        if (sc > bestSc) {
          bestSc = sc
          bestNext = tmp
        }
      }
      if (bestNext) {
        b.units = bestNext.units
        b.shards = bestNext.shards
        b.geoZoneRule = bestNext.geoZoneRule
        b.comboOnTarget = bestNext.comboOnTarget
        b.log = bestNext.log
      }
    }
    if (b.units.some(u => u.team === 'enemy' && u.hp > 0)) {
      resolveEnemyPhase(b)
    }
  }
  return b
}

function evaluateVerb(verb: VerbId, title: string): EvaluationReport {
  const initial = createBenchmarkBoard(verb)
  const naive = runNaiveAgent(initial)
  const solved = solveTurnWithOrdering(initial)

  // Order-of-Operations Sensitivity: test all non-identical permutations of the exact same Turn 1 actions
  // Checks both end-of-Turn-1 board state AND final battle outcome!
  let orderSensitive = false
  let orderSwapOutcome = 'N/A'
  if (solved.best && solved.bestTurn1Steps.length >= 2) {
    const baseSteps = solved.bestTurn1Steps
    const baseTurn1Board = cloneBoard(initial)
    for (const s of baseSteps) s.apply(baseTurn1Board)
    const baseTurn1Score = boardStateScore(baseTurn1Board)
    const bestScore = solved.best.score
    let worstDelta = 0
    let worstDesc = 'all permutations identical'
    const perms: ActionStep[][] = []
    const gen = (rem: readonly ActionStep[], cur: ActionStep[]): void => {
      if (rem.length === 0) {
        perms.push(cur)
        return
      }
      for (let i = 0; i < rem.length; i++) {
        gen([...rem.slice(0, i), ...rem.slice(i + 1)], [...cur, rem[i]])
      }
    }
    gen(baseSteps, [])

    for (let p = 1; p < perms.length; p++) {
      const permBoard = cloneBoard(initial)
      let allValid = true
      for (const step of perms[p]) {
        if (!step.apply(permBoard)) allValid = false
      }
      const permTurn1Score = boardStateScore(permBoard)
      const turn1Delta = baseTurn1Score - permTurn1Score
      if (permBoard.units.some(u => u.team === 'enemy' && u.hp > 0)) {
        resolveEnemyPhase(permBoard)
      }
      const permFinal = finishWithTacticalRollout(permBoard, 2)
      const pAllies = permFinal.units.filter(u => u.team === 'ally' && u.hp > 0).length
      const pFoes = permFinal.units.filter(u => u.team === 'enemy' && u.hp > 0).length
      const pScore = boardStateScore(permFinal)
      const totalDelta = Math.max(bestScore - pScore, turn1Delta)
      if (!allValid || totalDelta > worstDelta) {
        worstDelta = Math.max(worstDelta, totalDelta)
        const seq = perms[p].map(s => s.unitId).join('>')
        worstDesc = !allValid
          ? `${seq}: BROKEN (${pFoes === 0 ? `WIN ${pAllies}/3` : `${pAllies}/3 vs ${pFoes} foes`})`
          : turn1Delta >= 20
            ? `${seq}: T1 degraded by -${turn1Delta} pts (action wasted/blocked before setup)`
            : pFoes === 0
              ? `${seq}: WIN (${pAllies}/3, score ${pScore} vs ${bestScore})`
              : `${seq}: DEGRADED (${pAllies}/3 vs ${pFoes} foes)`
        if (!allValid || pFoes > 0 || pAllies < 3 || totalDelta >= 20) {
          orderSensitive = true
        }
      }
    }
    orderSwapOutcome = worstDesc
  }

  const bestBoard = solved.best?.finalBoard
  const bAllies = bestBoard ? bestBoard.units.filter(u => u.team === 'ally' && u.hp > 0).length : 0
  const bFoes = bestBoard ? bestBoard.units.filter(u => u.team === 'enemy' && u.hp > 0).length : 9
  const tacticalOutcome = bestBoard
    ? (bFoes === 0 ? `WIN (${bAllies}/3, T${bestBoard.turn})` : `FAIL (${bAllies}/3 vs ${bFoes} foes)`)
    : 'NO PLAN'

  return {
    verb,
    title,
    naiveOutcome: naive.outcome,
    tacticalOutcome,
    distinctWinningLines: solved.distinctWinningLines,
    orderSensitive,
    orderSwapOutcome,
    sampleWinningTranscript: bestBoard ? bestBoard.log.slice(0, 14) : [],
    sampleNaiveTranscript: naive.board.log.slice(0, 10)
  }
}

function main(): void {
  const reports: EvaluationReport[] = [
    evaluateVerb('fft_timeline', 'ANCHOR 1 (FFT Verb): Charge-Time Window + Elevation + Friendly-Fire Interrupt'),
    evaluateVerb('disgaea_throw_geo', 'ANCHOR 2 (Disgaea Verb): Lift/Throw + Geo Shard Rule-Hacking + Combo Chain'),
    evaluateVerb('spatial_telegraph', 'ANCHOR 3 (Spatial Chess Verb): Universal Telegraphs + Displacement + Friendly Fire')
  ]

  console.log('CROWNSHARD 3-VERB BENCHMARK LAB — "THE BROKEN CAUSEWAY" (7x6 Elevated Skirmish)')
  console.log('====================================================================================================')
  for (const r of reports) {
    console.log(`\n${r.title}`)
    console.log('-'.repeat(100))
    console.log(`  Naive Greedy (ignores verb):   ${r.naiveOutcome}`)
    console.log(`  Tactical Solver (uses verb):   ${r.tacticalOutcome}`)
    console.log(`  Distinct 3/3 Winning Lines:    ${r.distinctWinningLines} (Autonomy / non-brittle breadth)`)
    console.log(`  Order-of-Operations Sensitive: ${r.orderSensitive ? 'YES' : 'NO'} -> Reversed order: ${r.orderSwapOutcome}`)
    console.log('  Sample Winning Line:')
    for (const line of r.sampleWinningTranscript) {
      console.log(`    ${line}`)
    }
    console.log('  Why Naive Greedy Failed:')
    for (const line of r.sampleNaiveTranscript.slice(0, 6)) {
      console.log(`    ${line}`)
    }
  }
}

main()
