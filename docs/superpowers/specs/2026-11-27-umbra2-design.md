# Umbra Forge 2 (Path of Exile 2) — design

Date: 2026-11-27. Status: draft for approval.

## Intent

Umbra Forge 2 is the Path of Exile 2 counterpart of Umbra Forge: a Tauri + Rust desktop app that runs
Path of Building Community (PoE2)'s own Lua engine headless, with the Umbra `forge/` UI (pt-BR) on top.
The user wants every PoB2 feature plus Umbra's extras. A large PoE2 patch lands in the next few days;
the goal is a complete, working base on current PoB2 now, so that on patch day the work is only a data
update (tree, gems, mods), done together with the user.

## Goals

- Full PoB2 parity through PoB2's own code, in the same way Umbra 1 reaches PoB1 parity: build list,
  tree (incl. weapon-set passives, attribute-choice nodes, ascendancies, jewel radius), skills
  (incl. spirit reservation, support gems), items (incl. runes/soul cores, charms, flasks, weapon sets
  I/II), item editor, config, calcs with breakdowns, party, compare, import/export, trade, OAuth login,
  undo/redo, options. Everything driven by PoB2's controls via the existing generic serializers
  (`editor_state` / `editor_set` / `surface`).
- Umbra extras ported where PoE2 has the concept: real gem/item art, Calcs "Gráficos", map (waystone)
  danger analysis + stash regex, tree fluidity work (cached static layer), portable exe.
- Patch-day readiness: tree/data pipeline that can ingest a new PoB2 TreeData version, or GGG's
  export before PoB2 ships it, without code changes.

## Non-goals

- No shared core with Umbra 1 for now. Common code may be extracted later, once PoE2 stabilises.
- No Atlas tree tab until PoE2's atlas passive data has a confirmed public source; deferred.
- No features PoB2 itself lacks (no own calc engine).

## Anti-goals (failure even if it "works")

- Touching or modifying the PoB2 or PoB1 installs, or breaking Umbra 1 in any way.
- Numbers that differ from PoB2's own output.
- A tree that lags as allocated points grow (the problem already solved in Umbra 1).
- Hardcoding PoE2 data in the UI so patch day needs code edits.

## Constraints

- PoB2 is installed at `%APPDATA%\Path of Building Community (PoE2)`, version 0.23.1, tree versions
  `0_1`..`0_5` (`GameVersions.lua`). It is a fork of PoB1: same `Modules/`/`Classes/` layout (PoB2 lacks
  `CalcBase`, `ConfigModBrowser`, `ConfigVisibility`, `PantheonTools`, `AddImplicitPopup`,
  `DataAbyssJewelLookUpTableHelper`, `DataJewelFileLoader`, `ToastNotification`), same LuaJIT `lua51.dll`,
  same `Launch.lua` shape (`APP_NAME = "Path of Building (PoE2)"`).
