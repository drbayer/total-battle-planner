/* Army optimizer: highest win chance first, then lowest expected losses.
 *
 * 1. Start from "send as much as the caps allow" (scaled down evenly if your inventory exceeds a cap).
 * 2. Local search: add, remove or swap troops (restarting from a shaken-up best army when stuck); each candidate is scored on a fixed set of battle scenarios
 *    (both first-strike cases without luck, plus seeded runs with double-damage luck), so all candidates
 *    are compared on the same luck.
 * 3. The best few candidates and the starting army are re-checked with many simulated battles.
 */
var TB = typeof TB !== "undefined" ? TB : {};
(function (TB) {
  "use strict";

  var EFFORT = {
    quick: { scenarios: 6, budget: 1000, patience: 300, trials: 400, finalists: 5 },
    normal: { scenarios: 16, budget: 4000, patience: 500, trials: 1000, finalists: 10 },
    thorough: { scenarios: 32, budget: 12000, patience: 800, trials: 3000, finalists: 16 }
  };
  TB.EFFORT = EFFORT;

  TB.buildProblem = function (state, plan) {
    var bon = TB.collectBonuses(state, plan);
    var caps = TB.combinedCaps(state, plan);
    var troops = state.troops
      .filter(function (t) { return (Number((state.counts || {})[t.id]) || 0) > 0 && !(plan.exclude || {})[t.id]; })
      .map(function (t) {
        var mult = TB.troopMultipliers(t, bon, plan.battle);
        return { def: t, avail: Math.floor(Number(state.counts[t.id])), mult: mult, tmpl: TB.makeSquad(t, 0, "A", mult) };
      });
    var enemy = (plan.enemy || []).map(function (r) {
      var m = state.monsters.filter(function (x) { return x.id === r.monsterId; })[0];
      return m && Number(r.count) > 0 ? TB.makeSquad(m, r.count, "D") : null;
    }).filter(Boolean);
    return { troops: troops, caps: caps, enemy: enemy, first: plan.first || "coin", metric: plan.metric || "cost" };
  };

  TB.squadsFor = function (P, x) {
    var out = [];
    P.troops.forEach(function (t, i) {
      if (x[i] > 0) { var s = Object.assign({}, t.tmpl); s.n0 = x[i]; s.dmg = 0; out.push(s); }
    });
    return out;
  };

  TB.evaluateArmy = function (P, x, trials, seed) {
    var A0 = TB.squadsFor(P, x);
    return TB.runMany(A0, P.enemy, { trials: trials || 800, first: P.first, seed: seed || 987654, metric: P.metric });
  };

  function cmp(a, b) {
    if (Math.abs(a.win - b.win) > 1e-9) return b.win - a.win;
    if (a.win === 0 && Math.abs(a.left - b.left) > 1e-9) return a.left - b.left;
    return a.loss - b.loss;
  }

  function* core(P, opts) {
    var E = EFFORT[opts.effort] || EFFORT.normal;
    var n = P.troops.length;
    if (!n) throw new Error("No troops to choose from: enter how many of each troop you have available.");
    if (!P.enemy.length) throw new Error("Add at least one enemy squad.");
    var cost = P.troops.map(function (t) { return Math.max(0, Number(t.def.cost) || 0); });
    var pl = P.troops.map(function (t) { return t.def.pool || "leadership"; });
    var av = P.troops.map(function (t) { return t.avail; });
    function cap(p) { return Number(P.caps[p]) || 0; }
    function used(x, p) { var u = 0; for (var i = 0; i < n; i++) if (pl[i] === p) u += cost[i] * x[i]; return u; }
    function room(x, i) { return cost[i] > 0 ? Math.floor((cap(pl[i]) - used(x, pl[i])) / cost[i]) : Infinity; }

    // 1. starting army
    var x0 = new Array(n).fill(0);
    ["leadership", "authority", "dominance"].forEach(function (p) {
      var idx = []; for (var i = 0; i < n; i++) if (pl[i] === p) idx.push(i);
      var need = idx.reduce(function (t, i) { return t + cost[i] * av[i]; }, 0);
      var f = need > 0 ? Math.min(1, cap(p) / need) : 1;
      idx.forEach(function (i) { x0[i] = cost[i] > 0 ? Math.floor(av[i] * f) : av[i]; });
      idx.sort(function (a, b) {
        return P.troops[b].tmpl.str * P.troops[b].tmpl.sm / Math.max(1, cost[b]) - P.troops[a].tmpl.str * P.troops[a].tmpl.sm / Math.max(1, cost[a]);
      });
      idx.forEach(function (i) { x0[i] += Math.max(0, Math.min(av[i] - x0[i], room(x0, i))); });
    });
    if (x0.every(function (v) { return v === 0; }))
      throw new Error("The selected leaders have no capacity for these troops: check their leadership, authority and dominance caps.");

    // 2. scenarios and quick scoring
    var firsts = P.first === "coin" ? ["A", "D"] : [P.first];
    var scen = firsts.map(function (f) { return { first: f, seed: 0 }; });
    for (var k = 0; k < E.scenarios; k++) scen.push({ first: P.first === "coin" ? (k % 2 ? "D" : "A") : P.first, seed: 1000 + 7919 * k });
    var dPool0 = P.enemy.reduce(function (t, s) { return t + s.n0 * s.hpU; }, 0);
    function quick(x) {
      var A0 = TB.squadsFor(P, x), w = 0, loss = 0, left = 0;
      scen.forEach(function (sc) {
        var A = TB.cloneSquads(A0), D = TB.cloneSquads(P.enemy);
        TB.battle(A, D, sc.first, sc.seed ? TB.rng(sc.seed) : null);
        var dLeft = D.reduce(function (t, s) { return t + TB.pool(s); }, 0);
        if (dLeft <= 0) w++;
        loss += A.reduce(function (t, s) { return t + TB.lossOf(s, P.metric); }, 0);
        left += dPool0 ? dLeft / dPool0 : 0;
      });
      return { win: w / scen.length, loss: loss / scen.length, left: left / scen.length };
    }
    var cache = new Map(), evals = 0;
    function ev(x) {
      var key = x.join(",");
      var c = cache.get(key);
      if (c) return c.s;
      var s = quick(x); evals++;
      cache.set(key, { x: x.slice(), s: s });
      return s;
    }

    // 3. local search
    var rand = TB.rng(4242), cur = x0.slice(), cs = ev(cur), since = 0, tries = 0;
    var best = cur.slice(), bs = cs;
    var fracs = [0.25, 0.1, 0.04, 0.015, 0];
    while (evals < E.budget && tries < E.budget * 30) {
      tries++;
      if (since >= E.patience) {          // stuck: restart from the best army, shaken up
        cur = best.slice();
        for (var sh = 0; sh < 4; sh++) {
          var si = Math.floor(rand() * n), delta = Math.round((rand() - 0.5) * 0.3 * av[si]);
          cur[si] = Math.max(0, Math.min(av[si], cur[si] + delta));
          var over = -room(cur, si); if (over > 0) cur[si] = Math.max(0, cur[si] - over);
        }
        cs = ev(cur); since = 0;
      }
      var y = cur.slice(), i = Math.floor(rand() * n), p = pl[i];
      var fr = fracs[Math.floor(rand() * fracs.length)];
      var step = fr ? Math.max(1, Math.round(fr * Math.max(cap(p), cost[i], 1) / Math.max(cost[i], 1))) : 1;
      if (cost[i] === 0) step = Math.max(1, Math.round((fr || 0.01) * av[i]));
      var mv = rand(), a, r;
      if (mv < 0.3) {
        a = Math.min(step, av[i] - y[i], room(y, i)); if (a <= 0) { since++; continue; } y[i] += a;
      } else if (mv < 0.55) {
        r = Math.min(step, y[i]); if (r <= 0) { since++; continue; } y[i] -= r;
      } else {
        var j = Math.floor(rand() * n); if (j === i) continue;
        r = Math.min(step, y[i]); if (r <= 0) { since++; continue; } y[i] -= r;
        a = Math.min(av[j] - y[j], room(y, j)); if (a <= 0) { since++; continue; } y[j] += a;
      }
      var before = evals, s = ev(y);
      if (cmp(s, cs) < 0) { cur = y; cs = s; since = 0; if (cmp(s, bs) < 0) { best = y.slice(); bs = s; } } else since++;
      if (evals !== before && evals % 25 === 0) yield { phase: "search", done: Math.min(1, evals / E.budget), best: bs };
    }

    // 4. re-check the best candidates thoroughly (same luck for each)
    var ranked = Array.from(cache.values()).sort(function (a, b) { return cmp(a.s, b.s); });
    var finals = [], seen = {};
    ranked.forEach(function (c) { var key = c.x.join(","); if (finals.length < E.finalists && !seen[key]) { seen[key] = 1; finals.push({ x: c.x, label: "" }); } });
    var k0 = x0.join(",");
    if (!seen[k0]) finals.push({ x: x0, label: "Send as much as the caps allow" });
    else finals.forEach(function (f) { if (f.x.join(",") === k0) f.label = "Send as much as the caps allow"; });
    for (var f = 0; f < finals.length; f++) {
      finals[f].stats = TB.evaluateArmy(P, finals[f].x, E.trials, 555);
      yield { phase: "final", done: (f + 1) / finals.length, best: bs };
    }
    finals.sort(function (a, b) {
      if (Math.abs(a.stats.win - b.stats.win) > 1e-9) return b.stats.win - a.stats.win;
      return a.stats.lossMean - b.stats.lossMean;
    });
    var baseline = finals.filter(function (f) { return f.x.join(",") === k0; })[0];
    return { best: finals[0], finalists: finals, baseline: baseline, evals: evals, x0: x0 };
  }

  TB.optimizeSync = function (P, opts) {
    var g = core(P, opts || {}), r;
    while (!(r = g.next()).done) { /* run to completion */ }
    return r.value;
  };

  /* Async version for the page: works in ~40 ms slices so the page stays responsive. */
  TB.optimize = function (P, opts, onProgress, isCancelled) {
    return new Promise(function (resolve, reject) {
      var g;
      try { g = core(P, opts || {}); } catch (e) { reject(e); return; }
      function slice() {
        var t0 = Date.now(), r;
        try {
          do {
            if (isCancelled && isCancelled()) { reject(new Error("cancelled")); return; }
            r = g.next();
            if (r.done) { resolve(r.value); return; }
            if (onProgress) onProgress(r.value);
          } while (Date.now() - t0 < 40);
        } catch (e) { reject(e); return; }
        setTimeout(slice, 0);
      }
      setTimeout(slice, 0);
    });
  };
})(TB);
