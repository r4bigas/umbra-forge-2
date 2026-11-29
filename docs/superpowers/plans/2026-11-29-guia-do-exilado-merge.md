# Guia do Exilado merge, phase 1 (in-window tools)

> **For agentic workers:** use superpowers:subagent-driven-development. One task per subagent, in order. Commit after each task.

**Goal:** bring the in-window features of Guia do Exilado (GdE, MIT, Angular + Electron) into Umbra Forge 2, so one app covers build planning and the game-side tools.

**Source:** reference clone at `E:\Path of noob\_ref\guia-do-exilado` (read only; commit e513e67, v0.5.3). Read `docs/ARQUITETURA.md` and `docs/STATUS.md` there first.

**User decisions (2026-11-29):**
- Phase 1 = tabs that need no game overlay: Regex (vendor), Mapas, Economia, Guias, Ferramentas.
- Out of phase 1: Campanha/HUD/Client.txt, price check (Ctrl+D), macros/omnikey/F6, OBS mirror, updater, Twitch badge,
  map History (needs Client.txt). These need a native layer (overlay windows, global hotkeys, key sending) and come later.
- Installer work is paused. `app/src-tauri/src/engine.rs` already has the `<exe>/pob2` fallback for it (keep it).

## Architecture

- **Port, don't embed.** Umbra 2 stays vanilla JS ES modules + `forge/forge.css` tokens; no Angular, no build step.
  Rewrite each GdE component as `forge/js/gde/<module>.js` exporting `render<Module>(el, ctx)`, styles in
  `forge/gde.css` (one file, sections per module, only Umbra tokens: `--bg`, `--surface*`, `--line*`, `--text*`,
  `--brass*`, `--ember`, fonts `--font-display/ui/mono`). Logic files that are plain TS (vendor-regex, regex-library,
  map-regex, map-info, tools.service, guides/*) port almost line for line to JS.
- **Navigation:** a segmented switch at the left of the tab bar: "Build" (current tabs) | "Exilado" (Regex, Mapas,
  Economia, Guias, Ferramentas). Exilado views hide the character sidebar (full width). The current `maps` tab moves to the
  Exilado group. `setView` in `forge/js/main.js` routes the new views; the last group/view is remembered (localStorage).
  Exilado views must work in web mode too (no engine), except where they read the open build.
- **Data:** copy GdE `public/data/*.json` that the ported modules need to `assets/gde/` and `public/icons/game/*` to
  `assets/gde/icons/`. Keep file names. Do not copy `public/art` (campaign art is phase 2).
- **Network:** new `api.http_get({url})` in `app/engine/api.lua` using `__host_http`, allowed hosts only
  `poe.ninja`, `www.pathofexile.com`, `web.poecdn.com`; returns `{status, body}`. JS helper `forge/js/gde/net.js`
  calls it through `engine.call` (Tauri and the `serve` example both route it). No user data in URLs, generic UA (host).
  Respect `UMBRA_OFFLINE` (already in the host).
- **Storage:** `forge/js/gde/store.js`: `load(key, fallback)` / `save(key, value)` over localStorage with try/catch,
  keys prefixed `gde.`. GdE's `ConfigService` defaults go there.
- **Text:** pt-BR UI only (port `src/app/core/i18n/pt-BR.ts` strings the module uses). Game names stay English (Umbra
  convention); drop GdE's game-language switch and `names-pt.json`.
- **Clipboard:** `navigator.clipboard.writeText` (works in Tauri and the browser pane).
- **Credits:** `NOTICE-GDE.md` at repo root with GdE's MIT notice (© 2026 Guia do Exilado contributors) plus the
  third-party notices from GdE's `NOTICE.md` that apply to the copied data (Exile-UI MIT, Exiled Exchange 2 MIT, poe2db,
  GGG art). README line pointing to it.

## Global constraints

- Never write to the PoB/PoB2 installs or Umbra 1 files. Never modify the reference clone.
- UI text pt-BR; code, comments, commits English; commits end with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Verify every task in the browser pane: `cargo run -q --example serve` from `app/src-tauri` (vcvars env, see app
  README) serves http://localhost:8741/forge/. Screenshot each new view; no console errors.
- Existing checks must stay green: `node tools/selfcheck.mjs`; `api_sweep` only if `api.lua` changed
  (`UMBRA_OFFLINE=1 cargo run --example api_sweep`).
- Keep GdE behaviour; drop only what needs the overlay/hotkeys (say what was dropped in the task report).

## Tasks

### Task 1: Foundation
Segmented Build|Exilado switch + routing + sidebar hiding; `forge/js/gde/{net,store}.js`; `api.http_get` with host
allow-list (+ api_sweep check that a disallowed host is refused); `assets/gde/` data and icons; `forge/gde.css`;
`NOTICE-GDE.md`. Move Mapas into the Exilado group. Placeholder views for the four new tabs.

### Task 2: Regex (vendor)
Port `pages/regex` + `core/vendor-regex.ts`, `core/regex-library.ts`, `core/regex.ts`: Criar (3 columns), Biblioteca
(list + details, Personalizar), Meus RegEx (quick access order, filters, export/import JSON). Drop F6 settings.

### Task 3: Mapas (merge)
Port GdE `pages/maps` (Meus critérios with skulls/stars, Busca rápida, Perfis de risco/farm, waystone verdict) with
`core/map-info.service.ts`, `map-regex.ts`, `map-parser.ts`, `map-mods.json`, `atlas-maps.json`. Merge with Umbra's
current `forge/js/maps.js` + `mapregex.js`: keep Umbra's build-aware evaluation (PoB2 `map_eval`/`map_rank`) as one
section when the engine has a build; GdE's regex replaces Umbra's where GdE's is more complete. Paste a waystone
(Ctrl+C text) to get the verdict, instead of the overlay. Drop History (Client.txt).

### Task 4: Economia
Port `pages/economy` (categories, favorites, column sort, sparklines, 7-day chart, details with poe.ninja link,
currency converter, league selector, search across categories) on `api.http_get` to poe.ninja PoE2 API (endpoints as
GdE's `electron/trade.cjs` `ninja()`), 5 min in-memory cache.

### Task 5: Guias
Port `pages/guides` (library, reader with chapters, decision tree, workshop/craft simulator) and `core/guides/*`.

### Task 6: Ferramentas
Port `pages/tools`: Alarmes (in-window only, sound, saved alarms, stopwatch), Notas (diary templates, objectives),
Trocas (ratio calculator + journal), Profit Calculator, Craft if present. Drop "Mostrar no jogo" overlays and Macros.

### Task 7: Review and release
Whole-branch review (`superpowers:requesting-code-review`), fix, rebuild exe, copy to `E:\Path of noob\Umbra Forge 2\`,
update `app/README.md` and memory.
