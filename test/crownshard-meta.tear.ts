import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import {
  MAX_TACTIC_COPIES_PER_DECK,
  MAX_TACTIC_DECK,
  MAX_WORLD_EVENTS,
  MIN_TACTIC_DECK,
  OAKHAVEN_EXCHANGE_DEALS,
  abandonEndlessRun,
  autoBuildTacticDeck,
  buildWorldEventChapterSpec,
  buyOakhavenDeal,
  buyPack,
  buyWorldEventOffer,
  createInitialState,
  draftEndlessBlessing,
  getActiveTacticDeckUids,
  prepareEndlessVictoryDraft,
  selectEndlessWaveStage,
  serializeSave,
  startEndlessRun,
  tickWorldMapEvents,
  toggleTacticInDeck,
} from "../examples/crownshard/crownshard/simulation.ts";
import type { GameState, OakhavenExchangeDealId } from "../examples/crownshard/crownshard/types.ts";

const DEAL_IDS: readonly OakhavenExchangeDealId[] = OAKHAVEN_EXCHANGE_DEALS.map((d) => d.id);

type Act =
  | { op: "endless_start" }
  | { op: "endless_win_wave" }
  | { op: "endless_draft"; pick: number }
  | { op: "endless_abandon" }
  | { op: "tick_world_events" }
  | { op: "buy_caravan"; eventIdx: number; offerIdx: number }
  | { op: "buy_oakhaven"; dealId: OakhavenExchangeDealId }
  | { op: "buy_pack" }
  | { op: "toggle_tactic"; tacticIdx: number }
  | { op: "auto_deck" }
  | { op: "save_load" };

interface MetaDigest {
  gold: number;
  dust: number;
  shards: number;
  battlesWon: number;
  endlessRun: GameState["campaign"]["endlessRun"];
  worldEvents: {
    id: string;
    kind: string;
    fromStageId: string;
    toStageId: string;
    expiresAfterBattles: number;
    purchasedFlags: boolean[];
  }[];
  activeDeck: string[];
  oakhavenCycle: number;
  oakhavenPurchased: string[];
}

interface Reply {
  ok: boolean;
  error?: string;
  backToBackBiome?: string;
  doubleClaim?: string;
  beforeSave?: MetaDigest;
  afterLoad?: MetaDigest;
}

interface Snap {
  gold: number;
  dust: number;
  shards: number;
  hasEndless: boolean;
  pendingDraftCount: number;
  activeBlessings: string[];
  duplicateBlessings: string[];
  draftOverlapsActive: string[];
  worldEventCount: number;
  duplicateEventIds: string[];
  duplicateEventRoads: string[];
  merchantCount: number;
  tacticCount: number;
  activeDeckCount: number;
  duplicateDeckUids: string[];
  danglingDeckUids: string[];
  excessDeckCopies: string[];
}

function digestMeta(state: GameState): MetaDigest {
  const c = state.campaign;
  return {
    gold: c.gold,
    dust: c.dust,
    shards: c.shards,
    battlesWon: c.battlesWon,
    endlessRun: c.endlessRun
      ? {
          seed: c.endlessRun.seed,
          currentWave: c.endlessRun.currentWave,
          activeBlessings: [...c.endlessRun.activeBlessings],
          pendingDraft: [...c.endlessRun.pendingDraft],
          ...(c.endlessRun.lastBiome ? { lastBiome: c.endlessRun.lastBiome } : {}),
        }
      : null,
    worldEvents: (c.worldEvents ?? []).map((ev) => ({
      id: ev.id,
      kind: ev.kind,
      fromStageId: ev.fromStageId,
      toStageId: ev.toStageId,
      expiresAfterBattles: ev.expiresAfterBattles,
      purchasedFlags: (ev.offers ?? []).map((o) => Boolean(o.purchased)),
    })),
    activeDeck: [...getActiveTacticDeckUids(c)],
    oakhavenCycle: c.oakhavenExchange?.cycle ?? 0,
    oakhavenPurchased: [...(c.oakhavenExchange?.boughtIds ?? [])].sort(),
  };
}

