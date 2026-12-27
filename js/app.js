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
  function cmpText(a, b) { return String(a).localeCompare(String(b), undefined, { sensitivity: "base", numeric: true }); }
  /* Tier = trailing roman numeral of the name ("Rider III" -> 3); no numeral -> tier 1. */
  function tierOf(name) {
    var m = /\s([IVXLC]+)$/.exec(String(name || "")), v = { I: 1, V: 5, X: 10, L: 50, C: 100 }, total = 0, prev = 0;
    if (!m) return 1;
    m[1].split("").reverse().forEach(function (ch) { var x = v[ch]; if (x < prev) total -= x; else { total += x; prev = x; } });
    return total;
  }
  function cmpTierName(a, b) { return tierOf(a) - tierOf(b) || cmpText(a, b); }
  /* Indexes of arr in display order (tier, then name); the indexes keep edit paths pointing at the right item. */
  function sortedIdx(arr, nameOf) { return arr.map(function (x, i) { return i; }).sort(function (i, j) { return cmpTierName(nameOf(arr[i]), nameOf(arr[j])); }); }
  function monsterName(id) { var m = monsterById(id); return m ? m.name : "?"; }
  /* Drop-downs are alphabetical. */
  function opts(list, cur) { return list.slice().sort(function (a, b) { return cmpText(a[1], b[1]); }).map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(cur) ? " selected" : "") + ">" + esc(o[1]) + "</option>"; }).join(""); }
  function inp(path, cls, type, label) {
    var v = getPath(path);
    return '<input id="' + idOf(path) + '" class="' + (cls || "") + '" data-bind="' + path + '"' + (type === "number" ? ' type="number" step="any" inputmode="decimal" data-num="1"' : ' type="text"') +
      ' value="' + esc(v) + '" aria-label="' + esc(label || "") + '">';
  }
  /* Feature and "strength against" inputs, with a live format warning underneath. */
  function knownWords() {
    var k = new Set(TB.SPECIAL_WORDS.map(TB.norm));
    state.troops.concat(state.monsters).forEach(function (c) { TB.parseTags(c.tags).forEach(function (w) { k.add(w); }); });
    return k;
  }
  function fieldProblems(kind, value, known) { return kind === "bonus" ? TB.checkBonusText(value, known || knownWords()) : TB.checkTagsText(value); }
  function checkedInp(path, kind, label, known) {
    var probs = fieldProblems(kind, getPath(path), known);
    return '<input id="' + idOf(path) + '" class="t' + (probs.length ? " bad" : "") + '" data-bind="' + path + '" data-check="' + kind + '" type="text" value="' + esc(getPath(path)) +
      '" placeholder="' + (kind === "bonus" ? "e.g. ranged 60, siege 40" : "e.g. mounted undead") + '" aria-label="' + esc(label) + '" aria-describedby="w-' + idOf(path) + '">' +
      '<div class="fieldwarn" id="w-' + idOf(path) + '" role="status">' + probs.map(esc).join("<br>") + "</div>";
  }
  function recheckFields() {
    var known = knownWords();
    document.querySelectorAll("input[data-check]").forEach(function (el) {
      var probs = fieldProblems(el.dataset.check, el.value, known), w = $("w-" + el.id);
      el.classList.toggle("bad", probs.length > 0);
      if (w) w.innerHTML = probs.map(esc).join("<br>");
    });
    var s = $("fmtSummary"); if (s) s.innerHTML = formatSummary(s.dataset.kind, known);
  }
  function formatSummary(kind, known) {
    known = known || knownWords();
    var bad = state[kind].filter(function (c) {
      return fieldProblems("bonus", c.bonus, known).length || fieldProblems("tags", c.tags).length;
    }).map(function (c) { return c.name; });
    return bad.length ? '<div class="banner">Check the format on: ' + esc(bad.join(", ")) + ". The problem is shown under the field.</div>" : "";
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
  /* A leader, dragon or boost row identical to an account-wide row is almost always a copy: it would be counted twice. */
  function isAccountCopy(path, b) {
    if (path === "account" || !Number(b.value)) return false;
    return state.account.some(function (a) { return a.target === b.target && a.stat === b.stat && Number(a.value) === Number(b.value); });
  }
  function bonusTable(path) {
    var list = getPath(path) || [], copies = 0;
    var rows = sortedIdx(list, function (b) { return b.label || ""; }).map(function (i) {
      var b = list[i], p = path + "." + i, dup = isAccountCopy(path, b);
      if (dup) copies++;
      return '<tr class="' + (dup ? "dup" : "") + '">' + td("Source", inp(p + ".label", "t", "text", "Source") + (dup ? ' <span class="pill warn">also account-wide</span>' : "")) + td("Applies to", sel(p + ".target", TB.TARGETS, "Applies to")) +
        td("Stat", sel(p + ".stat", TB.STATS, "Stat")) + td("%", inp(p + ".value", "s", "number", "Percent")) + td("", delBtn(p)) + "</tr>";
    }).join("");
    var warn = copies ? '<div class="banner">' + copies + (copies > 1 ? " rows here match" : " row here matches") +
      " an account-wide bonus, so " + (copies > 1 ? "they are" : "it is") + " counted twice. Talents and Hall of Fame apply to every attack: keep them only under account-wide bonuses and remove the copies here.</div>" : "";
    return warn + '<div class="scroll"><table class="stack"><thead><tr><th>Source</th><th>Applies to</th><th>Stat</th><th>%</th><th></th></tr></thead><tbody>' +
      (rows || '<tr><td colspan="5" class="note">No bonuses yet.</td></tr>') + '</tbody></table></div><div class="row"><button data-act="add-bonus" data-path="' + path + '">Add bonus</button></div>';
  }

  /* ---------- views ---------- */
  var VIEWS = { plan: viewPlan, leaders: viewLeaders, troops: viewTroops, monsters: viewMonsters, data: viewData };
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
    var enemyRows = sortedIdx(p.enemy, function (r) { return monsterName(r.monsterId); }).map(function (i) {
      var b = "plan.enemy." + i;
      return "<tr>" + td("Monster", sel(b + ".monsterId", monOpts, "Monster")) + td("Count", inp(b + ".count", "n", "number", "Count")) + td("", delBtn(b)) + "</tr>";
    }).join("");
    var presets = '<option value="">Load a monster squad…</option>' + opts(state.targets.map(function (t) { return [t.id, t.name]; }), "");
    var owned = state.troops.filter(function (t) { return count(t.id) > 0; }).length;
    var troopRows = sortedIdx(state.troops, function (t) { return t.name; }).map(function (i) { return state.troops[i]; })
      .filter(function (t) { return p.showAll || count(t.id) > 0; }).map(function (t) {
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
      '<div class="card"><h2>Enemy</h2><div class="row" style="margin-top:0"><select id="presetSel" aria-label="Monster squads">' + presets + "</select></div>" +
      '<div class="scroll"><table class="stack"><thead><tr><th>Monster</th><th>Count</th><th></th></tr></thead><tbody>' + (enemyRows || '<tr><td colspan="3" class="note">No enemy squads yet.</td></tr>') + "</tbody></table></div>" +
      '<div class="row"><button data-act="add-enemy">Add enemy squad</button></div>' +
      '<div class="row"><input id="presetName" type="text" placeholder="Name, e.g. Rare undead 13" style="flex:1 1 200px;width:auto" aria-label="Name for this enemy"><button data-act="save-preset">Save as a monster squad</button></div>' +
      '<div class="row"><label>Battle ' + sel("plan.battle", [["monster", "Against monsters"], ["player", "Against a player"]], "Battle type") + "</label>" +
      "<label>First strike " + sel("plan.first", [["coin", "Coin flip (equal initiative)"], ["A", "Me"], ["D", "Enemy"]], "First strike") + "</label></div>" +
      '<p class="note">New monster? Add its card on the <a href="#monsters">Monsters</a> tab first.</p></div></div>' +
      '<div class="card"><h2>Your troops <small id="troopSum"></small></h2>' +
      '<div class="row" style="margin-top:0"><label class="chk"><input type="checkbox" id="f-plan-showAll" data-bind="plan.showAll" data-bool="1" data-rerender="1"' + (p.showAll ? " checked" : "") + "> Show every troop type (" + state.troops.length + "), not just the " + owned + " you have</label>" +
      filterBox("planTroops", "Filter, e.g. spearman, mercenary, VII") + "</div>" +
      '<div class="scroll"><table class="stack" id="planTroops"><thead><tr><th>Troop</th><th>Available</th><th>Use</th><th>Str ×</th><th>HP ×</th><th>Double %</th></tr></thead><tbody>' +
      (troopRows || '<tr><td colspan="6" class="note">Tick "Show every troop type" and enter how many of each you have.</td></tr>') +
      '</tbody></table></div><p class="note">Enter how many of each troop you have now; these counts stay in this browser and are never shared. Str × and HP × are the total multipliers from the leaders and boosts ticked above. Card stats live on the <a href="#troops">Troops</a> tab.</p></div>' +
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
    var rows = sortedIdx(P.troops, function (t) { return t.def.name; }).map(function (i) {
      var t = P.troops[i];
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
      '<select id="logFirst">' + opts([["A", "I strike first"], ["D", "Enemy strikes first"]], "A") + '</select></label></div><p class="note">No double-damage luck. Enemy strikes are tinted.</p><ol class="log" id="log"></ol></div></div>';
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
  function restoreButton(kinds, what) {
    var n = kinds.reduce(function (k, kind) { return k + Object.keys(state.deleted[kind]).length; }, 0);
    return n ? '<button data-act="restore-cards" data-kinds="' + kinds.join(",") + '">Bring back ' + n + " removed shared " + what + (n > 1 ? "s" : "") + "</button>" : "";
  }
  function viewTroops() {
    var known = knownWords();
    var tr = sortedIdx(state.troops, function (t) { return t.name; }).map(function (i) {
      var t = state.troops[i], b = "troops." + i;
      return '<tr data-q="' + esc(searchText(t)) + '" title="' + esc(t.notes || "") + '">' + td("Name", inp(b + ".name", "w", "text", "Name") + cardBadge("troops", t)) +
        td("Type", esc([t.cat, t.tier].filter(Boolean).join(" "))) +
        td("Str", inp(b + ".str", "s", "number", "Strength")) + td("HP", inp(b + ".hp", "s", "number", "Health")) +
        td("Cost", inp(b + ".cost", "s", "number", "Cost")) + td("Pool", sel(b + ".pool", TB.POOLS, "Pool")) + td("Features", checkedInp(b + ".tags", "tags", "Features", known)) +
        td("Strength against (%)", checkedInp(b + ".bonus", "bonus", "Strength against", known)) + td("Double %", inp(b + ".dbl", "s", "number", "Double damage chance")) +
        td("× vs players", inp(b + ".pvp", "s", "number", "Strength multiplier against players")) +
        td("You have", inp("counts." + t.id, "n", "number", "How many you have")) + td("", cardActions("troops", b, t)) + "</tr>";
    }).join("");
    return '<div id="copyBox"></div><div id="fmtSummary" data-kind="troops">' + formatSummary("troops", known) + '</div><div class="card"><h2>Troops you can own <small>' + state.troops.length + "</small></h2>" +
      '<p class="note">Cards come from the shared list (<a href="https://totalbattlewiki.com/troops/" target="_blank" rel="noopener">Total Battle wiki</a>, checked against in-game cards where we had them). ' +
      'If your in-game card differs, edit it here: your change is kept and marked <span class="pill">changed</span>. Features are the card\'s feature words (for example <code>melee guardsman human</code>); ' +
      'Strength against lists the card\'s bonus lines as a feature word and a number, <b>with a comma between each pair</b> (for example <code>beast 180, mounted 88</code>); × vs players is 2 for units whose strength doubles against players. Hover a row for notes. Sorted by tier, then name.</p>' +
      '<div class="row" style="margin-top:0">' + filterBox("troopTable", "Filter, e.g. rider, specialist, mercenary VII") + "</div>" +
      '<div class="scroll"><table class="stack" id="troopTable"><thead><tr><th>Name</th><th>Type</th><th>Str</th><th>HP</th><th>Cost</th><th>Pool</th><th>Features</th><th>Strength against (%)</th><th>Double %</th><th>× vs players</th><th>You have</th><th></th></tr></thead><tbody>' + tr + "</tbody></table></div>" +
      '<div class="row"><button data-act="add-troop">Add troop</button>' + restoreButton(["troops"], "card") + "</div>" +
      '<p class="note">Want a troop card added to the shared list for everyone? Press Copy card and paste it into an issue on the project\'s GitHub page (see CONTRIBUTING.md). Copy card never includes how many you have.</p></div>';
  }

  function viewMonsters() {
    var known = knownWords();
    var mo = sortedIdx(state.monsters, function (m) { return m.name; }).map(function (i) {
      var m = state.monsters[i], b = "monsters." + i;
      return '<tr data-q="' + esc(searchText(m)) + '">' + td("Name", inp(b + ".name", "w", "text", "Name") + cardBadge("monsters", m)) +
        td("Str", inp(b + ".str", "s", "number", "Strength")) + td("HP", inp(b + ".hp", "s", "number", "Health")) +
        td("Features", checkedInp(b + ".tags", "tags", "Features", known)) + td("Strength against (%)", checkedInp(b + ".bonus", "bonus", "Strength against", known)) +
        td("Double %", inp(b + ".dbl", "s", "number", "Double damage chance")) + td("", cardActions("monsters", b, m)) + "</tr>";
    }).join("");
    var tg = sortedIdx(state.targets, function (t) { return t.name; }).map(function (i) {
      var t = state.targets[i], b = "targets." + i;
      var desc = t.squads.slice().sort(function (x, y) { return cmpTierName(monsterName(x.monsterId), monsterName(y.monsterId)); })
        .map(function (s) { return fmt(s.count) + " " + monsterName(s.monsterId); }).join(", ");
      return '<tr data-q="' + esc((t.name + " " + desc).toLowerCase()) + '">' + td("Name", inp(b + ".name", "w", "text", "Name") + cardBadge("targets", t)) + td("Monsters", esc(desc)) +
        td("", '<button class="x" data-act="load-squad" data-id="' + esc(t.id) + '">Use in plan</button>' +
          (TB.sharedCard("targets", t.id) && t.edited ? '<button class="x" data-act="reset-card" data-kind="targets" data-path="' + b + '">Undo my changes</button>' : "") +
          delBtn(b, "Remove", true)) + "</tr>";
    }).join("");
    return '<div id="copyBox"></div><div id="fmtSummary" data-kind="monsters">' + formatSummary("monsters", known) + "</div>" +
      '<div class="card"><h2>Enemy monsters <small>' + state.monsters.length + "</small></h2><p class=\"note\">Card stats for the monsters you fight. Use the monster's feature words, such as <code>mounted undead</code>, and its strength against lines as a feature word and a number with a comma between each pair, such as <code>ranged 60, siege 40</code>. Include <code>epic</code> for epic monsters so the Epic Monster Hunter bonus applies (other special words: see CONTRIBUTING.md). Sorted by tier, then name.</p>" +
      '<div class="row" style="margin-top:0">' + filterBox("monsterTable", "Filter, e.g. undead, ranged") + "</div>" +
      '<div class="scroll"><table class="stack" id="monsterTable"><thead><tr><th>Name</th><th>Str</th><th>HP</th><th>Features</th><th>Strength against (%)</th><th>Double %</th><th></th></tr></thead><tbody>' + mo + "</tbody></table></div>" +
      '<div class="row"><button data-act="add-monster">Add monster</button>' + restoreButton(["monsters", "targets"], "item") + "</div></div>" +
      '<div class="card"><h2>Monster squads <small>' + state.targets.length + '</small></h2><p class="note">Enemies you can load on the Plan attack tab. Save one there with "Save as a monster squad".</p>' +
      '<div class="scroll"><table class="stack" id="squadTable"><thead><tr><th>Name</th><th>Monsters</th><th></th></tr></thead><tbody>' +
      (tg || '<tr><td colspan="3" class="note">No monster squads yet.</td></tr>') + "</tbody></table></div></div>" +
      '<div class="card"><h2>Share with everyone</h2><p class="note">Exports the monsters and monster squads you added or changed (marked <span class="pill">yours</span> or <span class="pill">changed</span>) as a file for the shared list. It contains no troop counts, leaders or bonuses. ' +
      "To publish them, run <code>python3 tools/merge_gamedata.py &lt;file&gt;</code> in the project folder (add <code>--dry-run</code> to preview), then commit <code>js/gamedata.js</code>. Other players can send the file in a GitHub issue instead.</p>" +
      '<div class="row"><button data-act="export-shared">Export for the shared list</button></div><div id="shareBox"></div></div>';
  }

  function viewData() {
    var tOpts = [];
    state.troops.forEach(function (t, i) { if (count(t.id) > 0) tOpts.push([i, t.name]); });
    if (!tOpts.length) tOpts = state.troops.map(function (t, i) { return [i, t.name]; });
    return '<div class="grid2"><div class="card"><h2>Backup</h2><p>Your leaders, bonuses, troop counts, monster squads and card changes are saved in this browser automatically. They never go into the shared project files. Export a file to keep a copy or to move to another browser.</p>' +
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
      case "restore-cards": btn.dataset.kinds.split(",").forEach(function (k) { state.deleted[k] = {}; }); TB.syncCatalog(state); break;
      case "load-squad": var sq = state.targets.filter(function (x) { return x.id === btn.dataset.id; })[0];
        if (sq) { p.enemy = JSON.parse(JSON.stringify(sq.squads)); markStale(); save(); location.hash = "#plan"; } return;
      case "export-shared": exportShared(); return;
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
    if (path.indexOf("targets.") === 0 && TB.sharedCard("targets", item.id)) state.deleted.targets[item.id] = true;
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
  /* Monsters and squads the user added or changed, in the format tools/merge_gamedata.py reads. */
  function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "item"; }
  function exportShared() {
    var box = $("shareBox"), known = knownWords(), remap = {}, taken = {};
    TB.GAME.monsters.forEach(function (m) { taken[m.id] = true; });
    var mine = state.monsters.filter(function (m) { return !TB.sharedCard("monsters", m.id) || m.edited; });
    var monsters = mine.map(function (m) {
      var id = m.id;
      if (!TB.sharedCard("monsters", m.id)) { id = slug(m.name); var n = 2, base = id; while (taken[id]) id = base + "-" + n++; taken[id] = true; }
      remap[m.id] = id;
      return { id: id, name: m.name, str: Number(m.str) || 0, hp: Number(m.hp) || 0, tags: m.tags || "", bonus: m.bonus || "", dbl: Number(m.dbl) || 0, src: m.src && m.src !== "my card" ? m.src : "in-game card" };
    }).sort(function (a, b) { return cmpTierName(a.name, b.name); });
    var squads = state.targets.filter(function (t) { return !TB.sharedCard("targets", t.id) || t.edited; }).map(function (t) {
      return { id: TB.sharedCard("targets", t.id) ? t.id : slug(t.name), name: t.name,
        squads: t.squads.map(function (q) { return { monsterId: remap[q.monsterId] || q.monsterId, count: Number(q.count) || 0 }; }) };
    }).sort(function (a, b) { return cmpTierName(a.name, b.name); });
    if (!monsters.length && !squads.length) { box.innerHTML = '<p class="note">Nothing to export: every monster and squad here is already in the shared list.</p>'; return; }
    var problems = mine.filter(function (m) { return fieldProblems("bonus", m.bonus, known).length || fieldProblems("tags", m.tags).length || !(Number(m.str) > 0) || !(Number(m.hp) > 0); })
      .map(function (m) { return m.name; });
    var d = new Date(), stamp = d.getFullYear() + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0");
    var blob = new Blob([JSON.stringify({ type: "tb-planner-shared", exported: d.toISOString().slice(0, 10), monsters: monsters, squads: squads }, null, 2)], { type: "application/json" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = "total-battle-shared-" + stamp + ".json";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    box.innerHTML = (problems.length ? '<div class="banner">Fix these before merging (the merge script will refuse them): ' + esc(problems.join(", ")) + ".</div>" : "") +
      '<p class="note">Saved <code>' + esc(a.download) + "</code> with " + monsters.length + " monster" + (monsters.length === 1 ? "" : "s") + (monsters.length ? " (" + esc(monsters.map(function (m) { return m.name; }).join(", ")) + ")" : "") +
      " and " + squads.length + " squad" + (squads.length === 1 ? "" : "s") + (squads.length ? " (" + esc(squads.map(function (q) { return q.name; }).join(", ")) + ")" : "") +
      ". Remove anything you don't want to publish from the file before merging.</p>";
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
      var m = /^(troops|monsters|targets)\.(\d+)\./.exec(d.bind);
      if (m && TB.sharedCard(m[1], state[m[1]][Number(m[2])].id)) state[m[1]][Number(m[2])].edited = true;
      markStale(); save();
      if (d.rerender) { render(); return; }
      if (d.check) recheckFields();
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
