import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { EQUIPMENT_BY_ID } from "../examples/crownshard/crownshard/data.ts";
import {
  EPIC_PITY_THRESHOLD,
  LEGENDARY_PITY_THRESHOLD,
  autoEquipBestFit,
  bulkSalvageCommonDupes,
  buyPack,
  canHeroEquipItem,
  computeHeroStats,
  craftEquipment,
  craftHero,
  createInitialState,
  equipItem,
  getHeroSubSpecOptions,
  getHeroTier4SpecOptions,
  maxSquadSize,
  mergeHero,
  normalizeEquipUpgradeLevel,
  previewBulkSalvageCommonDupes,
  salvageEquipCard,
  salvageHeroCard,
  selectHeroSubSpec,
  selectHeroTier4Spec,
  serializeSave,
  toggleEquipLock,
  toggleHeroLock,
  toggleSquadMember,
  unequipItem,
  upgradeEquipWithDuplicate,
  upgradeEquipWithGold,
} from "../examples/crownshard/crownshard/simulation.ts";
import type { EquipSlot, GameState, HeroClassId, PackId } from "../examples/crownshard/crownshard/types.ts";

const PACK_IDS: readonly PackId[] = ["recruit", "vanguard", "sovereign"];
const CRAFT_HEROES: readonly HeroClassId[] = ["knight", "archer", "mage", "cleric"];
const CRAFT_EQUIPS = ["iron_sword", "apprentice_staff", "hunter_bow", "sunsteel_blade"] as const;
const SLOTS: readonly EquipSlot[] = ["weapon", "armor", "relic"];

type Act =
  | { op: "buy_pack"; packId: PackId }
  | { op: "equip"; heroIdx: number; equipIdx: number }
  | { op: "unequip"; heroIdx: number; slot: EquipSlot }
  | { op: "auto_equip"; heroIdx: number }
  | { op: "toggle_equip_lock"; equipIdx: number }
  | { op: "toggle_hero_lock"; heroIdx: number }
  | { op: "toggle_squad"; heroIdx: number }
  | { op: "merge_hero"; heroIdx: number }
  | { op: "upgrade_gold"; equipIdx: number }
  | { op: "upgrade_dup"; equipIdx: number }
  | { op: "salvage_hero"; heroIdx: number }
  | { op: "salvage_equip"; equipIdx: number }
  | { op: "bulk_salvage" }
  | { op: "craft_hero"; heroId: HeroClassId }
  | { op: "craft_equip"; equipId: string }
  | { op: "evolve_hero"; heroIdx: number; pick: number }
  | { op: "save_load" };

interface CampaignDigest {
  gold: number;
  dust: number;
  shards: number;
  packsSinceEpic: number;
  packsSinceLegendary: number;
  squadUids: string[];
  heroes: {
    uid: string;
    heroId: string;
    stars: number;
    level: number;
    weaponUid: string | null;
    armorUid: string | null;
    relicUid: string | null;
    locked: boolean;
    subSpecId: string | null;
    tier4SpecId: string | null;
  }[];
  equipment: {
    uid: string;
    equipId: string;
    slot: string;
    upgradeLevel: number;
    locked: boolean;
  }[];
}

interface Reply {
  ok: boolean;
  error?: string;
  stoleFromOther?: string;
  salvagedLocked?: boolean;
  consumedForbiddenFodder?: string;
  bulkMismatch?: string;
  beforeSave?: CampaignDigest;
  afterLoad?: CampaignDigest;
}

interface Snap {
  gold: number;
  dust: number;
  shards: number;
  heroCount: number;
  equipCount: number;
  squadCount: number;
  maxSquad: number;
  packsSinceEpic: number;
  packsSinceLegendary: number;
  duplicateHeroUids: string[];
  duplicateEquipUids: string[];
  danglingEquipRefs: string[];
  wrongSlotRefs: string[];
  incompatibleEquipRefs: string[];
  sharedEquipUids: string[];
  badSquadRefs: string[];
  duplicateSquadClasses: string[];
  badSelectedCampHero: boolean;
  badStats: string[];
}

