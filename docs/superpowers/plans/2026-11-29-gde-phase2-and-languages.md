# Guia do Exilado merge, phase 2 (game integration) + app languages

> **For agentic workers:** use superpowers:subagent-driven-development. One task per subagent, in order. Commit after each task.

**Goal:** finish merging Guia do Exilado (GdE) into Umbra Forge 2 (the features that touch the game: Client.txt, overlays,
hotkeys, key sending, price check, OBS) and give the whole app three language modes.

**Source:** reference clone `E:\Path of noob\_ref\guia-do-exilado` (read only; e513e67, v0.5.3). Read its
`docs/ARQUITETURA.md`, `docs/STATUS.md`, `docs/SEGURANCA.md`, `docs/POLITICAS_GGG.md`, `docs/ESTUDO_PRICE_CHECK.md`.
Phase 1 plan: `docs/superpowers/plans/2026-11-29-guia-do-exilado-merge.md` (its architecture still applies).

**User decisions (2026-11-29):**
- Go on with phase 2: Campanha/HUD/Client.txt, price check (Ctrl+D), macros/omnikey/F6 quick regex, item and waystone
  popups, map History, OBS mirror.
- Language setting with three modes, for the whole app (build planner + Exilado tabs + overlays):
  - `en`: English UI, English game terms.
  - `pt`: Portuguese UI, Portuguese game terms where an official pt-BR name is known.
  - `pt-en` (**default**): Portuguese UI, game terms in English (item, skill, gem, mod, area, currency names...).
    Most Brazilian players run PoE2 in English, so this is the default.

## Language architecture

- `forge/js/i18n.js`: `getLang()` → `'en' | 'pt' | 'pt-en'`, `setLang()`, `t(key, vars)` (UI string: `en` dictionary when
  mode is `en`, else `pt`), `gameName(en, kind)` (English unless mode is `pt`; then `assets/gde/names-pt.json` from GdE,
  poe2db official pt-BR names, kinds classes/bases/uniques/areas/items/monsters), `term(key)` for rarities/categories
  (GdE `core/game-terms.ts`), `onLangChange(fn)`. Saved in localStorage `umbra-forge:lang`. Dictionaries in
  `forge/js/i18n/{pt,en}.js`; reuse GdE `src/app/core/i18n/{pt-BR,en}.ts` strings for the ported modules.
- Static HTML text uses `data-i18n` / `data-i18n-title` / `data-i18n-aria` attributes, applied at boot and on change.
- Switch lives in a settings place reachable from every tab (header button or the Configurações page of Ferramentas →
  global "Configurações" view; pick one and document it). Changing mode re-renders the current view; no reload needed.
- PoB2 engine text (calc labels, stat lines, PoB popups/controls served through `editor_state`/`surface`) is English and
  stays English in every mode. Umbra's own labels around it follow the mode. Say this once in the settings UI.
- Waystone/item parsers keep assuming the English game client (as GdE); say so in settings for `pt`.
- `<html lang>` follows the mode (`en` / `pt-BR`).

## Native layer architecture (Tauri, Windows)

- Rust module `app/src-tauri/src/native/` (split by concern: `log.rs` Client.txt find + tail, `win.rs` foreground window /
  PoE2 focus check (read only) + `SendInput` keys + clipboard, `overlay.rs` overlay windows, `hotkeys.rs` global
  shortcuts via `tauri-plugin-global-shortcut`, `trade.rs` GGG trade API client, `obs.rs` local server). Tauri commands +
  events (`native:*`). Add crates only when needed (`windows` crate features minimal).
- JS bridge `forge/js/native.js`: `available()`, `on(event, fn)`, `call(cmd, args)`. In Tauri uses
  `window.__TAURI__.core.invoke` / `event.listen`. In the browser dev server (`examples/serve.rs`), the same Rust log
  watcher runs and `serve.rs` exposes a poll endpoint so the Campanha UI can be tested with a fake Client.txt
  (`UMBRA_CLIENT_LOG=<path>` override). Hotkeys/overlays/keys are Tauri-only; the UI says so when unavailable.
- Overlay windows: extra Tauri `WebviewWindow`s loading `forge/overlay.html#<kind>` (hud, item, macros, regex, price,
  price-tip, alarm, note), transparent, no decorations, always on top, skip taskbar, click-through except over
  their own controls (GdE sends hit rects; port that). Positions saved. Shown only while PoE2 is the foreground window.
- Capabilities: add the needed permissions to `app/src-tauri/capabilities/*` for the new windows/plugins only.

## Global constraints

