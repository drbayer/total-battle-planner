/* Example of a personal starting file. Copy it to js/local-seed.js (gitignored) and fill in your own values;
 * a fresh browser then starts with them instead of empty leaders. Everything is optional.
 * Easier route: set things up in the app, then Data & calibration > Export backup file, and keep that file
 * somewhere private (the private/ folder is gitignored). */
var TB = typeof TB !== "undefined" ? TB : {};
TB.LOCAL_SEED = {
  // Apply to every attack: hero talents, Hall of Fame, research (Research -> Army Modernization in the game).
  // target: see "Applies to" in the app.
  account: [
    { label: "Talents", target: "guardsman", stat: "str", value: 20 }
  ],
  leaders: [
    { id: "L1", name: "My hero", kind: "hero", caps: { leadership: 5000, authority: 50, dominance: 80 },
      bonuses: [{ label: "Equipment", target: "army", stat: "str", value: 10 }] },
    { id: "L2", name: "My captain", kind: "captain", caps: { leadership: 4000, authority: 2000, dominance: 1000 }, bonuses: [] }
  ],
  dragon: { name: "Dragon", bonuses: [{ label: "Dragon", target: "army", stat: "str", value: 3 }] },
  temps: [{ id: "T1", name: "VIP", bonuses: [] }],
  // How many of each troop you have, by troop id from js/gamedata.js.
  counts: { "spearman-iii": 900, "archer-iii": 200 },
  // Monsters not in the shared cards; saved enemies refer to monsters by id.
  monsters: [],
  targets: [{ id: "P1", name: "Rare undead 13", squads: [{ monsterId: "ghoul", count: 10000 }, { monsterId: "necromancer-ii", count: 390 }, { monsterId: "dark-rider-iv", count: 65 }] }],
  plan: { leaderIds: ["L1"] }
};
