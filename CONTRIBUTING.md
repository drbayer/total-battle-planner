# Contributing cards

The shared unit and monster cards live in `js/gamedata.js`. They are game data only: no troop counts,
leaders or bonuses (those stay in each player's browser). It also holds shared monster squads.

## Suggesting a card or a fix

1. In the app, open **Troops** or **Monsters**, find or add the card, and make it match your in-game card.
2. Press **Copy card**. It copies the card as one line of JSON (never your troop count).
3. Open an issue on this repository with that line and, ideally, a screenshot of the in-game card.

## Monsters and monster squads in bulk

On the **Monsters** tab, **Export for the shared list** saves every monster and squad you added or changed to a
file. Attach it to an issue, or merge it yourself with `python3 tools/merge_gamedata.py <file>` (see the README).

## Card fields

| Field | Meaning |
|---|---|
| `id` | Lower-case name with dashes, e.g. `spearman-iii`. Never change an existing id: saved data refers to it. |
| `name`, `tier`, `cat` | Display name (with tier), tier in roman numerals, `guardsman` / `specialist` / `engineer` / `monster` / `mercenary`. |
| `str`, `hp` | Per-unit strength and health from the card. |
| `cost`, `pool` | Leadership, authority or dominance per unit, and which one. |
| `tags` | Feature words: `melee ranged mounted flying siege scout`, race (`human beast giant elemental dragon demon undead cursed elves barbarian`) and class (`guardsman specialist engineer`). |
| `bonus` | "Strength against" lines: a feature word and a number, with a comma between pairs, e.g. `beast 180, mounted 88`. |
| `dbl` | Chance to deal double damage, in %. |
| `init` | Initiative, when it isn't the usual 10: each round, squads with higher initiative strike first. Leave it out for 10. |
| `initSiege` | Troops only: extra initiative in a siege, when the enemy army has walls (`fortification`). 5 for catapults and other siege engines whose card says "Initiative in a siege +5". |
| `pvp` | Strength multiplier in battles against players (2 when the card says strength is doubled against players). |
| `notes`, `src` | Free text and where the numbers came from. |

Special bonus words, which enemy monsters need as tags for the bonus to apply: `epic` (epic monsters),
`contract` (Great Hunt contract monsters), `frozen`, `forest`, `beastman`, `pumpkin`, `yokai`, `yao`,
`swarmmounted`, `swarmmelee`, `swarmflying`, `swarmranged`.

## Battle reports

Battle reports are the best way to improve the simulation. A report with every strike visible, plus
the leader's bonus screens, can become a replay test (see `test/replay_test.js`). Keep personal
fixtures in `js/local-seed.js`, which is gitignored, unless you are happy to publish them.

Run `./test/run_tests.sh` before sending a change. It needs Node.js or macOS.

## Reporting a problem

Open an issue with the **Report a problem** template:
https://github.com/drbayer/total-battle-planner/issues/new?template=problem.yml

Describe the problem in detail and how to recreate it. After you submit, send a direct message in the Total
Battle in-game chat to **Bogenbroom** with the issue number and a link to the battle report. Issues are public,
so leave out anything you'd rather keep private.

Your backup file (Data & calibration > Export backup file) helps with troubleshooting. Attach it to the issue
if you're happy for it to be public: it holds your leaders, bonuses, troop counts and monster squads. Otherwise
Bogenbroom may ask you to send it privately when you DM.

## Commit messages

Start commit messages with a [Conventional Commits](https://www.conventionalcommits.org) type, because the
deploy uses them to pick the next version: `feat: …` for a new feature (minor), `fix: …` for a fix (patch), and
`!` after the type (`feat!: …`) or a `BREAKING CHANGE:` line for changes that stop older saved data or backups
from loading (major). See "Versioning" in the README.
