/* Checks the shared cards and data upgrades, smoke-tests the optimizer, and, when the personal js/local-seed.js
 * is present, replays the two real battle reports through the engine using that file's bonus entries.
 * Run from the project folder:  ./test/run_tests.sh   (Node or macOS JavaScriptCore). */
var out = typeof print === "function" ? print : console.log;
if (typeof require === "function") {
  var fs = require("fs"), vm = require("vm");
  ["js/version.js", "js/sim.js", "js/gamedata.js", "js/local-seed.js", "js/data.js", "js/optimizer.js", "js/replay.js"].forEach(function (f) {
    if (f === "js/local-seed.js" && !fs.existsSync(f)) return;
    vm.runInThisContext(fs.readFileSync(f, "utf8"), { filename: f });
  });
} else {
  load("js/version.js"); load("js/sim.js"); load("js/gamedata.js");
  try { load("js/local-seed.js"); } catch (e) { /* personal file is optional */ }
  load("js/data.js"); load("js/optimizer.js"); load("js/replay.js");
}
var ok = true;
// Every script the page loads must parse; js/app.js needs a browser to run, so it is only parsed, not run.
(function () {
  var read = typeof require === "function" ? function (f) { return require("fs").readFileSync(f, "utf8"); } : readFile;
  var files = ["js/version.js", "js/sim.js", "js/gamedata.js", "js/data.js", "js/optimizer.js", "js/replay.js", "js/app.js"], bad = [];
  files.forEach(function (f) { try { new Function(read(f)); } catch (e) { bad.push(f + ": " + e.message); } });
  out("Page scripts parse: " + (bad.length ? bad.join("; ") : "all " + files.length + " ok"));
  var vok = /^(\d+\.\d+\.\d+|dev)$/.test(TB.VERSION || "");   // "dev" in the repo; the deploy stamps x.y.z
  out("Version: " + (TB.VERSION || "missing") + (vok ? "" : " (should be dev or x.y.z)"));
  if (!vok) ok = false;
  if (bad.length) ok = false;
})();
function expect(cond, msg) { if (!cond) { out("   FAIL: " + msg); ok = false; } }

// Shared cards: ids unique within each list, sane numbers, no personal fields. Troops and monsters are separate
// lists, so a troop you can hire and an enemy monster of the same name (Bull Rider V) may share an id.
(function () {
  var ids = { troops: {}, monsters: {}, squads: {} }, bad = 0;
  function flag(what) { bad++; out("   bad " + what); }
  ["troops", "monsters"].forEach(function (kind) {
    TB.GAME[kind].forEach(function (c) {
      if (ids[kind][c.id]) flag(kind + " id used twice: " + c.id);
      if (!(c.str > 0) || !(c.hp > 0) || "available" in c || "count" in c) flag(kind + " card: " + c.id);
      ids[kind][c.id] = true;
    });
  });
  (TB.GAME.squads || []).forEach(function (q) {
    if (ids.squads[q.id]) flag("squad id used twice: " + q.id);
    if (!q.squads.length || q.squads.some(function (e) { return !ids.monsters[e.monsterId] || !(e.count > 0); })) flag("squad: " + q.id);
    ids.squads[q.id] = true;
  });
  out("Shared cards: " + TB.GAME.troops.length + " troops, " + TB.GAME.monsters.length + " monsters, " + (TB.GAME.squads || []).length + " squads" + (bad ? ", " + bad + " bad" : ", all valid"));
  expect(!bad, "shared cards");
})();

