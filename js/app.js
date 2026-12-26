/* Total Battle planner: page logic. Personal state lives in localStorage ("tb-planner-v1"); shared cards in js/gamedata.js. */
(function () {
  "use strict";
  var KEY = "tb-planner-v1";
  var state = loadState();
  var lastResult = null;   // {P, r, current: {x, stats, label}, effort, stale}
  var running = null;      // {cancel}
  var errorMsg = "";

  /* ---------- state ---------- */
  function loadState() {
    try {
      var s = JSON.parse(localStorage.getItem(KEY));
      if (s && (s.version === 1 || s.version === TB.STATE_VERSION)) return TB.migrateState(s);
    } catch (e) { /* fall through */ }
    return TB.defaultState();
  }
  function count(id) { return Number(state.counts[id]) || 0; }
  function cardJSON(c) {
    var o = {}; Object.keys(c).forEach(function (k) { if (k !== "edited") o[k] = c[k]; });
    return JSON.stringify(o);
  }
  var filters = {};
  function filterBox(tableId, placeholder) {
    return '<input type="search" class="filter" data-filter="' + tableId + '" value="' + esc(filters[tableId] || "") + '" placeholder="' + esc(placeholder) + '" aria-label="' + esc(placeholder) + '">';
  }
  function applyFilter(tableId) {
    var tbl = $(tableId); if (!tbl) return;
    var words = String(filters[tableId] || "").toLowerCase().split(/\s+/).filter(Boolean);
    tbl.querySelectorAll("tbody tr[data-q]").forEach(function (tr) {
      var q = tr.getAttribute("data-q");
      tr.style.display = words.every(function (w) { return q.indexOf(w) >= 0; }) ? "" : "none";
    });
  }
  function searchText(c) { return [c.name, c.tier, c.cat, c.tags, c.pool].join(" ").toLowerCase(); }
  var saveTimer = null;
  function save(opts) {
    if (!(opts && opts.restored)) state.changedAt = Date.now();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      var el = $("saved");
      try {
        localStorage.setItem(KEY, JSON.stringify(state));
        el.textContent = "Saved"; el.className = "saved";
        if (persist.status === "unknown") askPersist(false);
      } catch (e) {
        el.textContent = "Not saved: this browser blocked storage. Export a backup."; el.className = "saved err";
      }
    }, 250);
  }
  /* Ask the browser not to clear this site's storage. Chrome, Edge and Safari decide silently; Firefox may ask the user. */
  var persist = { status: "unknown" };   // unknown | asking | kept | not-kept | unsupported
  function askPersist(fromButton) {
    var st = navigator.storage;
    if (!st || !st.persist) { persist.status = "unsupported"; return; }
    persist.status = "asking";
    st.persist().then(function (ok) { persist.status = ok ? "kept" : "not-kept"; }, function () { persist.status = "unsupported"; })
      .then(function () { if (fromButton || current() === "data") render(); });
  }
  if (navigator.storage && navigator.storage.persisted) {
    navigator.storage.persisted().then(function (ok) { if (ok) persist.status = "kept"; }, function () {});
  }
  function persistText() {
    switch (persist.status) {
      case "kept": return "This browser has agreed to keep your data, so it won't be cleared to free up space. Clearing site data yourself still deletes it.";
      case "not-kept": return "This browser hasn't agreed to keep your data for good: it may clear it when space runs low, and Safari clears sites you haven't visited for 7 days. Export backups now and then.";
      case "unsupported": return "This browser can't promise to keep your data (common when the page is opened as a file). Export backups now and then.";
      default: return "";
    }
  }

  /* Backup reminder: shown when there are changes that aren't in an export and the last export is a week old, or there's never been one. */
  var BACKUP_DAYS = 7, reminderHidden = false;
  function backupAge() { return state.lastExport ? Math.floor((Date.now() - state.lastExport) / 86400000) : null; }
  function needsBackup() {
    if (!state.changedAt || (state.lastExport && state.changedAt <= state.lastExport)) return false;
    var d = backupAge();
    return d === null || d >= BACKUP_DAYS;
  }
  function backupLine() {
    var d = backupAge();
    if (d === null) return "You haven't exported a backup yet.";
    return "Last backup exported " + (d === 0 ? "today" : d === 1 ? "yesterday" : d + " days ago") + (state.changedAt > state.lastExport ? ", and you've made changes since." : ", and nothing has changed since.");
  }
  function reminderBanner() {
    if (reminderHidden || current() === "data" || !needsBackup()) return "";
    return '<div class="banner row" style="margin-top:0;align-items:center"><span style="flex:1 1 260px">' + esc(backupLine()) +
      " Your data lives only in this browser; a backup file protects it if the browser clears it.</span>" +
      '<button data-act="export">Export backup now</button><button class="x" data-act="hide-reminder">Not now</button></div>';
  }

  function newId(prefix) { state.nextId = (state.nextId || 100) + 1; return prefix + state.nextId; }
  function getPath(path) { return path.split(".").reduce(function (o, k) { return o == null ? o : o[k]; }, state); }
  function setPath(path, v) {
    var ks = path.split("."), o = state;
    for (var i = 0; i < ks.length - 1; i++) o = o[ks[i]];
    o[ks[ks.length - 1]] = v;
  }
  function parentOf(path) { var ks = path.split("."); return { arr: getPath(ks.slice(0, -1).join(".")), idx: Number(ks[ks.length - 1]) }; }

  /* ---------- helpers ---------- */
  function $(id) { return document.getElementById(id); }
  function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function fmt(n) { return (Math.round(Number(n) || 0)).toLocaleString(); }
  function pct(x) { return (x * 100).toFixed(x > 0 && x < 0.995 ? 1 : 0) + "%"; }
  function idOf(path) { return "f-" + path.replace(/\./g, "-"); }
  function opts(list, cur) { return list.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(cur) ? " selected" : "") + ">" + esc(o[1]) + "</option>"; }).join(""); }
  function inp(path, cls, type, label) {
    var v = getPath(path);
    return '<input id="' + idOf(path) + '" class="' + (cls || "") + '" data-bind="' + path + '"' + (type === "number" ? ' type="number" step="any" inputmode="decimal" data-num="1"' : ' type="text"') +
      ' value="' + esc(v) + '" aria-label="' + esc(label || "") + '">';
  }
  function sel(path, list, label) {
    return '<select id="' + idOf(path) + '" data-bind="' + path + '" aria-label="' + esc(label || "") + '">' + opts(list, getPath(path)) + "</select>";
  }
  function td(label, html, cls) { return '<td data-l="' + esc(label) + '"' + (cls ? ' class="' + cls + '"' : "") + ">" + html + "</td>"; }
  function delBtn(path, label, confirm) {
    return '<button class="x" data-act="' + (confirm ? "del-confirm" : "del") + '" data-path="' + path + '">' + esc(label || "Remove") + "</button>";
  }
  var METRICS = [["cost", "Troop cost (leadership, authority, dominance points)"], ["units", "Number of troops"], ["health", "Total health"]];
  var METRIC_WORD = { cost: "cost", units: "troops", health: "health" };
  function monsterById(id) { return state.monsters.filter(function (m) { return m.id === id; })[0]; }

  /* ---------- shared pieces ---------- */
  function bonusTable(path) {
    var list = getPath(path) || [];
    var rows = list.map(function (b, i) {
      var p = path + "." + i;
      return "<tr>" + td("Source", inp(p + ".label", "t", "text", "Source")) + td("Applies to", sel(p + ".target", TB.TARGETS, "Applies to")) +
        td("Stat", sel(p + ".stat", TB.STATS, "Stat")) + td("%", inp(p + ".value", "s", "number", "Percent")) + td("", delBtn(p)) + "</tr>";
    }).join("");
    return '<div class="scroll"><table class="stack"><thead><tr><th>Source</th><th>Applies to</th><th>Stat</th><th>%</th><th></th></tr></thead><tbody>' +
      (rows || '<tr><td colspan="5" class="note">No bonuses yet.</td></tr>') + '</tbody></table></div><div class="row"><button data-act="add-bonus" data-path="' + path + '">Add bonus</button></div>';
  }

  /* ---------- views ---------- */
  var VIEWS = { plan: viewPlan, leaders: viewLeaders, troops: viewTroops, data: viewData };
  function current() { var h = (location.hash || "#plan").slice(1); return VIEWS[h] ? h : "plan"; }
  function render() {
    var v = current();
    document.querySelectorAll("#tabs a").forEach(function (a) { a.classList.toggle("on", a.getAttribute("href") === "#" + v); });
    $("view").innerHTML = reminderBanner() + VIEWS[v]();
    if (v === "plan") { updateDerived(); renderResults(); }
    if (v === "data") updateCal();
    Object.keys(filters).forEach(applyFilter);
  }

  function viewPlan() {
    var p = state.plan;
    var leaders = state.leaders.map(function (l) {
      var on = p.leaderIds.indexOf(l.id) >= 0;
      return '<label class="chk"><input type="checkbox" id="lead-' + esc(l.id) + '" data-act="toggle-leader" data-id="' + esc(l.id) + '"' + (on ? " checked" : "") + "> " +
        esc(l.name) + " <small>" + (l.kind === "hero" ? "Hero" : "Captain") + " · " + fmt(l.caps.leadership) + " / " + fmt(l.caps.authority) + " / " + fmt(l.caps.dominance) + "</small></label>";
    }).join("") || '<p class="note">No leaders yet. Add them on the Leaders, dragon &amp; bonuses tab.</p>';
    var temps = state.temps.map(function (t) {
      return '<label class="chk"><input type="checkbox" id="temp-' + esc(t.id) + '" data-act="toggle-temp" data-id="' + esc(t.id) + '"' + (p.tempIds.indexOf(t.id) >= 0 ? " checked" : "") + "> " + esc(t.name) + "</label>";
    }).join("");
    var monOpts = state.monsters.map(function (m) { return [m.id, m.name]; });
    var enemyRows = p.enemy.map(function (r, i) {
      var b = "plan.enemy." + i;
      return "<tr>" + td("Monster", sel(b + ".monsterId", monOpts, "Monster")) + td("Count", inp(b + ".count", "n", "number", "Count")) + td("", delBtn(b)) + "</tr>";
    }).join("");
    var presets = '<option value="">Load a saved enemy…</option>' + state.targets.map(function (t) { return '<option value="' + esc(t.id) + '">' + esc(t.name) + "</option>"; }).join("");
    var owned = state.troops.filter(function (t) { return count(t.id) > 0; }).length;
    var troopRows = state.troops.filter(function (t) { return p.showAll || count(t.id) > 0; }).map(function (t) {
      var ex = !!p.exclude[t.id];
      return '<tr class="' + (ex ? "zero" : "") + '" data-q="' + esc(searchText(t)) + '">' + td("Troop", esc(t.name) + ' <span class="pill">' + esc(t.pool) + " " + esc(t.cost) + "</span>") +
        td("Available", inp("counts." + t.id, "n", "number", "Available " + t.name)) +
        td("Use", '<input type="checkbox" id="use-' + esc(t.id) + '" data-act="toggle-exclude" data-id="' + esc(t.id) + '"' + (ex ? "" : " checked") + ' aria-label="Use ' + esc(t.name) + '">') +
        td("Str ×", '<span id="ms-' + esc(t.id) + '"></span>', "num") + td("HP ×", '<span id="mh-' + esc(t.id) + '"></span>', "num") + td("Double %", '<span id="md-' + esc(t.id) + '"></span>', "num") + "</tr>";
    }).join("");
    return '<div class="grid2"><div class="card"><h2>Who leads</h2><div class="checks">' + leaders + "</div>" +
      '<p class="note">Usually one leader. Tick several only when sending more than one captain: their caps and bonuses are added together, which hasn\'t been checked against a report yet.</p>' +
      '<h3>Also with this attack</h3><div class="checks"><label class="chk"><input type="checkbox" id="f-plan-dragon" data-bind="plan.dragon" data-bool="1"' + (p.dragon ? " checked" : "") + "> " + esc(state.dragon.name || "Dragon") + " <small>bonuses and caps, doesn't fight · <a href=\"#leaders\">edit</a></small></label>" + temps + "</div>" +
      '<div class="caps" id="capsBox"></div></div>' +
      '<div class="card"><h2>Enemy</h2><div class="row" style="margin-top:0"><select id="presetSel" aria-label="Saved enemies">' + presets + "</select></div>" +
      '<div class="scroll"><table class="stack"><thead><tr><th>Monster</th><th>Count</th><th></th></tr></thead><tbody>' + (enemyRows || '<tr><td colspan="3" class="note">No enemy squads yet.</td></tr>') + "</tbody></table></div>" +
      '<div class="row"><button data-act="add-enemy">Add enemy squad</button></div>' +
      '<div class="row"><input id="presetName" type="text" placeholder="Name, e.g. Rare undead 13" style="flex:1 1 200px;width:auto" aria-label="Name for this enemy"><button data-act="save-preset">Save this enemy</button></div>' +
      '<div class="row"><label>Battle ' + sel("plan.battle", [["monster", "Against monsters"], ["player", "Against a player"]], "Battle type") + "</label>" +
      "<label>First strike " + sel("plan.first", [["coin", "Coin flip (equal initiative)"], ["A", "Me"], ["D", "Enemy"]], "First strike") + "</label></div>" +
      '<p class="note">New monster? Add its card on the Troops &amp; monsters tab first.</p></div></div>' +
      '<div class="card"><h2>Your troops <small id="troopSum"></small></h2>' +
      '<div class="row" style="margin-top:0"><label class="chk"><input type="checkbox" id="f-plan-showAll" data-bind="plan.showAll" data-bool="1" data-rerender="1"' + (p.showAll ? " checked" : "") + "> Show every troop type (" + state.troops.length + "), not just the " + owned + " you have</label>" +
      filterBox("planTroops", "Filter, e.g. spearman, mercenary, VII") + "</div>" +
      '<div class="scroll"><table class="stack" id="planTroops"><thead><tr><th>Troop</th><th>Available</th><th>Use</th><th>Str ×</th><th>HP ×</th><th>Double %</th></tr></thead><tbody>' +
      (troopRows || '<tr><td colspan="6" class="note">Tick "Show every troop type" and enter how many of each you have.</td></tr>') +
      '</tbody></table></div><p class="note">Enter how many of each troop you have now; these counts stay in this browser and are never shared. Str × and HP × are the total multipliers from the leaders and boosts ticked above. Card stats live on the Troops &amp; monsters tab.</p></div>' +
      '<div class="card"><div class="row" style="margin-top:0"><button class="go" id="optBtn" data-act="optimize">Recommend an army</button>' +
      '<button id="cancelBtn" data-act="cancel" disabled>Cancel</button>' +
      "<label>Search " + sel("plan.effort", [["quick", "Quick"], ["normal", "Normal"], ["thorough", "Thorough"]], "Search effort") + "</label>" +
      "<label>Losses counted as " + sel("plan.metric", METRICS, "Loss measure") + "</label>" +
      '<div class="progress" aria-hidden="true"><i id="prog"></i></div><span id="progTxt" class="note"></span></div>' +
      '<p class="note">Ranks armies by chance to win first, then by fewest expected losses, within the ticked leaders\' caps and your available troops.</p></div>' +
      '<div id="results"></div>';
  }

  function updateDerived() {
    if (current() !== "plan") return;
    var caps = TB.combinedCaps(state, state.plan), bon = TB.collectBonuses(state, state.plan), used = { leadership: 0, authority: 0, dominance: 0 };
    state.troops.forEach(function (t) {
      var m = TB.troopMultipliers(t, bon, state.plan.battle);
      var s = $("ms-" + t.id), h = $("mh-" + t.id), d = $("md-" + t.id);
      if (s) s.textContent = m.smult.toFixed(3);
      if (h) h.textContent = m.hmult.toFixed(3);
      if (d) d.textContent = (m.dbl * 100).toFixed(1);
      if (!state.plan.exclude[t.id]) used[t.pool] = (used[t.pool] || 0) + count(t.id) * (Number(t.cost) || 0);
    });
    var box = $("capsBox");
    if (box) box.innerHTML = TB.POOLS.map(function (p) {
      return "<div><b>" + fmt(caps[p[0]]) + "</b><span>" + p[1] + " cap" + (state.plan.dragon ? " with dragon" : "") + " · " + fmt(used[p[0]]) + " available</span></div>";
    }).join("");
    var ts = $("troopSum");
    if (ts) ts.textContent = fmt(state.troops.reduce(function (a, t) { return a + (state.plan.exclude[t.id] ? 0 : count(t.id)); }, 0)) + " troops available";
  }

  function renderResults() {
    var el = $("results");
    if (!el) return;
    if (errorMsg) { el.innerHTML = '<div class="error">' + esc(errorMsg) + "</div>"; return; }
    if (!lastResult) { el.innerHTML = ""; return; }
    var R = lastResult, P = R.P, c = R.current, st = c.stats, m = P.metric;
    var A0 = TB.squadsFor(P, c.x), sent = TB.sentTotal(A0, m);
    var idx = []; c.x.forEach(function (v, i) { if (v > 0) idx.push(i); });
    var lostBy = {}; idx.forEach(function (i, k) { lostBy[i] = st.lostA[k]; });
    var title = st.win >= 0.95 ? "Reliable win" : st.win >= 0.6 ? "Likely win, with real risk" : st.win > 0 ? "Risky: you lose more often than you'd like" : "No winning army found with these troops";
    var used = { leadership: 0, authority: 0, dominance: 0 };
    P.troops.forEach(function (t, i) { used[t.def.pool] += c.x[i] * (Number(t.def.cost) || 0); });
    var rows = P.troops.map(function (t, i) {
      return '<tr class="' + (c.x[i] ? "" : "zero") + '">' + td("Troop", esc(t.def.name)) +
        td("Send", '<input class="n" type="number" min="0" step="1" id="send-' + i + '" value="' + c.x[i] + '" aria-label="Send ' + esc(t.def.name) + '">') +
        td("Available", fmt(t.avail), "num") + td("Expected lost", c.x[i] ? fmt(lostBy[i]) : "", "num") + "</tr>";
    }).join("");
    var alts = R.r.finalists.map(function (f, k) {
      return "<tr>" + td("Option", (k === 0 ? "Recommended" : f.label || "Option " + (k + 1))) + td("Win", pct(f.stats.win), "num") +
        td("Avg losses", fmt(f.stats.lossMean), "num") + td("Rounds", f.stats.roundsMed, "num") +
        td("", '<button class="x" data-act="use-alt" data-k="' + k + '">Show</button>') + "</tr>";
    }).join("");
    el.innerHTML = (R.stale ? '<div class="banner">You changed inputs since this recommendation. Run it again to include them.</div>' : "") +
      '<div class="card"><h2>' + esc(title) + (c.label ? " <small>" + esc(c.label) + "</small>" : "") + "</h2>" +
      '<div class="verdict">' +
      '<div class="fig ' + (st.win >= 0.95 ? "good" : "bad") + '"><b>' + pct(st.win) + "</b><span>chance to win (" + fmt(st.trials) + " simulated battles)</span></div>" +
      '<div class="fig"><b>' + fmt(st.lossMean) + "</b><span>average " + METRIC_WORD[m] + " lost of " + fmt(sent) + " sent (" + Math.round(100 * st.lossMean / Math.max(1, sent)) + "%)</span></div>" +
      '<div class="fig"><b>' + Math.round(100 * st.lossP10 / Math.max(1, sent)) + "–" + Math.round(100 * st.lossP90 / Math.max(1, sent)) + "%</b><span>losses, luckiest 10% to unluckiest 10%</span></div>" +
      '<div class="fig"><b>' + st.roundsMed + "</b><span>rounds (median)</span></div></div>" +
      '<p class="note">Uses ' + TB.POOLS.map(function (p) { return fmt(used[p[0]]) + " of " + fmt(P.caps[p[0]]) + " " + p[1].toLowerCase(); }).join(" · ") + ".</p>" +
      '<div class="scroll"><table class="stack"><thead><tr><th>Troop</th><th>Send</th><th>Available</th><th>Expected lost</th></tr></thead><tbody>' + rows + "</tbody></table></div>" +
      '<div class="row"><button data-act="resim">Simulate my edits</button><span class="note">Change any Send number, then simulate it.</span></div></div>' +
      '<div class="grid2"><div class="card"><h2>Other armies checked</h2><div class="scroll"><table class="stack"><thead><tr><th>Option</th><th>Win</th><th>Avg losses</th><th>Rounds</th><th></th></tr></thead><tbody>' + alts + "</tbody></table></div>" +
      '<p class="note">' + fmt(R.r.evals) + " armies searched. Each option above was re-checked with the same simulated battles.</p></div>" +
      '<div class="card"><h2>A typical battle</h2><div class="row" style="margin-top:0"><label>Show ' +
      '<select id="logFirst"><option value="A">I strike first</option><option value="D">Enemy strikes first</option></select></label></div><p class="note">No double-damage luck. Enemy strikes are tinted.</p><ol class="log" id="log"></ol></div></div>';
    if (state.plan.first === "D") $("logFirst").value = "D";
    drawLog();
  }

  function drawLog() {
    var el = $("log"); if (!el || !lastResult) return;
    var P = lastResult.P, A = TB.cloneSquads(TB.squadsFor(P, lastResult.current.x)), D = TB.cloneSquads(P.enemy), log = [];
    TB.battle(A, D, $("logFirst").value, null, log);
    var n = 0, won = !D.some(function (s) { return TB.alive(s) > 0; });
    el.innerHTML = log.map(function (e) {
      if (e.round) return '<li class="rnd"><span></span><span>Round ' + e.round + "</span></li>";
      return '<li class="' + (e.side === "D" ? "d" : "") + '"><span>' + (++n) + ".</span><span>" + esc(e.s) + " (" + fmt(e.n) + ") → " + esc(e.t) + ": " + fmt(e.dealt) +
        " damage, " + fmt(e.kills) + " killed" + (e.wiped ? ", squad wiped out" : "") + "</span></li>";
    }).join("") + '<li class="rnd"><span></span><span>' + (won ? "You win" : "You lose") + "</span></li>";
  }

  function viewLeaders() {
    var leaders = state.leaders.map(function (l, i) {
      var b = "leaders." + i;
      return '<div class="card leader ' + (l.kind === "hero" ? "hero" : "") + '"><div class="row" style="margin-top:0">' +
        '<div style="flex:1 1 220px">' + inp(b + ".name", "", "text", "Leader name") + "</div>" + sel(b + ".kind", [["hero", "Hero"], ["captain", "Captain"]], "Kind") +
        delBtn(b, "Remove leader", true) + "</div>" +
        '<div class="capsin">' + TB.POOLS.map(function (p) { return "<label>" + p[1] + " cap" + inp(b + ".caps." + p[0], "", "number", p[1] + " cap") + "</label>"; }).join("") + "</div>" +
        (l.capsNote ? '<p class="note">' + esc(l.capsNote) + "</p>" : "") +
        "<h3>Bonuses this leader brings</h3><p class=\"note\">Equipment, star level and feature bonuses" + (l.kind === "hero" ? ". Put talents and Hall of Fame under account-wide bonuses, because they apply even when the hero stays home." : ".") + "</p>" +
        bonusTable(b + ".bonuses") + "</div>";
    }).join("");
    var temps = state.temps.map(function (t, i) {
      var b = "temps." + i;
      return '<div class="card"><div class="row" style="margin-top:0"><div style="flex:1 1 220px">' + inp(b + ".name", "", "text", "Boost name") + "</div>" + delBtn(b, "Remove boost", true) + "</div>" + bonusTable(b + ".bonuses") + "</div>";
    }).join("");
    var pct = function (k, label) { return "<label>" + label + " (%)" + inp("dragon." + k, "", "number", label) + "</label>"; };
    var dragon = '<div class="card" id="dragonCard"><h2>Dragon</h2><div class="row" style="margin-top:0"><div style="flex:1 1 220px">' + inp("dragon.name", "", "text", "Dragon name") + "</div></div>" +
      '<p class="note">Applies when you tick the dragon on the Plan attack tab. It adds to the army\'s bonuses and to the leaders\' caps, but doesn\'t fight. Copy the values from the dragon\'s screen; leave a field at 0 if it doesn\'t give that bonus.</p>' +
      "<h3>Army bonuses</h3>" + '<div class="capsin">' + pct("str", "Army strength") + pct("hp", "Army health") + pct("strP", "Strength against players") + pct("hpP", "Health against players") + "</div>" +
      "<h3>Adds to the leaders' caps</h3>" + '<div class="capsin">' + TB.POOLS.map(function (p) { return "<label>" + p[1] + inp("dragon.caps." + p[0], "", "number", p[1] + " from the dragon") + "</label>"; }).join("") +
      "<label>Shown on the dragon as" + sel("dragon.capsUnit", [["points", "Points (e.g. +500)"], ["percent", "Percent (e.g. +5%)"]], "Cap bonus unit") + "</label></div>" +
      "<h3>Other dragon bonuses</h3><p class=\"note\">Anything more specific, such as strength for one troop type.</p>" + bonusTable("dragon.bonuses") + "</div>";
    return dragon + "<h2>Leaders</h2>" + leaders + '<div class="row" style="margin-bottom:24px"><button data-act="add-leader" data-kind="captain">Add captain</button><button data-act="add-leader" data-kind="hero">Add hero</button></div>' +
      '<div class="card"><h2>Account-wide bonuses</h2><p class="note">Apply to every attack whoever leads: hero talents, Hall of Fame, research. The "Research etc. (measured)" rows were worked out from your two battle reports and cover anything not listed on the hero screens.</p>' + bonusTable("account") + "</div>" +
      "<h2>Temporary boosts</h2><p class=\"note\">VIP, boost items, buffs. Tick the active ones per attack on the Plan attack tab.</p>" + temps +
      '<div class="row"><button data-act="add-temp">Add temporary boost</button></div>';
  }

  function cardActions(kind, b, c) {
    var shared = TB.sharedCard(kind, c.id);
    return '<button class="x" data-act="copy-card" data-path="' + b + '">Copy card</button>' +
      (shared && c.edited ? '<button class="x" data-act="reset-card" data-kind="' + kind + '" data-path="' + b + '">Undo my changes</button>' : "") +
      delBtn(b, "Remove", true);
  }
  function cardBadge(kind, c) {
    if (!TB.sharedCard(kind, c.id)) return ' <span class="pill">yours</span>';
    return c.edited ? ' <span class="pill">changed</span>' : "";
  }
  function viewTroops() {
    var tr = state.troops.map(function (t, i) {
      var b = "troops." + i;
      return '<tr data-q="' + esc(searchText(t)) + '" title="' + esc(t.notes || "") + '">' + td("Name", inp(b + ".name", "w", "text", "Name") + cardBadge("troops", t)) +
        td("Type", esc([t.cat, t.tier].filter(Boolean).join(" "))) +
        td("Str", inp(b + ".str", "s", "number", "Strength")) + td("HP", inp(b + ".hp", "s", "number", "Health")) +
        td("Cost", inp(b + ".cost", "s", "number", "Cost")) + td("Pool", sel(b + ".pool", TB.POOLS, "Pool")) + td("Features", inp(b + ".tags", "t", "text", "Features")) +
        td("Strength against (%)", inp(b + ".bonus", "t", "text", "Strength against")) + td("Double %", inp(b + ".dbl", "s", "number", "Double damage chance")) +
        td("× vs players", inp(b + ".pvp", "s", "number", "Strength multiplier against players")) +
        td("You have", inp("counts." + t.id, "n", "number", "How many you have")) + td("", cardActions("troops", b, t)) + "</tr>";
    }).join("");
    var mo = state.monsters.map(function (m, i) {
      var b = "monsters." + i;
      return '<tr data-q="' + esc(searchText(m)) + '">' + td("Name", inp(b + ".name", "w", "text", "Name") + cardBadge("monsters", m)) +
        td("Str", inp(b + ".str", "s", "number", "Strength")) + td("HP", inp(b + ".hp", "s", "number", "Health")) +
        td("Features", inp(b + ".tags", "t", "text", "Features")) + td("Strength against (%)", inp(b + ".bonus", "t", "text", "Strength against")) +
        td("Double %", inp(b + ".dbl", "s", "number", "Double damage chance")) + td("", cardActions("monsters", b, m)) + "</tr>";
    }).join("");
    var tg = state.targets.map(function (t, i) {
      var desc = t.squads.map(function (s) { var m = monsterById(s.monsterId); return fmt(s.count) + " " + (m ? m.name : "?"); }).join(", ");
      return "<tr>" + td("Name", inp("targets." + i + ".name", "w", "text", "Name")) + td("Squads", esc(desc)) + td("", delBtn("targets." + i, "Remove", true)) + "</tr>";
    }).join("");
    var nDel = Object.keys(state.deleted.troops).length + Object.keys(state.deleted.monsters).length;
    return '<div id="copyBox"></div><div class="card"><h2>Troops you can own <small>' + state.troops.length + "</small></h2>" +
      '<p class="note">Cards come from the shared list (<a href="https://totalbattlewiki.com/troops/" target="_blank" rel="noopener">Total Battle wiki</a>, checked against in-game cards where we had them). ' +
      'If your in-game card differs, edit it here: your change is kept and marked <span class="pill">changed</span>. Features are the card\'s feature words (for example <code>melee guardsman human</code>); ' +
      'Strength against lists the card\'s bonus lines (for example <code>beast 180, mounted 88</code>); × vs players is 2 for units whose strength doubles against players. Hover a row for notes.</p>' +
      '<div class="row" style="margin-top:0">' + filterBox("troopTable", "Filter, e.g. rider, specialist, mercenary VII") + "</div>" +
      '<div class="scroll"><table class="stack" id="troopTable"><thead><tr><th>Name</th><th>Type</th><th>Str</th><th>HP</th><th>Cost</th><th>Pool</th><th>Features</th><th>Strength against (%)</th><th>Double %</th><th>× vs players</th><th>You have</th><th></th></tr></thead><tbody>' + tr + "</tbody></table></div>" +
      '<div class="row"><button data-act="add-troop">Add troop</button>' + (nDel ? '<button data-act="restore-cards">Bring back ' + nDel + " removed shared card" + (nDel > 1 ? "s" : "") + "</button>" : "") + "</div></div>" +
      '<div class="card"><h2>Enemy monsters</h2><p class="note">Card stats for monster squads you fight. Use the monster\'s feature words, such as <code>mounted undead</code>; include <code>epic</code> for epic monsters so the Epic Monster Hunter bonus applies (other special words: see CONTRIBUTING.md).</p>' +
      '<div class="scroll"><table class="stack"><thead><tr><th>Name</th><th>Str</th><th>HP</th><th>Features</th><th>Strength against (%)</th><th>Double %</th><th></th></tr></thead><tbody>' + mo + "</tbody></table></div>" +
      '<div class="row"><button data-act="add-monster">Add monster</button></div>' +
      '<p class="note">Want a card added to the shared list for everyone? Press Copy card and paste it into an issue on the project\'s GitHub page (see CONTRIBUTING.md). Copy card never includes how many you have.</p></div>' +
      '<div class="card"><h2>Saved enemies</h2><div class="scroll"><table class="stack"><thead><tr><th>Name</th><th>Squads</th><th></th></tr></thead><tbody>' +
      (tg || '<tr><td colspan="3" class="note">Save an enemy from the Plan attack tab.</td></tr>') + "</tbody></table></div></div>";
  }

  function viewData() {
    var tOpts = [];
    state.troops.forEach(function (t, i) { if (count(t.id) > 0) tOpts.push([i, t.name]); });
    if (!tOpts.length) tOpts = state.troops.map(function (t, i) { return [i, t.name]; });
    return '<div class="grid2"><div class="card"><h2>Backup</h2><p>Your leaders, bonuses, troop counts, saved enemies and card changes are saved in this browser automatically. They never go into the shared project files. Export a file to keep a copy or to move to another browser.</p>' +
      '<p class="note">Keep backups out of the repo: the <code>private/</code> folder is ignored by git. To pre-fill a fresh browser, put your data in <code>js/local-seed.js</code> (also ignored; see <code>js/local-seed.example.js</code>).</p>' +
      '<div class="row"><button data-act="export">Export backup file</button><label class="chk" style="cursor:pointer">Import backup file <input type="file" id="importFile" accept=".json,application/json" style="width:auto;min-height:0"></label></div>' +
      '<p class="note"><b>' + esc(backupLine()) + "</b> " + esc(persistText()) + "</p>" +
      (persist.status === "not-kept" || persist.status === "unknown" ? '<div class="row"><button data-act="ask-persist">Ask the browser to keep my data</button></div>' : "") +
      '<div class="row"><button class="x" data-act="reset">Reset everything to the starting data</button></div><div id="dataMsg"></div></div>' +
      '<div class="card"><h2>Check a battle report</h2><p class="note">Compares what a report shows with what the planner predicts for the leaders and boosts ticked on the Plan attack tab. A gap means a bonus is missing or out of date.</p>' +
      '<div class="calc"><label>Troop<select id="cal-troop">' + opts(tOpts, 0) + "</select></label>" +
      '<label>Squad size when it struck<input id="cal-n" type="number" step="1" inputmode="decimal"></label>' +
      '<label>Damage dealt<input id="cal-dmg" type="number" step="any" inputmode="decimal"></label>' +
      '<label>Additional damage (if shown)<input id="cal-add" type="number" step="any" inputmode="decimal"></label>' +
      '<label>Damage taken in one hit<input id="cal-taken" type="number" step="any" inputmode="decimal"></label>' +
      '<label>Units lost to that hit<input id="cal-lost" type="number" step="1" inputmode="decimal"></label></div>' +
      '<div class="out" id="cal-out"></div></div></div>' +
      '<div class="card"><h2>How the battle works</h2>' +
      "<p><b>Damage</b> = alive units × card strength × (strength multiplier + the card's matching \"strength against\" %). A double-damage proc doubles it. Every bonus (leader, dragon, talents, Hall of Fame, research, VIP) adds into the multiplier: 1 + total % ÷ 100.</p>" +
      "<p><b>Damage stops at the squad it hits</b>; extra is lost. <b>Only whole units die</b>: leftover damage stays on the squad and counts toward the next kill.</p>" +
      "<p><b>Turn order:</b> sides take turns, each striking with its strongest squad that hasn't struck this round. With equal initiative a coin flip decides round 1; later rounds open with the side that didn't strike last.</p>" +
      "<p><b>Targeting:</b> each squad hits the enemy squad it can deal the most damage to (bonus included, capped by that squad's health). Ties go to the enemy squad that threatens it most.</p>" +
      '<p class="note">Fitted to two real battle reports, which replay to within a few points of damage (run test/run_tests.sh). Not yet checked: walls and sieges, flying units, monster special abilities, battles against players, several captains together.</p></div>';
  }

  function updateCal() {
    var out = $("cal-out"); if (!out) return;
    var t = state.troops[Number($("cal-troop").value)];
    if (!t) { out.textContent = "Add a troop first."; return; }
    var m = TB.troopMultipliers(t, TB.collectBonuses(state, state.plan), state.plan.battle);
    var n = Number($("cal-n").value), dmg = Number($("cal-dmg").value), add = Number($("cal-add").value) || 0;
    var taken = Number($("cal-taken").value), lost = Number($("cal-lost").value);
    var lines = ["Predicted: strength × " + m.smult.toFixed(3) + ", health × " + m.hmult.toFixed(3) + "."];
    if (n > 0 && dmg > 0 && Number(t.str) > 0) {
      var ms = (dmg - add) / (n * Number(t.str));
      lines.push("Report: strength × " + ms.toFixed(3) + " (" + ((ms - m.smult) * 100 >= 0 ? "+" : "") + ((ms - m.smult) * 100).toFixed(1) + " points vs predicted). If the strike was capped because it wiped the target out, this reads low.");
    }
    if (taken > 0 && lost > 0 && Number(t.hp) > 0) {
      var hi = taken / lost / Number(t.hp), lo = taken / (lost + 1) / Number(t.hp);
      lines.push("Report: health × between " + lo.toFixed(3) + " and " + hi.toFixed(3) + (m.hmult >= lo - 0.002 && m.hmult <= hi + 0.002 ? ", which matches." : ", which doesn't match the prediction.") + " Use a hit on a squad that hadn't been damaged before.");
    }
    out.innerHTML = lines.map(function (l) { return "<p>" + esc(l) + "</p>"; }).join("");
  }

  /* ---------- actions ---------- */
  function markStale() { if (lastResult) lastResult.stale = true; }

  function act(btn) {
    var a = btn.dataset.act, path = btn.dataset.path;
    var p = state.plan;
    switch (a) {
      case "toggle-leader": toggleIn(p.leaderIds, btn.dataset.id, btn.checked); break;
      case "toggle-temp": toggleIn(p.tempIds, btn.dataset.id, btn.checked); break;
      case "toggle-exclude": if (btn.checked) delete p.exclude[btn.dataset.id]; else p.exclude[btn.dataset.id] = true; break;
      case "del": var r = parentOf(path); r.arr.splice(r.idx, 1); break;
      case "del-confirm":
        if (!btn.classList.contains("armed")) { btn.classList.add("armed"); btn.textContent = "Click again to remove"; return; }
        removeItem(path); break;
      case "add-bonus": getPath(path).push({ label: "", target: "army", stat: "str", value: 0 }); break;
      case "add-enemy": p.enemy.push({ monsterId: state.monsters[0] ? state.monsters[0].id : "", count: 0 }); break;
      case "save-preset":
        var name = ($("presetName").value || "").trim() || "Enemy " + (state.targets.length + 1);
        state.targets.push({ id: newId("P"), name: name, squads: JSON.parse(JSON.stringify(p.enemy)) }); break;
      case "add-leader":
        state.leaders.push({ id: newId("L"), name: btn.dataset.kind === "hero" ? "New hero" : "New captain", kind: btn.dataset.kind, caps: { leadership: 0, authority: 0, dominance: 0 }, bonuses: [] }); break;
      case "add-temp": state.temps.push({ id: newId("T"), name: "New boost", bonuses: [] }); break;
      case "add-troop": state.troops.push({ id: newId("U"), name: "New troop", tier: "", cat: "custom", str: 0, hp: 0, cost: 1, pool: "leadership", tags: "", bonus: "", dbl: 0, pvp: 1, notes: "", src: "my card" }); break;
      case "add-monster": state.monsters.push({ id: newId("M"), name: "New monster", str: 0, hp: 0, tags: "", bonus: "", dbl: 0, src: "my card" }); break;
      case "copy-card": showCopy(cardJSON(getPath(path))); return;
      case "reset-card": var rc = parentOf(path); rc.arr[rc.idx] = JSON.parse(JSON.stringify(TB.sharedCard(btn.dataset.kind, rc.arr[rc.idx].id))); break;
      case "restore-cards": state.deleted = { troops: {}, monsters: {} }; TB.syncCatalog(state); break;
      case "optimize": runOptimize(); return;
      case "cancel": if (running) running.cancel = true; return;
      case "resim": resim(); return;
      case "use-alt": var f = lastResult.r.finalists[Number(btn.dataset.k)]; lastResult.current = { x: f.x.slice(), stats: f.stats, label: Number(btn.dataset.k) === 0 ? "" : f.label || "Option " + (Number(btn.dataset.k) + 1) }; renderResults(); return;
      case "export": exportData(); render(); return;
      case "hide-reminder": reminderHidden = true; render(); return;
      case "ask-persist": askPersist(true); return;
      case "close-copy": $("copyBox").innerHTML = ""; return;
      case "reset":
        if (!btn.classList.contains("armed")) { btn.classList.add("armed"); btn.textContent = "Click again: this erases everything you entered"; return; }
        state = TB.defaultState(); lastResult = null; break;
      default: return;
    }
    markStale(); save(); render();
  }
  function toggleIn(arr, id, on) { var i = arr.indexOf(id); if (on && i < 0) arr.push(id); if (!on && i >= 0) arr.splice(i, 1); }
  function removeItem(path) {
    var r = parentOf(path), item = r.arr[r.idx], p = state.plan;
    r.arr.splice(r.idx, 1);
    if (path.indexOf("leaders.") === 0) toggleIn(p.leaderIds, item.id, false);
    if (path.indexOf("temps.") === 0) toggleIn(p.tempIds, item.id, false);
    if (path.indexOf("troops.") === 0) { delete p.exclude[item.id]; delete state.counts[item.id]; if (TB.sharedCard("troops", item.id)) state.deleted.troops[item.id] = true; }
    if (path.indexOf("monsters.") === 0) { p.enemy = p.enemy.filter(function (e) { return e.monsterId !== item.id; }); if (TB.sharedCard("monsters", item.id)) state.deleted.monsters[item.id] = true; }
  }

  function showCopy(text) {
    var box = $("copyBox");
    box.innerHTML = '<div class="card"><h2>Card copied</h2><p class="note">Paste it into a GitHub issue to suggest it for the shared list. If it didn\'t copy, select the text below.</p>' +
      '<textarea readonly rows="3" style="width:100%">' + esc(text) + '</textarea><div class="row"><button class="x" data-act="close-copy">Close</button></div></div>';
    var ta = box.querySelector("textarea"); ta.focus(); ta.select();
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).catch(function () {});
    box.scrollIntoView({ block: "nearest" });
  }

  function runOptimize() {
    errorMsg = "";
    if (!state.plan.leaderIds.length) { errorMsg = "Tick at least one leader."; renderResults(); return; }
    var P = TB.buildProblem(state, state.plan), effort = state.plan.effort;
    running = { cancel: false };
    $("optBtn").disabled = true; $("cancelBtn").disabled = false;
    var bar = $("prog"), txt = $("progTxt");
    TB.optimize(P, { effort: effort }, function (pr) {
      var f = pr.phase === "search" ? pr.done * 0.85 : 0.85 + pr.done * 0.15;
      bar.style.width = (f * 100).toFixed(0) + "%";
      txt.textContent = pr.phase === "search" ? "Searching… best so far wins " + pct(pr.best.win) + " of test battles" : "Double-checking the best armies…";
    }, function () { return running && running.cancel; }).then(function (r) {
      lastResult = { P: P, r: r, current: { x: r.best.x.slice(), stats: r.best.stats, label: "" }, effort: effort, stale: false };
      txt.textContent = "Done";
    }).catch(function (e) {
      if (e.message !== "cancelled") errorMsg = e.message; else txt.textContent = "Cancelled";
    }).then(function () {
      running = null;
      if ($("optBtn")) { $("optBtn").disabled = false; $("cancelBtn").disabled = true; }
      renderResults();
    });
  }

  function resim() {
    var R = lastResult; if (!R) return;
    var x = R.P.troops.map(function (t, i) {
      var v = Math.floor(Number(($("send-" + i) || {}).value) || 0);
      return Math.max(0, Math.min(t.avail, v));
    });
    var used = { leadership: 0, authority: 0, dominance: 0 };
    R.P.troops.forEach(function (t, i) { used[t.def.pool] += x[i] * (Number(t.def.cost) || 0); });
    var over = TB.POOLS.filter(function (p) { return used[p[0]] > R.P.caps[p[0]]; }).map(function (p) { return p[1].toLowerCase(); });
    var trials = (TB.EFFORT[R.effort] || TB.EFFORT.normal).trials;
    R.current = { x: x, stats: TB.evaluateArmy(R.P, x, trials, 555), label: "Your edited army" + (over.length ? " (over the " + over.join(" and ") + " cap)" : "") };
    renderResults();
  }

  function exportData() {
    state.lastExport = Date.now();
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* the Saved indicator reports storage trouble */ }
    var blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    var a = document.createElement("a"), d = new Date();
    a.href = URL.createObjectURL(blob);
    a.download = "total-battle-planner-" + d.getFullYear() + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0") + ".json";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }
  function importData(file) {
    var rd = new FileReader();
    rd.onload = function () {
      try {
        var s = JSON.parse(rd.result);
        if (!s || !(s.version === 1 || s.version === TB.STATE_VERSION) || !Array.isArray(s.troops)) throw new Error("not a planner backup");
        state = TB.migrateState(s); lastResult = null; save({ restored: true }); render();
        $("dataMsg").innerHTML = '<p class="note">Imported.</p>';
      } catch (e) { $("dataMsg").innerHTML = '<div class="error">Couldn\'t import that file: ' + esc(e.message) + "</div>"; }
    };
    rd.readAsText(file);
  }

  /* ---------- events ---------- */
  function onField(e) {
    var t = e.target, d = t.dataset;
    if (d.bind) {
      var v = d.bool ? t.checked : d.num ? (t.value === "" ? "" : Number(t.value)) : t.value;
      setPath(d.bind, v);
      var m = /^(troops|monsters)\.(\d+)\./.exec(d.bind);
      if (m && TB.sharedCard(m[1], state[m[1]][Number(m[2])].id)) state[m[1]][Number(m[2])].edited = true;
      markStale(); save();
      if (d.rerender) { render(); return; }
      updateDerived();
      return;
    }
    if (d.filter) { filters[d.filter] = t.value; applyFilter(d.filter); return; }
    if (t.id === "presetSel" && e.type === "change" && t.value) {
      var tg = state.targets.filter(function (x) { return x.id === t.value; })[0];
      if (tg) { state.plan.enemy = JSON.parse(JSON.stringify(tg.squads)); markStale(); save(); render(); }
      return;
    }
    if (t.id === "logFirst") { drawLog(); return; }
    if (t.id && t.id.indexOf("cal-") === 0) { updateCal(); return; }
    if (t.id === "importFile" && e.type === "change" && t.files && t.files[0]) importData(t.files[0]);
  }
  document.addEventListener("input", onField);
  document.addEventListener("change", function (e) {
    var t = e.target;
    if (t.dataset && t.dataset.act && t.type === "checkbox") { act(t); return; }
    if (t.tagName === "SELECT" && t.dataset.bind) return; // already handled by input
    onField(e);
  });
  document.addEventListener("click", function (e) {
    var b = e.target.closest("button[data-act]");
    if (b) act(b);
  });
  window.addEventListener("hashchange", render);
  render();
})();
