# Reference builds

Public PoE2 0.5 builds (passive tree `0_5`), decoded from their pobb.in export codes (base64url + zlib) into XML.
Used by `app/src-tauri/examples/api_sweep.rs`.

| File | Source | Class / ascendancy | Main skill | Level |
|---|---|---|---|---|
| `attack.xml` | https://pobb.in/kid8DI3He1g4 (linked from https://mobalytics.gg/poe-2/profile/farham/builds/0-5-5-ice-shot-league-start, Farham "0.5.5 Ice Shot league start", listed on https://www.poebuilds.cc/poe2/ranger) | Ranger / Pathfinder | Ice Shot (bow attack) | 99 |
| `spell.xml` | https://pobb.in/R9P_eVX7NScf (linked from https://mobalytics.gg/poe-2/builds/grim-totem-oracle-imexile, "[0.5] Grim totem Oracle imexile") | Druid / Oracle | Grim Pillars via Spell Totem (spell) | 97 |
| `minion.xml` | https://pobb.in/AXInuo8fAYKk (listed on https://www.poebuilds.cc/poe2/minion) | Sorceress / Disciple of Varashta | Spiraling Conspiracy + Muster, skeletons and djinns (minion) | 89 |

Fetched 2026-11-27.

## GUI reference numbers

`{attack,spell,minion}.json` hold the numbers the PoB Community (PoE2) 0.23.1 GUI sidebar shows for each build
(opened as saved, no options changed), checked by `app/src-tauri/examples/refcheck.rs`. Never edit them to match
Umbra: a mismatch is a bridge bug.

`old-tree.xml` is `minion.xml` with its Spec `treeVersion` set to `0_3`; PoB2 treats it as an old tree
(`treeOld`, missing nodes dropped) and offers its Convert popup.
