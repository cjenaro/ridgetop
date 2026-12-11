import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { STEP } from "../packages/ridgetop/framework/index.ts";
import {
  abandonBattle,
  armSkill,
  armTacticCard,
  beginWaitFacingPicker,
  canUndoMove,
  computeCombatForecast,
  confirmDeployment,
  confirmWaitFacingPicker,
  createInitialState,
  endPlayerTurn,
  executeAutoBattleStep,
  findGridPath,
  getUnitByUid,
  getUnitFootprintCells,
  isChestClaimed,
  moveDeployUnit,
  previewPathOpportunityAttacks,
  restoreBattleState,
  selectTile,
  serializeBattleState,
  serializeSave,
  startChapterBattle,
  stepGame,
  swapDeployUnit,
  undoMove,
  validateBattleSnapshot,
} from "../examples/crownshard/crownshard/simulation.ts";
import {
  isUnitDowned,
  type FacingDir,
  type GameState,
  type StageDifficultyTier,
  type StageMutatorId,
} from "../examples/crownshard/crownshard/types.ts";

const CHAPTER_SAMPLE = [0, 5, 7, 11, 12, 13, 15, 16, 20, 21, 22, 24, 25] as const;
const FACINGS: readonly FacingDir[] = ["n", "e", "s", "w"];
const MUTATOR_SETS: readonly (readonly StageMutatorId[])[] = [
  [],
  ["fog_of_war"],
  ["venom_mist", "blood_moon"],
  ["iron_vanguard", "arcane_surge"],
];
const TIERS: readonly StageDifficultyTier[] = ["standard", "veteran", "legend"];

type Act =
  | { op: "start"; chapter: number; mutatorIdx: number; tierIdx: number; deploy: boolean }
  | { op: "abandon" }
  | { op: "confirm_deploy" }
  | { op: "deploy_move"; unitIdx: number; tilePick: number }
  | { op: "deploy_swap"; a: number; b: number }
  | { op: "move"; tilePick: number }
  | { op: "move_special"; idx: number }
  | { op: "undo_move" }
  | { op: "skill"; slot: number; targetPick: number }
  | { op: "tactic"; handIdx: number; targetPick: number }
  | { op: "wait_face"; dir: FacingDir }
  | { op: "end_turn" }
  | { op: "auto_step" }
  | { op: "save_restore" };

interface BattleDigest {
  phase: string;
  round: number;
  ap: number;
  maxAp: number;
  activeUnitUid: string | null;
  handCount: number;
  drawCount: number;
  discardCount: number;
  tacticsPlayed: number;
  units: {
    uid: string;
    team: string;
    hp: number;
    maxHp: number;
    shield: number;
    ct: number;
    col: number;
    row: number;
    alive: boolean;
    downed: boolean;
    koCountdown: number;
    moved: boolean;
    acted: boolean;
    facing: FacingDir;
  }[];
}

interface Reply {
  ok: boolean;
  settled: boolean;
  error?: string;
  // Optional fields for specific action checks:
  preUndo?: { col: number; row: number; hp: number; shield: number; gold: number; facing: FacingDir };
  postUndo?: { col: number; row: number; hp: number; shield: number; gold: number; facing: FacingDir; moved: boolean };
  beforeSave?: BattleDigest;
  afterRestore?: BattleDigest;
  snapshotValid?: boolean;
}

interface Snap {
  started: boolean;
  phase: string | null;
  settled: boolean;
  cols: number;
  rows: number;
  ap: number;
  maxAp: number;
  activeUnitUid: string | null;
  activeUnitAlive: boolean;
  activeUnitTeam: string | null;
  canUndo: boolean;
  moveCount: number;
  specialMoveIndices: number[];
  handCount: number;
  deployCount: number;
  allyCount: number;
  duplicateFootprintCells: string[];
  outOfBoundsUnits: string[];
  badHpUnits: string[];
  badNumberFields: string[];
  duplicateDeckCards: string[];
}

interface App {
  state: GameState;
  settled: boolean;
  preMoveSnap: { uid: string; col: number; row: number; hp: number; shield: number; gold: number; facing: FacingDir } | null;
}

function settle(state: GameState): boolean {
  const b = state.battle;
  if (!b) return true;
  for (let i = 0; i < 3000; i++) {
    if (
      b.phase === "player" &&
      b.pendingAction === null &&
      b.units.every((u) => u.path.length === 0)
    ) {
      return true;
    }
    if (b.phase === "victory" || b.phase === "defeat" || b.phase === "deploy") {
      return true;
    }
    stepGame(state, STEP);
  }
  return (
    b.phase === "victory" ||
    b.phase === "defeat" ||
    b.phase === "deploy" ||
    (b.phase === "player" && b.pendingAction === null)
  );
}