// Upgrading data saved by version 1 (counts inside the cards, old ids).
(function () {
  var v1 = { version: 1, account: [], leaders: [], dragon: { name: "D", bonuses: [] }, temps: [], targets: [{ id: "P1", name: "x", squads: [{ monsterId: "M1", count: 5 }] }],
    troops: [{ id: "U1", name: "Spearman I", str: 50, hp: 150, cost: 1, pool: "leadership", tags: "melee guardsman human", bonus: "beast 80, mounted 39", dbl: 0, available: 10 },
             { id: "U2", name: "Rider I", str: 111, hp: 300, cost: 2, pool: "leadership", tags: "mounted guardsman human", bonus: "ranged 65, siege 54", dbl: 5, available: 3 },
             { id: "U3", name: "Homebrew", str: 1, hp: 2, cost: 1, pool: "leadership", tags: "", bonus: "", dbl: 0, available: 4 }],
    monsters: [{ id: "M1", name: "Ghoul", str: 28, hp: 84, tags: "melee beast undead", bonus: "mounted 10", dbl: 0 }],
    plan: { leaderIds: [], tempIds: [], enemy: [{ monsterId: "M1", count: 7 }], exclude: { U2: true } }, nextId: 100 };
  var s = TB.migrateState(v1), rider = s.troops.filter(function (t) { return t.id === "rider-i"; })[0];
  expect(s.counts["spearman-i"] === 10 && s.counts["rider-i"] === 3 && s.counts.U3 === 4, "counts moved");
  expect(!s.troops.some(function (t) { return "available" in t; }), "no counts left in cards");
  expect(rider.edited && rider.str === 111, "edited card kept");
  expect(!s.troops.filter(function (t) { return t.id === "spearman-i"; })[0].edited, "unchanged card follows shared list");
  expect(s.plan.enemy[0].monsterId === "ghoul" && s.targets.filter(function (t) { return t.id === "P1"; })[0].squads[0].monsterId === "ghoul" && s.plan.exclude["rider-i"], "ids remapped");
  expect(s.troops.length === TB.GAME.troops.length + 1, "all shared cards present");
  out("Upgrade from version 1: " + (ok ? "ok" : "problems above"));
})();

// Format checks for "strength against" and features fields.
(function () {
  var known = new Set(["flying", "melee", "ranged", "siege", "beast", "mounted"]);
  function n(t) { return TB.checkBonusText(t, known).length; }
  expect(n("flying 20, melee 45") === 0 && n("") === 0 && n("beast 1,367, mounted 667") === 0 && n("siege: +54%") === 0, "valid bonus text passes");
  expect(n("flying 20 melee 45") === 1 && n("flying 20,") === 1 && n("flying 20; melee 45") >= 1 && n("flying") === 1 && n("flyng 20") === 1, "bad bonus text warns");
  expect(/flying 20, melee 45/.test(TB.checkBonusText("flying 20 melee 45", known)[0]), "suggests the comma");
  expect(TB.checkTagsText("melee human").length === 0 && TB.checkTagsText("melee 45").length === 1, "features check");
  var p = TB.parseBonus("ranged 60 siege 40");
  expect(p.ranged === 0.6 && p.siege === 0.4, "missing comma still parsed");
  out("Format checks: " + (ok ? "ok" : "problems above"));
})();

// Optimizer on public data only: a new user with one leader and plain Spearman III against ghouls.
(function () {
  var st = TB.migrateState(JSON.parse(JSON.stringify({ version: TB.STATE_VERSION, leaders: [{ id: "L1", name: "h", kind: "hero", caps: { leadership: 3000, authority: 0, dominance: 0 }, bonuses: [] }],
    counts: { "spearman-iii": 3000, "archer-iii": 500 }, plan: { leaderIds: ["L1"], enemy: [{ monsterId: "ghoul", count: 2000 }] } })));
  var r = TB.optimizeSync(TB.buildProblem(st, st.plan), { effort: "quick" });
  out("Optimizer, public data (3,000 leadership vs 2,000 Ghouls): win " + (r.best.stats.win * 100).toFixed(1) + "%");
  expect(r.best.stats.win > 0.99, "optimizer on public data");
  var st0 = r.best.stats;
  expect(st0.lossMax >= st0.lossMean && st0.maxA.length === st0.lostA.length && st0.maxA.every(function (m, i) { return m >= st0.lostA[i]; }), "max losses at least the average");
})();

