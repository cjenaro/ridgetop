import type {
  DecisionAgentAdapter,
  DecisionAgentEvidence,
  DecisionAgentObservation,
  DecisionAgentOption
} from 'ridgetop/testing'
import type { AutoBattleActionPlan } from './simulation.ts'
import {
  cancelAutoBattle,
  collectAutoBattleCandidates,
  executeAutoBattlePlan,
  getUnitByUid
} from './simulation.ts'
import { isUnitDowned } from './types.ts'
import type { BattleState, GameState } from './types.ts'
import { createArenaDecisionAgent } from './arena-decision-agent.ts'
import type { ArenaDecisionAgentHost } from './arena-decision-agent.ts'

interface PlanSnapshotToken {
  readonly battle: BattleState
  readonly turn: number
  readonly activeUnitUid: string | null
  readonly col: number
  readonly row: number
  readonly moved: boolean
  readonly acted: boolean
  readonly ap: number
}

export interface CrownshardDecisionAgentHost {
  readonly state: GameState
  readonly getScreen?: () => string
  readonly enterBattle: () => void
  readonly confirmDeployment: () => boolean
  readonly dismissOverlays?: () => void
  readonly onActed: () => void
  readonly arena?: ArenaDecisionAgentHost
}

function shortActionLabel(plan: AutoBattleActionPlan): string {
  switch (plan.kind) {
    case 'tactic': return 'Play Tactic Card'
    case 'skill': return 'Cast Skill'
    case 'move_and_skill': return 'Move & Cast Skill'
    case 'attack': return 'Strike Enemy'
    case 'move_and_attack': return 'Move & Strike'
    case 'move': return 'Reposition'
    case 'end_turn': return 'End Turn'
  }
}

/**
 * Create a Ridgetop Decision Agent adapter for Crownshard tactical battles.
 * Exposes legal tactical candidates, structured battlefield state, and evidence signals
 * so any Decision API provider (Typesafe JEV, Cloudflare Clef, OpenAI, or Local)
 * can visibly play Crownshard turns with live probability inspection.
 */
