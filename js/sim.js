/* Total Battle combat engine.
 *
 * Rules fitted to two real battle reports (a 100-step hero-led loss and a captain-led win);
 * both replay to within a few points of damage (see test/replay_test.js).
 *
 *   damage    = alive units x card strength x (strength multiplier + card "strength against" bonus
 *               that matches the target's features), doubled on a double-damage proc
 *   cap       : damage never exceeds the target squad's remaining health (no overflow to other squads)
 *   deaths    = floor(cumulative damage taken / unit health): partial damage stays on the squad
 *   order     : sides alternate strikes; on its turn a side strikes with its strongest squad
 *               (alive x strength x multiplier) that has not struck yet this round. When one side has
 *               no strikers left the other side finishes the round. Round 1 opener is a coin flip at
 *               equal initiative; later rounds open with the side that did not strike last.
 *   initiative: card initiative (10 for most units) plus the card's siege bonus when the enemy army has
 *               walls (a squad tagged "fortification"): catapults and other siege engines get +5. Each
 *               round, squads with higher initiative strike before any squad with lower initiative; within
 *               equal initiative the order above applies, and round 1's coin flip decides the first tier
 *               where both sides have squads. Not yet checked against a siege battle report.
 *   targeting : the enemy squad that takes the most damage (bonus included, cap applied);
 *               ties go to the enemy squad that would hurt the striker most.
 *   bonuses   : every percentage bonus (hero, captain, dragon, talents, Hall of Fame, research, VIP...)
 *               adds into one multiplier: multiplier = 1 + sum(bonus %) / 100.
 *
 * Classic script (no modules) so the app also works when opened straight from disk.
 */
