#!/usr/bin/env python3
"""Merge monsters and monster squads exported from the planner into the shared js/gamedata.js.

In the app: Monsters tab > "Export for the shared list". Then, from the project folder:

    python3 tools/merge_gamedata.py path/to/total-battle-shared-YYYYMMDD.json --dry-run   # show what would change
    python3 tools/merge_gamedata.py path/to/total-battle-shared-YYYYMMDD.json             # write js/gamedata.js

Items are matched by id, or by name when the id differs; matches are updated, the rest added. Monsters and squads
are kept sorted by tier (trailing roman numeral, default I) then name. Nothing is written if a check fails.
"""
import datetime
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GAMEDATA = os.path.join(ROOT, "js", "gamedata.js")
MARK = "TB.GAME = "
ROMAN = {"I": 1, "V": 5, "X": 10, "L": 50, "C": 100}
SPECIAL = ["fortification", "epic", "contract", "frozen", "forest", "beastman", "pumpkin", "yokai", "yao",
           "swarmmounted", "swarmmelee", "swarmflying", "swarmranged"]
SYN = {"guardsmen": "guardsman", "specialists": "specialist", "engineers": "engineer", "corps": "", "units": "", "unit": "", "and": ""}
MONSTER_FIELDS = ["id", "name", "str", "hp", "tags", "bonus", "dbl", "init", "src"]


def tier(name):
    m = re.search(r"\s([IVXLC]+)$", str(name))
    if not m:
        return 1
    total, prev = 0, 0
    for ch in reversed(m.group(1)):
        v = ROMAN[ch]
        total, prev = (total - v, prev) if v < prev else (total + v, v)
    return total


def sort_key(item):
    return (tier(item["name"]), item["name"].lower())


def norm(word):
    w = re.sub(r"[^a-z]", "", str(word).lower())
    if w in SYN:
        return SYN[w]
    return re.sub(r"^(.{3,}?)s$", r"\1", w)


def bonus_problems(text, known):
    t, out = str(text or "").strip(), []
    if not t:
        return out
    if ";" in t:
        out.append("separate pairs with commas, not semicolons")
    segs = re.split(r"[,;]", re.sub(r"(\d),(?=\d{3}(?!\d))", r"\1", t))
    for i, seg in enumerate(segs):
        seg = seg.strip()
        if not seg:
            out.append("extra comma")
            continue
        m = re.match(r"^([A-Za-z][A-Za-z ]*?)\s*:?\s*\+?\d+(?:\.\d+)?\s*%?$", seg)
        if not m:
            out.append('"%s" should be a feature word and a number with commas between pairs' % seg)
        elif norm(m.group(1).split()[0]) not in known:
            out.append('no troop or monster has the feature "%s"' % m.group(1).strip())
    return out


def load_gamedata():
    text = open(GAMEDATA, encoding="utf8").read()
    i = text.index(MARK)
    body = text[i + len(MARK):].strip()
    if body.endswith(";"):
        body = body[:-1]
    game = json.loads(body)
    game.setdefault("squads", [])
    return text[:i], game


def write_gamedata(header, game):
    def rows(items):
        return ",\n".join("    " + json.dumps(x, ensure_ascii=False, separators=(", ", ": ")) for x in items)
    out = header + MARK + "{\n"
    out += '  "updated": %s,\n' % json.dumps(game["updated"])
    for key in ("troops", "monsters", "squads"):
        inner = "[\n%s\n  ]" % rows(game[key]) if game[key] else "[]"
        out += '  "%s": %s%s\n' % (key, inner, "," if key != "squads" else "")
    out += "};\n"
    open(GAMEDATA, "w", encoding="utf8").write(out)