export function createCrownshardDecisionAgent(host: CrownshardDecisionAgentHost): DecisionAgentAdapter {
  let latestPlans = new Map<string, AutoBattleActionPlan>()
  let latestSnapshot: PlanSnapshotToken | null = null
  const arenaAdapter = host.arena ? createArenaDecisionAgent(host.arena) : null
  const isArenaActive = (): boolean => Boolean(arenaAdapter && host.getScreen?.() === 'arena')

  return {
    name: 'Crownshard Tactical Agent',
    description: 'Turn-based grid tactics powered by the Ridgetop Decision API',
    stepIntervalMs: 850,
    ensurePlayable() {
      if (isArenaActive() && arenaAdapter) {
        arenaAdapter.ensurePlayable?.()
        return
      }
      // Nothing in progress: on builds with the Shard campaign, enter its next uncleared stage
      // and let the arena adapter drive play. A classic battle in progress keeps the classic path.
      if (arenaAdapter && !host.state.battle) {
        arenaAdapter.ensurePlayable?.()
        return
      }
      cancelAutoBattle(host.state)
      const battle = host.state.battle
      const screen = host.getScreen?.()
      if (!battle || battle.phase === 'victory' || battle.phase === 'defeat' || (screen && screen !== 'battle')) {
        host.enterBattle()
        if (host.state.battle?.phase === 'deploy') {
          host.confirmDeployment()
        }
        cancelAutoBattle(host.state)
        host.dismissOverlays?.()
        host.onActed()
        return
      }
      if (battle.phase === 'deploy') {
        host.confirmDeployment()
      }
      cancelAutoBattle(host.state)
      host.dismissOverlays?.()
      host.onActed()
    },
    observe(): DecisionAgentObservation {
      if (isArenaActive() && arenaAdapter) {
        latestPlans.clear()
        latestSnapshot = null
        const obs = arenaAdapter.observe()
        if (obs) return obs
      }
      const battle = host.state.battle
      const screen = host.getScreen?.()
      if (!battle || (screen && screen !== 'battle')) {
        latestPlans.clear()
        latestSnapshot = null
        return {
          ready: false,
          status: screen ? `On ${screen} screen` : 'Not in battle',
          summary: 'Click "▶ Auto-Play", "Step Once", or "Enter Gameplay" to start a Shard campaign battle.',
          rubric: '',
          state: null,
          options: [],
          evidence: []
        }
      }
      if (battle.phase === 'victory' || battle.phase === 'defeat') {
        latestPlans.clear()
        latestSnapshot = null
        return {
          ready: false,
          status: battle.phase === 'victory' ? 'Battle Won!' : 'Battle Defeated',
          summary: `Battle ended (${battle.phase}) on Turn ${battle.turn}. Click "Enter Gameplay" to start a fresh Shard campaign battle.`,
          rubric: '',
          state: { screen: screen ?? 'battle', phase: battle.phase, turn: battle.turn },
          options: [],
          evidence: []
        }
      }
      if (battle.phase === 'deploy') {
        latestPlans = new Map()
        latestSnapshot = null
        return {
          ready: true,
          status: 'Deployment phase',
          summary: `Ready to deploy squad for ${battle.objective.label}`,
          rubric: 'Confirm squad deployment to begin the tactical battle.',
          state: { screen: screen ?? 'battle', phase: 'deploy', objective: battle.objective.label },
          options: [
            { id: 'confirm_deploy', label: 'Confirm Deployment', description: 'Begin battle with current hero formation', heuristicScore: 100 }
          ],
          evidence: [{ id: 'deployment_ready', label: 'Squad Ready', value: true }]
        }
      }
      if (battle.phase !== 'player' || battle.units.some(u => u.path.length > 0)) {
        latestPlans.clear()
        latestSnapshot = null
        return {
          ready: false,
          status: battle.phase === 'enemy' ? 'Enemy turn…' : 'Animating move…',
          summary: `Turn ${battle.turn} · Waiting for active player hero`,
          rubric: '',
          state: { screen: screen ?? 'battle', phase: battle.phase, turn: battle.turn, animating: true },
          options: [],
          evidence: []
        }
      }

      const actor = getUnitByUid(battle, battle.activeUnitUid)
      if (!actor || !actor.alive || actor.team !== 'ally') {
        latestPlans.clear()
        latestSnapshot = null
        return {
          ready: false,
          status: 'Advancing turn…',
          summary: `Turn ${battle.turn}`,
          rubric: '',
          state: { screen: screen ?? 'battle', phase: battle.phase, turn: battle.turn },
          options: [],
          evidence: []
        }
      }

      const candidates = collectAutoBattleCandidates(host.state, 6)
      latestPlans = new Map()
      latestSnapshot = {
        battle,
        turn: battle.turn,
        activeUnitUid: battle.activeUnitUid,
        col: actor.col,
        row: actor.row,
        moved: actor.moved,
        acted: actor.acted,
        ap: battle.ap
      }
      const options: DecisionAgentOption[] = candidates.map((plan, index) => {
        const id = `opt_${index}_${plan.kind}`
        latestPlans.set(id, plan)
        return {
          id,
          label: `${shortActionLabel(plan)} — ${plan.reason}`,
          description: plan.reason,
          category: plan.kind,
          heuristicScore: Math.round(plan.score)
        }
      })

      const allies = battle.units.filter(u => u.alive && u.team === 'ally')
      const downedAllies = battle.units.filter(u => isUnitDowned(u) && u.team === 'ally')
      const enemies = battle.units.filter(u => u.alive && u.team === 'enemy')
      const currentCell = battle.cells[actor.row]?.[actor.col]
      const standingInHazard = Boolean(currentCell && currentCell.terrain === 'lava_geyser' && currentCell.geyserActive)
      const heroLowHp = actor.hp <= actor.maxHp * 0.45
      const allyInjured = downedAllies.length > 0 || allies.some(a => a.hp <= a.maxHp * 0.6)
      const enemyLowHp = enemies.some(e => e.hp <= e.maxHp * 0.45)
      const canAttackNow = candidates.some(c => c.kind === 'attack' || c.kind === 'move_and_attack' || c.kind === 'skill' || c.kind === 'move_and_skill')
      const hasTactic = candidates.some(c => c.kind === 'tactic')

      const evidence: DecisionAgentEvidence[] = [
        { id: 'can_attack_now', label: 'Can Strike/Cast Now', value: canAttackNow },
        { id: 'enemy_low_hp', label: 'Weakened Enemy (<45% HP)', value: enemyLowHp },
        { id: 'hero_low_hp', label: 'Active Hero Low HP', value: heroLowHp },
        { id: 'ally_injured', label: 'Ally Needs Heal/Revive', value: allyInjured },
        { id: 'standing_in_hazard', label: 'Standing in Lava Hazard', value: standingInHazard },
        ...(hasTactic ? [{ id: 'tactic_ready', label: 'Tactic Card Ready', value: true }] : [])
      ]

      return {
        ready: options.length > 0,
        status: `${actor.name}'s turn`,
        summary: `Turn ${battle.turn} · ${actor.name} (${actor.hp}/${actor.maxHp} HP) · ${enemies.length} enemies left · ${battle.objective.label}`,
        rubric: 'Choose the best tactical action for the active hero in Crownshard. Prioritize eliminating weakened enemies, healing/reviving endangered allies, escaping active hazards, and advancing toward the objective.',
        state: {
          screen: screen ?? 'battle',
          turn: battle.turn,
          ap: battle.ap,
          objective: battle.objective.label,
          activeHero: {
            name: actor.name,
            hp: actor.hp,
            maxHp: actor.maxHp,
            shield: actor.shield,
            pos: [actor.col, actor.row],
            moved: actor.moved,
            acted: actor.acted
          },
          allies: allies.map(a => ({ name: a.name, hp: a.hp, maxHp: a.maxHp, pos: [a.col, a.row] })),
          enemies: enemies.slice(0, 6).map(e => ({ name: e.name, hp: e.hp, maxHp: e.maxHp, pos: [e.col, e.row] }))
        },
        options,
        evidence
      }
    },
    act(optionId: string): boolean {
      if (isArenaActive() && arenaAdapter) {
        return arenaAdapter.act(optionId) === true
      }
      const screen = host.getScreen?.()
      if (screen !== undefined && screen !== 'battle') {
        latestPlans.clear()
        latestSnapshot = null
        return false
      }
      if (host.state.battle?.autoBattle) {
        cancelAutoBattle(host.state)
      }
      if (optionId === 'confirm_deploy') {
        latestPlans.clear()
        latestSnapshot = null
        if (host.state.battle?.phase !== 'deploy') return false
        const ok = host.confirmDeployment()
        if (ok) host.onActed()
        return ok
      }
      const plan = latestPlans.get(optionId)
      const snapshot = latestSnapshot
      latestPlans.clear()
      latestSnapshot = null
      if (!plan || !snapshot) return false

      const battle = host.state.battle
      if (!battle || battle !== snapshot.battle || battle.phase !== 'player') return false
      if (battle.turn !== snapshot.turn || battle.activeUnitUid !== snapshot.activeUnitUid || battle.ap !== snapshot.ap) {
        return false
      }
      const actor = getUnitByUid(battle, battle.activeUnitUid)
      if (
        !actor ||
        !actor.alive ||
        actor.team !== 'ally' ||
        actor.uid !== plan.actorUid ||
        actor.col !== snapshot.col ||
        actor.row !== snapshot.row ||
        actor.moved !== snapshot.moved ||
        actor.acted !== snapshot.acted
      ) {
        return false
      }

      const ok = executeAutoBattlePlan(host.state, plan)
      if (ok) host.onActed()
      return ok
    }
  }
}