// Replay a battle: uses exactly the leader, dragon and boosts ticked for the report, and compares the losses.
(function () {
  var st = TB.migrateState(JSON.parse(JSON.stringify({ version: TB.STATE_VERSION,
    leaders: [{ id: "L1", name: "Hero", kind: "hero", caps: { leadership: 9000, authority: 0, dominance: 0 }, bonuses: [{ label: "Eq", target: "army", stat: "str", value: 10 }] },
              { id: "L2", name: "Captain", kind: "captain", caps: { leadership: 4000, authority: 0, dominance: 0 }, bonuses: [{ label: "F", target: "guardsman", stat: "hp", value: 25 }] }],
    dragon: { name: "Dragon", str: 24, hp: 24, strP: 0, hpP: 0, caps: { leadership: 0, authority: 0, dominance: 0 }, capsUnit: "points", bonuses: [] },
    temps: [{ id: "T1", name: "VIP", bonuses: [{ label: "VIP", target: "army", stat: "hp", value: 3 }] }],
    plan: { leaderIds: ["L1"], dragon: true, tempIds: [], enemy: [] } })));
  var rep = { army: [{ troopId: "spearman-iii", n: 1600, lost: "" }, { troopId: "archer-iii", n: 400, lost: "" }, { troopId: "rider-iii", n: 70, lost: "" }],
    enemy: [{ monsterId: "ghoul", count: 4000 }, { monsterId: "necromancer-ii", count: 200 }], first: "D", lost: "", result: "", leaderIds: ["L1"], dragon: true, tempIds: [] };
  var truth = TB.replayBattle(st, rep, { leaderIds: ["L1"], dragon: false, tempIds: ["T1"], first: "D" });
  rep.lost = truth.lost;
  var r = TB.compareReplay(st, rep);
  expect(truth.lost > 0, "replay loses troops");
  expect(!r.exact && r.settings.dragon === true && r.settings.tempIds.length === 0, "ticks used as given; wrong ticks show a mismatch");
  rep.dragon = false; rep.tempIds = ["T1"];
  st.plan.dragon = true; st.plan.tempIds = [];
  var r1 = TB.compareReplay(st, rep);
  expect(r1.exact && r1.replay.log.filter(function (e) { return !e.round; })[0].side === "D", "right ticks match exactly, enemy opens");
  rep.army.forEach(function (a, i) { a.lost = truth.lostBy[i]; }); rep.lost = "";
  var r2 = TB.compareReplay(st, rep);
  expect(r2.exact && r2.report.total === truth.lost, "per-squad losses");
  rep.army[0].lost = truth.lostBy[0] + 5;
  expect(TB.compareReplay(st, rep).diff === 5, "per-squad difference counted");
  rep.army[0].lost = truth.lostBy[0];
  var s0 = TB.compareReplay(st, rep).replay.log.filter(function (e) { return !e.round; });
  var k = s0.findIndex(function (e) { return !e.wiped; }) + 1;   // a strike whose double isn't cut short by the target's health
  rep.doubles = [k];
  var sd = TB.compareReplay(st, rep).replay.log.filter(function (e) { return !e.round; });
  if (!(sd[k - 1].proc && Math.abs(sd[k - 1].dealt - 2 * s0[k - 1].dealt) < 1 && sd.filter(function (e) { return e.proc; }).length === 1))
    out("   strike " + k + ": " + JSON.stringify(s0[k - 1]) + " / " + JSON.stringify(sd[k - 1]) + ", doubled " + sd.filter(function (e) { return e.proc; }).length);
  expect(sd[k - 1].proc && Math.abs(sd[k - 1].dealt - 2 * s0[k - 1].dealt) < 1 && sd.filter(function (e) { return e.proc; }).length === 1,
    "a ticked double-damage strike doubles that strike only");
  rep.doubles = [];
  out("Replay a battle: " + (ok ? "ok" : "problems above"));
})();

