# Total Battle planner

A local web app that recommends which troops to send against a monster squad (or other army) in
Total Battle, and estimates the chance of winning and the expected losses.

It ranks armies by **chance to win first** and **fewest expected losses second**, within the caps of the
leaders you pick and the troops you have available.

## Running it

Open `index.html` in a browser (double-click it, or `open index.html`). Nothing to install.

If your browser won't keep saved data for files opened from disk, serve the folder instead:

```sh
cd total-battle-planner
python3 -m http.server 8765
# then open http://localhost:8765
```

Data is saved per address: data saved under `file://` and under `http://localhost:8765` are separate.
Use **Data & calibration → Export backup file / Import backup file** to move it between them.

## What is shared and what stays private

| In the repo (shared) | Only on your computer |
|---|---|
| `js/gamedata.js`: 204 troop cards from the [Total Battle wiki](https://totalbattlewiki.com/troops/), enemy monster cards and monster squads | Troop counts, leaders, caps, bonuses, dragon, boosts, saved enemies, attack plan, your card edits |
| Code, tests, docs | Browser storage, exported backups (keep them in `private/`), `js/local-seed.js` |

`.gitignore` excludes `js/local-seed.js`, `private/` and exported backup files.

**Personal seed (optional):** `js/local-seed.js` pre-fills a browser that has no saved data yet. That covers
a new browser, a different address, or after **Reset**. It also lets `./test/run_tests.sh` replay your own
battle reports. See `js/local-seed.example.js` for the format. Without it, the app starts empty and the replay
tests are skipped.

**Keeping your data safe:** the first time you change something, the app asks the browser to keep its
storage for good. Chrome, Edge and Safari decide on their own; Firefox may ask you. The Data tab shows the
answer. Browsers can still clear storage, and Safari clears sites you haven't visited for 7 days. So when you
have changes that aren't in a backup and your last export is a week old (or you've never exported), every tab
shows a reminder with an **Export backup now** button.

When `js/gamedata.js` gains cards, they appear in your list automatically. Shared cards you haven't edited
follow updates; cards you edited keep your values (marked *changed*, with **Undo my changes**).

## Reporting a problem