var TB = typeof TB !== "undefined" ? TB : {};
(function (TB) {
  "use strict";

  TB.TARGETS = [
    ["army", "Whole army"], ["guardsman", "Guardsmen"], ["specialist", "Specialists"],
    ["engineer", "Engineer corps"], ["monster", "Monsters (dominance troops)"],
    ["mercenary", "Mercenaries (authority troops)"], ["melee", "Melee units"], ["ranged", "Ranged units"],
    ["mounted", "Mounted units"], ["flying", "Flying units"], ["siege", "Siege engines"]
  ];
  TB.STATS = [
    ["str", "Strength"], ["hp", "Health"], ["strM", "Strength vs monsters"], ["hpM", "Health vs monsters"],
    ["strP", "Strength vs players"], ["hpP", "Health vs players"], ["dbl", "Double damage chance"]
  ];
  TB.POOLS = [["leadership", "Leadership"], ["authority", "Authority"], ["dominance", "Dominance"]];

  var SYN = { guardsmen: "guardsman", specialists: "specialist", engineers: "engineer", corps: "", units: "", unit: "", and: "" };
  function norm(w) {
    w = String(w).toLowerCase().replace(/[^a-z]/g, "");
    if (Object.prototype.hasOwnProperty.call(SYN, w)) return SYN[w];
    return w.replace(/^(.{3,}?)s$/, "$1");
  }
  TB.norm = norm;

  TB.parseTags = function (text) {
    var s = new Set();
    String(text || "").split(/[\s,;]+/).forEach(function (w) { var k = norm(w); if (k) s.add(k); });
    return s;
  };

  /* "beast 180, mounted 88" or "siege engines: +54%" -> {beast: 1.8, mounted: 0.88, siege: 0.54} */
  /* Bonus words that aren't ordinary feature tags of any troop: walls, and enemy groups some mercenaries target. */
  TB.SPECIAL_WORDS = ["fortification", "epic", "contract", "frozen", "forest", "beastman", "pumpkin", "yokai", "yao",
    "swarmmounted", "swarmmelee", "swarmflying", "swarmranged"];

  /* Expected format: pairs of "feature number" separated by commas, e.g. "flying 20, melee 45".
   * known: optional Set of normalized feature words; unknown words get a warning. Returns a list of problems. */
  TB.checkBonusText = function (text, known) {
    var t = String(text || "").trim(), out = [];
    if (!t) return out;
    if (/;/.test(t)) out.push("Separate pairs with commas, not semicolons.");
    t.replace(/(\d),(?=\d{3}(?!\d))/g, "$1").split(/[,;]/).forEach(function (seg, i, all) {
      seg = seg.trim();
      if (!seg) { out.push(i === all.length - 1 ? "Remove the comma at the end." : "There's an extra comma."); return; }
      var m = seg.match(/^([A-Za-z][A-Za-z ]*?)\s*:?\s*\+?\d+(?:\.\d+)?\s*%?$/);
      if (!m) {
        out.push((seg.match(/\d+/g) || []).length > 1 ? "Put a comma between each pair: \"" + seg.replace(/(\d%?)\s+(?=[A-Za-z])/g, "$1, ") + "\"."
          : "\"" + seg + "\" should be a feature word and a number, like \"melee 45\".");
        return;
      }
      var key = norm(m[1].trim().split(/\s+/)[0]);
      if (known && key && !known.has(key)) out.push("No troop or monster has the feature \"" + m[1].trim() + "\", so that bonus never applies. Check the spelling.");
    });
    return out;
  };
  TB.checkTagsText = function (text) {
    return /[^A-Za-z\s,]/.test(String(text || "")) ? ["Features are words only, separated by spaces, like \"melee guardsman human\"."] : [];
  };

  /* Lenient on purpose: if a comma is missing ("ranged 60 siege 40") both pairs still count; the page warns about the format. */
  TB.parseBonus = function (text) {
    var out = {}, re = /([A-Za-z][A-Za-z ]*?)\s*[:=]?\s*\+?(-?\d+(?:\.\d+)?)\s*%?/g, m;
    String(text || "").replace(/(\d),(?=\d{3}(?!\d))/g, "$1").split(/[,;\n]+/).forEach(function (seg) {
      re.lastIndex = 0;
      while ((m = re.exec(seg))) {
        var key = norm(m[1].trim().split(/\s+/)[0]);
        if (key) out[key] = (out[key] || 0) + Number(m[2]) / 100;
      }
    });
    return out;
  };

  function bonusApplies(b, troop, tags) {
    if (b.target === "army") return true;
    if (b.target === "monster") return troop.pool === "dominance";
    if (b.target === "mercenary") return troop.pool === "authority";
    return tags.has(b.target);
  }

  /* All bonus entries in effect for an attack: account-wide + chosen leaders + dragon + temporary boosts. */
  TB.collectBonuses = function (state, plan) {
    var list = [];
    function add(src, arr) { (arr || []).forEach(function (b) { list.push(Object.assign({ src: src }, b)); }); }
    add("Account", state.account);
    (state.leaders || []).forEach(function (l) { if (plan.leaderIds.indexOf(l.id) >= 0) add(l.name, l.bonuses); });
    if (plan.dragon && state.dragon) {
      var dr = state.dragon, nm = dr.name || "Dragon";
      add(nm, ["str", "hp", "strP", "hpP"].filter(function (k) { return Number(dr[k]); })
        .map(function (k) { return { label: nm, target: "army", stat: k, value: Number(dr[k]) }; }));
      add(nm, dr.bonuses);
    }
    (state.temps || []).forEach(function (t) { if (plan.tempIds.indexOf(t.id) >= 0) add(t.name, t.bonuses); });
    return list;
  };

  TB.combinedCaps = function (state, plan) {
    var caps = { leadership: 0, authority: 0, dominance: 0 };
    (state.leaders || []).forEach(function (l) {
      if (plan.leaderIds.indexOf(l.id) < 0) return;
      caps.leadership += Number(l.caps.leadership) || 0;
      caps.authority += Number(l.caps.authority) || 0;
      caps.dominance += Number(l.caps.dominance) || 0;
    });
    var dr = state.dragon;
    if (plan.dragon && dr && dr.caps) {
      Object.keys(caps).forEach(function (k) {
        var v = Number(dr.caps[k]) || 0;
        caps[k] = dr.capsUnit === "percent" ? Math.floor(caps[k] * (1 + v / 100)) : caps[k] + v;
      });
    }
    return caps;
  };

  /* -> {smult, hmult, dbl} for one of your troop types */
  TB.troopMultipliers = function (troop, bonuses, battle) {
    var tags = TB.parseTags(troop.tags), s = 1, h = 1, d = (Number(troop.dbl) || 0) / 100;
    bonuses.forEach(function (b) {
      var v = (Number(b.value) || 0) / 100;
      if (!v || !bonusApplies(b, troop, tags)) return;
      switch (b.stat) {
        case "str": s += v; break;
        case "hp": h += v; break;
        case "strM": if (battle === "monster") s += v; break;
        case "hpM": if (battle === "monster") h += v; break;
        case "strP": if (battle === "player") s += v; break;
        case "hpP": if (battle === "player") h += v; break;
        case "dbl": d += v; break;
      }
    });
    // Card rule "strength is doubled in a battle against another player" (specialists and some mercenaries). Unverified.
    if (battle === "player" && Number(troop.pvp) > 1) s *= Number(troop.pvp);
    return { smult: s, hmult: h, dbl: d };
  };

  /* Card initiative: 10 unless the card says otherwise. */
  TB.INITIATIVE = 10;
  TB.initiativeOf = function (def) { return def.init === "" || def.init == null || isNaN(Number(def.init)) ? TB.INITIATIVE : Number(def.init); };
  /* An army fights a siege when the other side has walls. */
  TB.hasWalls = function (squads) { return squads.some(function (s) { return s.tags.has("fortification") && s.n0 > 0; }); };

  /* A fighting squad. mult = {smult, hmult, dbl}; enemy monsters use mult 1. */
  TB.makeSquad = function (def, n, side, mult) {
    mult = mult || { smult: 1, hmult: 1, dbl: (Number(def.dbl) || 0) / 100 };
    return {
      id: def.id, name: def.name || "?", side: side, n0: Math.max(0, Math.floor(Number(n) || 0)),
      str: Number(def.str) || 0, hpU: (Number(def.hp) || 1) * mult.hmult, sm: mult.smult, dbl: mult.dbl,
      cost: Number(def.cost) || 0, pool: def.pool || "leadership",
      init: TB.initiativeOf(def), initSiege: Number(def.initSiege) || 0,
      tags: TB.parseTags(def.tags), bonus: TB.parseBonus(def.bonus), dmg: 0
    };
  };

  function alive(s) { return Math.max(0, s.n0 - Math.floor(s.dmg / s.hpU + 1e-9)); }
  function pool(s) { return Math.max(0, s.n0 * s.hpU - s.dmg); }
  function power(s) { return alive(s) * s.str * s.sm; }
  function rawVs(s, t) {
    var b = 0;
    for (var k in s.bonus) if (t.tags.has(k)) b += s.bonus[k];
    return alive(s) * s.str * (s.sm + b);
  }
  TB.alive = alive; TB.pool = pool;

  function choose(s, foes) {
    var best = -1, i, e, eff, c = [];
    for (i = 0; i < foes.length; i++) {
      e = foes[i]; if (alive(e) <= 0) continue;
      eff = Math.min(rawVs(s, e), pool(e));
      if (eff > best + 0.5) { best = eff; c = [e]; } else if (Math.abs(eff - best) <= 0.5) c.push(e);
    }
    var pick = c[0];
    for (i = 1; i < c.length; i++) if (rawVs(c[i], s) > rawVs(pick, s)) pick = c[i];
    return pick;
  }

  /* Runs one battle in place. first: "A" | "D". rand: function() in [0,1) for double damage, or null for none.
   * log: optional array, receives {round} markers and strike records. Returns number of rounds. */
  TB.battle = function (A, D, first, rand, log) {
    var rnd = 0, last = null;
    function any(x) { for (var i = 0; i < x.length; i++) if (alive(x[i]) > 0) return true; return false; }
    /* Initiative for this battle: card value, plus the siege bonus when the other side has walls. */
    var siegeA = TB.hasWalls(D), siegeD = TB.hasWalls(A), flat = true, ini0 = null;
    A.forEach(function (s) { s.ini = (s.init == null ? TB.INITIATIVE : s.init) + (siegeA ? s.initSiege || 0 : 0); });
    D.forEach(function (s) { s.ini = (s.init == null ? TB.INITIATIVE : s.init) + (siegeD ? s.initSiege || 0 : 0); });
    A.concat(D).forEach(function (s) { if (ini0 === null) ini0 = s.ini; else if (s.ini !== ini0) flat = false; });
    function topTier(q, top) { return flat ? q : q.filter(function (s) { return s.ini === top; }); }
    while (any(A) && any(D) && rnd < 80) {
      rnd++;
      var qa = A.filter(function (s) { return alive(s) > 0; }), qd = D.filter(function (s) { return alive(s) > 0; });
      var turn = rnd === 1 ? first : (last === "A" ? "D" : "A"), coinPending = rnd === 1;
      if (log) log.push({ round: rnd });
      for (;;) {
        qa = qa.filter(function (s) { return alive(s) > 0; });
        qd = qd.filter(function (s) { return alive(s) > 0; });
        if (!(qa.length || qd.length) || !any(A) || !any(D)) break;
        /* Only the squads with the highest initiative left this round may strike now. */
        var top = -Infinity;
        if (!flat) qa.concat(qd).forEach(function (s) { if (s.ini > top) top = s.ini; });
        var ta = topTier(qa, top), td = topTier(qd, top);
        if (ta.length && td.length && coinPending) { turn = first; coinPending = false; }
        var useA = (turn === "A" && ta.length > 0) || td.length === 0;
        var q = useA ? ta : td, foes = useA ? D : A, side = useA ? "A" : "D";
        var s = q[0];
        for (var i = 1; i < q.length; i++) if (power(q[i]) > power(s)) s = q[i];
        (useA ? qa : qd).splice((useA ? qa : qd).indexOf(s), 1);
        turn = side === "A" ? "D" : "A";
        var t = choose(s, foes);
        var proc = rand ? rand() < s.dbl : false;
        var n = alive(s), before = alive(t);
        var dealt = Math.min(rawVs(s, t) * (proc ? 2 : 1), pool(t));
        t.dmg += dealt; last = side;
        if (log) log.push({ side: side, s: s.name, n: n, t: t.name, dealt: dealt, kills: before - alive(t), proc: proc, wiped: alive(t) === 0 });
      }
    }
    return rnd;
  };

  /* Seeded RNG so that candidate armies are compared on the same luck. */
  TB.rng = function (seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  function lossOf(s, metric) {
    var dead = s.n0 - alive(s);
    if (metric === "units") return dead;
    if (metric === "health") return Math.min(s.dmg, s.n0 * s.hpU);
    return dead * s.cost;
  }
  TB.lossOf = lossOf;

  function clone(list) {
    return list.map(function (s) { var c = Object.assign({}, s); c.dmg = 0; return c; });
  }
  TB.cloneSquads = clone;

  /* Monte Carlo. A0/D0 are squad templates. opts: {trials, first: "coin"|"A"|"D", seed, metric} */
  TB.runMany = function (A0, D0, opts) {
    var N = opts.trials || 500, rand = TB.rng(opts.seed || 12345), metric = opts.metric || "cost";
    var wins = 0, losses = [], rounds = [], lostA = A0.map(function () { return 0; }), maxA = A0.map(function () { return 0; }), leftD = D0.map(function () { return 0; });
    var dPool0 = D0.reduce(function (t, s) { return t + s.n0 * s.hpU; }, 0), leftFrac = 0;
    for (var i = 0; i < N; i++) {
      var A = clone(A0), D = clone(D0);
      var first = opts.first === "coin" || !opts.first ? (rand() < 0.5 ? "A" : "D") : opts.first;
      rounds.push(TB.battle(A, D, first, rand));
      var win = !D.some(function (s) { return alive(s) > 0; });
      if (win) wins++;
      losses.push(A.reduce(function (t, s) { return t + lossOf(s, metric); }, 0));
      A.forEach(function (s, k) { var d = s.n0 - alive(s); lostA[k] += d; if (d > maxA[k]) maxA[k] = d; });
      D.forEach(function (s, k) { leftD[k] += alive(s); });
      leftFrac += dPool0 ? D.reduce(function (t, s) { return t + pool(s); }, 0) / dPool0 : 0;
    }
    var sorted = losses.slice().sort(function (a, b) { return a - b; });
    rounds.sort(function (a, b) { return a - b; });
    function q(p) { return sorted[Math.min(N - 1, Math.floor(p * N))]; }
    return {
      trials: N, win: wins / N,
      lossMean: losses.reduce(function (a, b) { return a + b; }, 0) / N,
      lossMed: q(0.5), lossP10: q(0.1), lossP90: q(0.9), lossMax: sorted[N - 1],
      roundsMed: rounds[Math.floor(N / 2)],
      lostA: lostA.map(function (x) { return x / N; }), maxA: maxA, leftD: leftD.map(function (x) { return x / N; }),
      enemyLeft: leftFrac / N
    };
  };

  TB.sentTotal = function (A0, metric) {
    return A0.reduce(function (t, s) {
      return t + (metric === "units" ? s.n0 : metric === "health" ? s.n0 * s.hpU : s.n0 * s.cost);
    }, 0);
  };
})(TB);