function digestBattle(state: GameState): BattleDigest {
  const b = state.battle!;
  return {
    phase: b.phase,
    round: b.objective.roundsElapsed,
    ap: b.ap,
    maxAp: b.maxAp,
    activeUnitUid: b.activeUnitUid,
    handCount: b.hand.length,
    drawCount: b.drawPile.length,
    discardCount: b.discardPile.length,
    tacticsPlayed: b.tacticsPlayed,
    units: b.units.map((u) => ({
      uid: u.uid,
      team: u.team,
      hp: u.hp,
      maxHp: u.maxHp,
      shield: u.shield,
      ct: u.ct,
      col: u.col,
      row: u.row,
      alive: u.alive,
      downed: u.downed,
      koCountdown: u.koCountdown,
      moved: u.moved,
      acted: u.acted,
      facing: u.facing,
    })),
  };
}

function pickIndex(len: number, pick: number): number {
  if (len <= 0) return -1;
  if (pick === 0) return 0;
  if (pick === 1) return Math.floor(len / 2);
  return len - 1;
}

const battleHost = host<App, Act, Reply, Snap>({
  open: (ctx) => {
    const state = createInitialState(1000 + Number(ctx.seed % 10000n));
    // Give heroes 3★ so skills 0, 1, 2 are all exercisable, and extra gold/level variety
    for (const h of state.campaign.heroes) {
      h.stars = 3;
      h.level = 5;
    }
    return { state, settled: true, preMoveSnap: null };
  },
  act(app, a): Reply {
    const { state } = app;
    try {
      if (a.op === "start") {
        startChapterBattle(state, a.chapter, {
          deployPhase: a.deploy,
          tier: TIERS[a.tierIdx % TIERS.length],
          mutators: MUTATOR_SETS[a.mutatorIdx % MUTATOR_SETS.length],
        });
        app.preMoveSnap = null;
        app.settled = settle(state);
        return { ok: true, settled: app.settled };
      }

      if (a.op === "abandon") {
        abandonBattle(state);
        app.preMoveSnap = null;
        app.settled = true;
        return { ok: true, settled: true };
      }

      const b = state.battle;
      if (!b) return { ok: false, settled: true };

      if (a.op === "confirm_deploy") {
        confirmDeployment(state);
        app.preMoveSnap = null;
        app.settled = settle(state);
        return { ok: true, settled: app.settled };
      }

      if (a.op === "deploy_move") {
        const allies = b.units.filter((u) => u.team === "ally");
        const u = allies[a.unitIdx % Math.max(1, allies.length)];
        const idx = pickIndex(b.deployTiles.length, a.tilePick);
        if (!u || idx < 0) return { ok: false, settled: true };
        const t = b.deployTiles[idx];
        const ok = moveDeployUnit(state, u.uid, t.col, t.row);
        return { ok, settled: true };
      }

      if (a.op === "deploy_swap") {
        const allies = b.units.filter((u) => u.team === "ally");
        if (allies.length < 2) return { ok: false, settled: true };
        const ua = allies[a.a % allies.length];
        const ub = allies[a.b % allies.length];
        const ok = swapDeployUnit(state, ua.uid, ub.uid);
        return { ok, settled: true };
      }

      if (a.op === "move" || a.op === "move_special") {
        const idx = a.op === "move_special" ? a.idx : pickIndex(b.moveTiles.length, a.tilePick);
        if (idx < 0 || idx >= b.moveTiles.length) return { ok: false, settled: true };
        const active = getUnitByUid(b, b.activeUnitUid);
        if (active && !active.moved) {
          app.preMoveSnap = {
            uid: active.uid,
            col: active.col,
            row: active.row,
            hp: active.hp,
            shield: active.shield,
            gold: state.campaign.gold,
            facing: active.facing,
          };
        }
        const t = b.moveTiles[idx];
        const ok = selectTile(state, t.col, t.row);
        app.settled = settle(state);
        return { ok, settled: app.settled };
      }

      if (a.op === "undo_move") {
        const pre = app.preMoveSnap;
        const activeBefore = getUnitByUid(b, b.activeUnitUid);
        const ok = undoMove(state);
        app.settled = settle(state);
        const activeAfter = getUnitByUid(b, b.activeUnitUid);
        const reply: Reply = { ok, settled: app.settled };
        if (ok && pre && activeBefore && activeAfter && pre.uid === activeAfter.uid) {
          reply.preUndo = {
            col: pre.col,
            row: pre.row,
            hp: pre.hp,
            shield: pre.shield,
            gold: pre.gold,
            facing: pre.facing,
          };
          reply.postUndo = {
            col: activeAfter.col,
            row: activeAfter.row,
            hp: activeAfter.hp,
            shield: activeAfter.shield,
            gold: state.campaign.gold,
            facing: activeAfter.facing,
            moved: activeAfter.moved,
          };
        }
        app.preMoveSnap = null;
        return reply;
      }

      if (a.op === "skill") {
        if (!armSkill(state, a.slot)) return { ok: false, settled: true };
        const idx = pickIndex(b.targetTiles.length, a.targetPick);
        if (idx < 0) return { ok: false, settled: true };
        const t = b.targetTiles[idx];
        const fc = computeCombatForecast(state, t.col, t.row);
        if (
          fc &&
          (!Number.isFinite(fc.normalDmg) ||
            !Number.isFinite(fc.critDmg) ||
            !Number.isFinite(fc.critChance) ||
            fc.normalDmg < 0 ||
            fc.critDmg < fc.normalDmg ||
            fc.targetHpAfterNormal < 0 ||
            fc.targetHpAfterCrit < 0)
        ) {
          return { ok: false, settled: true, error: `invalid combat forecast: ${JSON.stringify(fc)}` };
        }
        const ok = selectTile(state, t.col, t.row);
        app.preMoveSnap = null;
        app.settled = settle(state);
        return { ok, settled: app.settled };
      }

      if (a.op === "tactic") {
        const uid = b.hand[a.handIdx % Math.max(1, b.hand.length)];
        if (!uid) return { ok: false, settled: true };
        if (!armTacticCard(state, uid)) return { ok: false, settled: true };
        let ok = true;
        if (b.armedTacticUid && b.targetTiles.length > 0) {
          const idx = pickIndex(b.targetTiles.length, a.targetPick);
          const t = b.targetTiles[idx];
          ok = selectTile(state, t.col, t.row);
        }
        app.preMoveSnap = null;
        app.settled = settle(state);
        return { ok, settled: app.settled };
      }

      if (a.op === "wait_face") {
        beginWaitFacingPicker(state);
        const ok = confirmWaitFacingPicker(state, a.dir);
        app.preMoveSnap = null;
        app.settled = settle(state);
        return { ok, settled: app.settled };
      }

      if (a.op === "end_turn") {
        endPlayerTurn(state);
        app.preMoveSnap = null;
        app.settled = settle(state);
        return { ok: true, settled: app.settled };
      }

      if (a.op === "auto_step") {
        const ok = executeAutoBattleStep(state);
        app.preMoveSnap = null;
        app.settled = settle(state);
        return { ok, settled: app.settled };
      }

      if (a.op === "save_restore") {
        const beforeSave = digestBattle(state);
        const snap = serializeBattleState(state.battle, state.campaign.seed);
        const snapshotValid = Boolean(validateBattleSnapshot(snap));
        const save = JSON.parse(JSON.stringify(serializeSave(state)));
        const resumed = createInitialState(999, save);
        const afterRestore = resumed.battle ? digestBattle(resumed) : undefined;
        // Also verify restoreBattleState directly if valid
        if (resumed.battle) {
          app.state = resumed;
          app.preMoveSnap = null;
        } else if (snap) {
          restoreBattleState(state, snap);
        }
        return {
          ok: Boolean(resumed.battle),
          settled: true,
          beforeSave,
          afterRestore,
          snapshotValid,
        };
      }

      return { ok: false, settled: true };
    } catch (err) {
      return {
        ok: false,
        settled: false,
        error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      };
    }
  },
  observe(app): Snap {
    const b = app.state.battle;
    if (!b) {
      return {
        started: false,
        phase: null,
        settled: true,
        cols: 0,
        rows: 0,
        ap: 0,
        maxAp: 0,
        activeUnitUid: null,
        activeUnitAlive: false,
        activeUnitTeam: null,
        canUndo: false,
        moveCount: 0,
        specialMoveIndices: [],
        handCount: 0,
        deployCount: 0,
        allyCount: 0,
        duplicateFootprintCells: [],
        outOfBoundsUnits: [],
        badHpUnits: [],
        badNumberFields: [],
        duplicateDeckCards: [],
      };
    }

    const active = getUnitByUid(b, b.activeUnitUid);
    const occupied = new Map<string, string>();
    const duplicateFootprintCells: string[] = [];
    const outOfBoundsUnits: string[] = [];
    const badHpUnits: string[] = [];
    const badNumberFields: string[] = [];

    if (!Number.isFinite(b.ap) || !Number.isFinite(b.maxAp)) {
      badNumberFields.push(`battle.ap=${b.ap}/${b.maxAp}`);
    }

    for (const u of b.units) {
      if (!Number.isFinite(u.hp) || !Number.isFinite(u.maxHp) || !Number.isFinite(u.ct) || !Number.isFinite(u.shield)) {
        badNumberFields.push(`${u.uid}:hp=${u.hp},maxHp=${u.maxHp},ct=${u.ct},shield=${u.shield}`);
      }
      if (u.hp < 0 || u.hp > u.maxHp || u.shield < 0) {
        badHpUnits.push(`${u.uid}:hp=${u.hp}/${u.maxHp},shield=${u.shield}`);
      }
      if (u.alive && u.hp <= 0) {
        badHpUnits.push(`${u.uid}:alive_with_hp=${u.hp}`);
      }
      if (!u.alive && u.hp !== 0) {
        badHpUnits.push(`${u.uid}:dead_with_hp=${u.hp}`);
      }
      if (u.alive && u.downed) {
        badHpUnits.push(`${u.uid}:alive_and_downed`);
      }

      if (u.alive || isUnitDowned(u)) {
        const cells = getUnitFootprintCells(u);
        for (const c of cells) {
          if (c.col < 0 || c.col >= b.cols || c.row < 0 || c.row >= b.rows) {
            outOfBoundsUnits.push(`${u.uid}@(${c.col},${c.row})`);
          }
          const key = `${c.col},${c.row}`;
          const prev = occupied.get(key);
          if (prev && prev !== u.uid) {
            duplicateFootprintCells.push(`${key}:${prev}+${u.uid}`);
          } else {
            occupied.set(key, u.uid);
          }
        }
      }
    }

    const seenCards = new Set<string>();
    const duplicateDeckCards: string[] = [];
    for (const uid of [...b.hand, ...b.drawPile, ...b.discardPile]) {
      if (seenCards.has(uid)) duplicateDeckCards.push(uid);
      seenCards.add(uid);
    }

    const specialMoveIndices: number[] = [];
    if (b.phase === "player" && active && active.alive && !active.moved && b.moveTiles.length > 0) {
      for (let i = 0; i < b.moveTiles.length && specialMoveIndices.length < 3; i++) {
        const tile = b.moveTiles[i];
        const cell = b.cells[tile.row]?.[tile.col];
        const isInterestingTerrain =
          Boolean(cell) &&
          (cell.terrain === "lava" ||
            cell.terrain === "lava_geyser" ||
            cell.terrain === "cursed_altar" ||
            cell.terrain === "shrine" ||
            cell.terrain === "ice" ||
            b.objective.chestTiles.some((ch) => ch.col === tile.col && ch.row === tile.row && !isChestClaimed(b.objective, ch.col, ch.row)));
        let hasOa = false;
        if (!isInterestingTerrain) {
          const path = findGridPath(b, active, tile.col, tile.row);
          if (path.length > 0 && previewPathOpportunityAttacks(b, active, path).triggers.length > 0) {
            hasOa = true;
          }
        }
        if (isInterestingTerrain || hasOa) specialMoveIndices.push(i);
      }
    }

    return {
      started: true,
      phase: b.phase,
      settled: app.settled,
      cols: b.cols,
      rows: b.rows,
      ap: b.ap,
      maxAp: b.maxAp,
      activeUnitUid: b.activeUnitUid,
      activeUnitAlive: Boolean(active?.alive),
      activeUnitTeam: active?.team ?? null,
      canUndo: canUndoMove(b),
      moveCount: b.moveTiles.length,
      specialMoveIndices,
      handCount: b.hand.length,
      deployCount: b.deployTiles.length,
      allyCount: b.units.filter((u) => u.team === "ally").length,
      duplicateFootprintCells,
      outOfBoundsUnits,
      badHpUnits,
      badNumberFields,
      duplicateDeckCards,
    };
  },
});

