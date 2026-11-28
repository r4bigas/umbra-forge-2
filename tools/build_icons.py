"""Build assets/icons/index.json: official item and gem art URLs (GGG's web.poecdn.com) keyed by name.

The URLs come from poe.ninja's public economy API, which lists the icon GGG serves for every gem, unique and base
type it has seen in a league. PoB itself ships no item art, so this is the only source the planner uses.

    python tools/build_icons.py --poe2 [league]   (Umbra Forge 2; default: poe.ninja's current softcore league)
    python tools/build_icons.py [league]          (PoE1 data, as Umbra Forge 1 built it)

PoE2: poe.ninja's economy gives uniques and lineage supports (GGG CDN URLs). Skill gems, base types and
uniques poe.ninja does not list come from RePoE's PoE2 data export (art file paths), served by cdn.poe2db.tw.
"""
import json
import re
import os
import sys
import urllib.parse
import urllib.request

UA = {"User-Agent": "Mozilla/5.0 (compatible; icon-index/1.0)"}
OUT = os.path.join(os.path.dirname(__file__), "..", "assets", "icons", "index.json")
CDN = "https://web.poecdn.com"


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
        return json.load(r)


def put(table, name, icon, foulborn=False):
    # prefer the regular art: Foulborn (mutated) variants only fill gaps
    if name and icon and (name not in table or (table[name][1] and not foulborn)):
        table[name] = (icon, foulborn)


def poe1(league):
    api = "https://poe.ninja/poe1/api/economy/stash/current/item/overview?league={}&type={}"
    fetch = lambda kind: get(api.format(league, kind))["lines"]
    gems, uniques, bases = {}, {}, {}
    for line in fetch("SkillGem"):
        name = line["name"]
        put(gems, name, line.get("icon"))
        if name.endswith(" Support"):
            put(gems, name[: -len(" Support")], line.get("icon"))  # PoB names supports without the suffix
    for kind in ["UniqueWeapon", "UniqueArmour", "UniqueAccessory", "UniqueFlask", "UniqueJewel", "UniqueRelic", "UniqueMap"]:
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
    assert len(gems) > 300 and len(uniques) > 300 and len(bases) > 300, "too few icons: wrong league slug?"
    return gems, uniques, bases


def poe2(league):
    base = "https://poe.ninja/poe2/api"
    if not league:
        leagues = get(base + "/data/index-state")["economyLeagues"]
        league = next(l["name"] for l in leagues if not l["hardcore"])  # poe.ninja lists the current league first
    q = lambda kind: "league={}&type={}".format(urllib.parse.quote(league), kind)
    gems, uniques, bases = {}, {}, {}
    for kind in ["UniqueWeapons", "UniqueArmours", "UniqueAccessories", "UniqueFlasks", "UniqueCharms", "UniqueJewels", "UniqueSanctumRelics", "UniqueTablets"]:
        for line in get(base + "/economy/stash/current/item/overview?" + q(kind))["lines"]:
            put(uniques, line["name"], line.get("icon"))
    # exchange items carry a CDN-relative image path
    for item in get(base + "/economy/exchange/current/overview?" + q("LineageSupportGems"))["items"]:
        put(gems, item["name"], CDN + item["image"] if item.get("image") else None)
    assert len(uniques) > 200, "too few PoE2 uniques: league not indexed yet?"
    fill_from_game_data(gems, uniques, bases)
    return gems, uniques, bases, league


# Item classes a build can equip (base type art); currency, maps and quest items stay out.
EQUIP = {"Amulet", "Belt", "Body Armour", "Boots", "Bow", "Buckler", "Claw", "Crossbow", "Dagger", "Flail", "Focus",
         "Gloves", "Helmet", "Jewel", "LifeFlask", "ManaFlask", "One Hand Axe", "One Hand Mace", "One Hand Sword",
         "Quiver", "Relic", "Ring", "Sceptre", "Shield", "Spear", "Staff", "Talisman", "Two Hand Axe", "Two Hand Mace",
         "Two Hand Sword", "UtilityFlask", "Wand", "Warstaff", "SoulCore", "TrapTool", "IncursionArm", "IncursionLeg",
         "FishingRod"}


def art_url(dds):
    # poe2db.tw serves the game's art by its file path as .webp; 4k art drops its "4k/" folder
    path = re.sub(r"/4[kK]/", "/", dds.replace("\\", "/").rsplit(".", 1)[0])
    return "https://cdn.poe2db.tw/image/" + urllib.parse.quote(path) + ".webp"


def fill_from_game_data(gems, uniques, bases):
    """Fill what poe.ninja lacks (skill gems, base types, unlisted uniques) from RePoE's PoE2 game data export.

    Art paths come from the game files; poe2db.tw's CDN serves them. poe.ninja's GGG URLs stay first.
    """
    repoe = "https://repoe-fork.github.io/poe2/"
    for g in get(repoe + "skill_gems.min.json").values():
        b = g.get("base_item") or {}
        if b.get("release_state") == "released" and (g.get("icon_dds_file") or "").startswith("Art/"):  # placeholders carry a bare "4k/"
            put(gems, b.get("display_name"), art_url(g["icon_dds_file"]), True)
    for b in get(repoe + "base_items.min.json").values():
        vi = b.get("visual_identity") or {}
        if b.get("release_state") == "released" and b.get("item_class") in EQUIP and vi.get("dds_file"):
            put(bases, b.get("name"), art_url(vi["dds_file"]), True)
    for u in get(repoe + "uniques.min.json").values():
        vi = u.get("visual_identity") or {}
        if not u.get("is_alternate_art") and vi.get("dds_file"):
            put(uniques, u.get("name"), art_url(vi["dds_file"]), True)
    assert len(gems) > 800 and len(bases) > 1000, "RePoE PoE2 export looks incomplete"


def main():
    args = sys.argv[1:]
    if args and args[0] == "--poe2":
        gems, uniques, bases, league = poe2(args[1] if len(args) > 1 else None)
        game = "poe2"
    else:
        league = args[0] if args else "Covens"
        gems, uniques, bases = poe1(league)
        game = "poe1"
    out = {k: {n: v[0] for n, v in sorted(t.items())} for k, t in (("gems", gems), ("uniques", uniques), ("bases", bases))}
    out["league"], out["game"] = league, game
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    print(game, league, "gems", len(gems), "uniques", len(uniques), "bases", len(bases), "->", os.path.normpath(OUT))


if __name__ == "__main__":
    main()