const metaHost = host<{ state: GameState }, Act, Reply, Snap>({
  open: (ctx) => {
    const state = createInitialState(3000 + Number(ctx.seed % 10000n));
    state.campaign.gold = 4000;
    // Unlock world events & Oakhaven exchange by marking first 4 story stages cleared
    state.campaign.clearedStageIds = ["border_watch", "miller_ford", "sunken_bridge", "oakhaven_market"];
    state.campaign.chaptersCleared = 4;
    state.campaign.battlesWon = 4;
    return { state };
  },
  act(app, a): Reply {
    const { state } = app;
    const c = state.campaign;
    try {
      if (a.op === "endless_start") {
        startEndlessRun(state, 1);
        return { ok: true };
      }

      if (a.op === "endless_win_wave") {
        const run = c.endlessRun;
        if (!run) return { ok: false };
        const prevBiome = run.lastBiome;
        const stage = selectEndlessWaveStage(run.seed, run.currentWave, prevBiome);
        if (prevBiome && stage.biome === prevBiome) {
          return { ok: false, backToBackBiome: `wave ${run.currentWave} repeated biome ${stage.biome}` };
        }
        prepareEndlessVictoryDraft(state, run.currentWave, stage.biome);
        c.battlesWon += 1;
        return { ok: true };
      }

      if (a.op === "endless_draft") {
        const run = c.endlessRun;
        if (!run || run.pendingDraft.length === 0) return { ok: false };
        const pick = run.pendingDraft[a.pick % run.pendingDraft.length];
        const ok = draftEndlessBlessing(state, pick);
        return { ok };
      }

      if (a.op === "endless_abandon") {
        return { ok: abandonEndlessRun(state) };
      }

      if (a.op === "tick_world_events") {
        c.battlesWon += 1;
        const res = tickWorldMapEvents(c);
        // Verify combat events produce valid specs
        for (const ev of res.active) {
          if (ev.kind !== "wandering_merchant") {
            buildWorldEventChapterSpec(ev);
          }
        }
        return { ok: true };
      }

      if (a.op === "buy_caravan") {
        const merchants = (c.worldEvents ?? []).filter((e) => e.kind === "wandering_merchant");
        if (!merchants.length) return { ok: false };
        const ev = merchants[a.eventIdx % merchants.length];
        const wasPurchased = Boolean(ev.offers?.[a.offerIdx]?.purchased);
        const res = buyWorldEventOffer(state, ev.id, a.offerIdx);
        if (wasPurchased && res.ok) {
          return { ok: true, doubleClaim: `caravan ${ev.id} offer ${a.offerIdx} bought twice` };
        }
        return { ok: res.ok };
      }

      if (a.op === "buy_oakhaven") {
        const res = buyOakhavenDeal(state, a.dealId);
        return { ok: res.ok };
      }

      if (a.op === "buy_pack") {
        const res = buyPack(state, "recruit");
        return { ok: res !== null };
      }

      if (a.op === "toggle_tactic") {
        if (!c.tactics.length) return { ok: false };
        const t = c.tactics[a.tacticIdx % c.tactics.length];
        return { ok: toggleTacticInDeck(state, t.uid) };
      }

      if (a.op === "auto_deck") {
        autoBuildTacticDeck(state);
        return { ok: true };
      }

      if (a.op === "save_load") {
        const beforeSave = digestMeta(state);
        const raw = JSON.parse(JSON.stringify(serializeSave(state)));
        const resumed = createInitialState(999, raw);
        const afterLoad = digestMeta(resumed);
        app.state = resumed;
        return { ok: true, beforeSave, afterLoad };
      }

      return { ok: false };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      };
    }
  },
  observe(app): Snap {
    const c = app.state.campaign;
    const run = c.endlessRun;
    const activeBlessings = run ? [...run.activeBlessings] : [];
    const seenBless = new Set<string>();
    const duplicateBlessings: string[] = [];
    for (const b of activeBlessings) {
      if (seenBless.has(b)) duplicateBlessings.push(b);
      seenBless.add(b);
    }
    const draftOverlapsActive = run ? run.pendingDraft.filter((b) => seenBless.has(b)) : [];

    const events = c.worldEvents ?? [];
    const seenEvIds = new Set<string>();
    const duplicateEventIds: string[] = [];
    const seenRoads = new Set<string>();
    const duplicateEventRoads: string[] = [];
    let merchantCount = 0;
    for (const ev of events) {
      if (seenEvIds.has(ev.id)) duplicateEventIds.push(ev.id);
      seenEvIds.add(ev.id);
      const rk = `${ev.fromStageId}__${ev.toStageId}`;
      if (seenRoads.has(rk)) duplicateEventRoads.push(rk);
      seenRoads.add(rk);
      if (ev.kind === "wandering_merchant") merchantCount++;
    }

    const tacticByUid = new Map(c.tactics.map((t) => [t.uid, t]));
    const deck = getActiveTacticDeckUids(c);
    const seenDeck = new Set<string>();
    const duplicateDeckUids: string[] = [];
    const danglingDeckUids: string[] = [];
    const countsByTacticId = new Map<string, number>();
    for (const uid of deck) {
      if (seenDeck.has(uid)) duplicateDeckUids.push(uid);
      seenDeck.add(uid);
      const card = tacticByUid.get(uid);
      if (!card) {
        danglingDeckUids.push(uid);
      } else {
        countsByTacticId.set(card.tacticId, (countsByTacticId.get(card.tacticId) ?? 0) + 1);
      }
    }
    const excessDeckCopies: string[] = [];
    for (const [tid, count] of countsByTacticId) {
      if (count > MAX_TACTIC_COPIES_PER_DECK) {
        excessDeckCopies.push(`${tid}x${count}`);
      }
    }

    return {
      gold: c.gold,
      dust: c.dust,
      shards: c.shards,
      hasEndless: Boolean(run),
      pendingDraftCount: run ? run.pendingDraft.length : 0,
      activeBlessings,
      duplicateBlessings,
      draftOverlapsActive,
      worldEventCount: events.length,
      duplicateEventIds,
      duplicateEventRoads,
      merchantCount,
      tacticCount: c.tactics.length,
      activeDeckCount: deck.length,
      duplicateDeckUids,
      danglingDeckUids,
      excessDeckCopies,
    };
  },
});