export default test<Act, Record<string, never>, { battle: typeof battleHost }>({
  id: "crownshard-battle",
  maxSteps: 30,
  hosts: { battle: battleHost },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.battle;
    if (!s.started || s.phase === "victory" || s.phase === "defeat") {
      return CHAPTER_SAMPLE.map((chapter, idx) =>
        choice<Act>({
          op: "start",
          chapter,
          mutatorIdx: (w.step + idx) % MUTATOR_SETS.length,
          tierIdx: (w.step + idx) % TIERS.length,
          deploy: (w.step + idx) % 3 === 0,
        }),
      );
    }
    if (s.phase === "deploy") {
      const list: Choice<Act>[] = [choice<Act>({ op: "confirm_deploy" }, 3)];
      if (s.deployCount > 0 && s.allyCount > 0) {
        list.push(choice<Act>({ op: "deploy_move", unitIdx: 0, tilePick: 0 }));
        list.push(choice<Act>({ op: "deploy_move", unitIdx: 1, tilePick: 2 }));
      }
      if (s.allyCount >= 2) {
        list.push(choice<Act>({ op: "deploy_swap", a: 0, b: 1 }));
      }
      return list;
    }

    const list: Choice<Act>[] = [];
    if (s.moveCount > 0) {
      list.push(choice<Act>({ op: "move", tilePick: 0 }, 2));
      list.push(choice<Act>({ op: "move", tilePick: 1 }, 2));
      list.push(choice<Act>({ op: "move", tilePick: 2 }, 2));
      for (const idx of s.specialMoveIndices) {
        list.push(choice<Act>({ op: "move_special", idx }, 5));
      }
    }
    if (s.canUndo) {
      list.push(choice<Act>({ op: "undo_move" }, 6));
    }
    for (const slot of [0, 1, 2]) {
      list.push(choice<Act>({ op: "skill", slot, targetPick: 0 }));
      list.push(choice<Act>({ op: "skill", slot, targetPick: 2 }));
    }
    if (s.handCount > 0) {
      list.push(choice<Act>({ op: "tactic", handIdx: 0, targetPick: 0 }));
      list.push(choice<Act>({ op: "tactic", handIdx: 1, targetPick: 2 }));
    }
    list.push(choice<Act>({ op: "wait_face", dir: FACINGS[w.step % 4] }));
    list.push(choice<Act>({ op: "end_turn" }, 2));
    list.push(choice<Act>({ op: "auto_step" }, 4));
    list.push(choice<Act>({ op: "save_restore" }, 2));
    list.push(choice<Act>({ op: "abandon" }));
    return list;
  },
  act(w, a) {
    w.hosts.battle.send(a);
  },
  reply(_w, sent, reply) {
    const r = reply as Reply;
    assert(!r.error, "no-uncaught-error", `action ${sent.action.op} threw: ${r.error}`);
    assert(r.settled, "battle-settles", `action ${sent.action.op} did not settle to a rest phase`);

    if (sent.action.op === "undo_move" && r.preUndo && r.postUndo) {
      expect(r.postUndo.col, "undo-restores-col").toEqual(r.preUndo.col);
      expect(r.postUndo.row, "undo-restores-row").toEqual(r.preUndo.row);
      expect(r.postUndo.facing, "undo-restores-facing").toEqual(r.preUndo.facing);
      expect(r.postUndo.moved, "undo-clears-moved").toEqual(false);
      expect(r.postUndo.hp, "undo-no-hp-leak").toEqual(r.preUndo.hp);
      expect(r.postUndo.shield, "undo-no-shield-leak").toEqual(r.preUndo.shield);
      expect(r.postUndo.gold, "undo-no-gold-leak").toEqual(r.preUndo.gold);
    }

    if (sent.action.op === "save_restore" && r.beforeSave) {
      if (r.beforeSave.phase !== "victory" && r.beforeSave.phase !== "defeat") {
        assert(r.snapshotValid === true, "save-snapshot-valid", "serializeBattleState produced invalid snapshot");
        assert(r.afterRestore !== undefined, "save-restore-present", "restore produced no battle");
        expect(r.afterRestore, "save-restore-fidelity").toEqual(r.beforeSave);
      }
    }
  },
  check(w) {
    const s = w.snapshots.battle;
    if (!s.started) return;
    assert(s.settled, "settled-at-rest", `battle stuck in phase ${s.phase}`);
    expect(s.badNumberFields, "no-nan-numbers").toEqual([]);
    expect(s.badHpUnits, "valid-unit-hp-state").toEqual([]);
    expect(s.outOfBoundsUnits, "units-in-bounds").toEqual([]);
    expect(s.duplicateFootprintCells, "no-overlapping-units").toEqual([]);
    expect(s.duplicateDeckCards, "no-duplicate-deck-cards").toEqual([]);
    assert(s.ap >= 0, "non-negative-ap", `AP went negative: ${s.ap}`);
    if (s.phase === "player") {
      assert(
        s.activeUnitAlive && s.activeUnitTeam === "ally",
        "player-phase-has-living-ally",
        `phase=player but active=${s.activeUnitUid} alive=${s.activeUnitAlive} team=${s.activeUnitTeam}`,
      );
    }
  },
});
