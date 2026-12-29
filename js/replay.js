/* Replay a real battle report with the leader, dragon and boosts it shows, and compare the losses.
   rep = { army: [{troopId, n, lost}], enemy: [{monsterId, count}], first: "A" | "D", lost: total or "", result: "won" | "lost" | "",
           leaderIds, dragon, tempIds: what the report shows went into the battle (the Plan tab's settings when left out),
           doubles: strike numbers the report shows as double damage }
   Only the strikes listed in doubles deal double damage; every other strike deals its normal amount. */
var TB = typeof TB !== "undefined" ? TB : {};
(function (TB) {
  "use strict";
  function byId(list, id) { for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i]; return null; }
  function num(v) { return v === "" || v == null ? null : Number(v); }

  /* Rows that can be replayed: a known card and a positive count. */
  TB.replayRows = function (state, rep) {
    return {
      army: (rep.army || []).filter(function (r) { return byId(state.troops, r.troopId) && Number(r.n) > 0; }),
      enemy: (rep.enemy || []).filter(function (r) { return byId(state.monsters, r.monsterId) && Number(r.count) > 0; })
    };
  };

  /* One replay. settings = {leaderIds, dragon, tempIds, first}. */
  TB.replayBattle = function (state, rep, settings) {
    var rows = TB.replayRows(state, rep);
    var plan = Object.assign({}, state.plan, { leaderIds: settings.leaderIds, dragon: settings.dragon, tempIds: settings.tempIds });
    var bon = TB.collectBonuses(state, plan);
    var A = rows.army.map(function (r) { var t = byId(state.troops, r.troopId); return TB.makeSquad(t, r.n, "A", TB.troopMultipliers(t, bon, plan.battle)); });
    var D = rows.enemy.map(function (r) { return TB.makeSquad(byId(state.monsters, r.monsterId), r.count, "D"); });
    var log = [], dbl = (rep.doubles || []).map(Number), k = 0;
    /* TB.battle asks for one random number per strike and doubles when it is below the squad's chance: -Infinity always doubles. */
    TB.battle(A, D, settings.first, function () { k++; return dbl.indexOf(k) >= 0 ? -Infinity : Infinity; }, log);
    var lostBy = A.map(function (s) { return s.n0 - TB.alive(s); });
    return {
      lostBy: lostBy, lost: lostBy.reduce(function (a, b) { return a + b; }, 0), log: log,
      won: !D.some(function (s) { return TB.alive(s) > 0; }) && A.some(function (s) { return TB.alive(s) > 0; })
    };
  };

  /* What the report says was lost: the total if given, otherwise the sum of the per-squad numbers. */
  TB.reportLosses = function (state, rep) {
    var rows = TB.replayRows(state, rep).army, given = rows.filter(function (r) { return num(r.lost) != null; });
    var total = num(rep.lost);
    if (total == null && given.length === rows.length && rows.length) total = given.reduce(function (a, r) { return a + Number(r.lost); }, 0);
    return { total: total, perSquad: rows.map(function (r) { return num(r.lost); }), anyPerSquad: given.length > 0 };
  };

  /* The leader, dragon and boosts the report shows went into the battle. */
  TB.replayBase = function (state, rep) {
    var p = state.plan;
    return { leaderIds: (rep.leaderIds || p.leaderIds).slice(), dragon: rep.dragon == null ? !!p.dragon : !!rep.dragon, tempIds: (rep.tempIds || p.tempIds).slice() };
  };

  /* Replay with exactly what the user ticked and compare it with the report. */
  TB.compareReplay = function (state, rep) {
    var base = TB.replayBase(state, rep), rep0 = TB.reportLosses(state, rep);
    var settings = { leaderIds: base.leaderIds, dragon: base.dragon, tempIds: base.tempIds, first: rep.first === "D" ? "D" : "A" };
    var r = TB.replayBattle(state, rep, settings), diff = 0;
    /* Per-squad numbers when given; the total counts on its own only when typed in (otherwise it is their sum). */
    if (num(rep.lost) != null) diff += Math.abs(r.lost - rep0.total);
    rep0.perSquad.forEach(function (v, i) { if (v != null) diff += Math.abs(r.lostBy[i] - v); });
    var wrongResult = (rep.result === "won" && !r.won) || (rep.result === "lost" && r.won);
    return { settings: settings, replay: r, report: rep0, diff: diff, wrongResult: wrongResult, exact: diff === 0 && !wrongResult };
  };

  /* Plain-language description of a set of settings, and of how it differs from the Plan tab. */
  TB.describeSettings = function (state, s, withFirst) {
    function names(list, ids) { return list.filter(function (x) { return ids.indexOf(x.id) >= 0; }).map(function (x) { return x.name; }); }
    var ls = names(state.leaders || [], s.leaderIds), ts = names(state.temps || [], s.tempIds);
    return [ls.length ? ls.join(" + ") : "no leader", s.dragon ? (state.dragon.name || "dragon") : "no dragon", ts.length ? ts.join(", ") : "no boosts"]
      .concat(withFirst ? [s.first === "A" ? "you struck first" : "enemy struck first"] : []).join(", ");
  };
})(TB);