- PoB2 user data lives in `Documents\Path of Building (PoE2)\` (`Main.lua` appends that to `GetUserPath()`).
  Umbra 2 reads/writes builds there, so PoB2 and Umbra 2 share builds, like Umbra 1 does with PoB1.
- Tree sprites in PoB2 are `.dds.zst` (zstd-compressed DDS, BC1/BC7, many are texture arrays), not PNG.
  The UI needs them converted to PNG/WebP sheets at build time. Python currently has neither Pillow
  nor `zstandard`; installing them (plus a BC7 decoder if Pillow can't read arrays) is allowed.
- Windows build: vcvars64 + cargo inline, as in Umbra 1 (see `app/README.md`).
- UI language pt-BR. OAuth uses PoB2's GGG client registration (same risk accepted as Umbra 1).
- User data stays private in external requests (generic User-Agent).

## Approaches considered

- **A. Fork into `E:\Path of noob\umbra2\` (chosen by the user).** Copy `app/`, `forge/`, `tools/`,
  needed `assets/`; retarget to PoB2; adapt per PoE2 difference. Fastest, Umbra 1 cannot break, each
  game evolves at its own pace. Cost: fixes must be ported by hand between the two.
- B. One app with a PoE1/PoE2 switch. No duplication, but every PoE2 change risks Umbra 1 and the UI
  fills with game branches; slower to ship. Rejected.
- C. From scratch. Throws away the working engine bridge, renderer and extras. Rejected.

## Design

### Layout

`umbra2/` mirrors the Umbra 1 root: `umbra2/app/` (Tauri, `engine/headless.lua`, `engine/api.lua`,
`src-tauri/`, `scripts/stage.mjs`), `umbra2/forge/` (UI), `umbra2/tools/`, `umbra2/assets/`
(tree, icons). Paths inside the copy stay relative so the folder is self-contained.

### Identity

- `productName` "Umbra Forge 2", identifier `com.umbraforge.poe2`, window title, exe name
  `umbra-forge-2.exe`, own settings/token storage (separate from Umbra 1 and from PoB2).
- `engine.rs` default PoB dir → `%APPDATA%\Path of Building Community (PoE2)`; `POB_DIR` override kept.
- Portable output `E:\Path of noob\Umbra Forge 2\` + desktop shortcut "Umbra Forge 2.lnk".
- Dev ports differ from Umbra 1 (e.g. UI 8740, serve 8741) so both can run together.

### Engine bridge

- `headless.lua`: same SimpleGraphic stubs; adjust for PoB2's `Launch.lua` (e.g. the
  `LoadModule("UpdateApply", ...)` signature) and any new SimpleGraphic calls PoB2 makes.
  Updater stays disabled; `LaunchServer.lua` subscript stays the only one allowed (OAuth).
- `api.lua`: start from Umbra 1's; remove or guard calls into modules PoB2 lacks (pantheon, PoE1
  cluster-jewel data, Mod Browser, `ConfigVisibility`); add PoE2 surfaces: weapon set I/II item and
  passive allocation, spirit, runes/soul cores in sockets, charms, attribute-choice nodes (choose
  Str/Dex/Int), PoE2 ascendancy list, PoE2 import (account characters) and the build sites PoB2
  supports. Rule: anything PoB2 renders as a control goes through the generic serializer, not
  hand-written UI.
- Spike test (`cargo run --example spike`) must load a PoB2 build and print calcs identical to PoB2.

### Tree

- `tools/build_tree_data.py` gains PoE2 mode: read `TreeData/<ver>/tree.lua` (+ `tree.json`), decode
  `.dds.zst` sheets to WebP/PNG, emit the UI bundle the renderer already reads. PoE2 orbit radii and
  skills-per-orbit come from the data, not constants.
- Renderer keeps the cached static layer + dynamic layer design. Remove PoE1-only drawing (masteries,
  cluster subgraphs) behind data checks; add weapon-set allocation colours and attribute-choice display.
- Patch day: run the tool on PoB2's new `TreeData/0_x`, or on GGG's export (`--ggg`) if PoB2 is late,
  served via the same embedded-fallback mechanism as Umbra 1.

### Extras

- Icons: `tools/build_icons.py` against poe.ninja's PoE2 data (endpoint to be confirmed by the builder).
  Missing names keep the empty frame.
- Calcs "Gráficos": `api.charts` adapted to PoE2 output keys (no PoE1-only stats).
- Mapas: waystone mods from PoB2 `Data/ModMap.lua`; same severity model and regex generator. Map-curse
  handling only if PoB2 models it.
- Atlas: deferred (non-goal).

### Done means

- Umbra 2 exe opens, loads/creates/saves a PoB2 build in the shared folder, and every tab works.
- For three reference builds (attack, spell, minion), main DPS, life/ES, EHP and resistances equal
  PoB2 0.23.1's values.
- Tree pans/zooms smoothly with a fully allocated tree (same budget as Umbra 1: a few ms per pan frame).
- Umbra 1 still builds and runs unchanged.
- `umbra2/app/README.md` documents the run/build steps and the patch-day update procedure.

## Decided by the user

- Patch day, if PoB2 is late: Umbra 2 makes its own update. Not only the tree: `headless.lua` serves
  override files (any `Data/`, `TreeData/`, or `Modules/`/`Classes/` file PoB2 loads) from an
  `umbra2/app/engine/overrides/` folder ahead of the install, the same way Umbra 1 served `TreeData/3_30`.
  Sources: PoB2's GitHub dev branch / PRs first, then GGG data (exports, poe.ninja, game data) converted
  with our tools. When PoB2 ships the version, its files win and the overrides are deleted. The install
  is still never modified.
- Reference numbers: the builder (Claude) runs the PoB2 GUI to read them. PoB2 writes its normal
  settings in `Documents\Path of Building (PoE2)`; the install folder stays untouched.

## Calls made by the designer (user may override)

- Build order, all of it before the patch: engine bridge + build list → tree → items → skills →
  calcs/config → import/export → item editor → party/compare/trade/OAuth → charts → Mapas → icons → exe.
- Tree UI ships only the latest PoB2 tree version; builds on older versions get PoB2's own convert
  popup, as in Umbra 1.
- GGG PoE2 tree export: the builder confirms whether one exists. If not, the patch-day fallback source
  is PoB2's GitHub dev branch `src/TreeData/<ver>/`, embedded the same way.

## Left to the builder

- Exact list of api.lua functions to drop/guard/add after reading PoB2's `Build.lua`, `ItemsTab`,
  `SkillsTab`, `TreeTab`, `ImportTab`.
- DDS decoding route (Pillow vs. `texture2ddecoder`) and output format.
- poe.ninja PoE2 endpoint and league name for icons.
- Which reference builds to test with (PoB2 example builds or poe.ninja PoE2 builds).
