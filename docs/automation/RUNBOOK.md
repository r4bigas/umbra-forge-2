# Update agent runbook

Instructions for the scheduled Claude Code task that keeps Umbra Forge 2 in step with its upstreams. A run:

1. checks the upstreams for new releases;
2. ports what changed;
3. runs the full test battery;
4. publishes a new version on GitHub.

It runs unattended. When anything here is unclear, risky or fails, it stops before publishing and reports.

Repository: `D:\Path of noob\umbra2` (branch `master`, remote https://github.com/r4bigas/umbra-forge-2).
The upstream list and the versions already ported are in [upstreams.json](upstreams.json).

## 0. Start

- Work in `D:\Path of noob\umbra2`. Use Node for scripts.
- Python 3.13 is at `%LOCALAPPDATA%\Programs\Python\Python313\python.exe`, with zstandard, pillow and
  texture2ddecoder. Use it only for `tools/build_tree_data.py`, and always run it with `-I`.
- Take the lock with `node tools/upstream_check.mjs --lock`. Exit code 3 means another run is active: stop at once and
  report "outra execução em andamento".
- Release the lock at the end of every run, success or not: `node tools/upstream_check.mjs --unlock`.

## 1. Check

Run `node tools/upstream_check.mjs`.

- **Exit 0:** nothing new. Release the lock and end with one line: `Sem novidades (<hora>)`. Do not commit or build.
- **Exit 1:** network or GitHub error. Release the lock and report it. Do not retry in a loop.
- **Exit 2:** go on to step 2.

Statuses:

| status | meaning | what to do |
| --- | --- | --- |
| `new` | the upstream released a version newer than `ported` | port it (step 3) |
| `install-behind` | PoB2 released a version the local PoB2 install does not have yet | You cannot update it: the agent must never write to the PoB2 install, run its updater or download it over the install. Report "Abra o Path of Building (PoE2) para ele se atualizar". This alone is not a reason to publish. |
| `engine-ready` | the local PoB2 install is newer than `ported` | ship the new engine (step 3, PoB2) |
| `news` | the official PoE2 forum (GGG) has patch notes or announcements newer than `ported` (a date) | read them (step 3, GGG) |
| `unreachable` | the GGG forum could not be read (Cloudflare or network) | mention it in the report; not an error, try again next run |

## 2. Prepare the repository

- `git fetch origin`. If `master` is behind, run `git pull --ff-only`.
- If `master` has diverged from the remote, or `git status --porcelain --untracked-files=no` shows changes, stop and
  report. Never stash, reset or overwrite someone else's work.
- Never touch, push or delete the local branch `backup-before-noreply`.

## 3. Port

### PoB2 (`engine-ready`)

The engine runs unmodified from the local install, so there is no code to copy.

1. Read the PoB2 release notes for every version between `ported` and the installed one. Use
   `gh release view v<ver> -R PathOfBuildingCommunity/PathOfBuilding-PoE2`.
2. Check that the engine still works:
   - `cd app/src-tauri; cargo run --example boot`
   - `cargo run --example api_sweep`
   - `cargo run --example refcheck`
3. `refcheck` compares numbers against the 0.23.1 GUI. Mismatches caused by balance changes in the notes are expected.
   List them in the report.
   - Missing values, NaN, zero DPS or engine errors are a failure.
4. Passive tree: compare the newest folder in `%APPDATA%\Path of Building Community (PoE2)\TreeData` (e.g. `0_6`)
   with `version` in `assets/tree/tree.json`.
   - If the install has a newer tree, rebuild the UI tree. It takes about 10 minutes, so run it in the background:
     `"%LOCALAPPDATA%\Programs\Python\Python313\python.exe" -I tools/build_tree_data.py --poe2 <ver>`
     (e.g. `0_6`). It replaces `assets/tree/`.
   - Then check:
     - `assets/tree/tree.json` has the new `version`;
     - the node count is plausible, close to the previous tree's;
     - the planner tree draws on the dev server with no console errors and no "tree mismatch" banner.
   - A new tree is a **minor** version.
   - If the generator fails, restore the tree with `git checkout -- assets/tree` and do not publish. Report the error.
5. If PoB2 renamed or removed something the bridge uses (boot/api_sweep errors), fix `app/src-tauri/src` and the views
   only when the fix is small and clear. Otherwise stop (see "When to stop").
6. After the tests pass, record the version with `node tools/upstream_check.mjs --mark pob2=<installed version>`.

### Guia do Exilado (`new`)

1. Get the new source next to the old one. Never write into the existing reference clones:
   `git -c safe.directory=* clone --depth 1 --branch v<ver> https://github.com/zahduk/guia-do-exilado "D:\Path of noob\_ref\guia-do-exilado-<ver>"`
2. Read the release notes (`gh release view v<ver> -R zahduk/guia-do-exilado`). Diff the new clone against
   `D:\Path of noob\_ref\guia-do-exilado-<ported>`, focusing on `src/app` and the data and `content/` folders.
3. Port each change into `forge/js/gde/`, `forge/*.css` and `assets/gde/`, following how earlier ports were done.
   - Angular/TS becomes vanilla JS modules.
   - Logic goes in `*-core.js` modules so node checks can test it.
   - Pure data and asset updates (campaign steps, regex lists, waystone mods, builds, icons) are always worth porting.
   - Do not port GdE's own channel, Discord, donation or update-check features.
   - Support and suggestion links point to `https://github.com/r4bigas/umbra-forge-2`.
4. Add or extend a `tools/gde_*_check.mjs` test for ported logic, and register new checks in `tools/selfcheck.mjs`.
5. Credit in `NOTICE-GDE.md` when new third-party material arrives.
6. Record the version with `node tools/upstream_check.mjs --mark gde=<ver>`.

### Exile-UI, Exiled Exchange 2, Awakened PoE Trade (`new`, kind `ideas`)

1. Read the release notes (`gh release view <tag> -R <repo>`).
2. Port only fixes that apply to a feature the app already has. Examples:
   - PoE2 item parsing or stat matching (price check);
   - trade API or rate-limit behaviour;
   - area or map data.
3. Usually nothing applies. Then only mark the version (`--mark <id>=<ver>`) and do not publish just for that: commit
   `upstreams.json` with message `chore: upstream <id> <ver> reviewed, nothing to port` and push it.

### Path of Exile 2, official forum (`news`, kind `news`)

The check lists the new threads of "Early Access Patch Notes" and "Early Access Announcements" on
www.pathofexile.com (public pages only, never logged in).

1. Read each new thread (the URLs are in the check output).
2. Patch notes usually reach the app through PoB2 (calculations, passive tree) and Guia do Exilado (campaign, areas,
   regex, maps). Port directly only small data fixes the app owns and the upstreams have not covered yet, such as a
   renamed area or currency, or a changed map mod text that breaks a regex. Anything larger waits for the upstreams.
3. A new league or a major patch: say so at the top of the report, with the date, and what the user should expect
   (e.g. "PoB2 and the Guia do Exilado should update in the next days").
4. Record the date of the newest thread read: `node tools/upstream_check.mjs --mark ggg=<yyyy-mm-dd>`. News alone is
   not a reason to publish: commit `upstreams.json` with `chore: GGG news <date> reviewed` and push it, as for `ideas`.

## 4. Rules the port must keep

- **GGG rules:**
  - one key = one function = at most one game action;
  - hotkeys only while PoE2 is focused;
  - clipboard read once per key press;
  - never read the screen;
  - `Client.txt` read only;
  - never open or touch the game process.
- **Network:** the trade API only on `www.pathofexile.com` and `poe.ninja`.
  - `br.pathofexile.com` is only for item-translation data lists.
  - Generic User-Agent, no user data in URLs.
  - Account session (decided by the user on 2026-12-05, from Guia do Exilado 0.7.0): only after the player signs in on
    the official site in the app's login window (`native/trade_auth.rs`, its own WebView2 profile, no access to the
    app's commands). The POESESSID cookie is saved encrypted with DPAPI and sent only to `www.pathofexile.com` (search,
    fetch, exchange). Never log, show or send it anywhere else; "Sair" deletes it. Without a login every request is
    anonymous.
  - One player click = one search, except "Buscar upgrade" (up to 4 searches and 5 pages per click) and the price
    check's "Estimar por itens parecidos" (up to 3 searches and 5 pages per click), each request waiting for the
    site's limits (at most 15 s), never in the background.
  - `open_url` (app/src-tauri/src/native/price.rs) opens only allowlisted prefixes. Never widen it to a generic domain.
  - App updates (user request, 2026-12-06; `native/update.rs`): one GET of the project's latest release on
    `api.github.com` at most once a day (can be turned off) or when the player asks; the installer is downloaded from
    the project's GitHub release only after the player clicks to install, and runs only when its SHA-256 equals the
    digest GitHub publishes. Nothing about the player is sent.
