"""Build assets/icons/index.json: official item and gem art URLs (GGG's web.poecdn.com) keyed by name.

The URLs come from poe.ninja's public economy API, which lists the icon GGG serves for every gem, unique and base
type it has seen in a league. PoB itself ships no item art, so this is the only source the planner uses.

    python tools/build_icons.py [league]        (default: the current challenge league slug, e.g. Covens)
"""
import json
import os
import sys
import urllib.request

LEAGUE = sys.argv[1] if len(sys.argv) > 1 else "Covens"
API = "https://poe.ninja/poe1/api/economy/stash/current/item/overview?league={}&type={}"
OUT = os.path.join(os.path.dirname(__file__), "..", "assets", "icons", "index.json")
UNIQUES = ["UniqueWeapon", "UniqueArmour", "UniqueAccessory", "UniqueFlask", "UniqueJewel", "UniqueRelic", "UniqueMap"]


def fetch(kind):
    req = urllib.request.Request(API.format(LEAGUE, kind), headers={"User-Agent": "umbra-forge-icons/1.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)["lines"]


def put(table, name, icon, foulborn=False):
    # prefer the regular art: Foulborn (mutated) variants only fill gaps
    if name and icon and (name not in table or (table[name][1] and not foulborn)):
        table[name] = (icon, foulborn)


def main():
    gems, uniques, bases = {}, {}, {}
    for line in fetch("SkillGem"):
        name = line["name"]
        put(gems, name, line.get("icon"))
        if name.endswith(" Support"):
            put(gems, name[: -len(" Support")], line.get("icon"))  # PoB names supports without the suffix
    for kind in UNIQUES:
        try:
            lines = fetch(kind)
        except Exception as e:  # a category can be missing early in a league
            print("skip", kind, e)
            continue
        for line in lines:
            name = line["name"]
            foulborn = name.startswith("Foulborn ")
            put(uniques, name[len("Foulborn "):] if foulborn else name, line.get("icon"), foulborn)
    for line in fetch("BaseType"):
        if not line.get("variant") or line["variant"] in ("Shaper", "Elder"):  # influenced art differs; plain first
            put(bases, line.get("baseType") or line["name"], line.get("icon"), bool(line.get("variant")))
    for line in fetch("ClusterJewel"):  # cluster jewel bases are listed apart from BaseType
        put(bases, line.get("baseType"), line.get("icon"))
    out = {k: {n: v[0] for n, v in sorted(t.items())} for k, t in (("gems", gems), ("uniques", uniques), ("bases", bases))}
    out["league"] = LEAGUE
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    print("gems", len(gems), "uniques", len(uniques), "bases", len(bases), "->", os.path.normpath(OUT))
    assert len(gems) > 300 and len(uniques) > 300 and len(bases) > 300, "too few icons: wrong league slug?"


if __name__ == "__main__":
    main()
