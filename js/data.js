/* Starting state for a new user, plus loading and upgrading saved data.
 * Game cards come from js/gamedata.js (shared). Personal data (leaders, bonuses, troop counts, saved enemies,
 * the attack plan) is never in the repo: it lives in the browser, in your exported backup, and optionally in
 * js/local-seed.js (gitignored), which pre-fills a fresh browser. See js/local-seed.example.js. */
var TB = typeof TB !== "undefined" ? TB : {};
(function (TB) {
  "use strict";
  var VERSION = 2;
  function copy(o) { return JSON.parse(JSON.stringify(o)); }
  function game() { return TB.GAME || { troops: [], monsters: [] }; }

  function dragonDefaults() {
    return { name: "Dragon", str: 0, hp: 0, strP: 0, hpP: 0, caps: { leadership: 0, authority: 0, dominance: 0 }, capsUnit: "points", bonuses: [] };
  }
  function publicState() {
    return {
      version: VERSION,
      account: [],
      leaders: [{ id: "L1", name: "My hero", kind: "hero", caps: { leadership: 0, authority: 0, dominance: 0 }, bonuses: [] }],
      dragon: dragonDefaults(),
      temps: [],
      troops: [], monsters: [],          // filled from the shared cards by syncCatalog
      counts: {},                        // troop id -> how many you have
      deleted: { troops: {}, monsters: {} },
      targets: [],
      plan: {
        leaderIds: ["L1"], dragon: false, tempIds: [], battle: "monster", first: "coin",
        metric: "cost", effort: "normal", enemy: [], exclude: {}, showAll: false
      },
      nextId: 100
    };
  }

  /* Adds shared cards the state doesn't have yet and refreshes shared cards the user hasn't edited.
   * Shared cards keep the shared order; cards the user added come after them. */
  TB.syncCatalog = function (s) {
    ["troops", "monsters"].forEach(function (kind) {
      var mine = {}, gone = (s.deleted && s.deleted[kind]) || {};
      (s[kind] || []).forEach(function (c) { mine[c.id] = c; });
      var shared = {}, out = [];
      game()[kind].forEach(function (c) {
        shared[c.id] = true;
        if (gone[c.id]) return;
        var m = mine[c.id];
        out.push(m && m.edited ? m : copy(c));
      });
      (s[kind] || []).forEach(function (c) { if (!shared[c.id]) out.push(c); });
      s[kind] = out;
    });
    return s;
  };
  TB.sharedCard = function (kind, id) { return game()[kind].filter(function (c) { return c.id === id; })[0]; };

  TB.defaultState = function () {
    var s = publicState(), seed = TB.LOCAL_SEED;
    if (seed) {
      ["account", "leaders", "temps", "counts", "targets", "nextId"].forEach(function (k) { if (seed[k] !== undefined) s[k] = copy(seed[k]); });
      if (seed.dragon) { var sd = copy(seed.dragon); s.dragon = Object.assign(dragonDefaults(), sd, { caps: Object.assign(dragonDefaults().caps, sd.caps || {}) }); }
      if (seed.plan) Object.assign(s.plan, copy(seed.plan));
      ["troops", "monsters"].forEach(function (k) { (seed[k] || []).forEach(function (c) { s[k].push(copy(c)); }); });
    }
    return TB.syncCatalog(s);
  };

  function sameCard(a, b) {
    function words(x) { return String(x || "").toLowerCase().split(/[\s,]+/).filter(Boolean).sort().join(" "); }
    function bon(x) { return String(x || "").split(",").map(function (p) { return p.trim().toLowerCase(); }).filter(Boolean).sort().join(","); }
    return ["str", "hp", "cost", "pool", "dbl"].every(function (k) { return String(a[k] || 0) === String(b[k] || 0); }) &&
      words(a.tags) === words(b.tags) && bon(a.bonus) === bon(b.bonus);
  }

  /* Version 1 kept troop counts inside the troop cards and had its own ids. */
  function fromV1(s) {
    var tMap = {}, mMap = {}, counts = {};
    var troops = (s.troops || []).map(function (t) {
      var g = game().troops.filter(function (c) { return c.name.toLowerCase() === String(t.name).toLowerCase(); })[0];
      var id = g ? g.id : t.id, n = Number(t.available) || 0;
      tMap[t.id] = id;
      if (n > 0) counts[id] = n;
      var c = copy(t); delete c.available; c.id = id;
      if (g) { if (sameCard(c, g)) return copy(g); c = Object.assign(copy(g), c, { edited: true }); }
      return c;
    });
    var monsters = (s.monsters || []).map(function (m) {
      var g = game().monsters.filter(function (c) { return c.name.toLowerCase() === String(m.name).toLowerCase(); })[0];
      mMap[m.id] = g ? g.id : m.id;
      if (g) return sameCard(m, g) ? copy(g) : Object.assign(copy(g), m, { id: g.id, edited: true });
      return m;
    });
    function squads(list) { return (list || []).map(function (q) { return { monsterId: mMap[q.monsterId] || q.monsterId, count: q.count }; }); }
    var plan = s.plan || {}, ex = {};
    Object.keys(plan.exclude || {}).forEach(function (k) { if (plan.exclude[k]) ex[tMap[k] || k] = true; });
    plan.exclude = ex; plan.enemy = squads(plan.enemy);
    s.targets = (s.targets || []).map(function (t) { return { id: t.id, name: t.name, squads: squads(t.squads) }; });
    s.troops = troops; s.monsters = monsters; s.counts = counts; s.plan = plan; s.version = VERSION;
    return s;
  }

  TB.migrateState = function (s) {
    if (s.version === 1) s = fromV1(s);
    var d = publicState();
    Object.keys(d).forEach(function (k) { if (!(k in s)) s[k] = d[k]; });
    Object.keys(d.plan).forEach(function (k) { if (!(k in s.plan)) s.plan[k] = d.plan[k]; });
    var dd = dragonDefaults();
    Object.keys(dd).forEach(function (k) { if (!(k in s.dragon)) s.dragon[k] = dd[k]; });
    Object.keys(dd.caps).forEach(function (k) { if (!(k in s.dragon.caps)) s.dragon.caps[k] = 0; });
    if (!s.deleted.troops) s.deleted.troops = {};
    if (!s.deleted.monsters) s.deleted.monsters = {};
    return TB.syncCatalog(s);
  };
  TB.STATE_VERSION = VERSION;
})(TB);
