# Guia do Exilado: notices and credits

The "Exilado" tab group of Umbra Forge 2 (`forge/js/gde/`, `forge/gde.css`) ports features of
[Guia do Exilado](https://github.com/zahduk/guia-do-exilado) (Angular + Electron, v0.5.3 to v0.8.4), and `assets/gde/` holds data and icons copied
from its `public/data/` and `public/icons/game/`. The guides of the Guias tab (`forge/js/gde/guides-content.js` and
`assets/gde/guides/`, text, covers and pictures) come from its `content/guides/` (v0.8.4), each shown with the
creator credited there. Its license and the third-party notices that apply to the copied data follow.

## Guia do Exilado

```
MIT License

Copyright (c) 2026 Guia do Exilado contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Exile-UI

Guia do Exilado reimplements ideas and features of [Exile-UI](https://github.com/Lailloken/Exile-UI)
(Act-Tracker and search strings). `areas.json` and `gems.json` are derived from Exile-UI data, and the map
modifier patterns in `map-mods.json` are derived from its `map-info 2.txt`.

```
MIT License

Copyright (c) 2022 Lailloken

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## PoE2DB

The tablet, relic and item base search data (`assets/gde/regex/*.json`) and the Portuguese waystone modifier texts
(`ptPatterns` in `map-mods.json`) come from [PoE2DB](https://poe2db.tw) through Guia do Exilado's import scripts.

The craft simulator data (`assets/gde/craft/*.json`: bases, modifiers, weights, essences, desecrated modifiers, alloys,
socketables) and the item base art in `assets/gde/icons/bases/` and `assets/gde/icons/misc/` come from PoE2DB through
Guia do Exilado's `import-poe2db-craft.mjs`. The currency, essence and omen icons in `assets/gde/icons/ninja/` come from
poe.ninja (the game's own images). Game art is **Path of Exile 2 © Grinding Gear Games**.

## Exiled Exchange 2 and Awakened PoE Trade

`augments.json` (runes, soul cores and idols by equipment type), `anoints.json` (the oils of each anoint) and the
Portuguese client texts of the item translator (`forge/js/gde/item-lang.js`, client_strings) are derived from
[Exiled Exchange 2](https://github.com/kvan7/Exiled-Exchange-2) (kvan7), a fork of
[Awakened PoE Trade](https://github.com/SnosMe/awakened-poe-trade) (SnosMe). Guia do Exilado's price check
follows their model. Both are MIT licensed:

```
MIT License

Copyright (c) 2020 Alexander Drozdov

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## poe2db

`quests.json` (quests and rewards) was generated from the [poe2db](https://poe2db.tw/us/Quest) Quest page, and the
area data and levels used by Exile-UI come from poedb / poe2db. Gem data used by Exile-UI comes from
[Path of Building (PoE2)](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2).

`names-pt.json` (official pt-BR names of classes, bases, uniques, areas, items and monsters, used by the `pt` language
mode in `forge/js/i18n.js`) was extracted by Guia do Exilado from [poe2db](https://poe2db.tw/pt/), which takes them from
the game data. Path of Exile 2 names are © Grinding Gear Games.

`guide.json` was written from scratch by the Guia do Exilado project, as were the Guias tab content
(`forge/js/gde/guides-data.js`, from poe2db pages) and its cover `assets/gde/guides/craft-basico.webp` (made for Guia do
Exilado, not taken from the game).

## Builds prontas

`builds.json` (the curated creator builds and creators of the Builds prontas tab) was generated from Guia do Exilado's
`content/builds` and `content/creators` folders; the build summaries were written by the Guia do Exilado project, and the
builds and guides belong to their creators (linked in each entry). The ascendancy illustrations in `assets/gde/builds/`
are official **Path of Exile 2 © Grinding Gear Games** art (the ascendancies' BaseClassIllustrations, via PoE2DB), as in
Guia do Exilado. The YouTube and Twitch logos are from simple-icons (CC0).

## ExileLens

The PoB2 item comparison (`forge/js/gde/compare-core.js`: the verdict, the 0-100 score, the warnings and the slot
ranking) is ported from [ExileLens](https://github.com/arewoz/ExileLens) through Guia do Exilado 0.7.0
(`main/src/pob/pob-verdict.cjs`), with its BALANCED profile.

```
MIT License

Copyright (c) 2026 ExileLens contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Act art

`assets/gde/art/ato-*.webp` and `endgame.webp` (Campanha tab) were made for Guia do Exilado from text prompts (its `docs/ARTE_PROMPTS.md`),
not taken from the game, and are used under its MIT license.

## Game art

The minimap and item icons in `assets/gde/icons/` (waypoint, portal, checkpoint, quest NPC, area entrance, arena,
gems, ring, rune, flasks...) are **Path of Exile 2 © Grinding Gear Games** art, used as visual reference in a free
fan tool, as in Exile-UI (where Guia do Exilado copied them from).

Path of Exile is a registered trademark of Grinding Gear Games. Umbra Forge 2 and Guia do Exilado are not affiliated
with, endorsed or sponsored by Grinding Gear Games.