def merge(game, add):
    errors, changes = [], []
    if add.get("type") != "tb-planner-shared":
        errors.append("not a planner export for the shared list (expected type tb-planner-shared)")
        return errors, changes
    by_id = {m["id"]: m for m in game["monsters"]}
    by_name = {m["name"].lower(): m for m in game["monsters"]}
    remap = {}
    for m in add.get("monsters", []):
        card = {k: m[k] for k in MONSTER_FIELDS if k in m}
        for k in ("id", "name"):
            if not str(card.get(k, "")).strip():
                errors.append("a monster is missing its %s" % k)
        if not (isinstance(card.get("str"), (int, float)) and card["str"] > 0 and isinstance(card.get("hp"), (int, float)) and card["hp"] > 0):
            errors.append("%s: strength and health must be numbers above 0" % card.get("name"))
        if re.search(r"[^A-Za-z\s,]", str(card.get("tags", ""))):
            errors.append("%s: features must be words only" % card.get("name"))
        existing = by_id.get(card.get("id")) or by_name.get(str(card.get("name", "")).lower())
        if existing:
            remap[card["id"]] = existing["id"]
            card["id"] = existing["id"]
            diff = [k for k in card if existing.get(k) != card[k]]
            if diff:
                existing.update(card)
                changes.append("update monster %s (%s)" % (card["name"], ", ".join(diff)))
        else:
            game["monsters"].append(card)
            by_id[card["id"]] = card
            by_name[card["name"].lower()] = card
            changes.append("add monster %s" % card["name"])
    known = set(norm(w) for w in SPECIAL)
    for c in game["troops"] + game["monsters"]:
        known.update(norm(w) for w in re.split(r"[\s,;]+", c.get("tags", "")) if norm(w))
    for m in add.get("monsters", []):
        for p in bonus_problems(m.get("bonus"), known):
            errors.append("%s: %s" % (m.get("name"), p))
    sq_id = {q["id"]: q for q in game["squads"]}
    sq_name = {q["name"].lower(): q for q in game["squads"]}
    for q in add.get("squads", []):
        squad = {"id": q.get("id"), "name": q.get("name"), "squads": []}
        if not str(squad["id"] or "").strip() or not str(squad["name"] or "").strip():
            errors.append("a monster squad is missing its id or name")
            continue
        for e in q.get("squads", []):
            mid = remap.get(e.get("monsterId"), e.get("monsterId"))
            if mid not in by_id:
                errors.append("%s: monster %s isn't in the shared list or this file" % (squad["name"], mid))
            if not (isinstance(e.get("count"), (int, float)) and e["count"] > 0):
                errors.append("%s: each count must be above 0" % squad["name"])
            squad["squads"].append({"monsterId": mid, "count": e.get("count")})
        existing = sq_id.get(squad["id"]) or sq_name.get(squad["name"].lower())
        if existing:
            squad["id"] = existing["id"]
            if existing != squad:
                existing.update(squad)
                changes.append("update squad %s" % squad["name"])
        else:
            game["squads"].append(squad)
            sq_id[squad["id"]] = squad
            sq_name[squad["name"].lower()] = squad
            changes.append("add squad %s" % squad["name"])
    ids = [m["id"] for m in game["monsters"]]
    if len(ids) != len(set(ids)):
        errors.append("duplicate monster ids after merging")
    game["monsters"].sort(key=sort_key)
    game["squads"].sort(key=sort_key)
    return errors, changes


def main(argv):
    args = [a for a in argv if not a.startswith("--")]
    if len(args) != 1:
        print(__doc__.strip())
        return 2
    header, game = load_gamedata()
    errors, changes = merge(game, json.load(open(args[0], encoding="utf8")))
    for c in changes:
        print("  " + c)
    if errors:
        print("Not written. Fix these in the app (or the file) and export again:")
        for e in errors:
            print("  - " + e)
        return 1
    if not changes:
        print("Nothing new: js/gamedata.js already has all of it.")
        return 0
    if "--dry-run" in argv:
        print("Dry run: js/gamedata.js not changed.")
        return 0
    game["updated"] = datetime.date.today().isoformat()
    write_gamedata(header, game)
    print("Wrote js/gamedata.js (%d monsters, %d squads). Run ./test/run_tests.sh, then commit." % (len(game["monsters"]), len(game["squads"])))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