// Initiative: higher initiative strikes first each round; siege engines get +5 when the enemy has walls.
(function () {
  function card(kind, id) { return TB.GAME[kind].filter(function (c) { return c.id === id; })[0]; }
  function strikes(A, D, first) {
    var log = []; TB.battle(A.map(function (x) { return TB.makeSquad(x[0], x[1], "A"); }), D.map(function (x) { return TB.makeSquad(x[0], x[1], "D"); }), first, null, log);
    return log.filter(function (e) { return !e.round; });
  }
  var cat = card("troops", "catapult-i"), sp = card("troops", "spearman-iii"), walls = card("monsters", "citadel-walls-v"), ghoul = card("monsters", "ghoul");
  expect(cat && cat.initSiege === 5 && walls && TB.parseTags(walls.tags).has("fortification"), "catapult and walls cards for the initiative test");
  var siege = strikes([[sp, 3000], [cat, 400]], [[walls, 50], [ghoul, 2000]], "D");
  expect(siege[0].s === cat.name, "in a siege the catapult (initiative 15) strikes first, even when the enemy wins the coin flip");
  var siegeA = strikes([[sp, 3000], [cat, 400]], [[walls, 50], [ghoul, 2000]], "A");
  expect(siege[1].side === "D" && siegeA[0].s === cat.name && siegeA[1].side === "A", "after it, the coin flip decides who opens among the initiative-10 squads");
  var field = strikes([[sp, 3000], [cat, 400]], [[ghoul, 2000]], "D");
  expect(field[0].side === "D", "no walls: no siege bonus, the coin flip decides");
  var fast = Object.assign({}, ghoul, { id: "fast", name: "Fast ghoul", init: 12 });
  var f = strikes([[sp, 3000]], [[fast, 500], [ghoul, 2000]], "A");
  expect(f[0].s === "Fast ghoul" && f[1].side === "A", "a monster with initiative 12 strikes before the coin-flip winner, then the coin flip applies");
  var flat = strikes([[sp, 3000]], [[Object.assign({}, ghoul, { init: 10 }), 2000]], "A");
  expect(flat[0].side === "A", "equal initiative: unchanged");
  out("Initiative: " + (ok ? "ok" : "problems above"));
})();