- **OBS server:** 127.0.0.1 only, secret key, off by default.
- **Read only:** never write to the PoB/PoB2 installs, Umbra Forge 1, the `_ref` clones or the game folder.
- **Text:** every UI text goes through `t()` with both `forge/js/i18n/pt.js` and `en.js`. Code, comments and commit
  messages in English. `CHANGELOG.md` in Portuguese, written for players.
- **Commits:**
  - author `r4bigas <169214322+r4bigas@users.noreply.github.com>` (repository config);
  - never put a personal email anywhere;
  - end every commit message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`;
  - do not commit the untracked `setup/` folder or `.auto/`.
- Write files with the file tools or Node. Shell heredocs break on this machine. Keep CRLF where a file has it.

## 5. Test battery

All of these must pass before publishing:

1. `node tools/selfcheck.mjs` (all gde checks and i18n)
2. `cd app/src-tauri; cargo test --lib` and `cargo check`
3. For a PoB2 update: `cargo run --example boot`, `api_sweep`, `refcheck` (see 3)
4. Browser check of what changed, on the dev server.
   - Start it if it is down: `app/src-tauri/target/debug/examples/serve.exe`, working folder `app/src-tauri`.
   - Page: `http://localhost:8741/forge/`.
   - Open the changed tabs and check that there are no console errors.