- GGG rules (GdE `docs/POLITICAS_GGG.md`, `SEGURANCA.md`): every key action is triggered by one player key press,
  has one fixed function, and does at most one game action; hotkeys only active while PoE2 is focused; clipboard read
  once per key press; never read the screen/OCR; Client.txt read only. Keep GdE's exact safeguards (scancodes, delayed
  modifier release, safety release) — they were confirmed in-game by GdE's author.
- Trade API: only `www.pathofexile.com` (+ `poe.ninja`), honour `X-Rate-Limit-*` and `Retry-After` per rule like GdE,
  cache, generic User-Agent, no account/session cookie, no user data in URLs.
- OBS server: 127.0.0.1 only, secret key, off by default, serves only Umbra's own overlays/app, never the game.
- Never write to PoB/PoB2 installs, Umbra 1 files, or the reference clone. Never write into the PoE2 game folder.
- UI text via `t()`; code, comments, commits English; commits end with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Do not add untracked `setup/`.
- Checks stay green: `node tools/selfcheck.mjs`, `UMBRA_OFFLINE=1 cargo run --example api_sweep` when api.lua/engine.rs
  change; new Rust logic gets unit tests (`cargo test`) or an example check; browser pane verification of every view in
  all three language modes where text changed.

## Tasks

### Task 1: i18n foundation
`i18n.js` + dictionaries + `names-pt.json` copied to `assets/gde/` (credit in `NOTICE-GDE.md`), language switch UI,
`data-i18n` in `index.html`, `main.js` strings (toasts, dialogs, header, tab names, Build|Exilado switch). Node check
for `t()` fallback and `gameName()`, plus a check that `pt` and `en` dictionaries have the same keys.

### Task 2: i18n of the build planner views
All Umbra-owned strings in `forge/js/views.js`, `renderer.js`, `tree.js`, `charts.js`, `stats.js`, `pob.js`, dialogs.
Game names Umbra shows from its own data (class/ascendancy names, item/gem names from the engine) go through
`gameName` (they arrive English; `pt` mode maps known names). Screens checked in all 3 modes.

### Task 3: i18n of the Exilado tabs
`forge/js/gde/*.js` strings via `t()` using GdE's own `en.ts`/`pt-BR.ts` keys where they exist; game names via
`gameName`/`term` (restores GdE's game-language behaviour, now driven by the 3 modes). Checked in all 3 modes.

### Task 4: Native layer
Rust `native/` modules, bridge `native.js`, Client.txt finder/tail (area, level, death, login events, as GdE
`electron/log-watcher.cjs` + `poe-paths.cjs`), PoE2 focus check, hotkey registration gated by focus, `SendInput` key
helper with GdE's safeguards, clipboard, overlay window manager with click-through hit rects and saved positions,
`serve.rs` poll endpoint + `UMBRA_CLIENT_LOG`. Unit tests for log parsing and path discovery. Settings UI section
"Integração com o jogo" (log path, pick file, status, hotkeys list editable as GdE).

### Task 5: Campanha + HUD
Port `pages/campaign` (Progressão, Recompensas, Desempenho, Ajustes), `GuideEngine`, `TimerService` (AFK/focus
pause, CSV export), `LevelService`, `RewardsService`, `HudSyncService`, data `guide.json`, `areas.json`,
`campaign-bonuses.json`, `quests.json`, art `public/art/ato-*.webp`, and the HUD overlay. New "Campanha" tab in the
Exilado group. Port GdE's GuideEngine simulation as a node check. Hold-ESC-to-open-app behaviour as GdE.

### Task 6: Price check
Port `electron/trade.cjs` (to Rust `trade.rs` or Lua api over `__host_http` with POST — choose and justify), `core/price/*`,
`price/*` windows (price + price-tip), `core/item-parser.ts`, `augments.json`, hotkeys Ctrl+D / Ctrl+Alt+D, settings.
Node checks for the item parser and query building.

### Task 7: Macros, omnikey, quick regex, popups, map History
Port macros (F3 menu, F5 hideout), omnikey (CapsLock: Wiki, PoE2DB, Modificadores, Craft of Exile buttons; waystone →
map popup), F6 quick regex menu (favourites from the Regex tab), item info popup, waystone verdict popup, alarm and
note overlays ("Mostrar no jogo"), map History (Client.txt) in Mapas.

### Task 8: OBS mirror
Port `electron/obs-server.cjs` (overlays mirrored by data, not images; key; 127.0.0.1) and the settings section.
rrweb app-view mirroring only if it fits; otherwise document it as not ported.

### Task 9: Review and release
Whole-range review, fixes, rebuild exe, copy to `E:\Path of noob\Umbra Forge 2\`, README + memory.
