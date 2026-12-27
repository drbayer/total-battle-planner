/* Checks the shared cards and data upgrades, smoke-tests the optimizer, and, when the personal js/local-seed.js
 * is present, replays the two real battle reports through the engine using that file's bonus entries.
 * Run from the project folder:  ./test/run_tests.sh   (Node or macOS JavaScriptCore). */
var out = typeof print === "function" ? print : console.log;
if (typeof require === "function") {
  var fs = require("fs"), vm = require("vm");
  ["js/sim.js", "js/gamedata.js", "js/local-seed.js", "js/data.js", "js/optimizer.js"].forEach(function (f) {
    if (f === "js/local-seed.js" && !fs.existsSync(f)) return;
    vm.runInThisContext(fs.readFileSync(f, "utf8"), { filename: f });
  });
} else {
  load("js/sim.js"); load("js/gamedata.js");
  try { load("js/local-seed.js"); } catch (e) { /* personal file is optional */ }
  load("js/data.js"); load("js/optimizer.js");
}
var ok = true;
function expect(cond, msg) { if (!cond) { out("   FAIL: " + msg); ok = false; } }

// Shared cards: unique ids, sane numbers, no personal fields.
(function () {
  var ids = {}, bad = 0;
  TB.GAME.troops.concat(TB.GAME.monsters).forEach(function (c) {
    if (ids[c.id] || !(c.str > 0) || !(c.hp > 0) || "available" in c || "count" in c) bad++;
    ids[c.id] = true;
  });
  (TB.GAME.squads || []).forEach(function (q) {
    if (ids["squad:" + q.id] || !q.squads.length || q.squads.some(function (e) { return !ids[e.monsterId] || !(e.count > 0); })) bad++;
    ids["squad:" + q.id] = true;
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
  expect(s.plan.enemy[0].monsterId === "ghoul" && s.targets[0].squads[0].monsterId === "ghoul" && s.plan.exclude["rider-i"], "ids remapped");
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
/* A replay can record what was different at the time of the battle (context): dragon values, extra monster
 * cards, leader cards. They are applied to a copy of the seed data for that replay only. */
function withContext(ctx) {
  var st = JSON.parse(JSON.stringify(S));
  if (!ctx) return st;
  if (ctx.dragon) Object.assign(st.dragon, ctx.dragon);
  (ctx.monsters || []).forEach(function (m) { st.monsters.push(m); });
  (ctx.leaders || []).forEach(function (l) { st.leaders = st.leaders.filter(function (x) { return x.id !== l.id; }).concat([l]); });
  return st;
}
var ABBR = { "Spearman III": "SpIII", "Spearman II": "SpII", "Spearman I": "SpI", "Archer III": "ArIII", "Archer II": "ArII", "Archer I": "ArI",
  "Rider III": "RiIII", "Rider II": "RiII", "Rider I": "RiI", "Catapult II": "CaII", "Catapult I": "CaI", "Water Elemental III": "WE",
  "Epic Monster Hunter VI": "EMH", "Swordsman I": "Sw", "Legionary VI": "Leg", "Ghoul": "Gh", "Necromancer II": "Ne", "Dark Rider IV": "DR", "Banshee I": "Ba" };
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