export default test<Act, Record<string, never>, { meta: typeof metaHost }>({
  id: "crownshard-meta",
  maxSteps: 22,
  hosts: { meta: metaHost },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.meta;
    const list: Choice<Act>[] = [
      choice<Act>({ op: "tick_world_events" }, 3),
      choice<Act>({ op: "buy_oakhaven", dealId: DEAL_IDS[w.step % DEAL_IDS.length] }, 2),
      choice<Act>({ op: "buy_pack" }, 2),
      choice<Act>({ op: "auto_deck" }, 2),
      choice<Act>({ op: "save_load" }, 3),
    ];
    if (!s.hasEndless) {
      list.push(choice<Act>({ op: "endless_start" }, 3));
    } else {
      list.push(choice<Act>({ op: "endless_win_wave" }, 3));
      list.push(choice<Act>({ op: "endless_abandon" }));
      if (s.pendingDraftCount > 0) {
        list.push(choice<Act>({ op: "endless_draft", pick: w.step % s.pendingDraftCount }, 4));
      }
    }
    if (s.merchantCount > 0) {
      list.push(choice<Act>({ op: "buy_caravan", eventIdx: 0, offerIdx: w.step % 3 }, 3));
    }
    if (s.tacticCount > 0) {
      list.push(choice<Act>({ op: "toggle_tactic", tacticIdx: w.step % s.tacticCount }, 3));
    }
    return list;
  },
  act(w, a) {
    w.hosts.meta.send(a);
  },
  reply(_w, sent, reply) {
    const r = reply as Reply;
    assert(!r.error, "no-uncaught-error", `${sent.action.op} threw: ${r.error}`);
    assert(!r.backToBackBiome, "no-back-to-back-endless-biome", r.backToBackBiome ?? "");
    assert(!r.doubleClaim, "no-double-caravan-purchase", r.doubleClaim ?? "");
    if (sent.action.op === "save_load" && r.beforeSave) {
      expect(r.afterLoad, "meta-save-load-fidelity").toEqual(r.beforeSave);
    }
  },
  check(w) {
    const s = w.snapshots.meta;
    assert(s.gold >= 0 && s.dust >= 0 && s.shards >= 0, "non-negative-currencies", `g=${s.gold},d=${s.dust},s=${s.shards}`);
    expect(s.duplicateBlessings, "unique-endless-blessings").toEqual([]);
    expect(s.draftOverlapsActive, "draft-excludes-active-blessings").toEqual([]);
    assert(s.worldEventCount <= MAX_WORLD_EVENTS, "world-events-within-cap", `count=${s.worldEventCount}`);
    expect(s.duplicateEventIds, "unique-world-event-ids").toEqual([]);
    expect(s.duplicateEventRoads, "unique-world-event-roads").toEqual([]);
    expect(s.duplicateDeckUids, "unique-tactic-deck-uids").toEqual([]);
    expect(s.danglingDeckUids, "no-dangling-tactic-deck-uids").toEqual([]);
    expect(s.excessDeckCopies, "tactic-deck-copy-cap").toEqual([]);
    const minDeck = Math.min(MIN_TACTIC_DECK, s.tacticCount);
    assert(
      s.activeDeckCount >= minDeck && s.activeDeckCount <= MAX_TACTIC_DECK,
      "valid-tactic-deck-size",
      `deck=${s.activeDeckCount} (min=${minDeck}, max=${MAX_TACTIC_DECK})`,
    );
  },
});