function digestCampaign(state: GameState): CampaignDigest {
  const c = state.campaign;
  return {
    gold: c.gold,
    dust: c.dust,
    shards: c.shards,
    packsSinceEpic: c.packsSinceEpic,
    packsSinceLegendary: c.packsSinceLegendary,
    squadUids: [...c.squadUids],
    heroes: c.heroes.map((h) => ({
      uid: h.uid,
      heroId: h.heroId,
      stars: h.stars,
      level: h.level ?? 1,
      weaponUid: h.weaponUid,
      armorUid: h.armorUid,
      relicUid: h.relicUid,
      locked: Boolean(h.locked),
      subSpecId: h.subSpecId ?? null,
      tier4SpecId: h.tier4SpecId ?? null,
    })),
    equipment: c.equipment.map((e) => ({
      uid: e.uid,
      equipId: e.equipId,
      slot: e.slot,
      upgradeLevel: normalizeEquipUpgradeLevel(e.upgradeLevel),
      locked: Boolean(e.locked),
    })),
  };
}

function ownerMap(state: GameState): Map<string, string> {
  const map = new Map<string, string>();
  for (const h of state.campaign.heroes) {
    if (h.weaponUid) map.set(h.weaponUid, h.uid);
    if (h.armorUid) map.set(h.armorUid, h.uid);
    if (h.relicUid) map.set(h.relicUid, h.uid);
  }
  return map;
}