if (!TB.LOCAL_SEED) out("Battle report replays: skipped (they need your personal js/local-seed.js)");
else (function () {

var S = TB.defaultState();
function troop(name, st) { return (st || S).troops.filter(function (t) { return t.name === name; })[0]; }
function monster(name, st) { return (st || S).monsters.filter(function (m) { return m.name.indexOf(name) === 0; })[0]; }
function army(plan, list, st) {
  st = st || S;
  var bon = TB.collectBonuses(st, plan);
  return list.map(function (p) { var t = troop(p[0], st); return TB.makeSquad(t, p[1], "A", TB.troopMultipliers(t, bon, "monster")); });
}
/* A replay can record what was different at the time of the battle (context): dragon values, account bonuses,
 * extra monster cards, leader cards. They are applied to a copy of the seed data for that replay only. */
function withContext(ctx) {
  var st = JSON.parse(JSON.stringify(S));
  if (!ctx) return st;
  if (ctx.dragon) Object.assign(st.dragon, ctx.dragon);
  if (ctx.account) st.account = JSON.parse(JSON.stringify(ctx.account));
  (ctx.monsters || []).forEach(function (m) { st.monsters.push(m); });
  (ctx.leaders || []).forEach(function (l) { st.leaders = st.leaders.filter(function (x) { return x.id !== l.id; }).concat([l]); });
  return st;
}
var ABBR = { "Spearman III": "SpIII", "Spearman II": "SpII", "Spearman I": "SpI", "Archer III": "ArIII", "Archer II": "ArII", "Archer I": "ArI",
  "Rider III": "RiIII", "Rider II": "RiII", "Rider I": "RiI", "Catapult II": "CaII", "Catapult I": "CaI", "Water Elemental III": "WE",
  "Epic Monster Hunter VI": "EMH", "Swordsman I": "Sw", "Legionary VI": "Leg", "Ghoul": "Gh", "Necromancer II": "Ne", "Dark Rider IV": "DR", "Banshee I": "Ba",
  "Fiend": "Fi", "Horned Demon II": "HD", "Cerberus": "Ce", "Cerberus IV": "Ce", "Arbalester VI": "Arb" };
function ab(n) { return ABBR[n] || (n.indexOf("Monster from") === 0 ? "Mon" : n); }

function check(title, A, D, first, procSteps, expected) {
  var step = 0, log = [];
  var rand = function () { step++; return procSteps.indexOf(step) >= 0 ? 0 : 1; };
  TB.battle(A, D, first, rand, log);
  var strikes = log.filter(function (e) { return !e.round; });
  var exp = expected.split("|").map(function (x) { return x.trim().split(/\s+/); });
  var bad = [];
  for (var i = 0; i < Math.max(strikes.length, exp.length); i++) {
    var s = strikes[i], e = exp[i];
    if (!s || !e) { bad.push("step " + (i + 1) + ": length differs (" + strikes.length + " vs " + exp.length + ")"); break; }
    var dmgOk = e[2] === "?" || Math.abs(s.dealt - Number(e[2])) <= 15;
    if (ab(s.s) !== e[0] || ab(s.t) !== e[1] || !dmgOk || s.kills !== Number(e[3]))
      bad.push("step " + (i + 1) + ": got " + ab(s.s) + "->" + ab(s.t) + " " + Math.round(s.dealt) + " k" + s.kills + ", report " + e.join(" "));
  }
  out(title + ": " + strikes.length + " strikes, " + (bad.length ? bad.length + " mismatches" : "all match"));
  bad.slice(0, 8).forEach(function (m) { out("   " + m); });
  return bad.length === 0;
}

// Your battle reports, from the personal seed: each lists the army sent, the enemy, who struck first, the steps where
// double damage happened, and every strike as "striker target damage kills" ("?" = damage not shown).
(TB.LOCAL_SEED.replays || []).forEach(function (r) {
  var st = withContext(r.context);
  ok = check(r.title, army({ leaderIds: r.leaderIds, dragon: !!r.dragon, tempIds: r.tempIds || [] }, r.army, st),
    r.enemy.map(function (e) { return TB.makeSquad(monster(e[0], st), e[1], "D"); }), r.first, r.procSteps || [], r.expected) && ok;
});

// Optimizer smoke test with your own data: must beat rare undead 13 when extra Rider III are available.
if (TB.optimizeSync) {
  var plan = JSON.parse(JSON.stringify(S.plan));
  var st = JSON.parse(JSON.stringify(S));
  st.counts["rider-iii"] = 400;
  st.leaders[0].caps.leadership = 6400;
  plan.enemy = [{ monsterId: "ghoul", count: 10000 }, { monsterId: "necromancer-ii", count: 390 }, { monsterId: "dark-rider-iv", count: 65 }];
  plan.leaderIds = [st.leaders[0].id]; plan.tempIds = []; plan.dragon = false;
  var res = TB.optimizeSync(TB.buildProblem(st, plan), { effort: "quick" });
  out("Optimizer, your data (quick, +400 Rider III, 6,400 leadership): win " + (res.best.stats.win * 100).toFixed(1) +
      "%, median loss " + Math.round(res.best.stats.lossMed) + ", evaluations " + res.evals);
  ok = res.best.stats.win > 0.9 && ok;
}
})();
out(ok ? "PASS" : "FAIL");
