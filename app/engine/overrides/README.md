# Patch-day overrides

Files here replace Path of Building 2's own files when PoB2 has not shipped the patch yet.
The PoB2 install is never written or patched.

- Put a file at its PoB-relative path, e.g. `Data/Global.lua` or `TreeData/0_6/tree.lua`.
  Everything under this folder (except `VERSION` and this README) is loaded into memory at engine start.
- `VERSION` (one line, e.g. `0.24.0`) is the PoB2 release these files belong to. No `VERSION` file means overrides are off.
- Overrides are active only while `VERSION` is newer than the installed PoB2 version (numeric dotted compare, missing parts = 0).
  Once the installed PoB2 reaches `VERSION`, the install wins and the overrides are ignored.
- A `TreeData/<major>_<minor>/tree.lua` that PoB2's `GameVersions.lua` does not list is registered as the latest tree.
- Only reads go through overrides (`io.open` in read mode, `loadfile`, `dofile`, `LoadModule`/`PLoadModule`);
  `require`d `lua/` modules are not overridden.
- Once PoB2 ships the version, delete the override files and `VERSION`.
- Release builds: `scripts/stage.mjs` copies this folder next to the exe as `overrides/` when it has a `VERSION` file.
  `UMBRA_OVERRIDES=<dir>` points the engine at another folder.