const campaignHost = host<{ state: GameState }, Act, Reply, Snap>({
  open: (ctx) => {
    const state = createInitialState(2000 + Number(ctx.seed % 10000n));
    // Give enough currency to exercise packs, tempering, merging, forging right away
    state.campaign.gold = 3000;
    state.campaign.dust = 600;
    state.campaign.shards = 600;
    return { state };
  },
  act(app, a): Reply {
    const { state } = app;
    const c = state.campaign;
    try {
      if (a.op === "buy_pack") {
        const res = buyPack(state, a.packId);
        return { ok: res !== null };
      }

      if (a.op === "equip") {
        if (!c.heroes.length || !c.equipment.length) return { ok: false };
        const h = c.heroes[a.heroIdx % c.heroes.length];
        const e = c.equipment[a.equipIdx % c.equipment.length];
        return { ok: equipItem(state, h.uid, e.uid) };
      }

      if (a.op === "unequip") {
        if (!c.heroes.length) return { ok: false };
        const h = c.heroes[a.heroIdx % c.heroes.length];
        return { ok: unequipItem(state, h.uid, a.slot) };
      }

      if (a.op === "auto_equip") {
        if (!c.heroes.length) return { ok: false };
        const h = c.heroes[a.heroIdx % c.heroes.length];
        const ownersBefore = ownerMap(state);
        const equipped = autoEquipBestFit(state, h.uid);
        for (const item of equipped) {
          const prevOwner = ownersBefore.get(item.uid);
          if (prevOwner && prevOwner !== h.uid) {
            return { ok: true, stoleFromOther: `${item.uid} from ${prevOwner} to ${h.uid}` };
          }
        }
        return { ok: equipped.length > 0 };
      }

      if (a.op === "toggle_equip_lock") {
        if (!c.equipment.length) return { ok: false };
        const e = c.equipment[a.equipIdx % c.equipment.length];
        return { ok: toggleEquipLock(state, e.uid) };
      }

      if (a.op === "toggle_hero_lock") {
        if (!c.heroes.length) return { ok: false };
        const h = c.heroes[a.heroIdx % c.heroes.length];
        return { ok: toggleHeroLock(state, h.uid) };
      }

      if (a.op === "toggle_squad") {
        if (!c.heroes.length) return { ok: false };
        const h = c.heroes[a.heroIdx % c.heroes.length];
        return { ok: toggleSquadMember(state, h.uid) };
      }

      if (a.op === "merge_hero") {
        if (!c.heroes.length) return { ok: false };
        const h = c.heroes[a.heroIdx % c.heroes.length];
        const lockedBefore = new Set(c.heroes.filter((x) => x.locked).map((x) => x.uid));
        const ok = mergeHero(state, h.uid);
        if (ok) {
          const remaining = new Set(c.heroes.map((x) => x.uid));
          for (const uid of lockedBefore) {
            if (!remaining.has(uid)) {
              return { ok: true, salvagedLocked: true };
            }
          }
        }
        return { ok };
      }

      if (a.op === "upgrade_gold") {
        if (!c.equipment.length) return { ok: false };
        const e = c.equipment[a.equipIdx % c.equipment.length];
        const res = upgradeEquipWithGold(state, e.uid);
        return { ok: res !== null };
      }

      if (a.op === "upgrade_dup") {
        if (!c.equipment.length) return { ok: false };
        const e = c.equipment[a.equipIdx % c.equipment.length];
        const ownersBefore = ownerMap(state);
        const itemsBefore = new Map(c.equipment.map((it) => [it.uid, { ...it }]));
        const res = upgradeEquipWithDuplicate(state, e.uid);
        if (res && res.consumedDuplicateUid) {
          const fodder = itemsBefore.get(res.consumedDuplicateUid);
          if (fodder) {
            if (fodder.locked) return { ok: true, consumedForbiddenFodder: `locked:${fodder.uid}` };
            if (ownersBefore.has(fodder.uid)) return { ok: true, consumedForbiddenFodder: `equipped:${fodder.uid}` };
            if (normalizeEquipUpgradeLevel(fodder.upgradeLevel) > 0) {
              return { ok: true, consumedForbiddenFodder: `tempered:${fodder.uid}` };
            }
          }
        }
        return { ok: res !== null };
      }

      if (a.op === "salvage_hero") {
        if (!c.heroes.length) return { ok: false };
        const h = c.heroes[a.heroIdx % c.heroes.length];
        const wasLocked = Boolean(h.locked);
        const gold = salvageHeroCard(state, h.uid);
        return { ok: gold > 0, salvagedLocked: wasLocked && gold > 0 };
      }

      if (a.op === "salvage_equip") {
        if (!c.equipment.length) return { ok: false };
        const e = c.equipment[a.equipIdx % c.equipment.length];
        const wasLocked = Boolean(e.locked);
        const gold = salvageEquipCard(state, e.uid);
        return { ok: gold > 0, salvagedLocked: wasLocked && gold > 0 };
      }

      if (a.op === "bulk_salvage") {
        const preview = previewBulkSalvageCommonDupes(c);
        const goldBefore = c.gold;
        const dustBefore = c.dust;
        const res = bulkSalvageCommonDupes(state);
        const goldDelta = c.gold - goldBefore;
        const dustDelta = c.dust - dustBefore;
        if (
          res.salvagedCount !== preview.count ||
          res.totalGold !== preview.totalGold ||
          res.totalDust !== preview.totalDust ||
          goldDelta !== preview.totalGold ||
          dustDelta !== preview.totalDust
        ) {
          return {
            ok: true,
            bulkMismatch: `preview=(${preview.count},${preview.totalGold}g,${preview.totalDust}d) actual=(${res.salvagedCount},${res.totalGold}g/${goldDelta}g,${res.totalDust}d/${dustDelta}d)`,
          };
        }
        return { ok: res.salvagedCount > 0 };
      }

      if (a.op === "craft_hero") {
        const card = craftHero(state, a.heroId);
        return { ok: card !== null };
      }

      if (a.op === "craft_equip") {
        const card = craftEquipment(state, a.equipId);
        return { ok: card !== null };
      }

      if (a.op === "evolve_hero") {
        if (!c.heroes.length) return { ok: false };
        const h = c.heroes[a.heroIdx % c.heroes.length];
        if (h.stars >= 3 && !h.subSpecId) {
          const opts = getHeroSubSpecOptions(h.heroId);
          if (opts.length > 0) {
            return { ok: selectHeroSubSpec(state, h.uid, opts[a.pick % opts.length].id) };
          }
        }
        if (h.stars >= 4 && h.subSpecId && !h.tier4SpecId) {
          const opts = getHeroTier4SpecOptions(h.subSpecId);
          if (opts.length > 0) {
            return { ok: selectHeroTier4Spec(state, h.uid, opts[a.pick % opts.length].id) };
          }
        }
        return { ok: false };
      }

      if (a.op === "save_load") {
        const beforeSave = digestCampaign(state);
        const raw = JSON.parse(JSON.stringify(serializeSave(state)));
        const resumed = createInitialState(999, raw);
        const afterLoad = digestCampaign(resumed);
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
    const heroByUid = new Map<string, (typeof c.heroes)[number]>();
    const duplicateHeroUids: string[] = [];
    for (const h of c.heroes) {
      if (heroByUid.has(h.uid)) duplicateHeroUids.push(h.uid);
      heroByUid.set(h.uid, h);
    }

    const equipByUid = new Map<string, (typeof c.equipment)[number]>();
    const duplicateEquipUids: string[] = [];
    for (const e of c.equipment) {
      if (equipByUid.has(e.uid)) duplicateEquipUids.push(e.uid);
      equipByUid.set(e.uid, e);
    }

    const danglingEquipRefs: string[] = [];
    const wrongSlotRefs: string[] = [];
    const incompatibleEquipRefs: string[] = [];
    const sharedEquipUids: string[] = [];
    const equipOwners = new Map<string, string>();
    const badStats: string[] = [];

    for (const h of c.heroes) {
      const checks: [EquipSlot, string | null][] = [
        ["weapon", h.weaponUid],
        ["armor", h.armorUid],
        ["relic", h.relicUid],
      ];
      for (const [slot, uid] of checks) {
        if (!uid) continue;
        const item = equipByUid.get(uid);
        if (!item) {
          danglingEquipRefs.push(`${h.uid}.${slot}=${uid}`);
          continue;
        }
        if (item.slot !== slot) {
          wrongSlotRefs.push(`${h.uid}.${slot}=${uid}(${item.slot})`);
        }
        if (!EQUIPMENT_BY_ID[item.equipId] || !canHeroEquipItem(h.heroId, item.equipId)) {
          incompatibleEquipRefs.push(`${h.uid}(${h.heroId})->${item.equipId}`);
        }
        const prev = equipOwners.get(uid);
        if (prev && prev !== h.uid) {
          sharedEquipUids.push(`${uid}:${prev}+${h.uid}`);
        } else {
          equipOwners.set(uid, h.uid);
        }
      }

      const st = computeHeroStats(c, h);
      if (
        !Number.isFinite(st.maxHp) ||
        st.maxHp <= 0 ||
        !Number.isFinite(st.atk) ||
        !Number.isFinite(st.def) ||
        !Number.isFinite(st.powerScore) ||
        st.powerScore < 0
      ) {
        badStats.push(`${h.uid}:hp=${st.maxHp},atk=${st.atk},pwr=${st.powerScore}`);
      }
    }

    const badSquadRefs: string[] = [];
    const duplicateSquadClasses: string[] = [];
    const seenSquadUids = new Set<string>();
    const seenSquadClasses = new Set<string>();
    for (const uid of c.squadUids) {
      const h = heroByUid.get(uid);
      if (!h) {
        badSquadRefs.push(`missing:${uid}`);
        continue;
      }
      if (seenSquadUids.has(uid)) badSquadRefs.push(`dup:${uid}`);
      seenSquadUids.add(uid);
      if (seenSquadClasses.has(h.heroId)) duplicateSquadClasses.push(h.heroId);
      seenSquadClasses.add(h.heroId);
    }

    const badSelectedCampHero =
      c.selectedCampHeroUid !== null && !heroByUid.has(c.selectedCampHeroUid);

    return {
      gold: c.gold,
      dust: c.dust,
      shards: c.shards,
      heroCount: c.heroes.length,
      equipCount: c.equipment.length,
      squadCount: c.squadUids.length,
      maxSquad: maxSquadSize(c),
      packsSinceEpic: c.packsSinceEpic,
      packsSinceLegendary: c.packsSinceLegendary,
      duplicateHeroUids,
      duplicateEquipUids,
      danglingEquipRefs,
      wrongSlotRefs,
      incompatibleEquipRefs,
      sharedEquipUids,
      badSquadRefs,
      duplicateSquadClasses,
      badSelectedCampHero,
      badStats,
    };
  },
});

export default test<Act, Record<string, never>, { camp: typeof campaignHost }>({
  id: "crownshard-campaign",
  maxSteps: 25,
  hosts: { camp: campaignHost },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.camp;
    const list: Choice<Act>[] = [
      choice<Act>({ op: "buy_pack", packId: PACK_IDS[w.step % PACK_IDS.length] }, 3),
      choice<Act>({ op: "craft_hero", heroId: CRAFT_HEROES[w.step % CRAFT_HEROES.length] }),
      choice<Act>({ op: "craft_equip", equipId: CRAFT_EQUIPS[w.step % CRAFT_EQUIPS.length] }, 2),
      choice<Act>({ op: "bulk_salvage" }, 2),
      choice<Act>({ op: "save_load" }, 2),
    ];
    if (s.heroCount > 0) {
      const hi = w.step % s.heroCount;
      const hi2 = (w.step + 1) % s.heroCount;
      list.push(choice<Act>({ op: "auto_equip", heroIdx: hi }, 2));
      list.push(choice<Act>({ op: "unequip", heroIdx: hi, slot: SLOTS[w.step % 3] }));
      list.push(choice<Act>({ op: "toggle_hero_lock", heroIdx: hi }));
      list.push(choice<Act>({ op: "toggle_squad", heroIdx: hi }));
      list.push(choice<Act>({ op: "merge_hero", heroIdx: hi }, 3));
      list.push(choice<Act>({ op: "merge_hero", heroIdx: hi2 }, 2));
      list.push(choice<Act>({ op: "salvage_hero", heroIdx: hi }, 2));
      list.push(choice<Act>({ op: "evolve_hero", heroIdx: hi, pick: w.step % 2 }));
    }
    if (s.equipCount > 0) {
      const ei = w.step % s.equipCount;
      const ei2 = (w.step + 3) % s.equipCount;
      list.push(choice<Act>({ op: "toggle_equip_lock", equipIdx: ei }));
      list.push(choice<Act>({ op: "upgrade_gold", equipIdx: ei }, 2));
      list.push(choice<Act>({ op: "upgrade_dup", equipIdx: ei }, 2));
      list.push(choice<Act>({ op: "salvage_equip", equipIdx: ei }, 2));
      if (s.heroCount > 0) {
        list.push(choice<Act>({ op: "equip", heroIdx: w.step % s.heroCount, equipIdx: ei }, 2));
        list.push(choice<Act>({ op: "equip", heroIdx: (w.step + 1) % s.heroCount, equipIdx: ei2 }));
      }
    }
    return list;
  },
  act(w, a) {
    w.hosts.camp.send(a);
  },
  reply(_w, sent, reply) {
    const r = reply as Reply;
    assert(!r.error, "no-uncaught-error", `action ${sent.action.op} threw: ${r.error}`);
    assert(!r.stoleFromOther, "auto-equip-no-steal", `autoEquipBestFit stole ${r.stoleFromOther}`);
    assert(!r.salvagedLocked, "locked-card-protected", `${sent.action.op} salvaged a locked card`);
    assert(!r.consumedForbiddenFodder, "fuse-fodder-protected", `upgradeEquipWithDuplicate consumed ${r.consumedForbiddenFodder}`);
    assert(!r.bulkMismatch, "bulk-salvage-matches-preview", `bulk salvage mismatch: ${r.bulkMismatch}`);
    if (sent.action.op === "save_load" && r.beforeSave) {
      expect(r.afterLoad, "campaign-save-load-fidelity").toEqual(r.beforeSave);
    }
  },
  check(w) {
    const s = w.snapshots.camp;
    assert(Number.isInteger(s.gold) && s.gold >= 0, "valid-gold", `gold=${s.gold}`);
    assert(Number.isInteger(s.dust) && s.dust >= 0, "valid-dust", `dust=${s.dust}`);
    assert(Number.isInteger(s.shards) && s.shards >= 0, "valid-shards", `shards=${s.shards}`);
    assert(s.heroCount >= 1, "at-least-one-hero", `heroCount=${s.heroCount}`);
    assert(s.squadCount >= 1 && s.squadCount <= s.maxSquad, "valid-squad-size", `squad=${s.squadCount}/${s.maxSquad}`);
    assert(
      s.packsSinceEpic >= 0 && s.packsSinceEpic <= EPIC_PITY_THRESHOLD,
      "valid-epic-pity",
      `packsSinceEpic=${s.packsSinceEpic}`,
    );
    assert(
      s.packsSinceLegendary >= 0 && s.packsSinceLegendary <= LEGENDARY_PITY_THRESHOLD,
      "valid-legendary-pity",
      `packsSinceLegendary=${s.packsSinceLegendary}`,
    );
    expect(s.duplicateHeroUids, "unique-hero-uids").toEqual([]);
    expect(s.duplicateEquipUids, "unique-equip-uids").toEqual([]);
    expect(s.danglingEquipRefs, "no-dangling-equip-refs").toEqual([]);
    expect(s.wrongSlotRefs, "no-wrong-slot-equips").toEqual([]);
    expect(s.incompatibleEquipRefs, "no-incompatible-equips").toEqual([]);
    expect(s.sharedEquipUids, "no-shared-equip-between-heroes").toEqual([]);
    expect(s.badSquadRefs, "valid-squad-refs").toEqual([]);
    expect(s.duplicateSquadClasses, "no-duplicate-squad-classes").toEqual([]);
    assert(!s.badSelectedCampHero, "valid-selected-camp-hero", "selectedCampHeroUid points to missing hero");
    expect(s.badStats, "valid-hero-stats").toEqual([]);
  },
});