Open an issue with the [Report a problem](https://github.com/drbayer/total-battle-planner/issues/new?template=problem.yml)
template, then DM **Bogenbroom** in the Total Battle in-game chat with the issue number and a link to the battle
report. The **Help & tips** tab in the app says the same. See CONTRIBUTING.md for details.

## Publishing monsters and monster squads

Monsters and squads you add stay in your browser until you publish them:

1. On the **Monsters** tab press **Export for the shared list**. That saves `total-battle-shared-YYYYMMDD.json`
   with the monsters and squads marked *yours* or *changed*. It holds no troop counts, leaders or bonuses.
   Delete anything you don't want published from the file.
2. In the project folder run `python3 tools/merge_gamedata.py <file> --dry-run` to see what would change. Then
   run it again without `--dry-run`. It checks the cards (format, numbers, every squad's monsters exist), merges
   them into `js/gamedata.js` sorted by tier and name, and refuses to write anything if a check fails.
3. Run `./test/run_tests.sh` and commit `js/gamedata.js`.

Once published, your own copies are replaced by the shared ones (matched by name), so nothing appears twice.

## Hosting

Pushes to `main` deploy to https://totalbattle.eternalstench.net (also https://tb.eternalstench.net) through
`.github/workflows/deploy.yml`. The workflow runs the tests, copies only the served files, syncs them to the
`totalbattle.eternalstench.net` S3 bucket and invalidates the CloudFront cache. It needs three repository secrets:
`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` (for the dedicated deploy user) and `CLOUDFRONT_DISTRIBUTION_ID`.

## Versioning

The page header shows the deployed version, following [semantic versioning](https://semver.org). Each deploy
works out the next version from the commit messages since the last `vX.Y.Z` tag
([Conventional Commits](https://www.conventionalcommits.org)):

| Commit message | Bump | Example |
|---|---|---|
| `feat!: …`, `fix!: …` (any type with `!`), or a `BREAKING CHANGE:` line in the body | major | saved data or backups from older versions no longer load |
| `feat: …` or `feat(scope): …` | minor | `feat(replay): tick double-damage strikes` |
| anything else: `fix: …`, `docs: …`, or no prefix at all | patch | `fix: squad name clears when counts change` |

The biggest bump among those commits wins. The workflow stamps the number into the deployed copy of
`js/version.js` (the repo's copy stays `"dev"`, so a local copy shows "Version dev"), and only after a successful
deploy tags the commit `vX.Y.Z` and creates a GitHub release listing the commits. It never commits to `main`.
With no tag yet, the first deploy is `1.0.0`; re-running a deploy with no new commits keeps the version.
Preview the next version locally with `bash tools/next_version.sh` (after `git fetch --tags`).

## Using it

1. **Leaders, dragon & bonuses**: enter each hero and captain once: leadership, authority and dominance caps,
   plus equipment, star level and feature bonuses. Enter your dragon's army strength and health bonuses (also against players) and what it adds to leadership,
   authority and dominance; then your account-wide bonuses
   (hero talents, Hall of Fame, and research from **Research → Army Modernization** in the game) and any
   temporary boosts (VIP, boost items).
2. **Troops**: the shared cards are already there. Check the ones you use against your in-game cards and edit
   any that differ.
3. **Monsters**: add enemy monster cards as you meet new monsters. Saved monster squads (enemies you can load
   on the Plan tab) are listed here too.
4. **Plan attack**: tick the leader(s), dragon and active boosts. Set the enemy squads, or load a saved
   enemy. Enter how many of each troop you have; tick *Show every troop type* to add ones not listed yet.
   Then press **Recommend an army**.
   - Search effort: *Quick* (under a second), *Normal* (a few seconds), *Thorough* (tens of seconds).
     For close fights use Thorough.
   - You can edit the recommended numbers and press **Simulate my edits** to check your own variation.

The **Help & tips** tab in the app covers the same steps, how to read a result and how to keep estimates accurate.

Everything is saved in the browser automatically (localStorage key `tb-planner-v1`).

## How the simulation works

Fitted to two real battle reports, which replay strike for strike (`./test/run_tests.sh`):

- **Damage** = alive units × card strength × (strength multiplier + matching "strength against" %);
  doubled on a double-damage proc.
- **Bonuses add up**: multiplier = 1 + (sum of every applicable bonus %) ÷ 100. Leader equipment, stars
  and features apply only when that leader leads; hero talents and Hall of Fame apply to every attack.
- **Damage is capped** at the target squad's remaining health; nothing spills over to other squads.
- **Only whole units die**; leftover damage stays on the squad.
- **Turn order**: sides alternate; each side strikes with its strongest squad that hasn't struck this
  round. Equal initiative means a coin flip for round 1.
- **Initiative**: each card has an initiative (10 for most units). Each round, squads with higher initiative
  strike before any with lower initiative; within equal initiative the turn order above applies. In a siege
  (the enemy has walls, a squad tagged `fortification`) siege engines add their siege bonus (+5 for catapults
  and the like), so they strike first. Not yet checked against a siege battle report.
- **Targeting**: each squad hits the enemy squad it can deal the most damage to (bonus included,
  capped by that squad's health); ties go to the enemy squad that threatens it most.

The optimizer starts from "send as much as the caps allow", then does a local search (add, remove,
swap) scoring each candidate on a fixed set of battle scenarios with the same luck, and finally re-checks
the best candidates with hundreds to thousands of simulated battles.

## Not yet verified

Walls and sieges, flying units, monster special abilities, battles against players (enemy bonuses aren't
modelled; "strength doubled against players" is applied as ×2 to strength), several captains together
(caps and bonuses are assumed to add), and unequal initiative. Wiki cards for tiers above III haven't been
checked against in-game cards. Mounted guardsmen above tier III are given the 5% double-damage chance seen
on the Rider I–III cards, which the wiki doesn't list.
Each new battle report is a chance to check these. On the Data tab, **Replay a battle** takes exactly what a
report shows (the army, the enemy, who went: leader, dragon, boosts such as VIP, who struck first, and what you
lost), replays the battle and compares the losses squad by squad. A difference means a bonus value or a card is
off; the strike-by-strike list shows where the replay and the report part, and **Check one strike** compares a
single strike's numbers with the planner's prediction to find which troop is off. Double-damage strikes are luck:
tick **Double** on each strike the report shows as double damage, and the replay doubles exactly those strikes
(and no others), so it follows the real battle from there on.

## Files

- `index.html`, `css/style.css`, `favicon.ico`, `404.html`, `403.html`: page
- `js/version.js`: the version shown in the page header; the deploy fills it in (see Versioning)
- `js/sim.js`: combat engine and bonus math
- `js/optimizer.js`: army search
- `js/replay.js`: replays a battle report and compares it with the report's losses
- `js/gamedata.js`: shared troop and monster cards (see CONTRIBUTING.md)
- `js/data.js`: starting state, loading and upgrading saved data
- `tools/next_version.sh`: works out the next version for the deploy (see Versioning)
- `tools/merge_gamedata.py`: merges exported monsters and squads into `js/gamedata.js`
- `js/local-seed.example.js`: format of the optional personal `js/local-seed.js`
- `js/app.js`: page logic and saving
- `test/replay_test.js`, `test/run_tests.sh`: card checks, data-upgrade test, optimizer smoke tests, and
  battle-report replays (when a personal seed is present)