5. After the release build (step 6 builds it), `node tools/smoke_exe.mjs <version>`. It opens every tab in the real exe
   and fails on page errors or a wrong version.

If a test fails, fix the cause, at most two attempts. Never weaken or delete a test to make it pass.

## 6. Publish

1. Version:
   - **minor** (0.3.x → 0.4.0) for new GdE features, a new PoB2 minor or a new tree;
   - **patch** otherwise.
   - The current version is in `app/src-tauri/tauri.conf.json`.
2. Add `## <version> (<yyyy-mm-dd>)` at the top of `CHANGELOG.md` (below the intro line). Use short player-facing bullets
   in Portuguese and say which upstream versions it follows (e.g. "Sincronizado com o Guia do Exilado 0.6.7").
3. Commit the port, then the changelog (`docs: changelog for <version>`).
4. Rehearse first: `node app/scripts/release.mjs <version> --dry`.
   - The dry run makes the release commit and a local tag. Delete the tag (`git tag -d v<version>`).
   - Then run `node tools/smoke_exe.mjs <version>`.
5. Publish: `node app/scripts/release.mjs <version>`. It pushes master and the tag, and creates the GitHub release with
   the installer.
6. Verify with `gh release view v<version> --json isDraft,assets`: the installer is `uploaded` and the release is not a
   draft.

Publish at most once per run. If several upstreams changed, ship them together.

## When to stop (no publishing)

Stop without publishing when any of these is true:

- a test still fails after two fix attempts;
- the port needs a product decision (a new tab, a removed feature, a new network host, a new permission or hotkey);
- the change touches the GGG, network or OBS rules above;
- the new passive tree could not be generated;
- the repository is not clean or has diverged.

Then:

1. Keep finished work on a branch `auto/<yyyy-mm-dd>-<upstream>-<version>` and commit it there. Do not push it.
2. Switch back to `master`.
3. Do not `--mark` the version, so the next run sees it again.
4. Report.

## Report

- Write `.auto/last-report.md` (git-ignored) and end the run with the same summary, in Portuguese:
  - what was checked;
  - what changed upstream;
  - what was ported or skipped and why;
  - test results;
  - the published release URL, or why it was not published and what the user must do.
- Keep it short when nothing happened.
