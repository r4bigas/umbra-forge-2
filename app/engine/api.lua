-- JSON bridge between the Umbra Forge UI and PoB's build object.
-- Every method reads or mutates PoB's own state, then lets PoB recalculate (buildFlag + one frame).
local json = require("dkjson")
local main = pob.launch.main

local function build() return main.modes.BUILD end
local function recalc() build().buildFlag = true; pob.frame() end
-- A PoB object. PoB2 0.25 constructs with new("Item"):Item(raw) and refuses arguments to new(); older PoB2 took
-- them as new("Item", raw). Classes without a constructor method keep the old call.
local function make(className, ...)
	if not common.classes[className] then LoadModule("Classes/" .. className) end -- as PoB's getClass does
	local class = common.classes[className]
	if class and class[className] then
		local obj = new(className)
		return obj[className](obj, ...)
	end
	return new(className, ...)
end

-- Weapon sets. PoB2 0.25 keeps the active one as activeItemSet.weaponSet (1-3; the third comes with "Gain an additional
-- Weapon Set") and lets each skill group pick its sets (group.set1..set3); older PoB2 had useSecondWeaponSet and
-- tied a group to a weapon set through the slot its gems were socketed in.
local function newWeaponSets() return common.classes.SkillsTab and common.classes.SkillsTab.GetSocketGroupWeaponSet ~= nil end
local function activeWeaponSet(itemsTab)
	local set = itemsTab.activeItemSet
	return set.weaponSet or (set.useSecondWeaponSet and 2 or 1)
end
local function weaponSetCount(itemsTab)
	return itemsTab.GetWeaponSetCount and itemsTab:GetWeaponSetCount() or 2
end
-- PoB2 0.25 calculates in the selected set if the main group can be used there, else in the main group's first set
-- (SkillsTab:GetSocketGroupWeaponSet, CalcSetup env.weaponSet)
local function calcWeaponSet(b)
	local env = b.calcsTab.mainEnv
	return env and env.weaponSet or activeWeaponSet(b.itemsTab)
end
-- can the skill group run in the weapon set being calculated?
local function slotActive(b, g)
	if newWeaponSets() then return g["set" .. calcWeaponSet(b)] ~= false end
	return g.slotEnabled ~= false -- PoB2 CalcSetup: false while the group's slot belongs to the inactive weapon set
end

-- PoB colour codes (^7, ^xRRGGBB) -> plain text + colour for the UI
local codeColor = { ["0"] = "#000000", ["1"] = "#ff4040", ["2"] = "#40ff40", ["3"] = "#6060ff", ["4"] = "#ffff40",
	["5"] = "#ff40ff", ["6"] = "#40ffff", ["7"] = "#ffffff", ["8"] = "#b4b4b4", ["9"] = "#808080" }
local function colorOf(text)
	local hex = text:match("^%^x(%x%x%x%x%x%x)")
	return hex and "#" .. hex or codeColor[text:match("^%^(%d)") or ""]
end
local function colored(text)
	if type(text) ~= "string" then return { text = text ~= nil and tostring(text) or "" } end
	return { text = StripEscapes(text), color = colorOf(text) }
end
-- Split a PoB string with inline colour codes into runs: {{text,color},...}
local function runs(text, base)
	text = tostring(text)
	local out, color, pos = {}, base or codeColor["7"], 1
	while pos <= #text do
		local s, e, hex = text:find("%^x(%x%x%x%x%x%x)", pos)
		local s2, e2, digit = text:find("%^(%d)", pos)
		if s2 and (not s or s2 < s) then s, e, hex = s2, e2, nil end
		local stop = s and s - 1 or #text
		if stop >= pos then out[#out + 1] = { text:sub(pos, stop), color } end
		if not s then break end
		color = hex and "#" .. hex or codeColor[digit]
		pos = e + 1
	end
	return out
end
local function tooltipLines(tt)
	local lines = {}
	for _, l in ipairs(tt.lines) do
		if l.text then lines[#lines + 1] = { size = l.size, runs = runs(l.text) } else lines[#lines + 1] = { sep = true } end
	end
	return lines
end

local api = {}

-- ------------------------------------------------------------------ build lifecycle
function api.new_build()
	main:SetMode("BUILD", false, "Nova build")
	pob.frame()
	return api.info()
end

function api.load_xml(a)
	main:SetMode("BUILD", false, a.name or "Build", a.xml)
	pob.frame()
	build().buildName = a.name or build().buildName
	pob.frame()
	-- PoB2 takes the Items tab's first undo state while loading, before the tree has made its jewel sockets: undoing
	-- the first item change would restore that state and empty every socketed jewel. Start the history from here.
	build().itemsTab:ResetUndo()
	return api.info()
end

function api.load_code(a)
	local code = a.code:gsub("%s", ""):gsub("-", "+"):gsub("_", "/")
	local xml = Inflate(common.base64.decode(code))
	if not xml or #xml == 0 then error("Código inválido ou incompleto") end
	return api.load_xml({ xml = xml, name = a.name })
end

-- support = true: PoB's "Export support" (Import/Export tab): the code carries this build's auras, curses,
-- warcries and links so a party member can import them in their Party tab.
function api.export(a)
	local party = build().partyTab
	local was = party.enableExportBuffs
	if a and a.support then party.enableExportBuffs = true; recalc() end
	local xml = build():SaveDB("code")
	if a and a.support and not was then party.enableExportBuffs = was; recalc() end
	return { xml = xml, code = (common.base64.encode(Deflate(xml)):gsub("+", "-"):gsub("/", "_")) }
end

-- Builds saved by the desktop PoB2 live here too, so both apps share the same files.
-- The app passes the real Documents folder (UMBRA_DOCUMENTS: it may be redirected, e.g. to OneDrive).
local documentsDir = (os.getenv("UMBRA_DOCUMENTS") or ((os.getenv("USERPROFILE") or "") .. "/Documents")):gsub("\\", "/"):gsub("/$", "")
local pob2BuildsDir = documentsDir .. "/Path of Building (PoE2)/Builds/"
-- PoB's own build path setting (Options > "Build save path"); the default is the desktop PoB's folder.
local function buildsDir()
	local p = (main.buildPath or ""):gsub("\\", "/")
	if p == "" then p = pob2BuildsDir end
	return p:sub(-1) == "/" and p or p .. "/"
end

-- PoB's "Build save path" (also set by PoB's own Options window); the sweep test points it at a temp dir
function api.set_build_path(a)
	local p = tostring(assert(a.path, "caminho vazio")):gsub("\\", "/")
	assert(p:match("%S"), "caminho vazio")
	main.buildPath = p:sub(-1) == "/" and p or p .. "/"
	return { dir = buildsDir() }
end

-- Build list with sub-folders, like PoB's build screen. Names and folders are validated so nothing can
-- reach outside the Builds folder.
local currentFolder = "" -- folder of the last opened/saved build: saves go back there
local function safeName(s, what)
	s = tostring(s or ""):gsub('[\\/:*?"<>|]', "_"):match("^%s*(.-)%s*$")
	assert(s ~= "" and s ~= "." and s ~= "..", (what or "nome") .. " inválido")
	return s
end
local function folderPath(folder)
	local parts = {}
	for p in tostring(folder or ""):gmatch("[^/\\]+") do parts[#parts + 1] = safeName(p, "pasta") end
	return table.concat(parts, "/")
end
local function dirOf(folder) local f = folderPath(folder); return buildsDir() .. (f ~= "" and f .. "/" or "") end
local function exists(path) local f = io.open(path, "rb"); if f then f:close(); return true end end

-- class, ascendancy, level from the <Build> tag at the top of a PoB build file
local function buildHeader(path)
	local f = io.open(path, "rb")
	if not f then return {} end
	local head = f:read(4096) or ""
	f:close()
	local tag = head:match("<Build%s[^>]*>") or ""
	local function attr(k) return tag:match(k .. '="([^"]*)"') end
	return { level = tonumber(attr("level")), class = attr("className"), ascendancy = attr("ascendClassName") }
end

function api.builds_list(a)
	local folder = folderPath(a and a.folder)
	local dir = dirOf(folder)
	local builds, folders = {}, {}
	for _, f in ipairs(__host_list_dir(dir) or {}) do
		if f.dir then
			folders[#folders + 1] = { name = f.name, modified = f.modified }
		elseif f.name:match("%.xml$") then
			local h = buildHeader(dir .. f.name)
			builds[#builds + 1] = { name = f.name:gsub("%.xml$", ""), modified = f.modified, level = h.level,
				class = h.class, ascendancy = h.ascendancy ~= "None" and h.ascendancy or nil }
		end
	end
	table.sort(builds, function(x, y) return x.modified > y.modified end)
	table.sort(folders, function(x, y) return x.name:lower() < y.name:lower() end)
	return { dir = buildsDir(), folder = folder, current = currentFolder, builds = builds, folders = folders }
end

function api.open_build(a)
	local folder = folderPath(a.folder)
	local f = assert(io.open(dirOf(folder) .. safeName(a.name) .. ".xml", "rb"))
	local xml = f:read("*a"); f:close()
	currentFolder = folder
	return api.load_xml({ xml = xml, name = a.name })
end

function api.save_build(a)
	local name = safeName(a.name or build().buildName or "Build")
	local folder = folderPath(a.folder or currentFolder)
	local xml = build():SaveDB(name)
	-- the Builds folder does not exist until the desktop PoB2 (or this app) first saves a build
	__host_mkdir(dirOf(folder))
	local f = assert(io.open(dirOf(folder) .. name .. ".xml", "wb"))
	f:write(xml); f:close()
	build().buildName = name
	currentFolder = folder
	return { name = name, folder = folder }
end

-- rename / copy / move / delete a build file; folders: new / rename / delete (only when empty)
function api.build_file(a)
	local dir = dirOf(a.folder)
	local name = safeName(a.name)
	local src = dir .. name .. ".xml"
	if a.op == "delete" then
		assert(os.remove(src))
	elseif a.op == "rename" or a.op == "copy" or a.op == "move" then
		local dst = (a.op == "move" and dirOf(a.to) or dir) .. (a.op == "move" and name or safeName(a.new)) .. ".xml"
		assert(not exists(dst), "Já existe um build com esse nome ali.")
		if a.op == "copy" then
			local f = assert(io.open(src, "rb")); local data = f:read("*a"); f:close()
			local o = assert(io.open(dst, "wb")); o:write(data); o:close()
		else
			assert(os.rename(src, dst))
		end
	else
		error("operação inválida")
	end
	return api.builds_list({ folder = a.folder })
end

function api.build_folder(a)
	local base = dirOf(a.folder)
	__host_mkdir(base)
	if a.op == "new" then
		local err = __host_mkdir(base .. safeName(a.name, "pasta"))
		assert(not err, err)
	elseif a.op == "rename" then
		assert(os.rename(base .. safeName(a.name, "pasta"), base .. safeName(a.new, "pasta")))
	elseif a.op == "delete" then
		local err = __host_rmdir(base .. safeName(a.name, "pasta"))
		assert(not err, "Só dá para excluir pastas vazias.")
	else
		error("operação inválida")
	end
	return api.builds_list({ folder = a.folder })
end

-- Override layer status: version, whether it is active, and the override paths PoB actually loaded.
function api.override_state() return __override_state() end

-- Write guard probe for the sweep. "r+" never creates a file, so "w" is only tried once "r+" is refused.
function api.guard_state()
	local _, rplus = io.open("umbra_x.tmp", "r+")
	local guarded = tostring(rplus):match("^read%-only") ~= nil
	local wOpen = "skipped"
	if guarded then wOpen = io.open("umbra_x.tmp", "w") end
	local _, rmErr = os.remove("umbra_x.tmp")
	-- TradeQuery's currency cache (../<league>_currency_values.json) is redirected into the user dir
	local cur = io.open("../UmbraProbe_currency_values.json", "w")
	if cur then cur:write("{}") cur:close() end
	local back = io.open(__host_user_dir .. "UmbraProbe_currency_values.json", "r")
	local currency = back ~= nil and back:read("*a") == "{}"
	if back then back:close() end
	os.remove(__host_user_dir .. "UmbraProbe_currency_values.json")
	return { rplus = tostring(rplus), write_refused = guarded and wOpen == nil, remove = tostring(rmErr), currency = currency,
		first_run = io.open("first.run", "r") == nil, user_path = main.userPath, user_dir = __host_user_dir,
		runtime_path = GetRuntimePath(), script_path = GetScriptPath() }
end

function api.info()
	local b = build()
	local spec = b.spec
	local used, ascUsed = spec:CountAllocNodes()
	return {
		name = b.buildName, level = b.characterLevel, treeVersion = spec.treeVersion,
		version = pob.launch.versionNumber, -- PoB release, e.g. "0.23.1"
		classId = spec.curClassId, className = spec.curClassName,
		ascendClassId = spec.curAscendClassId, ascendClassName = spec.curAscendClassName,
		pointsUsed = used, ascPointsUsed = ascUsed,
		mainSocketGroup = b.mainSocketGroup,
		-- tree version check (PoB's "convert" bar): the planner draws the latest tree only
		treeOld = not spec.treeVersion:match("^" .. latestTreeVersion),
		latestTreeVersion = latestTreeVersion,
		treeVersionLabel = treeVersions[spec.treeVersion] and treeVersions[spec.treeVersion].display or spec.treeVersion,
		latestTreeLabel = treeVersions[latestTreeVersion] and treeVersions[latestTreeVersion].display or latestTreeVersion,
	}
end

function api.set_level(a)
	build().characterLevelAutoMode = false -- like typing a level in PoB
	build().characterLevel = a.level
	build().configTab:UpdateLevel()
	recalc()
	return api.info()
end

-- PoB's own sidebar (same rows, labels and formatting as the desktop app)
function api.sidebar()
	local b = build()
	local rows = {}
	for _, row in ipairs(b.controls.statBox.list) do
		if row[1] then rows[#rows + 1] = { label = colored(row[1]), value = row[2] and colored(row[2]) or nil } else rows[#rows + 1] = { gap = true } end
	end
	local warnings = {}
	for _, l in ipairs(b.controls.warnings.lines or {}) do warnings[#warnings + 1] = StripEscapes(l) end
	-- main skill selector, like PoB's "Main skill" dropdown
	local skills = {}
	for i, g in ipairs(b.skillsTab.socketGroupList) do
		if g.displayLabel and g.enabled then skills[#skills + 1] = { index = i, label = StripEscapes(g.displayLabel) } end
	end
	return { rows = rows, warnings = warnings, mainSkills = skills, main = b.mainSocketGroup }
end

-- Numbers for the Calcs charts, grouped by what each chart shows (all from PoB2's mainOutput: CalcDefence/CalcOffence keys)
local function num(v) return (type(v) == "number" and v == v and v ~= math.huge and v ~= -math.huge) and v or 0 end
local dmgTypes = { "Physical", "Fire", "Cold", "Lightning", "Chaos" }

function api.charts()
	local o = build().calcsTab.mainOutput
	local src = o.MainHand or o -- attacks keep per-hand numbers, spells keep them at the top
	local maxHit, res, dmg = {}, {}, {}
	for _, t in ipairs(dmgTypes) do
		maxHit[#maxHit + 1] = { type = t, value = num(o[t .. "MaximumHitTaken"]) }
		if t ~= "Physical" then
			-- PoB keeps no "max" key: the cap is the capped value plus what is still missing to reach it
			res[#res + 1] = { type = t, value = num(o[t .. "Resist"]), max = num(o[t .. "Resist"]) + num(o["Missing" .. t .. "Resist"]), total = num(o[t .. "ResistTotal"]) }
		end
		local avg = num(src[t .. "HitAverage"])
		dmg[#dmg + 1] = { type = t, value = avg > 0 and avg or (num(src[t .. "Min"]) + num(src[t .. "Max"])) / 2 }
	end
	return {
		tiles = { dps = num(o.FullDPS) > 0 and num(o.FullDPS) or num(o.CombinedDPS) > 0 and num(o.CombinedDPS) or num(o.TotalDPS),
			ehp = num(o.TotalEHP), life = num(o.Life), es = num(o.EnergyShield), mana = num(o.Mana), spirit = num(o.Spirit) },
		maxHit = maxHit, res = res, dmg = dmg,
		-- PoE2 mitigation: no spell suppression; deflection is new
		mitigation = {
			{ key = "PhysicalDamageReduction", value = num(o.PhysicalDamageReduction) },
			{ key = "BlockChance", value = num(o.BlockChance) },
			{ key = "SpellBlockChance", value = num(o.SpellBlockChance) },
			{ key = "MeleeEvadeChance", value = num(o.MeleeEvadeChance) },
			{ key = "ProjectileEvadeChance", value = num(o.ProjectileEvadeChance) },
			{ key = "DeflectChance", value = num(o.DeflectChance) },
		},
	}
end

-- ------------------------------------------------------------------ waystone mods (Mapas tab)
-- PoB2's own map affixes (Data/ModMap.lua, data.mapMods.AffixData). PoB2 models no map curses, so none are added.
-- map_eval parses a pasted waystone, runs PoB's quick calculator with the matched affixes added and rates each
-- one, so every number is PoB's.
local tierIndex = { LOW = 1, MED = 2, HIGH = 3 }
local mapModList -- sorted { name, kind, lines, calc, pats }

-- PoB tooltip template -> case-insensitive Lua pattern for the real item line ("minus (%d to %d)%%" = "-12%")
local function mapPattern(tpl)
	local t = tpl:gsub("^%^%d", ""):gsub("minus ", "-"):lower()
	t = t:gsub("%+?%(%%d to %%d%)%%%%", "\1"):gsub("%+?%%d%%%%", "\1"):gsub("%%d", "\2")
	t = t:gsub("[%^%$%(%)%%%.%[%]%*%+%-%?]", function(c) return "%" .. c end)
	return (t:gsub("\1", function() return "[%+%-]?%d+%.?%d*%%" end):gsub("\2", function() return "%d+" end))
end

function api.map_mods()
	if not mapModList then
		mapModList = {}
		-- every affix PoB2 describes; the bare ones ({ }) have no tooltip and no effect
		for name, a in pairs(data.mapMods.AffixData) do
			if a.tooltipLines and #a.tooltipLines > 0 then
				local pats = {}
				for i, l in ipairs(a.tooltipLines) do pats[i] = mapPattern(l) end
				mapModList[#mapModList + 1] = { name = name, kind = name:match("^of ") and "suffix" or "prefix", lines = a.tooltipLines, calc = a.apply ~= nil, pats = pats }
			end
		end
		table.sort(mapModList, function(x, y) return x.name < y.name end)
	end
	local list = {}
	for i, m in ipairs(mapModList) do list[i] = { name = m.name, kind = m.kind, lines = m.lines, calc = m.calc } end
	return list
end

local function mapRun(names, tier)
	local b = build()
	local calcs = b.calcsTab.calcs
	-- the CALCULATOR pass caches skills by id: drop it so each run sees its own map mods
	if GlobalCache and GlobalCache.cachedData then GlobalCache.cachedData["CALCULATOR"] = {} end
	local env = calcs.initEnv(b, "CALCULATOR")
	local val = tierIndex[tier or "HIGH"] or 3
	for _, name in ipairs(names or {}) do
		local a = data.mapMods.AffixData[name]
		if a and a.apply then
			if a.type == "check" then a.apply(val, 1, env.modDB, env.enemyDB)
			elseif a.type == "list" then a.apply(val, 1, a.values, env.modDB, env.enemyDB)
			elseif a.type == "count" then a.apply(val, 100, 1, a.values, env.modDB, env.enemyDB) end
		end
	end
	calcs.perform(env)
	local o = env.player.output
	local src = o.MainHand or o
	local res = { ehp = num(o.TotalEHP), dps = num(o.CombinedDPS) > 0 and num(o.CombinedDPS) or num(o.TotalDPS),
		life = num(o.Life), regen = num(o.LifeRegenRecovery), leech = num(o.LifeLeechGainRate), maxHit = {}, hit = {} }
	for _, t in ipairs(dmgTypes) do
		res.maxHit[t] = num(o[t .. "MaximumHitTaken"])
		res.hit[t] = num(src[t .. "HitAverage"])
	end
	res.minion = env.player.mainSkill and env.player.mainSkill.minion ~= nil or false
	return res
end

-- Severity of one affix (or the whole waystone, name nil): 0 Tranquilo, 1 Atenção, 2 Perigoso, 3 Impossível.
-- PoB's numbers first (loss of Effective Hit Pool / max hit, and of DPS), then rules for what PoB doesn't model.
local function pctText(v) return string.format("%s%d%%", v > 0 and "−" or "+", math.floor(math.abs(v * 100) + 0.5)) end
local function mapSeverity(name, base, r)
	local function loss(a, b) return b > 0 and math.max(0, 1 - a / b) or 0 end
	local hit = 0
	for _, t in ipairs(dmgTypes) do hit = math.max(hit, loss(r.maxHit[t], base.maxHit[t])) end
	local def, dps = math.max(loss(r.ehp, base.ehp), hit), loss(r.dps, base.dps)
	local sev = math.max(def < 0.1 and 0 or def < 0.25 and 1 or def < 0.45 and 2 or 3, dps < 0.15 and 0 or dps < 0.35 and 1 or dps < 0.6 and 2 or 3)
	local why = {}
	if def >= 0.1 then why[#why + 1] = "defesa " .. pctText(def) end
	if dps >= 0.15 then why[#why + 1] = "DPS " .. pctText(dps) end
	local function rule(lvl, text) sev = math.max(sev, lvl); why[#why + 1] = text end
	local hits = 0
	for _, t in ipairs(dmgTypes) do hits = hits + base.hit[t] end
	local function share(types) local s = 0; for _, t in ipairs(types) do s = s + base.hit[t] end; return s / (hits > 0 and hits or 1) end
	local function p(s) return math.floor(s * 100 + 0.5) .. "%" end
	-- reflect is still in PoB2's ModMap (copied from PoE1), so the rule stays for when it matches
	if name == "Punishing" and not base.minion then local s = share({ "Physical" }); if s > 0 then rule(s >= 0.5 and 3 or s >= 0.15 and 2 or 1, "reflete dano físico (" .. p(s) .. " do seu hit)") end end
	if name == "Mirrored" and not base.minion then local s = share({ "Fire", "Cold", "Lightning" }); if s > 0 then rule(s >= 0.5 and 3 or s >= 0.15 and 2 or 1, "reflete dano elemental (" .. p(s) .. " do seu hit)") end end
	local rec = base.regen + base.leech
	rec = rec > 0 and rec or 1
	if name == "of Stasis" and base.regen > 0 then local s = base.regen / rec; rule(s >= 0.6 and 3 or s >= 0.3 and 2 or 1, "sem regeneração (" .. p(s) .. " da sua recuperação)") end
	if name == "of Congealment" and base.leech > 0 then local s = base.leech / rec; rule(s >= 0.6 and 2 or 1, "sem leech (" .. p(s) .. " da sua recuperação)") end
	if name == "of Smothering" then rule(1, "menos recuperação de vida e ES") end
	if name == "of Drought" or name == "of Venom" or name == "of Blinding" or name == "of Transience" or name == "of Fatigue" then rule(1, "incomoda; o PoB não mede o efeito") end
	return { sev = sev, why = why }
end

-- PoE2 waystone copy-paste: "Waystone Tier: 15", "Revives Available", then the modifier lines.
local notModLine = { "item class", "rarity", "map tier", "waystone tier", "revives available", "item quantity", "item rarity",
	"monster pack size", "magic monsters", "rare monsters", "waystone drop chance", "quality", "item level", "corrupted",
	"unidentified", "travel to", "can be used", "area level", "%-%-%-" }
local function parseWaystone(text)
	api.map_mods()
	local n = tonumber(text:match("[Ww]aystone [Tt]ier:%s*(%d+)") or text:match("[Mm]ap [Tt]ier:%s*(%d+)") or text:match("%([Tt]ier (%d+)%)") or 0)
	local tier = n >= 11 and "HIGH" or n >= 6 and "MED" or n > 0 and "LOW" or nil
	local lines = {}
	for raw in (text .. "\n"):gmatch("([^\n]*)\n") do
		local line = raw:gsub("\r", ""):gsub("%s*%((%a+)%)%s*$", ""):match("^%s*(.-)%s*$")
		local low = line:lower()
		local skip = line == "" or (low:match("^[^:]+:%s") and not low:find("%", 1, true))
		for _, p in ipairs(notModLine) do if low:find("^" .. p) then skip = true end end
		if not skip then lines[#lines + 1] = { text = line, low = low } end
	end
	-- each line counts for one affix only. Affixes whose every line is present claim their lines first, most lines
	-- first, so "more Monster Life" + "cannot be Stunned" is Unwavering, not Fecund as well.
	local found, seen = {}, {}
	local byLines = {}
	for i, m in ipairs(mapModList) do byLines[i] = m end
	table.sort(byLines, function(x, y) if #x.pats ~= #y.pats then return #x.pats > #y.pats end return x.name < y.name end)
	for _, m in ipairs(byLines) do
		if #m.pats > 1 then
			local claim, taken = {}, {}
			for _, pat in ipairs(m.pats) do
				for i, l in ipairs(lines) do
					if not l.used and not taken[i] and l.low:find(pat) then taken[i] = true; claim[#claim + 1] = i; break end
				end
			end
			if #claim == #m.pats then
				local texts = {}
				for _, i in ipairs(claim) do lines[i].used = true; texts[#texts + 1] = lines[i].text end
				seen[m.name] = true
				found[#found + 1] = { name = m.name, line = table.concat(texts, " / "), at = claim[1] }
			end
		end
	end
	local unknown = {}
	for i, l in ipairs(lines) do
		if not l.used then
			local hit
			for _, m in ipairs(mapModList) do
				for _, pat in ipairs(m.pats) do if l.low:find(pat) then hit = m; break end end
				if hit then break end
			end
			if hit then
				if not seen[hit.name] then seen[hit.name] = true; found[#found + 1] = { name = hit.name, line = l.text, at = i } end
			elseif l.low:find("monster") or l.low:find("player") or l.low:find("unique boss") or l.low:find("area") or l.low:find("cursed") or l.low:find("%", 1, true) then
				unknown[#unknown + 1] = l.text
			end
		end
	end
	table.sort(found, function(x, y) return x.at < y.at end) -- text order
	return tier, found, unknown
end

-- ------------------------------------------------------------------ item comparer (Guia do Exilado 0.7.0 "Comparador PoB2")
-- PoB's own item comparison (the tooltip's "Equipping this item in X will give you"): for every slot the item fits,
-- the build's outputs without and with the item (calcFunc { repSlotName, repItem }). The verdict and the 0-100 score are
-- computed in the UI (forge/js/gde/compare-core.js, from ExileLens). Nothing is equipped and the build is not changed;
-- an enemy context (map or boss) is applied only for the calculation and the build's own config comes back after it.
local COMPARE_FIELDS = {
	"CombinedDPS", "FullDPS", "TotalDPS", "TotalDot", "FullDotDPS", "AverageDamage", "Speed", "HitSpeed",
	"CritChance", "CritMultiplier", "Life", "LifeUnreserved", "EnergyShield", "Mana", "ManaUnreserved", "Spirit", "SpiritUnreserved",
	"TotalEHP", "PhysicalMaximumHitTaken", "FireMaximumHitTaken", "ColdMaximumHitTaken", "LightningMaximumHitTaken", "ChaosMaximumHitTaken",
	"FireResist", "ColdResist", "LightningResist", "ChaosResist", "FireResistOverCap", "ColdResistOverCap", "LightningResistOverCap", "ChaosResistOverCap",
	"FireResistTotal", "ColdResistTotal", "LightningResistTotal", "ChaosResistTotal",
	"MissingFireResist", "MissingColdResist", "MissingLightningResist", "MissingChaosResist",
	"Armour", "Evasion", "BlockChance", "ManaCost", "ManaPerSecondCost", "ManaRegenRecovery", "LifeCost", "LifePerSecondCost",
	"LifeRegenRecovery", "EnergyShieldRegenRecovery", "MovementSpeedMod", "Str", "Dex", "Int", "ReqStr", "ReqDex", "ReqInt",
	"ManaLeechGainRate", "ESPerSecondCost", "IgniteDPS", "PoisonDPS", "BleedDPS", "TotalDotDPS",
}
local MINION_FIELDS = { "CombinedDPS", "TotalDPS", "FullDPS", "TotalDot", "FullDotDPS", "AverageDamage", "Speed", "HitSpeed", "PoisonDPS", "IgniteDPS", "BleedDPS" }
-- enemy of a typical map / pinnacle boss (GdE bridge.lua CONTEXTS)
local COMPARE_CONTEXTS = {
	map = { enemyIsBoss = "None", enemyLevel = 82, enemyFireResist = 40, enemyColdResist = 40, enemyLightningResist = 40, enemyChaosResist = 20 },
	boss = { enemyIsBoss = "Boss", enemyLevel = 84, enemyFireResist = 50, enemyColdResist = 50, enemyLightningResist = 50, enemyChaosResist = 30 },
}
local function compareMetrics(out)
	local raw = {}
	if type(out) ~= "table" then return raw end
	for _, k in ipairs(COMPARE_FIELDS) do if type(out[k]) == "number" and out[k] == out[k] then raw[k] = out[k] end end
	if type(out.Minion) == "table" then
		for _, k in ipairs(MINION_FIELDS) do if type(out.Minion[k]) == "number" then raw["Minion." .. k] = out.Minion[k] end end
	end
	-- effective cap = clamped resist + missing to cap (overcap does not raise it)
	for _, el in ipairs({ "Fire", "Cold", "Lightning", "Chaos" }) do
		if type(raw[el .. "Resist"]) == "number" and type(raw["Missing" .. el .. "Resist"]) == "number" then raw[el .. "ResistMax"] = raw[el .. "Resist"] + raw["Missing" .. el .. "Resist"] end
	end
	if type(build().characterLevel) == "number" then raw.CharacterLevel = build().characterLevel end
	return raw
end
local function compareBuildInfo()
	local b = build()
	local list = b.skillsTab.socketGroupList
	local group = list[b.mainSocketGroup]
	local full = {}
	for _, g in ipairs(list) do
		if g.includeInFullDPS and g.enabled ~= false and slotActive(b, g) then full[#full + 1] = g.displayLabel or g.label or "" end
	end
	local skill = b.calcsTab.mainEnv and b.calcsTab.mainEnv.player and b.calcsTab.mainEnv.player.mainSkill
	local name = skill and skill.activeEffect and skill.activeEffect.grantedEffect and skill.activeEffect.grantedEffect.name or nil
	local out = b.calcsTab.mainOutput or {}
	local minion = type(out.Minion) == "table" and (out.Minion.CombinedDPS or 0) > 0
	return {
		main_skill = group and (group.displayLabel or group.label) or nil,
		main_skill_identity = (name or group) and { skill_name = name or "", damage_owner = minion and "MINION" or "PLAYER",
			show_average = skill and skill.skillFlags and skill.skillFlags.showAverage and true or false } or nil,
		full_dps_skills = full,
	}
end
local function compareItemSummary(item)
	local req = item.requirements or {}
	return { name = item.name, base = item.baseName, rarity = item.rarity, type = item.type, level_req = req.level,
		req_str = req.strMod, req_dex = req.dexMod, req_int = req.intMod }
end

-- { raw = item text (Ctrl+C in the game, English), context = "build"|"map"|"boss" }
-- -> { item, build, context, slots = [{ slot, label, equipped = { name, base } | nil, baseline, candidate }] }
function api.compare_item(a)
	local b = build()
	if not b or not b.itemsTab then error("COMPARE:NO_BUILD", 0) end
	local item = make("Item", (tostring(a.raw or ""):gsub("\r", "")))
	if not item.base then error("COMPARE:ITEM_PARSE_FAILED", 0) end
	item:NormaliseQuality()
	local tab = b.itemsTab
	-- an empty planner (no skill and no item) has nothing to compare against
	local equipped = false
	for _, slot in ipairs(tab.orderedSlots) do if tab.items[slot.selItemId] then equipped = true; break end end
	if not equipped and #(b.skillsTab.socketGroupList or {}) == 0 then error("COMPARE:NO_BUILD", 0) end
	local ct = b.configTab
	local ctx = COMPARE_CONTEXTS[a.context or ""]
	local saved
	if ctx then
		saved = {}
		for k, v in pairs(ctx) do saved[k] = ct.input[k] == nil and json.null or ct.input[k]; ct.input[k] = v end
		ct:BuildModList()
		recalc()
	end
	local ok, res = pcall(function()
		local calcFunc, calcBase = b.calcsTab:GetMiscCalculator()
		local baseline = compareMetrics(calcBase)
		local slots = {}
		for _, slot in ipairs(tab.orderedSlots) do
			local name = slot.slotName
			local shown = true
			if slot.shown then local okShown, v = pcall(slot.shown); shown = not okShown or not not v end
			if tab:IsItemValidForSlot(item, name) and not slot.inactive and shown
				and (not slot.weaponSet or slot.weaponSet == activeWeaponSet(tab))
				and (not slot.nodeId or b.spec.allocNodes[slot.nodeId]) then
				local cur = tab.items[slot.selItemId]
				local okCalc, out = pcall(calcFunc, { repSlotName = name, repItem = item })
				slots[#slots + 1] = { slot = name, label = slot.label or name, equipped = cur and { name = cur.name, base = cur.baseName } or nil,
					baseline = baseline, candidate = okCalc and compareMetrics(out) or nil, error = not okCalc and tostring(out) or nil }
			end
		end
		return { item = compareItemSummary(item), build = compareBuildInfo(), context = ctx and a.context or "build", slots = slots }
	end)
	if saved then
		for k, v in pairs(saved) do ct.input[k] = v ~= json.null and v or nil end
		ct:BuildModList()
		recalc()
	end
	if not ok then error(res, 0) end
	if #res.slots == 0 then error("COMPARE:NO_SLOT", 0) end
	return res
end

-- ---------------------------------------------------------------- trade upgrade search ("Buscar upgrade")
-- GdE 0.7.0 trader_bridge.lua (app/engine/trader.lua) on the open build: { method, params } -> its answer.
-- Methods: get_meta, detect_slot_for_item, list_slot_mods, generate_query, evaluate_results, parse_url.
-- Read only: items are tried through PoB's misc calculator or a temporary baseline that is restored.
local traderModule
function api.trader(a)
	local b = build()
	if not b or not b.itemsTab then error("COMPARE:NO_BUILD", 0) end
	if not traderModule then
		local chunk = assert(loadstring(__trader_src, "@trader.lua"))
		traderModule = chunk()
	end
	local fn = a.method ~= "bind" and a.method ~= "handle_json" and traderModule[a.method or ""]
	if type(fn) ~= "function" then error("TRADER:UNKNOWN_TRADER_METHOD", 0) end
	traderModule.bind(b)
	local ok, res = pcall(fn, a.params or {})
	traderModule.bind(nil)
	if not ok then
		if type(res) == "table" then error("TRADER:" .. tostring(res.code or "TRADER_LUA_ERROR") .. ": " .. tostring(res.message or ""), 0) end
		error("TRADER:TRADER_LUA_ERROR: " .. tostring(res), 0)
	end
	return res
end

-- { text = waystone copy-paste, tier = "HIGH"|"MED"|"LOW" (a tier read from the text wins) }
-- -> { tier, rows = [{ name, line, sev, why }], unknown = [lines], base, all, overall, partial, unknownCount }
-- partial: some modifier lines matched no PoB2 affix, so overall only rates the lines PoB2 knows
function api.map_eval(a)
	local tier, found, unknown = parseWaystone(a.text or "")
	tier = tier or a.tier or "HIGH"
	local names = {}
	for i, f in ipairs(found) do names[i] = f.name end
	local base = mapRun({}, tier)
	local all = #names > 0 and mapRun(names, tier) or base
	local overall = mapSeverity(nil, base, all).sev
	local rows = {}
	for i, f in ipairs(found) do
		local s = mapSeverity(f.name, base, #names == 1 and all or mapRun({ f.name }, tier))
		rows[i] = { name = f.name, line = f.line, sev = s.sev, why = s.why }
		overall = math.max(overall, s.sev)
	end
	return { tier = tier, rows = rows, unknown = unknown, base = base, all = all, overall = overall, partial = #unknown > 0, unknownCount = #unknown }
end

-- every affix alone with its severity, in slices so other engine calls are not held up ({ from, count, tier })
function api.map_rank(a)
	local names = {}
	for i, m in ipairs(api.map_mods()) do names[i] = m.name end
	local from, count = a.from or 1, a.count or 12
	local base = mapRun({}, a.tier)
	local out = { each = {}, total = #names }
	for i = from, math.min(#names, from + count - 1) do out.each[names[i]] = mapSeverity(names[i], base, mapRun({ names[i] }, a.tier)) end
	out.next = from + count <= #names and from + count or nil
	return out
end

-- Player numbers at the top level; a minion build's own numbers (its DPS, life...) under Minion,
-- as PoB's sidebar shows them in its "Minion:" block.
local function numbers(t)
	local res = {}
	for k, v in pairs(t) do
		if type(v) == "number" and v == v and v ~= math.huge and v ~= -math.huge then res[k] = v end
	end
	return res
end
function api.output()
	local calcs = build().calcsTab
	local res = numbers(calcs.mainOutput)
	if calcs.mainEnv.minion then res.Minion = numbers(calcs.mainEnv.minion.output) end
	return res
end

-- ------------------------------------------------------------------ passive tree
local ATTR_INDEX = { Str = 1, Dex = 2, Int = 3 }
local ATTR_KEY = { Strength = "Str", Dexterity = "Dex", Intelligence = "Int" }

function api.tree_state()
	local spec = build().spec
	local alloc, mastery, extra, ws = {}, {}, {}, {}
	for id, node in pairs(spec.allocNodes) do
		alloc[#alloc + 1] = tostring(id)
		if (node.allocMode or 0) ~= 0 then ws[tostring(id)] = node.allocMode end
	end
	for node, effect in pairs(spec.masterySelections) do mastery[tostring(node)] = tostring(effect) end
	for _, id in ipairs(spec.allocSubgraphNodes or {}) do extra[#extra + 1] = tostring(id) end
	local jewels = {}
	for nodeId, itemId in pairs(spec.jewels) do if itemId ~= 0 then jewels[tostring(nodeId)] = itemId end end
	local tattoos, attr = {}, {}
	for id, n in pairs(spec.hashOverrides or {}) do
		if n.isAttribute then attr[tostring(id)] = ATTR_KEY[n.dn]
		else tattoos[tostring(id)] = { name = n.dn or n.name, stats = n.sd } end
	end
	return { alloc = alloc, mastery = mastery, extra = extra, jewels = jewels, tattoos = tattoos, ws = ws, attr = attr,
		classId = spec.curClassId, ascendClassId = spec.curAscendClassId, className = spec.curClassName,
		ascendClassName = spec.curAscendClassName, treeVersion = spec.treeVersion }
end

-- Restores a whole allocation (undo/redo, class or ascendancy change, a web-only edit) the way PoB2 restores its
-- own undo states and saved builds: ImportFromNodeList with the weapon sets and attribute overrides as stored.
-- Interactive allocation goes through alloc_node / dealloc_node (PoB2's AllocNode / DeallocNode).
-- nodes: ids, or { id, ws = 1|2 (weapon set; omitted = both), attr = "Str"|"Dex"|"Int" (attribute nodes) }.
function api.set_tree(a)
	local spec = build().spec
	local hashes, weaponSets, masteries, attrs = {}, {}, {}, {}
	for _, n in ipairs(a.nodes) do
		local id = tonumber(type(n) == "table" and n.id or n)
		hashes[#hashes + 1] = id
		if type(n) == "table" then weaponSets[id] = tonumber(n.ws); attrs[id] = ATTR_INDEX[n.attr] end
	end
	for node, effect in pairs(a.mastery or {}) do masteries[tonumber(node)] = tonumber(effect) end
	-- attribute choices: rebuild them with PoB2's SwitchAttributeNode (tattoo overrides stay); an attribute node
	-- without a choice keeps its current one, else Strength like PoB2's AllocNode
	local prev, overrides = {}, {}
	for id, o in pairs(spec.hashOverrides or {}) do
		if o.isAttribute then prev[id] = ATTR_INDEX[ATTR_KEY[o.dn]] else overrides[id] = o end
	end
	spec.hashOverrides = overrides
	for _, id in ipairs(hashes) do
		local node = spec.tree.nodes[id]
		if node and node.isAttribute then spec:SwitchAttributeNode(id, attrs[id] or prev[id] or spec.attributeIndex or 1) end
	end
	if a.allocMode then spec.allocMode = tonumber(a.allocMode) end
	spec:ImportFromNodeList(nil, a.classId, a.ascendClassId, spec.curSecondaryAscendClassId or 0, hashes, weaponSets, spec.hashOverrides, masteries)
	spec:AddUndoState()
	recalc()
	return api.tree_state()
end

-- PoB2's tree click: AllocNode / DeallocNode in the allocation mode (0 normal, 1/2 weapon set) with the guards
-- PassiveTreeView applies first. Those guards are local functions inside PassiveTreeView:Draw, so their conditions
-- are restated here; IsConnectedToWeaponSetNodes is PoB2's own.
local function treeNode(a)
	local spec = build().spec
	spec.allocMode = tonumber(a.mode) or 0
	return spec, assert(spec.nodes[tonumber(a.id)], "nó inexistente")
end
local function globalNode(node) return node.type == "Keystone" or node.type == "Socket" or node.containJewelSocket end
local function allocBlock(spec, node)
	if node.alloc then return "Nó já alocado" end
	if not node.path then return "Sem caminho até este nó" end
	if globalNode(node) and (spec.allocMode > 0 or build().treeTab.viewer:IsConnectedToWeaponSetNodes(node)) then
		return "Keystones e encaixes de joia só entram pela árvore principal, sem ligação a nós de conjunto de armas"
	end
	if not spec:GetEffectiveAllocationPath(node) then return "Sem caminho até este nó neste modo de alocação" end
end
local function treeChanged(spec)
	spec:AddUndoState()
	recalc()
	return api.tree_state()
end

-- a.id, a.mode, a.attr ("Str"|"Dex"|"Int": PoB2's attribute popup choice for an attribute node)
function api.alloc_node(a)
	local spec, node = treeNode(a)
	local block = allocBlock(spec, node)
	if block then error(block, 0) end
	if node.isAttribute and ATTR_INDEX[a.attr] then
		spec:SwitchAttributeNode(node.id, ATTR_INDEX[a.attr])
		spec.attributeIndex = ATTR_INDEX[a.attr]
	end
	spec:AllocNode(node)
	return treeChanged(spec)
end

function api.dealloc_node(a)
	local spec, node = treeNode(a)
	if not node.alloc then error("Nó não alocado", 0) end
	if globalNode(node) and node.allocMode == 0 and spec.allocMode > 0 then
		error("Keystones e encaixes da árvore principal só saem pela alocação normal", 0)
	end
	if node.isAttribute then spec.hashOverrides[node.id] = nil end
	spec:DeallocNode(node)
	return treeChanged(spec)
end

-- PoB2's right click on an allocated attribute node (hotkey path): switch it in place
function api.set_attribute(a)
	local spec, node = treeNode(a)
	assert(node.isAttribute and node.alloc, "não é um nó de atributo alocado")
	spec:SwitchAttributeNode(node.id, assert(ATTR_INDEX[a.attr], "atributo inválido"))
	spec.attributeIndex = ATTR_INDEX[a.attr]
	spec:BuildAllDependsAndPaths()
	return treeChanged(spec)
end

-- Hover preview: the nodes PoB2 would allocate (GetEffectiveAllocationPath) or remove (depends), or why it refuses
function api.alloc_path(a)
	local spec, node = treeNode(a)
	local ids = {}
	if node.alloc then
		for _, n in ipairs(node.depends or {}) do ids[#ids + 1] = tostring(n.id) end
		local blocked = globalNode(node) and node.allocMode == 0 and spec.allocMode > 0
		return { remove = ids, blocked = blocked and "Keystones e encaixes da árvore principal só saem pela alocação normal" or nil }
	end
	local block = allocBlock(spec, node)
	if block then return { add = ids, blocked = block } end
	for _, n in ipairs(spec:GetEffectiveAllocationPath(node) or {}) do ids[#ids + 1] = tostring(n.id) end
	return { add = ids }
end

function api.node_tooltip(a)
	local b = build()
	local node = b.spec.nodes[tonumber(a.node)]
	if not node then return nil end
	local tt = make("Tooltip")
	-- PoB2's tree view passes the allocated "increased Effect of Small Passive Skills" total it sums while drawing
	local incSmall = 0
	for _, n in pairs(b.spec.allocNodes) do incSmall = incSmall + n.modList:Sum("INC", nil, "SmallPassiveSkillEffect") end
	b.treeTab.viewer:AddNodeTooltip(tt, node, b, incSmall)
	return tooltipLines(tt)
end

-- Anoint recipes (GdE 0.8.0 Unções, MIT: main/src/pob/pob2-data.cjs): the notables of the open build's tree with a
-- three-emotion recipe (English base names), as PoB2's PassiveTree keeps them. Read only.
function api.anoints()
	local tree = build().spec.tree
	local out = {}
	for id, node in pairs(tree.nodes) do
		if type(node.recipe) == 'table' and #node.recipe == 3 then
			local stats = {}
			for _, s in ipairs(node.sd or {}) do stats[#stats + 1] = tostring(s) end
			out[#out + 1] = { id = tonumber(id) or 0, name = node.dn or node.name or '', stats = stats, recipe = { tostring(node.recipe[1]), tostring(node.recipe[2]), tostring(node.recipe[3]) } }
		end
	end
	table.sort(out, function(a, b) return a.name < b.name end)
	return { version = tree.treeVersion or '', list = out }
end

-- What the planner can't know from the static tree data: cluster-jewel subgraphs (nodes PoB generates from the
-- socketed jewel, with their positions and links) and the jewel art PoB draws inside each allocated socket.
local nodeTypes = { Normal = "normal", Notable = "notable", Keystone = "keystone", Socket = "socket", Mastery = "mastery" }
function api.tree_extra()
	local b = build()
	local spec, viewer = b.spec, b.treeTab.viewer
	local sockets = {}
	local function socketInfo(node)
		local e = { alt = node.expansionJewel ~= nil }
		if node.alloc then
			local ok, _, jewel = pcall(b.itemsTab.GetSocketAndJewelForNodeID, b.itemsTab, node.id)
			if ok and jewel then
				-- as PoB2's PassiveTreeView draws it: the unique's own art when the tree has one, else the base's
				-- (PoE2 jewels: Sapphire, Ruby, Emerald, Diamond, Time-Lost ...); PoE1-style bases keep the old socket art
				local tree = spec.tree
				local has = function(n) return n and ((tree.ddsMap and tree.ddsMap[n]) or (tree.assets and tree.assets[n]) or (tree.spriteMap and tree.spriteMap[n])) end
				if jewel.rarity == "UNIQUE" and has(jewel.title) then e.overlay = jewel.title
				elseif has(jewel.baseName) then e.overlay = jewel.baseName
				else e.overlay = viewer:GetJewelSocketOverlay(jewel, node.expansionJewel) end
				e.jewel = jewel.title or jewel.name
			end
		end
		sockets[tostring(node.id)] = e
	end
	for nodeId in pairs(spec.tree.sockets or {}) do
		local node = spec.nodes[nodeId]
		if node and node.name ~= "Charm Socket" then socketInfo(node) end
	end
	local graphs = {}
	for _, sg in pairs(spec.subGraphs) do
		local g = sg.group
		local nodes, links, seen = {}, {}, {}
		for _, node in ipairs(sg.nodes) do
			nodes[#nodes + 1] = {
				id = tostring(node.id), x = node.x, y = node.y, orbit = node.o, type = nodeTypes[node.type] or "normal",
				name = node.dn, stats = node.sd, icon = node.icon, alloc = node.alloc or false,
			}
			if node.type == "Socket" then socketInfo(node) end
			for _, other in ipairs(node.linked or {}) do
				local key = math.min(node.id, other.id) .. ":" .. math.max(node.id, other.id)
				if not seen[key] then
					seen[key] = true
					-- same group and orbit: PoB draws an arc around the group centre
					local arc = other.group == node.group and other.o == node.o and (node.o or 0) > 0
					links[#links + 1] = { tostring(node.id), tostring(other.id), arc or nil }
				end
			end
		end
		graphs[#graphs + 1] = {
			socket = tostring(sg.parentSocket.id), x = g.x, y = g.y,
			size = g.oo[3] and 3 or g.oo[2] and 2 or g.oo[1] and 1 or 0, nodes = nodes, links = links,
		}
	end
	return { sockets = sockets, graphs = graphs }
end

-- ------------------------------------------------------------------ skills
local function gemInfo(gem)
	local ge = gem.gemData and gem.gemData.grantedEffect or gem.grantedEffect
	return {
		id = gem.gemId, name = gem.nameSpec, level = gem.level, quality = gem.quality, enabled = gem.enabled, count = gem.count,
		support = ge and ge.support or false, color = ge and ge.color or 0, errMsg = gem.errMsg,
		reqLevel = gem.reqLevel, fromItem = gem.fromItem, naturalMaxLevel = gem.naturalMaxLevel,
	}
end

function api.skills()
	local b = build()
	-- spirit each group reserves, as PoB2's CalcDefence stores it per active skill
	local spirit = {}
	for _, s in ipairs(b.calcsTab.mainEnv and b.calcsTab.mainEnv.player.activeSkillList or {}) do
		local r = s.socketGroup and s.skillData.SpiritReservedBase
		if r then spirit[s.socketGroup] = (spirit[s.socketGroup] or 0) + r end
	end
	local groups = {}
	for i, g in ipairs(b.skillsTab.socketGroupList) do
		local gems = {}
		for _, gem in ipairs(g.gemList) do gems[#gems + 1] = gemInfo(gem) end
		groups[#groups + 1] = {
			index = i, label = g.label or "", slot = g.slot, enabled = g.enabled, source = g.source,
			includeInFullDPS = g.includeInFullDPS or false, displayLabel = g.displayLabel and StripEscapes(g.displayLabel),
			main = i == b.mainSocketGroup, gems = gems,
			-- false while the group cannot run in the active weapon set (PoB2 0.25: its set flags; before: its slot)
			slotEnabled = slotActive(b, g), spiritReserved = spirit[g],
		}
		if newWeaponSets() then
			local st = b.skillsTab
			local gr = groups[#groups]
			gr.sets = { g.set1 ~= false, g.set2 ~= false, g.set3 ~= false }
			gr.setLocked = st:IsSocketGroupWeaponSetLocked(g) or false
			gr.setForced = g.forcedBoth or false
			gr.setValid = {}
			for set = 1, 3 do gr.setValid[set] = st:IsSocketGroupWeaponSetValid(g, set) ~= false end
		end
	end
	-- PoB2's own "Socketed in" list (weapon set II swaps included); PoB2 0.25 dropped it for the per-group set flags
	local slots = {}
	local groupSlot = b.skillsTab.controls.groupSlot
	for _, s in ipairs(groupSlot and groupSlot.list or {}) do
		if s.slotName then slots[#slots + 1] = s.slotName end
	end
	return { groups = groups, slots = slots, weaponSet = activeWeaponSet(b.itemsTab), calcWeaponSet = calcWeaponSet(b),
		weaponSetCount = weaponSetCount(b.itemsTab) }
end

-- PoB2's gem data, filtered like GemSelectControl (legacy gems only when the Skills tab shows them)
function api.gems()
	local b = build()
	local list = {}
	for id, g in pairs(b.data.gems) do
		local ge = g.grantedEffect
		if ge and (b.skillsTab.showLegacyGems or not ge.legacy) then
			list[#list + 1] = { id = id, name = g.name, variantId = g.variantId, support = ge.support or false, color = ge.color or 0,
				tags = g.tagString, maxLevel = g.naturalMaxLevel, lineage = ge.isLineage or false }
		end
	end
	table.sort(list, function(x, y) return x.name < y.name or (x.name == y.name and x.id < y.id) end)
	return list
end

local function skillsChanged()
	local b = build()
	for _, g in ipairs(b.skillsTab.socketGroupList) do b.skillsTab:ProcessSocketGroup(g) end
	b.skillsTab:AddUndoState()
	recalc()
	return api.skills()
end

function api.group_add(a)
	local list = build().skillsTab.socketGroupList
	list[#list + 1] = { label = a.label or "", enabled = true, slot = a.slot, gemList = {} }
	return skillsChanged()
end

function api.group_set(a)
	local g = assert(build().skillsTab.socketGroupList[a.index], "grupo inexistente")
	for _, k in ipairs({ "label", "enabled", "includeInFullDPS" }) do if a[k] ~= nil then g[k] = a[k] end end
	if a.slot ~= nil then g.slot = a.slot ~= "" and a.slot or nil end
	-- PoB2 0.25 set checkboxes: { sets = { true, false, true } }; at least one set stays on, as SkillsTab's updateWeaponSet
	if type(a.sets) == "table" then
		local tab = build().skillsTab
		assert(not tab:IsSocketGroupWeaponSetLocked(g) and not g.forcedBoth, "conjunto de armas fixo para este grupo")
		local any = false
		for set = 1, 3 do if a.sets[set] ~= false then any = true end end
		assert(any, "o grupo precisa de pelo menos um conjunto de armas")
		for set = 1, 3 do g["set" .. set] = a.sets[set] ~= false end
	end
	return skillsChanged()
end

function api.group_delete(a)
	local b = build()
	table.remove(b.skillsTab.socketGroupList, a.index)
	if b.mainSocketGroup >= a.index then b.mainSocketGroup = math.max(1, b.mainSocketGroup - 1) end
	return skillsChanged()
end

function api.set_main(a)
	build().mainSocketGroup = a.index
	recalc()
	return api.sidebar()
end

-- Add (gem == nil) or edit a gem in a group. `id` is a PoB2 gem id (api.gems), picked like GemSelectControl does;
-- `name` goes through PoB2's FindSkillGem.
function api.gem_set(a)
	local tab = build().skillsTab
	local g = assert(tab.socketGroupList[a.group], "grupo inexistente")
	local gem = a.gem and g.gemList[a.gem]
	if not gem then
		gem = { nameSpec = "", level = 1, quality = tab.defaultGemQuality or 0, enabled = true, enableGlobal1 = true, enableGlobal2 = true,
			count = 1, new = true, corrupted = false, corruptLevel = 0 }
		g.gemList[#g.gemList + 1] = gem
	end
	if a.id then
		assert(build().data.gems[a.id], "gema inexistente")
		gem.gemId, gem.skillId = a.id, nil
		tab:ProcessSocketGroup(g)
		-- new/changed gems take PoB2's default level (SkillsTab gem slot callback)
		gem.level = tab:ProcessGemLevel(gem.gemData)
		gem.naturalMaxLevel = gem.level
	end
	if a.name then gem.nameSpec, gem.gemId, gem.skillId = a.name, nil, nil end
	if a.level then gem.level = a.level end
	if a.quality then gem.quality = a.quality end
	if a.enabled ~= nil then gem.enabled = a.enabled end
	return skillsChanged()
end

function api.gem_delete(a)
	local g = assert(build().skillsTab.socketGroupList[a.group], "grupo inexistente")
	table.remove(g.gemList, a.gem)
	return skillsChanged()
end

local gemTooltipModule
function api.gem_tooltip(a)
	local g = build().skillsTab.socketGroupList[a.group]
	local gem = g and g.gemList[a.gem]
	if not gem or not gem.gemData then return nil end
	local tt = make("Tooltip")
	-- PoB2 moved the gem tooltip into Classes/GemTooltip (GemSelectControl:AddGemTooltip now takes only the gem)
	gemTooltipModule = gemTooltipModule or LoadModule("Classes/GemTooltip")
	gemTooltipModule.AddGemTooltip(tt, build(), gem)
	return tooltipLines(tt)
end

-- ------------------------------------------------------------------ items
local function itemInfo(item)
	return { id = item.id, name = item.name, title = item.title, base = item.baseName, type = item.type,
		rarity = item.rarity, raw = item:BuildRaw(), sockets = item.sockets and #item.sockets or 0,
		runeSockets = item.itemSocketCount or 0, runes = item.runes and #item.runes > 0 and item.runes or nil }
end

function api.items()
	local tab = build().itemsTab
	local slots = {}
	for _, s in ipairs(tab.orderedSlots) do
		local ok, shown = pcall(s.IsShown, s)
		shown = not ok or not not shown -- PoB treats any falsy shown() (nil included) as hidden
		local options = {}
		for _, id in ipairs(s.items or {}) do if id ~= 0 then options[#options + 1] = id end end
		slots[#slots + 1] = { name = s.slotName, label = s.label, itemId = s.selItemId or 0, shown = shown, options = options,
			jewelNode = s.nodeId and tostring(s.nodeId) or nil, allocated = s.nodeId and build().spec.allocNodes[s.nodeId] ~= nil or nil }
	end
	local items = {}
	for _, id in ipairs(tab.itemOrderList) do if tab.items[id] then items[#items + 1] = itemInfo(tab.items[id]) end end
	local ws = activeWeaponSet(tab)
	return { slots = slots, items = items, weaponSet = ws, calcWeaponSet = calcWeaponSet(build()), weaponSetCount = weaponSetCount(tab),
		useSecondWeaponSet = ws == 2 }
end

-- PoB's item databases: uniques (default) and rare templates (PoB2 has no Viscera DB)
local function pickDB(a)
	return a.rares and main.rareDB or main.uniqueDB
end

function api.item_tooltip(a)
	local tab = build().itemsTab
	local item = a.id and tab.items[a.id] or (a.raw and make("Item", a.raw)) or (a.unique and pickDB(a).list[a.unique])
	if not item then return nil end
	local tt = make("Tooltip")
	tab:AddItemTooltip(tt, item, a.slot and tab.slots[a.slot] or nil, a.unique ~= nil)
	return tooltipLines(tt)
end

function api.item_add(a)
	local tab = build().itemsTab
	local item = make("Item", a.raw)
	if not item.base then error("Não reconheci o item. Cole o texto completo (Ctrl+C no jogo ou no trade).") end
	item:NormaliseQuality()
	tab:AddItem(item, a.slot ~= nil)
	if a.slot and tab.slots[a.slot] then tab.slots[a.slot]:SetSelItemId(item.id) end
	tab:PopulateSlots()
	tab:AddUndoState()
	recalc()
	return { id = item.id, items = api.items() }
end

function api.item_equip(a)
	local tab = build().itemsTab
	local slot = assert(tab.slots[a.slot], "slot inexistente")
	slot:SetSelItemId(a.id or 0)
	tab:PopulateSlots()
	tab:AddUndoState()
	recalc()
	return api.items()
end

function api.item_delete(a)
	local tab = build().itemsTab
	local item = assert(tab.items[a.id], "item inexistente")
	tab:DeleteItem(item)
	tab:AddUndoState()
	recalc()
	return api.items()
end

-- As PoB's "I" / "II" / "III" buttons (ItemsTab weaponSwap1-3). { set = 1..3 }, or the older { second = bool }.
-- Before PoB2 0.25, when the main skill came from a weapon of the set being left, the first skill group of the new set
-- became the main one; 0.25 keeps the main group and runs it in the first set it can be used in.
function api.weapon_swap(a)
	local b, tab = build(), build().itemsTab
	local want = tonumber(a.set) or (a.second and 2 or 1)
	if tab.activeItemSet.weaponSet ~= nil or newWeaponSets() then
		assert(want >= 1 and want <= 3, "conjunto de armas inválido")
		if tab.activeItemSet.weaponSet == want then return api.items() end
		tab.activeItemSet.weaponSet = want
		tab:AddUndoState()
		recalc()
		return api.items()
	end
	local second = want == 2
	if (tab.activeItemSet.useSecondWeaponSet or false) == second then return api.items() end
	tab.activeItemSet.useSecondWeaponSet = second
	local left = second and 1 or 2
	local groups = b.skillsTab.socketGroupList
	local main = groups[b.mainSocketGroup]
	local setOf = function(g) return g and g.slot and tab.slots[g.slot] and tab.slots[g.slot].weaponSet end
	if setOf(main) == left then
		for i, g in ipairs(groups) do
			if setOf(g) == want then b.mainSocketGroup = i; break end
		end
	end
	tab:AddUndoState()
	recalc()
	return api.items()
end

local function waitDB(db)
	for _ = 1, 400 do if not db.loading then return end pob.frame() end
end

-- Unique/rare item database search (PoB's own DBs)
function api.item_db(a)
	local db = pickDB(a)
	waitDB(db)
	local q = (a.q or ""):lower()
	local res = {}
	for name, item in pairs(db.list) do
		if (q == "" or name:lower():find(q, 1, true) or (item.baseName or ""):lower():find(q, 1, true))
			and (not a.type or item.type == a.type) then
			res[#res + 1] = { name = name, base = item.baseName, type = item.type, req = item.requirements and item.requirements.level or 0 }
		end
	end
	table.sort(res, function(x, y) return x.name < y.name end)
	local out = {}
	for i = 1, math.min(#res, a.limit or 80) do out[i] = res[i] end
	return { total = #res, items = out }
end

function api.item_db_add(a)
	local db = pickDB(a)
	waitDB(db)
	local item = assert(db.list[a.name], "item não encontrado")
	return api.item_add({ raw = item:BuildRaw(), slot = a.slot })
end

-- ------------------------------------------------------------------ item editor
-- Drives PoB's own display-item controls headless: the craft popup, affix dropdowns and roll sliders, influence,
-- quality, catalyst, sockets, variants, cluster jewel options, and the enchant/anoint/corrupt/implicit/custom-mod
-- popups. Controls are serialised generically (kind, position, value), so every PoB rule stays PoB's.
local function isa(c, cls) return c._className == cls or rawget(c, cls) ~= nil end
local function prop(c, name)
	local ok, v = pcall(c.GetProperty, c, name)
	if ok then return v end
end
local function entryLabel(v)
	if type(v) == "table" then return tostring(v.label or v.name or v.display or "") end
	return tostring(v)
end
local editorSkip = { displayItemTip = true, displayItemTooltipAnchor = true }

local function serializeControl(name, c, ox, oy, force)
	if type(c) ~= "table" or not c.IsShown then return nil end
	local ok, shown = pcall(c.IsShown, c)
	if not force and (not ok or not shown) then return nil end
	local okp, x, y = pcall(c.GetPos, c)
	local oks, w, h = pcall(c.GetSize, c)
	-- PoB's IsEnabled is truthy: an enabled() returning nil (e.g. Trader "Find best" before leagues load) is disabled
	local oke, en = pcall(c.GetProperty, c, "enabled")
	local o = { name = tostring(name), x = okp and x - ox or 0, y = okp and y - oy or 0,
		w = oks and w or 0, h = oks and h or 0, enabled = not oke or not not en }
	local tip = prop(c, "tooltipText")
	if type(tip) == "string" then o.tip = StripEscapes(tip) end
	if isa(c, "ListControl") then
		o.kind, o.sel, o.rows = "list", c.selIndex, {}
		local ncol = type(c.colList) == "table" and #c.colList or 1
		if ncol > 1 then o.cells = {} end
		for i, v in ipairs(c.list or {}) do
			local okr, t = pcall(c.GetRowValue, c, 1, i, v)
			o.rows[i] = runs(okr and t or entryLabel(v))
			if ncol > 1 then -- extra columns (power report, item lists...) like PoB's table rows
				local cells = {}
				for col = 2, ncol do
					local okc, ct = pcall(c.GetRowValue, c, col, i, v)
					cells[#cells + 1] = runs(okc and ct or "")
				end
				o.cells[i] = cells
			end
		end
	elseif isa(c, "DropDownControl") then
		o.kind, o.sel, o.options = "drop", c.selIndex, {}
		for i, v in ipairs(c.list or {}) do
			o.options[i] = runs(entryLabel(v))
			-- right-hand detail column (e.g. character list: class in its colour + level)
			if type(v) == "table" and v.detail then o.details = o.details or {}; o.details[i] = runs(tostring(v.detail)) end
			-- entries labelled by their effect but named otherwise (PoB2 rune/soul core lists: label = mod line, name = rune)
			if type(v) == "table" and not v.detail and type(v.name) == "string" and type(v.label) == "string"
				and not StripEscapes(v.label):find(v.name, 1, true) then
				o.details = o.details or {}; o.details[i] = runs(v.name)
			end
		end
	elseif isa(c, "SliderControl") then
		o.kind, o.val, o.div = "slider", c.val, c.divCount
		if c.tooltipFunc then
			local tt = make("Tooltip")
			if pcall(c.tooltipFunc, tt, c.val) then o.lines = tooltipLines(tt) end
		end
	elseif isa(c, "EditControl") then
		o.kind, o.text, o.placeholder = "edit", c.buf, c.placeholder or c.prompt
	elseif isa(c, "CheckBoxControl") then
		o.kind, o.state, o.label = "check", c.state and true or false, runs(prop(c, "label") or "")
	elseif isa(c, "ButtonControl") then
		o.kind, o.label = "button", runs(prop(c, "label") or "")
	elseif isa(c, "LabelControl") then
		local label = prop(c, "label")
		if not label or StripEscapes(tostring(label)):match("^%s*$") then return nil end
		o.kind, o.label = "label", runs(label)
	else
		return nil
	end
	return o
end

local function serializeControls(controls, filter, ox, oy)
	local out = {}
	for name, c in pairs(controls) do
		if not filter or filter(name) then
			out[#out + 1] = serializeControl(name, c, ox, oy)
			-- lists carry their own buttons/search boxes (e.g. Spectre Library Add/Remove/Search): name them "list/child"
			if type(c) == "table" and type(c.controls) == "table" and c.IsShown then -- lists and other control hosts
				for childName, child in pairs(c.controls) do
					out[#out + 1] = serializeControl(tostring(name) .. "/" .. tostring(childName), child, ox, oy)
				end
			end
		end
	end
	table.sort(out, function(p, q) if p.y ~= q.y then return p.y < q.y end return p.x < q.x end)
	return out
end

local function isEditorControl(k)
	return type(k) == "string" and not editorSkip[k] and not k:match("^displayItemSection")
		and (k:match("^displayItem") or k:match("^crafting") or k == "addDisplayItem" or k == "editDisplayItem" or k == "removeDisplayItem")
end

-- Run fn with measured text widths (headless.lua only measures while a capture table is set); popups wrap
-- labels and place right-anchored labels from text widths, both when built and when positioned.
local function withWidths(fn, ...)
	if __draw then return fn(...) end
	__draw = { items = {}, vx = 0, vy = 0, width = 1920, color = "#ffffffff" }
	local res = { pcall(fn, ...) }
	__draw = nil
	if not res[1] then error(res[2], 0) end
	return unpack(res, 2)
end

-- Standard controls are rendered live by the UI; anything else in a popup (e.g. the Similar Builds list) draws itself,
-- so its Draw is captured (text/rectangles) the same way the Compare tab is.
local liveKinds = { "ButtonControl", "LabelControl", "DropDownControl", "EditControl", "CheckBoxControl", "SliderControl", "ScrollBarControl" }
local function isLive(c)
	if isa(c, "ListControl") then return true end
	for _, k in ipairs(liveKinds) do if isa(c, k) then return true end end
end

local function popupState()
	local popup = main.popups[1]
	if not popup then return nil end
	local prev = __draw
	local d = { items = {}, vx = 0, vy = 0, width = 1920, color = "#ffffffff" }
	__draw = d
	local saved = {}
	for _, k in ipairs(liveKinds) do
		local cls = common.classes[k]
		if cls then saved[k] = cls.Draw; cls.Draw = function() end end
	end
	local ok, res = pcall(function()
		local ox, oy = popup:GetPos()
		local w, h = popup:GetSize()
		local scroll = {}
		for name, c in pairs(popup.controls) do
			if type(c) == "table" and c.Draw and not isLive(c) and c:IsShown() then
				local okd, errd = pcall(c.Draw, c, { x = 0, y = 0, width = main.screenW or 1920, height = main.screenH or 1080 })
				if not okd then ConPrintf("popup control draw failed: %s", tostring(errd)) end
				if type(c.controls) == "table" and c.controls.scrollBarV then scroll[#scroll + 1] = tostring(name) end
			end
		end
		local items = {}
		for _, it in ipairs(d.items) do
			if it.t == "s" then
				items[#items + 1] = { t = "s", x = it.x - ox, y = it.y - oy, m = it.m, h = it.h, f = it.f, r = runs(it.s, it.c:sub(1, 7)) }
			elseif it.c:sub(8, 9) ~= "00" then
				items[#items + 1] = { t = "r", x = it.x - ox, y = it.y - oy, w = it.w, h = it.h, c = it.c }
			end
		end
		return { title = popup.title, w = w, h = h, controls = serializeControls(popup.controls, nil, ox, oy),
			draw = items, scroll = scroll }
	end)
	for k, f in pairs(saved) do common.classes[k].Draw = f end
	__draw = prev
	if not ok then error(res, 0) end
	return res
end

function api.editor_state()
	local tab = build().itemsTab
	local state = { open = tab.displayItem ~= nil }
	if tab.displayItem then
		tab:UpdateDisplayItemTooltip()
		state.tooltip = tooltipLines(tab.displayItemTooltip)
		state.inBuild = tab.items[tab.displayItem.id] ~= nil
		local ox, oy = tab.anchorDisplayItem:GetPos()
		state.controls = serializeControls(tab.controls, isEditorControl, ox, oy)
	end
	state.popup = popupState()
	return state
end

local function calcsSkillSection()
	for _, sec in ipairs(build().calcsTab.sectionList) do
		if sec.id == "SkillSelect" then return sec end
	end
end

-- PoB tabs drawn as a "surface": captured draw calls + positioned controls (Compare, Party).
local surfaceTabs = { compare = "compareTab", party = "partyTab", import = "importTab" }

local function editorControl(a)
	local parent, child = tostring(a.name):match("^(.-)/(.+)$")
	if parent then
		local list = editorControl({ name = parent, popup = a.popup, scope = a.scope })
		return assert(list.controls and (list.controls[child] or list.controls[tonumber(child)]), "controle inexistente")
	end
	if a.popup then
		local popup = assert(main.popups[1], "nenhum popup aberto")
		return assert(popup.controls[a.name] or popup.controls[tonumber(a.name)], "controle inexistente")
	end
	if a.scope == "build" then return assert(build().controls[a.name], "controle inexistente") end
	if a.scope == "calcs" then return assert(calcsSkillSection().controls[a.name], "controle inexistente") end
	if surfaceTabs[a.scope] then return assert(build()[surfaceTabs[a.scope]].controls[a.name], "controle inexistente") end
	return assert(build().itemsTab.controls[a.name], "controle inexistente")
end

-- PoB entry points: open an item from the build, craft from a base, paste/edit text, close.
function api.editor_open(a)
	local tab = build().itemsTab
	local item = assert(tab.items[a.id], "item inexistente")
	local copy = make("Item", item:BuildRaw())
	copy.id = item.id
	tab:SetDisplayItem(copy)
	return api.editor_state()
end
function api.editor_craft() build().itemsTab:CraftItem(); pob.frame(); return api.editor_state() end
function api.editor_text() build().itemsTab:EditDisplayItemText(); pob.frame(); return api.editor_state() end
function api.editor_close()
	while main.popups[1] do main:ClosePopup() end
	build().itemsTab:SetDisplayItem()
	return api.editor_state()
end
function api.editor_popup_close() main:ClosePopup(); return api.editor_state() end

-- One user action on a control: click / index / val / text / state.
local function applyControl(a, c)
	if a.scroll then -- wheel over a self-drawn list (e.g. Similar Builds)
		local sb = c.controls and c.controls.scrollBarV
		if sb then sb:Scroll(a.scroll) end
	elseif a.click then
		c:Click()
	elseif isa(c, "ListControl") then
		c:SelectIndex(a.index)
		if a.activate and c.OnSelClick then c:OnSelClick(a.index, c.list[a.index], true) end
	elseif isa(c, "DropDownControl") then
		c:SetSel(a.index)
	elseif isa(c, "SliderControl") then
		c:SetVal(math.max(0, math.min(1, a.val)))
	elseif isa(c, "EditControl") then
		c:SetText(a.text or "", true)
	elseif isa(c, "CheckBoxControl") then
		c.state = a.state and true or false
		if c.changeFunc then c.changeFunc(c.state) end
	end
end

function api.editor_set(a)
	-- a late click on a popup PoB already closed (double click, slow import): just report the current state
	if a.popup and not main.popups[1] then a = { scope = a.scope } else
	local c = editorControl(a)
	-- popups lay text out while handling input (wrapping, labels), so give them measured widths
	if a.popup then withWidths(applyControl, a, c) else applyControl(a, c) end
	end
	pob.frame() -- lets popup lists rebuild and PoB recalculate if the build changed
	local state
	if surfaceTabs[a.scope] then state = api.surface({ scope = a.scope })
	elseif a.scope then state = api.skill_select({ scope = a.scope })
	else state = api.editor_state() end
	-- PoB's Copy()/OpenURL() (e.g. timeless "Open Trade URL") are handed to the UI
	state.clipboard, state.openUrl, __clipboard, __open_url = __clipboard, __open_url, nil, nil
	return state
end

-- Tree tab's "Find Timeless Jewel" popup (PoB's own search, seeds and trade query)
function api.timeless_open()
	-- PoB2 0.23.1's finder indexes nodesInRadius of every jewel socket, but sockets with noRadius have none and it
	-- errors; hide those from its socket list while it builds the popup (PoB2's own radius drawing skips them too)
	local hidden = {}
	for id, node in pairs(build().spec.nodes) do
		local t = build().spec.tree.nodes[id]
		if node.isJewelSocket and not (t and t.nodesInRadius) then
			hidden[node] = { rawget(node, "isJewelSocket") } -- spec nodes may inherit the field from the tree node
			node.isJewelSocket = false
		end
	end
	local ok, err = pcall(withWidths, build().treeTab.FindTimelessJewel, build().treeTab)
	for node, raw in pairs(hidden) do rawset(node, "isJewelSocket", raw[1]) end
	if not ok then error(err, 0) end
	-- PoB downloads the trade league list; the engine is offline, so offer the permanent leagues
	-- (the trade site can switch league after opening the URL)
	local league = main.popups[1] and main.popups[1].controls.searchTradeLeagueSelect
	if league and #(league.list or {}) == 0 then league:SetList({ "Standard", "Hardcore" }); league.selIndex = 1 end
	return api.skill_select({ scope = "build" })
end

-- Skill selectors: the sidebar's (build scope: main skill) and the Calcs tab's own (calcs scope), as rows of
-- { label, control }. Part, stages, mines, minion and minion skill appear only when PoB shows them for that skill.
local buildSkillRows = {
	{ "Socket Group", "mainSocketGroup" }, { "Active Skill", "mainSkill" }, { "Stat Set", "statSet" }, { "Skill Part", "mainSkillPart" },
	{ "Skill Stages", "mainSkillStageCount" }, { "Active Mines", "mainSkillMineCount" },
	{ "Minion", "mainSkillMinion" }, { "Spectres", "mainSkillMinionLibrary" }, { "Beasts", "mainSkillBeastLibrary" },
	{ "Minion Skill", "mainSkillMinionSkill" }, { "Minion Stat Set", "mainSkillMinionSkillStatSet" },
}
function api.skill_select(a)
	local b = build()
	local rows = {}
	if a.scope == "calcs" then
		local tab, sec = b.calcsTab, calcsSkillSection()
		sec.updateFunc(sec)
		for _, row in ipairs(sec.subSection[1].data) do
			local okf, visible = pcall(tab.CheckFlag, tab, row)
			for _, col in ipairs(row) do
				local c = col.control
				-- the section's own shown() also needs its draw-time layout, so use PoB's row flags plus the explicit hides
				if c and okf and visible and c.shown ~= false then
					rows[#rows + 1] = { label = row.label, control = serializeControl(col.controlName, c, 0, 0, true) }
				end
			end
		end
	else
		b:RefreshSkillSelectControls(b.controls, b.mainSocketGroup, "")
		for _, r in ipairs(buildSkillRows) do
			local o = serializeControl(r[2], b.controls[r[2]], 0, 0)
			if o then rows[#rows + 1] = { label = r[1], control = o } end
		end
	end
	return { scope = a.scope, rows = rows, popup = popupState() }
end

-- Hover tooltip of a control or of one option in a dropdown/list (affix tiers, "Adding this mod will give").
function api.editor_tip(a)
	local c = editorControl(a)
	local tt = make("Tooltip")
	if isa(c, "ListControl") then
		if c.AddValueTooltip and c.list[a.index] then c:AddValueTooltip(tt, a.index, c.list[a.index]) end
	elseif c.tooltipFunc then
		if isa(c, "DropDownControl") then c.tooltipFunc(tt, "HOVER", a.index, c.list[a.index])
		elseif isa(c, "SliderControl") then c.tooltipFunc(tt, c.val)
		else c.tooltipFunc(tt) end
	end
	return tooltipLines(tt)
end

-- ------------------------------------------------------------------ surfaces: Compare and Party tabs
-- Runs the tab's own Draw into a capture (headless.lua __draw) with its controls suppressed, then returns the
-- drawn strings/rectangles plus the controls PoB positioned during that Draw. The UI lays both out at PoB's pixels.
local surfaceSize = { compare = { 1200, 4000 }, party = { 1200, 860 }, import = { 1200, 900 } }
function api.surface(a)
	-- the UI re-polls while busy: run a frame so finished sub-scripts/downloads (OAuth return) reach PoB
	if pob.busy() then pob.frame() end
	local tab = assert(build()[surfaceTabs[a.scope]], "aba inexistente")
	if a.scope == "compare" then tab.treeOverlayMode = true end -- the UI draws one overlaid tree (no side-by-side)
	-- (the OAuth section is live: PoB's login server runs as a host sub-script)
	if a.width then surfaceSize[a.scope] = { a.width, a.height or surfaceSize[a.scope][2] } end
	local w, h = surfaceSize[a.scope][1], surfaceSize[a.scope][2]
	local d = { items = {}, vx = 0, vy = 0, width = w, color = "#ffffffff" }
	local drawControls = tab.DrawControls
	tab.DrawControls = function() end
	__draw = d
	-- checkbox label widths are measured at construction (when widths were stubbed); measure them now
	for _, c in pairs(tab.controls) do
		if type(c) == "table" and isa(c, "CheckBoxControl") and type(c.label) == "string" and type(c.width) == "number" then
			c.labelWidth = DrawStringWidth(c.width - 4, "VAR", c.label) + 5
		end
	end
	local ok, err = pcall(tab.Draw, tab, { x = 0, y = 0, width = w, height = h }, {})
	-- positions are resolved lazily (GetPos), so read them while text widths are still measured
	local okc, controls = pcall(serializeControls, tab.controls, nil, 0, 0)
	__draw = nil
	tab.DrawControls = drawControls
	if not ok then error(err) end
	if not okc then error(controls) end
	local items, bottom = {}, 0
	for _, it in ipairs(d.items) do
		if it.t == "s" then
			items[#items + 1] = { t = "s", x = it.x, y = it.y, m = it.m, h = it.h, f = it.f, r = runs(it.s, it.c:sub(1, 7)) }
			bottom = math.max(bottom, it.y + it.h)
		elseif it.c:sub(8, 9) ~= "00" then
			items[#items + 1] = it
			bottom = math.max(bottom, it.y + it.h)
		end
	end
	for _, c in ipairs(controls) do bottom = math.max(bottom, c.y + c.h) end
	local out = { scope = a.scope, width = w, height = bottom + 8, draw = items, controls = controls, popup = popupState(),
		busy = pob.busy() } -- a PoB sub-script (OAuth login) is running: the UI keeps refreshing
	local entry = a.scope == "compare" and tab.compareViewMode == "TREE" and tab.treeLayout and tab:GetActiveCompare()
	if entry then
		-- the tree itself is drawn by the UI's renderer between PoB's header and footer
		local layout, LAYOUT = tab.treeLayout, nil
		for i = 1, 200 do
			local n, v = debug.getupvalue(tab.Draw, i)
			if not n then break end
			if n == "LAYOUT" then LAYOUT = v end
		end
		local top = (LAYOUT and LAYOUT.controlBarHeight or 0) + layout.headerHeight
		local function specInfo(spec)
			local alloc = {}
			for id in pairs(spec.allocNodes) do alloc[#alloc + 1] = tostring(id) end
			return { alloc = alloc, classId = spec.curClassId, ascendClassId = spec.curAscendClassId, title = spec.title or "Default" }
		end
		out.tree = { x = 0, y = top, w = w, h = layout.footerY - top,
			primary = specInfo(build().spec), compare = specInfo(entry.spec), compareLabel = entry.label }
		out.height = math.max(out.height, layout.footerY + layout.footerHeight)
	end
	return out
end

-- Compare: add a build to compare from a code or from a saved build (PoB's folder import needs a file browser).
function api.compare_import(a)
	local tab = build().compareTab
	local xml, label = nil, a.label
	if a.name then
		local f = assert(io.open(dirOf(a.folder) .. safeName(a.name) .. ".xml", "rb"))
		xml = f:read("*a"); f:close()
		label = label or a.name
	else
		local code = assert(a.code, "cole um código"):gsub("%s", ""):gsub("-", "+"):gsub("_", "/")
		xml = Inflate(common.base64.decode(code))
	end
	if not xml or #xml == 0 or not tab:ImportBuild(xml, label or "Build importada") then error("Não consegui importar essa build.") end
	return api.surface({ scope = "compare" })
end

-- Breakdown of one Calcs cell, exactly as PoB's CalcBreakdownControl draws it (captured text/rectangles):
-- mod sources (tree, items, gems, config) with values, and the step-by-step formulas.
function api.calc_breakdown(a)
	local tab = build().calcsTab
	local sec = assert(tab.sectionList[a.ref[1]], "seção inexistente")
	local colData = assert(sec.subSection[a.ref[2]].data[a.ref[3]][a.ref[4]], "célula inexistente")
	local bd = tab.controls.breakdown
	colData.x, colData.y, colData.width = colData.x or 0, colData.y or 0, colData.width or 0
	local d = { items = {}, vx = 0, vy = 0, width = 3000, color = "#ffffffff" }
	local saved = { colData.x, colData.y, colData.width }
	colData.x, colData.y, colData.width = -5, 0, 0 -- PoB places the box at x + width + 5
	__draw = d
	local ok, err = pcall(function()
		bd:SetBreakdownData(nil)
		bd:SetBreakdownData(colData, true)
		if bd.shown then bd:Draw({ x = 0, y = 0, width = 3000, height = 20000 }) end
	end)
	__draw = nil
	colData.x, colData.y, colData.width = saved[1], saved[2], saved[3]
	bd:SetBreakdownData(nil)
	if not ok then error(err) end
	if not bd.contentHeight or #d.items == 0 then return { empty = true } end
	local items = {}
	for _, it in ipairs(d.items) do
		if it.t == "s" then
			items[#items + 1] = { t = "s", x = it.x, y = it.y, m = it.m, h = it.h, f = it.f, r = runs(it.s, it.c:sub(1, 7)) }
		elseif it.c:sub(8, 9) ~= "00" then
			items[#items + 1] = it
		end
	end
	return { width = bd.contentWidth, height = bd.contentHeight, draw = items }
end

-- ------------------------------------------------------------------ config: custom modifier groups
-- PoB's "Custom Modifiers" blocks (title, enabled, free text). Each line is checked with PoB's own mod parser.
local function customBlocks()
	local ct = build().configTab
	local set = ct.configSets[ct.activeConfigSetId]
	if not set.customModsList or #set.customModsList == 0 then set.customModsList = { { title = "Default", enabled = true, text = "" } } end
	return set.customModsList, ct
end

function api.custom_mods()
	local list = customBlocks()
	local out = {}
	for i, b in ipairs(list) do
		local lines = {}
		for line in ((b.text or "") .. "\n"):gmatch("([^\n]*)\n") do
			local stripped = StripEscapes(line):match("^%s*(.-)%s*$")
			if stripped ~= "" then
				local mods, extra = modLib.parseMod(stripped)
				lines[#lines + 1] = { text = stripped, ok = mods ~= nil and not extra, extra = extra and tostring(extra) or nil }
			end
		end
		out[i] = { title = b.title or "", enabled = b.enabled ~= false, text = b.text or "", lines = lines }
	end
	return { blocks = out }
end

function api.custom_mods_set(a)
	local list, ct = customBlocks()
	local blocks = {}
	for _, b in ipairs(a.blocks or {}) do
		blocks[#blocks + 1] = { title = tostring(b.title or ""), enabled = b.enabled ~= false, text = tostring(b.text or "") }
	end
	if #blocks == 0 then blocks[1] = { title = "Default", enabled = true, text = "" } end
	for i = #list, 1, -1 do list[i] = nil end
	for i, b in ipairs(blocks) do list[i] = b end
	pcall(ct.UpdateCustomModsControls, ct)
	ct:AddUndoState()
	ct:BuildModList()
	recalc()
	return api.custom_mods()
end

-- PoB's "Add Mod" picker for one block (opens a PoB popup handled by the UI's generic popup)
function api.custom_mods_add_popup(a)
	local list, ct = customBlocks()
	withWidths(ct.OpenAddModPopup, ct, assert(list[a.index], "grupo inexistente"))
	return api.skill_select({ scope = "build" })
end

-- ------------------------------------------------------------------ undo / redo (PoB's per-tab history)
-- Items, Skills and Config each keep PoB's own UndoHandler stack (up to 100 steps); every edit made through
-- this API records a state (AddUndoState), so Undo/Redo here is exactly PoB's.
local undoTabs = { items = "itemsTab", skills = "skillsTab", config = "configTab" }
function api.undo_state()
	local out = {}
	for k, name in pairs(undoTabs) do
		local tab = build()[name]
		out[k] = { undo = tab.undo[2] ~= nil, redo = tab.redo[1] ~= nil }
	end
	return out
end

function api.undo(a)
	local tab = build()[assert(undoTabs[a.tab], "aba sem histórico")]
	if a.redo then tab:Redo() else tab:Undo() end
	if a.tab == "config" then tab:UpdateControls(); tab:BuildModList() end
	if a.tab == "items" then tab:PopulateSlots() end
	recalc()
	return api.undo_state()
end

-- ------------------------------------------------------------------ trade (PoB's Trader)
-- "Trade for these items": PoB's Trader popup. Its searches run from main.onFrameFuncs, so the UI
-- calls popup_tick while a popup is open to let PoB advance (and respect GGG's rate limits).
function api.trade_open()
	local tab = build().itemsTab
	tab:UpdateSockets() -- PoB refreshes active jewel sockets while drawing the Items tab, which never happens headless
	withWidths(function() tab.controls.priceDisplayItem:Click() end)
	return api.skill_select({ scope = "build" })
end

function api.popup_tick(a)
	-- PoB advances this work once per frame (60/s); run frames for a slice so it keeps a similar pace
	local deadline = GetTime() + 300
	repeat withWidths(pob.frame) until GetTime() >= deadline
	local state = a.scope == "items" and api.editor_state() or api.skill_select({ scope = a.scope or "build" })
	state.clipboard, state.openUrl, __clipboard, __open_url = __clipboard, __open_url, nil, nil
	return state
end

-- PoB's version conversion popups: "Convert" / "Copy + Convert" for the active tree, or all trees of the build
function api.tree_convert_open(a)
	local tab = build().treeTab
	if a and a.all then withWidths(tab.OpenVersionConvertAllPopup, tab, latestTreeVersion)
	else withWidths(tab.OpenVersionConvertPopup, tab, latestTreeVersion) end
	return api.skill_select({ scope = "build" })
end

-- PoB2's own Import Tree / Export Tree popups (official passive tree link; PoB2 validates the version)
function api.tree_link_open(a)
	local tab = build().treeTab
	withWidths(a and a.export and tab.OpenExportPopup or tab.OpenImportPopup, tab)
	return api.skill_select({ scope = "build" })
end

-- PoB's Options window (number formatting, colours, node power theme, defaults for new gems/items, paths...)
function api.options_open()
	withWidths(main.OpenOptionsPopup, main)
	return api.skill_select({ scope = "build" })
end

-- ------------------------------------------------------------------ jewel radius (tree)
-- PoB's radius table plus every allocated socket holding a radius jewel, with the ring art PoB would pick.
local ringKinds = { { "^Brutal Restraint", "Maraketh" }, { "^Elegant Hubris", "EternalEmpire" }, { "^Glorious Vanity", "Vaal" },
	{ "^Lethal Pride", "Karui" }, { "^Militant Faith", "Templar" }, { "^Heroic Tragedy", "Kalguuran" } }
function api.jewel_radii()
	local b = build()
	local tab = b.itemsTab
	local radii = {}
	for i, r in ipairs(data.jewelRadius) do
		radii[i] = { inner = r.inner, outer = r.outer, col = "#" .. tostring(r.col):sub(3), label = r.label }
	end
	local jewels = {}
	for nodeId in pairs(b.spec.tree.sockets or {}) do
		local node = b.spec.nodes[nodeId]
		if node and node.alloc and node.name ~= "Charm Socket" and (not node.expansionJewel or node.expansionJewel.size == 2) then
			local ok, _, jewel = pcall(tab.GetSocketAndJewelForNodeID, tab, nodeId)
			if ok and jewel and jewel.jewelRadiusIndex and not (jewel.base and jewel.base.subType == "Abyss") then
				local title = jewel.title or jewel.name or ""
				local e = { node = tostring(nodeId), radius = jewel.jewelRadiusIndex, title = title, kind = "Shaded" }
				for _, k in ipairs(ringKinds) do if title:match(k[1]) then e.kind = k[2] end end
				if title:match("Impossible Escape") and jewel.jewelData and jewel.jewelData.impossibleEscapeKeystones then
					e.keystones = {}
					for name in pairs(jewel.jewelData.impossibleEscapeKeystones) do
						local ks = b.spec.tree.keystoneMap[name]
						if ks then e.keystones[#e.keystones + 1] = tostring(ks.id) end
					end
				end
				jewels[#jewels + 1] = e
			end
		end
	end
	return { radii = radii, jewels = jewels }
end

-- ------------------------------------------------------------------ node power (tree heat map)
-- PoB's own PowerBuilder: value of every unallocated node for the chosen stat (or offence/defence).
function api.power_stats()
	local list = {}
	for i, st in ipairs(data.powerStatList) do
		if not st.ignoreForNodes then list[#list + 1] = { index = i, label = st.label } end
	end
	return list
end

local function finite(v) return (type(v) == "number" and v == v and v ~= math.huge and v ~= -math.huge) and v or 0 end

-- Runs in slices (a.start begins a new run; later calls continue it) so other engine calls are not blocked
-- for the 10-60 s a full-tree power build can take; returns { progress } until it is done.
local powerProgress = 0
function api.node_power(a)
	local b = build()
	local ct = b.calcsTab
	local stat = data.powerStatList[a.index or 1]
	if a.start then
		ct.powerStat = stat
		ct.nodePowerMaxDepth = a.maxDepth
		ct.powerBuildFlag = true
		powerProgress = 0
		b.powerBuilderProgressCallback = function(pct) powerProgress = pct end
	end
	local deadline = GetTime() + (a.budget or 250)
	repeat
		ct:BuildPower()
	until not ct.powerBuilder or GetTime() >= deadline
	if ct.powerBuilder then return { progress = powerProgress } end
	stat = ct.powerStat
	local nodes = {}
	for id, node in pairs(b.spec.nodes) do
		local p = node.power
		if p and not node.alloc and (p.singleStat or p.offence or p.defence) then
			nodes[tostring(id)] = { s = finite(p.singleStat), o = finite(p.offence), d = finite(p.defence) }
		end
	end
	local max = ct.powerMax or {}
	local top = {}
	if stat and stat.stat then
		-- PoB's power report: node gain and gain per point of the path to it
		for _, e in ipairs(b.treeTab:BuildPowerReportList(stat)) do
			if not e.allocated and finite(e.power) > 0 then
				top[#top + 1] = { id = tostring(e.id), name = e.name, power = runs(e.powerStr), perPoint = runs(e.pathPowerStr),
					pathDist = e.pathDist, sort = finite(e.pathPower), type = e.type }
			end
		end
		table.sort(top, function(x, y) return x.sort > y.sort end)
	else
		for id, n in pairs(nodes) do
			local node = b.spec.nodes[tonumber(id)]
			if node and not node.ascendancyName and (node.type == "Notable" or node.type == "Keystone" or node.type == "Normal") then
				local score = (max.offence and max.offence > 0 and n.o / max.offence or 0) + (max.defence and max.defence > 0 and n.d / max.defence or 0)
				if score > 0 then top[#top + 1] = { id = id, name = node.dn, sort = score, type = node.type, o = n.o, d = n.d } end
			end
		end
		table.sort(top, function(x, y) return x.sort > y.sort end)
	end
	for i = #top, 41, -1 do top[i] = nil end
	return { done = true, theme = main.nodePowerTheme or "RED/BLUE", combined = not (stat and stat.stat), label = stat and stat.label,
		max = { s = finite(max.singleStat), o = finite(max.offence), d = finite(max.defence) }, nodes = nodes, top = top }
end

-- ------------------------------------------------------------------ support gem optimiser (Otimizar tab)
-- After PoB Redux's skill optimiser (MIT): for each support in the main skill's group, PoB tries every support gem
-- that can support that skill, at the same level and quality, and ranks them by the chosen stat. Swaps that grow an
-- attribute shortfall, overdraw spirit or add a cost warning are left out. Runs in slices like node_power; the
-- group's gems are put back before every slice ends, so the build is never left changed.
local function gemOptConversion(gd)
	local ge = gd and gd.grantedEffect
	if not (ge and type(ge.addSkillTypes) == "table") then return false end
	for _, st in ipairs(ge.addSkillTypes) do
		if st == SkillType.Triggered or st == SkillType.SummonsTotem or st == SkillType.Trapped or st == SkillType.RemoteMined
			or st == SkillType.Mined or st == SkillType.Aura or st == SkillType.HasReservation then return true end
	end
	return false
end

-- another enabled gem in the group is the same gem, its plus version, or shares its family; lineage gems are one per build
local function gemOptConflicts(gd, group, skip, lineage)
	local ge = gd.grantedEffect
	if ge.isLineage and (lineage[gd.id] or 0) > 0 then return true end
	for i, other in ipairs(group.gemList) do
		local ogd = other.gemData
		local oge = ogd and ogd.grantedEffect
		if i ~= skip and other.enabled ~= false and oge then
			if ogd.id == gd.id or oge.id == ge.id then return true end
			if (ge.plusVersionOf and ge.plusVersionOf == oge.id) or (oge.plusVersionOf and oge.plusVersionOf == ge.id) then return true end
			if type(ge.gemFamily) == "table" and type(oge.gemFamily) == "table" then
				for _, f1 in ipairs(ge.gemFamily) do
					for _, f2 in ipairs(oge.gemFamily) do if f1 == f2 then return true end end
				end
			end
		end
	end
	return false
end

local function gemOptDps(o)
	local m = o.Minion and math.max(finite(o.Minion.CombinedDPS), finite(o.Minion.TotalDPS)) or 0
	return math.max(finite(o.CombinedDPS), m)
end
local function gemOptValue(o, metric, useFull)
	if not o then return 0 end
	if metric == "TotalEHP" then return finite(o.TotalEHP) end
	if useFull and finite(o.FullDPS) > 0 then return finite(o.FullDPS) end
	return gemOptDps(o)
end
local function gemOptBudget(out, cur)
	for _, at in ipairs({ "Str", "Dex", "Int" }) do
		if math.max(0, finite(out["Req" .. at]) - finite(out[at])) > math.max(0, finite(cur["Req" .. at]) - finite(cur[at])) then return false end
	end
	local sp = finite(out.SpiritUnreserved)
	if sp < 0 and sp < finite(cur.SpiritUnreserved) then return false end
	if (out.ManaCostWarning and not cur.ManaCostWarning) or (out.LifeCostWarning and not cur.LifeCostWarning) then return false end
	return true
end
local function gemOptSig(group)
	local s = {}
	for _, gem in ipairs(group.gemList) do s[#s + 1] = tostring(gem.gemId) .. "/" .. tostring(gem.level) .. "/" .. tostring(gem.quality) .. "/" .. tostring(gem.enabled) end
	return table.concat(s, ";")
end

local function gemOptJob(run)
	local b, group, metric = run.b, run.group, run.metric
	local active = run.active
	local level = b.characterLevel or 100
	local cands = {}
	for id, gd in pairs(data.gems) do
		local ge = gd.grantedEffect
		if ge and ge.support and not ge.hidden and not ge.legacy then
			local req = ge.levels and ge.levels[1] and ge.levels[1].levelRequirement or 1
			if req <= level then
				local ok, fits = pcall(calcLib.canGrantedEffectSupportActiveSkill, ge, active)
				if ok and fits then cands[#cands + 1] = id end
			end
		end
	end
	table.sort(cands)
	local calcFunc = b.calcsTab:GetMiscCalculator()
	local fast = { nodeAlloc = true, requirementsItems = true, requirementsGems = true, skipEHP = metric ~= "TotalEHP" }
	local full = { nodeAlloc = true, requirementsItems = true, requirementsGems = true, skipEHP = false }
	local function eval(opts)
		local ok, out = pcall(calcFunc, nil, run.useFull, opts)
		return ok and out or nil
	end
	local total, done = #run.slots * (#cands + 5), 0
	local function tick()
		done = done + 1
		run.progress = math.min(99, math.floor(done / math.max(1, total) * 100))
		if GetTime() >= run.deadline then coroutine.yield() end
	end
	local result = {}
	for _, gi in ipairs(run.slots) do
		local cur = group.gemList[gi]
		local curGd = cur.gemData
		local curLineage = curGd.grantedEffect.isLineage
		if curLineage then run.lineage[curGd.id] = (run.lineage[curGd.id] or 1) - 1 end
		local curOut = eval(full) or b.calcsTab.mainOutput or {}
		local curVal = gemOptValue(curOut, metric, run.useFull)
		local okFit, fits = pcall(calcLib.canGrantedEffectSupportActiveSkill, curGd.grantedEffect, active)
		local dead = not (okFit and fits)
		local curConv = gemOptConversion(curGd)
		-- the slot left empty: a suggestion that only matches it does nothing for this skill (the gain is the old gem's penalty gone)
		local off = {}
		for k, v in pairs(cur) do off[k] = v end
		off.enabled = false
		group.gemList[gi] = off
		local emptyOut = eval(fast)
		group.gemList[gi] = cur
		local emptyVal = emptyOut and gemOptValue(emptyOut, metric, run.useFull)
		local ranked = {}
		for _, id in ipairs(cands) do
			local gd = data.gems[id]
			if id ~= curGd.id and (curConv or not gemOptConversion(gd)) and not gemOptConflicts(gd, group, gi, run.lineage) then
				local inst = { level = math.max(1, math.min(gd.naturalMaxLevel or 20, cur.level or 1)), quality = cur.quality or 0, count = 1,
					enabled = true, enableGlobal1 = true, enableGlobal2 = true, gemId = id, nameSpec = gd.name, skillId = gd.grantedEffectId, gemData = gd }
				group.gemList[gi] = inst
				local out = eval(fast)
				group.gemList[gi] = cur
				if out and gemOptBudget(out, curOut) then
					local v = gemOptValue(out, metric, run.useFull)
					local inert = emptyVal and math.abs(v - emptyVal) <= math.max(1e-6, math.abs(emptyVal) * 1e-6)
					if not inert and (v - curVal > 1e-6 or (dead and v >= curVal)) then ranked[#ranked + 1] = { id = id, v = v, inst = inst } end
				end
				tick()
			end
		end
		table.sort(ranked, function(x, y) if x.v ~= y.v then return x.v > y.v end return x.id < y.id end)
		-- the best five again with the full calc (EHP included), for the numbers shown
		local top = {}
		for k = 1, math.min(5, #ranked) do
			local r = ranked[k]
			group.gemList[gi] = r.inst
			local out = eval(full)
			group.gemList[gi] = cur
			if out and gemOptBudget(out, curOut) then
				local v = gemOptValue(out, metric, run.useFull)
				top[#top + 1] = { id = r.id, name = r.inst.gemData.name, level = r.inst.level, quality = r.inst.quality,
					lineage = r.inst.gemData.grantedEffect.isLineage == true,
					pct = curVal > 0 and (v - curVal) / curVal * 100 or (v > 0 and 100 or 0),
					dps = gemOptDps(out) - gemOptDps(curOut), ehp = finite(out.TotalEHP) - finite(curOut.TotalEHP),
					spirit = finite(out.SpiritUnreserved) - finite(curOut.SpiritUnreserved), mana = finite(out.ManaCost) - finite(curOut.ManaCost) }
			end
			tick()
		end
		table.sort(top, function(x, y) return x.pct > y.pct end)
		if curLineage then run.lineage[curGd.id] = (run.lineage[curGd.id] or 0) + 1 end
		result[#result + 1] = { gem = gi, id = curGd.id, name = curGd.name, level = cur.level, quality = cur.quality, dead = dead, top = top,
			-- what the slot is worth: the stat lost if it were left empty
			worth = (emptyVal and curVal > 0) and (curVal - emptyVal) / curVal * 100 or nil }
	end
	table.sort(result, function(x, y)
		local a, c = x.top[1] and x.top[1].pct or -1, y.top[1] and y.top[1].pct or -1
		if a ~= c then return a > c end
		return x.gem < y.gem
	end)
	return result
end

-- a.start begins a run for the main skill (a.metric: "DPS" or "TotalEHP"); later calls continue it.
-- Returns { progress } until { done, group, skill, metric, candidates, slots }.
local gemOptRun
function api.gem_opt(a)
	a = a or {}
	local b = build()
	if a.start then
		local tab = b.skillsTab
		local gIdx = b.mainSocketGroup
		local group = tab.socketGroupList[gIdx]
		if not group or group.enabled == false then error("GEMOPT:NO_GROUP", 0) end
		local active = group.displaySkillList and group.displaySkillList[group.mainActiveSkill or 1]
		if not active then error("GEMOPT:NO_SKILL", 0) end
		local slots = {}
		for gi, gem in ipairs(group.gemList) do
			local ge = gem.gemData and gem.gemData.grantedEffect
			if gem.enabled ~= false and ge and ge.support and not gem.fromItem then slots[#slots + 1] = gi end
		end
		if #slots == 0 then error("GEMOPT:NO_SUPPORTS", 0) end
		local lineage = {}
		for _, g in ipairs(tab.socketGroupList) do
			if g.enabled ~= false then
				for _, gem in ipairs(g.gemList) do
					local ge = gem.enabled ~= false and gem.gemData and gem.gemData.grantedEffect
					if ge and ge.isLineage then lineage[gem.gemData.id] = (lineage[gem.gemData.id] or 0) + 1 end
				end
			end
		end
		local metric = a.metric == "TotalEHP" and "TotalEHP" or "DPS"
		local o = b.calcsTab.mainOutput or {}
		gemOptRun = { b = b, gIdx = gIdx, group = group, active = active, slots = slots, lineage = lineage, metric = metric,
			-- Full DPS when the group counts toward it: a support can change the other skills in the sum too
			useFull = metric == "DPS" and group.includeInFullDPS == true and finite(o.FullDPS) > 0,
			orig = {}, sig = gemOptSig(group), progress = 0 }
		for i, gem in ipairs(group.gemList) do gemOptRun.orig[i] = gem end
		gemOptRun.co = coroutine.create(gemOptJob)
	end
	local run = gemOptRun
	if not run then error("GEMOPT:NOT_STARTED", 0) end
	if build() ~= run.b or b.skillsTab.socketGroupList[run.gIdx] ~= run.group or gemOptSig(run.group) ~= run.sig then
		gemOptRun = nil
		error("GEMOPT:STALE", 0)
	end
	run.deadline = GetTime() + (a.budget or 250)
	-- the calcs view keeps PoB from repeating the Full DPS pass for a stat that does not need it
	local mode = b.viewMode
	b.viewMode = "CALCS"
	local ok, res = coroutine.resume(run.co, run)
	b.viewMode = mode
	for i, gem in ipairs(run.orig) do run.group.gemList[i] = gem end
	if not ok then gemOptRun = nil; error(res, 0) end
	if coroutine.status(run.co) ~= "dead" then return { progress = run.progress } end
	gemOptRun = nil
	local skill = run.active.activeEffect and run.active.activeEffect.grantedEffect
	return { done = true, group = run.gIdx, skill = skill and skill.name or StripEscapes(run.group.displayLabel or ""),
		metric = run.metric, full = run.useFull, slots = res }
end

-- Swap one support for a suggestion, keeping its level (capped at the new gem's max) and quality.
-- a.from guards against a stale list: the slot must still hold that gem.
function api.gem_opt_apply(a)
	local b = build()
	local tab = b.skillsTab
	local g = tab.socketGroupList[a.group]
	local gem = g and g.gemList[a.gem]
	if not gem or (a.from and gem.gemId ~= a.from and (gem.gemData and gem.gemData.id) ~= a.from) then error("GEMOPT:STALE", 0) end
	local gd = assert(b.data.gems[a.id], "gema inexistente")
	local level, quality = gem.level, gem.quality
	gem.gemId, gem.skillId, gem.nameSpec = a.id, nil, gd.name
	tab:ProcessSocketGroup(g)
	gem.level = math.max(1, math.min(gd.naturalMaxLevel or 20, level or 1))
	gem.quality = quality
	return skillsChanged()
end

-- ------------------------------------------------------------------ rare designer (Otimizar tab)
-- After PoB Redux's gear optimiser (MIT, crates/pob-engine/lua/bridge.lua): for each chosen slot, a rare on the slot's
-- base built one affix at a time. Each affix the base can roll at the item level (its best tier, mid roll) is tried,
-- PoB scores the build with it through the slot-replacement override (the item compare tooltip's path), and the one
-- that raises the score most is kept, until the prefixes and suffixes are full or nothing helps. A slot already
-- designed is worn while later slots are scored, so two slots do not chase the same missing resistance. The designs
-- are worn only inside each slice: the player's gear is back before every slice ends, and proposals come back as item
-- text to equip.
local rareFamilyMap
local function rareFamilies(mod, modId)
	if not rareFamilyMap then rareFamilyMap = assert(loadstring(__mod_families_src, "@mod_families.lua"))() end
	local g = mod.group or modId
	return rareFamilyMap[g] or { "group:" .. g }
end
-- the game rolls one mod per family; PoB's group is only the mod type
local function rareBlocked(used, mod, modId)
	for _, f in ipairs(rareFamilies(mod, modId)) do if used[f] then return true end end
	return false
end
local function rareUse(used, mod, modId) for _, f in ipairs(rareFamilies(mod, modId)) do used[f] = true end end

local RARE_SLOTS = { "Weapon 1", "Weapon 2", "Helmet", "Body Armour", "Gloves", "Boots", "Belt", "Amulet", "Ring 1", "Ring 2" }
-- weights on the log ratios of damage, life + energy shield, and effective HP
local RARE_AIMS = { balanced = { dps = 1, life = 1, ehp = 1 }, defence = { dps = 0.5, life = 1.5, ehp = 1.5 }, damage = { dps = 2, life = 0.6, ehp = 0.6 } }
-- the base an empty jewellery slot gets, best first
local RARE_JEWELLERY = {
	Amulet = { "Stellar Amulet", "Solar Amulet", "Lunar Amulet", "Bloodstone Amulet", "Amber Amulet" },
	["Ring 1"] = { "Ruby Ring", "Iron Ring" },
	["Ring 2"] = { "Sapphire Ring", "Topaz Ring", "Iron Ring" },
	Belt = { "Heavy Belt", "Plate Belt", "Wide Belt", "Linen Belt" },
}
local RARE_ROLL = 0.5 -- mid roll: what a player usually finds, not a perfect item
local RARE_STATS = { "Life", "EnergyShield", "Mana", "TotalEHP", "Armour", "Evasion", "FireResist", "ColdResist", "LightningResist",
	"ChaosResist", "Str", "Dex", "Int", "SpiritUnreserved", "MovementSpeedMod" }

-- keystones that change what a pool is worth, read from PoB's modifiers so a keystone an item grants counts too
local function rareKeys(b)
	local o = b.calcsTab.mainOutput or {}
	local env = b.calcsTab.mainEnv
	local function sum(n) local ok, v = pcall(function() return env.modDB:Sum("BASE", nil, n) end); return ok and tonumber(v) or 0 end
	local function flag(n) local ok, v = pcall(function() return env.modDB:Flag(nil, n) end); return ok and v == true end
	return { chaosImmune = o.ChaosInoculation == true or flag("ChaosInoculation"),
		manaPool = sum("EnergyShieldConvertToMana") > 0 or finite(o.sharedMindOverMatter) > 0,
		evasionToArmour = sum("EvasionConvertToArmour") > 0 }
end

-- log-ratio gains against the build as it was, minus the cost of breaking a constraint (resistance cap, chaos below
-- zero, attribute requirements, spirit). Sized so ten missing points of resistance weigh about a 20% loss of damage.
local function rareScore(o, base, w, keys)
	local function lr(x, y) return math.log((math.max(0, x) + 1) / (math.max(0, y) + 1)) end
	local function pool(x) return finite(x.Life) + finite(x.EnergyShield) + (keys.manaPool and finite(x.Mana) or 0) end
	local s = w.dps * lr(gemOptDps(o), gemOptDps(base)) + w.life * lr(pool(o), pool(base)) + w.ehp * lr(finite(o.TotalEHP), finite(base.TotalEHP))
	if finite(base.TotalEHP) > 0 and w.ehp >= w.dps then
		local kept = finite(o.TotalEHP) / finite(base.TotalEHP)
		if kept < 0.95 then s = s - (0.95 - kept) * 50 end
	end
	for _, r in ipairs({ "FireResist", "ColdResist", "LightningResist" }) do
		local v = finite(o[r])
		if v < 75 then s = s - (75 - v) * 0.02 end
	end
	if finite(o.ChaosResist) < 0 and not keys.chaosImmune then s = s + finite(o.ChaosResist) * 0.01 end
	for _, at in ipairs({ "Str", "Dex", "Int" }) do
		local short = finite(o["Req" .. at]) - finite(o[at])
		if short > 0 then s = s - short * 0.05 end
	end
	local unres = finite(o.SpiritUnreserved)
	if unres < 0 then s = s + unres * 0.08 end
	if finite(o.Spirit) < finite(base.Spirit) then s = s - (finite(base.Spirit) - finite(o.Spirit)) * 0.05 end
	return s
end

local function rareDelta(a, c)
	local d = { dps = gemOptDps(c) - gemOptDps(a) }
	if gemOptDps(a) > 0 then d.dpsPct = d.dps / gemOptDps(a) * 100 end
	if finite(a.TotalEHP) > 0 then d.ehpPct = (finite(c.TotalEHP) - finite(a.TotalEHP)) / finite(a.TotalEHP) * 100 end
	for _, k in ipairs(RARE_STATS) do
		local v = finite(c[k]) - finite(a[k])
		if math.abs(v) > 1e-6 then d[k] = v end
	end
	-- attribute points still missing for the gear and gems worn (negative: requirements met)
	local function short(x)
		local n = 0
		for _, at in ipairs({ "Str", "Dex", "Int" }) do n = n + math.max(0, finite(x["Req" .. at]) - finite(x[at])) end
		return n
	end
	if short(c) ~= short(a) then d.attrShort = short(c) - short(a) end
	return d
end

-- an empty armour slot gets the defence type of the character's attributes; a second attribute close behind the first
-- means a hybrid base fits better than a pure one
local function rareDefence(o, keys)
	local ranked = { { "Armour", finite(o.Str) }, { "Evasion", finite(o.Dex) }, { "Energy Shield", finite(o.Int) } }
	table.sort(ranked, function(x, y) return x[2] > y[2] end)
	local p = ranked[1][1]
	if ranked[2][2] >= ranked[1][2] * 0.75 and ranked[2][2] > 20 then
		local order = { Armour = 1, Evasion = 2, ["Energy Shield"] = 3 }
		local pair = { ranked[1][1], ranked[2][1] }
		table.sort(pair, function(x, y) return order[x] < order[y] end)
		p = pair[1] .. "/" .. pair[2]
	end
	if keys.evasionToArmour and (p == "Armour" or p == "Evasion") then p = "Armour/Evasion" end
	return p
end

-- the best base of a list the character's level can wear; Runeforged bases are a mapping-tier version, not before 70
local function rareArmourBase(listName, level)
	local best, bestVal
	for _, e in ipairs(data.itemBaseLists[listName] or {}) do
		local bb = e.base
		local req = (level >= 70 or not e.name:find("^Runeforged ")) and (bb.req and bb.req.level or 0) or 999
		local a = bb.armour or {}
		local val = finite(a.Armour) + finite(a.Evasion) + finite(a.EnergyShield)
		if req <= level and val > 0 and (not best or val > bestVal) then best, bestVal = e, val end
	end
	return best
end

local function rarePickBase(slotName, level, o, keys)
	local family = ({ Helmet = "Helmet", ["Body Armour"] = "Body Armour", Gloves = "Gloves", Boots = "Boots" })[slotName]
	if family then return rareArmourBase(family .. ": " .. rareDefence(o, keys), level) or rareArmourBase(family .. ": Armour", level) end
	local list = data.itemBaseLists[slotName:match("^Ring") and "Ring" or slotName] or {}
	for _, name in ipairs(RARE_JEWELLERY[slotName] or {}) do
		for _, e in ipairs(list) do
			if e.name == name and (e.base.req and e.base.req.level or 0) <= level then return e end
		end
	end
end

-- a blank rare on a base, built like PoB's own crafting window (ItemsTab:CraftItem's makeItem)
local function rareItem(entry, title, variant)
	local bb = entry.base
	local item = make("Item")
	item.name, item.base, item.baseName = entry.name, bb, entry.name
	item.charmLimit, item.spiritValue = entry.charmLimit, entry.spiritValue
	item.buffModLines, item.enchantModLines, item.runeModLines, item.classRequirementModLines = {}, {}, {}, {}
	item.implicitModLines, item.explicitModLines, item.sockets, item.runes = {}, {}, {}, {}
	item.quality = bb.quality and 0 or nil
	if bb.socketLimit and (bb.weapon or bb.armour or bb.tags.wand or bb.tags.staff or bb.tags.sceptre) then
		for _ = 1, bb.socketLimit do item.sockets[#item.sockets + 1] = { group = 0 } end
		item.itemSocketCount = #item.sockets
	end
	item.rarity, item.crafted, item.title = "RARE", true, title
	if bb.implicit then
		local i = 1
		for line in bb.implicit:gmatch("[^\n]+") do
			local modList, extra = modLib.parseMod(line)
			item.implicitModLines[#item.implicitModLines + 1] = { line = line, extra = extra, modList = modList or {}, modTags = bb.implicitModTypes and bb.implicitModTypes[i] or {} }
			i = i + 1
		end
	end
	-- a base with variants (Absent Amulet's granted skill): the worn item's variant, else the first
	if bb.variantList then
		item.variantList = copyTable(bb.variantList, true)
		item.variant = variant or 1
		item.baseLines = {}
	end
	item:NormaliseQuality()
	item:BuildAndParseRaw()
	return item
end

-- a mod line as a player shops for it, the way the trade site writes stats: every number or range as #
local function rarePlain(label, seen, out)
	for line in label:gmatch("[^/]+") do
		local plain = line:gsub("%(%-?[%d%.]+%-%-?[%d%.]+%)", "#"):gsub("%d+%.?%d*", "#"):gsub("%s+", " "):gsub("^%s+", ""):gsub("%s+$", "")
		if plain ~= "" and not seen[plain:lower()] then seen[plain:lower()] = true; out[#out + 1] = plain end
	end
end

-- one slot: returns the proposal and the item, or nil and why the slot is left as it is
local function rareSlot(run, si, slotName)
	local b = run.b
	local tab = b.itemsTab
	local slot = tab.slots[slotName]
	if not slot or slot.inactive then return nil, "noSlot" end
	local current = slot.selItemId and slot.selItemId ~= 0 and tab.items[slot.selItemId] or nil
	local entry
	if current then
		if current.rarity == "UNIQUE" or current.rarity == "RELIC" then return nil, "unique" end
		if not data.itemBases[current.baseName] then return nil, "noBase" end
		entry = { name = current.baseName, base = data.itemBases[current.baseName] }
	else
		-- an empty weapon hand: which weapon is the skill's call, not the designer's
		if slotName:match("^Weapon") then return nil, "emptyWeapon" end
		entry = rarePickBase(slotName, b.characterLevel or 1, run.baseOut, run.keys)
		if not entry then return nil, "noBase" end
	end
	local item = rareItem(entry, "Designed " .. slotName, current and current.variant)
	if not item.affixes or not item.prefixes then return nil, "noAffixes" end
	item.itemLevel = run.itemLevel
	if current then
		-- same base: its quality, runes and enchants carry over, since the player can put them on the new item again
		if current.quality and item.quality then item.quality = current.quality end
		if current.runes and (item.itemSocketCount or 0) > 0 then
			for i = 1, item.itemSocketCount do item.runes[i] = current.runes[i] or "None" end
			item:UpdateRunes()
		end
		for _, l in ipairs(current.enchantModLines or {}) do item.enchantModLines[#item.enchantModLines + 1] = copyTable(l, true) end
		item:BuildAndParseRaw()
	end
	-- the pool: one row per mod group with the best tier the item level rolls
	local best = {}
	for modId, mod in pairs(item.affixes) do
		if (mod.type == "Prefix" or mod.type == "Suffix") and (mod.level or 1) <= run.itemLevel and item:GetModSpawnWeight(mod) > 0
			and not (run.keys.noMana and (mod.group or ""):lower():find("mana", 1, true)) then
			local key = mod.type .. ":" .. (mod.group or modId)
			local cur = best[key]
			if not cur or (mod.level or 0) > cur.level then best[key] = { modId = modId, type = mod.type, level = mod.level or 0, label = table.concat(mod, "/") } end
		end
	end
	local cands = {}
	for _, c in pairs(best) do cands[#cands + 1] = c end
	table.sort(cands, function(x, y) return x.modId < y.modId end)
	-- Craft re-parses the item, which makes new prefix and suffix tables: always read them from the item
	local function list(ty) return ty == "Prefix" and item.prefixes or item.suffixes end
	local limits = { Prefix = item.prefixes.limit or item.affixLimit / 2, Suffix = item.suffixes.limit or item.affixLimit / 2 }
	for ty, n in pairs(limits) do for i = 1, n do list(ty)[i] = { modId = "None" } end end
	local override = { repSlotName = slotName, repItem = item }
	local function evaluate() item:Craft(); return run.eval(override) end
	local used, tags, chosen, picks = {}, {}, { Prefix = 0, Suffix = 0 }, {}
	local function take(c)
		local mod = item.affixes[c.modId]
		chosen[c.type] = chosen[c.type] + 1
		list(c.type)[chosen[c.type]] = { modId = c.modId, range = RARE_ROLL }
		rareUse(used, mod, c.modId)
		for _, tg in ipairs(mod.tags or {}) do tags[tg] = true end
		picks[#picks + 1] = c
	end
	-- boots: movement speed first, as on almost every published build (the score has no term for it)
	if slotName == "Boots" then
		for _, c in ipairs(cands) do
			if item.affixes[c.modId].group == "MovementVelocity" then take(c); break end
		end
	end
	local steps = limits.Prefix + limits.Suffix
	run.est = math.max(1, steps * #cands)
	run.done = 0
	local bestScore = rareScore(evaluate(), run.baseOut, run.w, run.keys)
	local bestOut
	for _ = #picks + 1, steps do
		local pick, pickScore, pickOut = nil, bestScore, nil
		for _, c in ipairs(cands) do
			local mod = item.affixes[c.modId]
			if chosen[c.type] < limits[c.type] and not rareBlocked(used, mod, c.modId) and item:GetModSpawnWeight(mod, tags) > 0 then
				list(c.type)[chosen[c.type] + 1] = { modId = c.modId, range = RARE_ROLL }
				local out = evaluate()
				list(c.type)[chosen[c.type] + 1] = { modId = "None" }
				if out then
					local sc = rareScore(out, run.baseOut, run.w, run.keys)
					if sc > pickScore + 1e-9 then pick, pickScore, pickOut = c, sc, out end
				end
				run.done = run.done + 1
				run.progress = math.min(99, math.floor(((si - 1) + math.min(1, run.done / run.est)) / #run.slots * 100))
				if GetTime() >= run.deadline then coroutine.yield() end
			end
		end
		if not pick then break end
		take(pick)
		bestScore, bestOut = pickScore, pickOut
	end
	item:Craft()
	if not bestOut then
		if #picks == 0 then return nil, run.err and "calcError" or "noGain" end
		bestOut = run.eval(override)
		bestScore = bestOut and rareScore(bestOut, run.baseOut, run.w, run.keys) or -math.huge
	end
	-- the search starts from a blank base, so it must also beat what the slot holds now
	local curOut = run.eval(nil) or {}
	if not bestOut or bestScore <= rareScore(curOut, run.baseOut, run.w, run.keys) + 1e-9 then return nil, "current" end
	local mods, implicits, lookFor, seen = {}, {}, {}, {}
	for _, l in ipairs(item.explicitModLines) do mods[#mods + 1] = l.line end
	for _, l in ipairs(item.implicitModLines) do if item:CheckModLineVariant(l) then implicits[#implicits + 1] = l.line end end
	for _, ty in ipairs({ "Prefix", "Suffix" }) do
		for _, c in ipairs(picks) do if c.type == ty then rarePlain(c.label, seen, lookFor) end end
	end
	return { slot = slotName, base = entry.name, picked = current == nil, replaces = current and (current.title or current.name) or nil,
		mods = mods, implicits = implicits, lookFor = lookFor, level = item.requirements.level, prefixes = chosen.Prefix, suffixes = chosen.Suffix,
		raw = item:BuildRaw(), delta = rareDelta(curOut, bestOut) }, item
end

local function rareJob(run)
	local props, skipped = {}, {}
	for si, slotName in ipairs(run.slots) do
		run.cur = slotName
		local prop, item = rareSlot(run, si, slotName)
		if type(prop) == "table" then
			props[#props + 1] = prop
			run.worn[slotName] = item
			run.wear(run)
		else
			skipped[#skipped + 1] = { slot = slotName, reason = item }
		end
	end
	return props, skipped
end

-- the designs so far, worn in their slots for one slice (fake ids past PoB's own), and the player's gear put back
local RARE_ID = 900000
local function rareWear(run)
	local tab = run.b.itemsTab
	local k = 0
	for slotName, item in pairs(run.worn) do
		k = k + 1
		item.id = RARE_ID + k
		tab.items[item.id] = item
		tab.slots[slotName].selItemId = item.id
	end
end
local function rareRestore(run)
	local tab = run.b.itemsTab
	for slotName, id in pairs(run.orig) do tab.slots[slotName].selItemId = id end
	for id in pairs(tab.items) do if id > RARE_ID then tab.items[id] = nil end end
end
local function rareSig(b)
	local s = { tostring(b.characterLevel) }
	for _, name in ipairs(RARE_SLOTS) do
		local slot = b.itemsTab.slots[name]
		s[#s + 1] = slot and tostring(slot.selItemId) or "-"
	end
	return table.concat(s, ";")
end

-- a.start begins a run: a.aim (balanced | defence | damage), a.slots (slot names; default every rare, magic or empty
-- armour and jewellery slot). Later calls continue it. Returns { progress, slot } until
-- { done, aim, itemLevel, proposals, skipped, before, after }.
local rareRun
function api.rare_opt(a)
	a = a or {}
	local b = build()
	if a.start then
		local tab = b.itemsTab
		local slots = {}
		for _, name in ipairs(RARE_SLOTS) do
			local slot = tab.slots[name]
			if slot and not slot.inactive then
				local want = true
				if type(a.slots) == "table" then
					want = false
					for _, s in ipairs(a.slots) do if s == name then want = true end end
				end
				if want then slots[#slots + 1] = name end
			end
		end
		if #slots == 0 then error("RAREOPT:NO_SLOTS", 0) end
		local orig = {}
		for _, name in ipairs(slots) do orig[name] = tab.slots[name].selItemId or 0 end
		local aim = RARE_AIMS[a.aim] and a.aim or "balanced"
		local base = b.calcsTab.mainOutput or {}
		local keys = rareKeys(b)
		keys.noMana = finite(base.Mana) <= 0
		-- mods need an item level the character could have found; past 82 nothing new rolls
		local itemLevel = math.max(1, math.min(82, tonumber(a.itemLevel) or b.characterLevel or 82))
		local calcFunc = b.calcsTab:GetMiscCalculator()
		local fast = { nodeAlloc = true, requirementsGems = true }
		rareRun = { b = b, slots = slots, orig = orig, worn = {}, aim = aim, w = RARE_AIMS[aim], keys = keys, itemLevel = itemLevel,
			baseOut = base, sig = rareSig(b), progress = 0 }
		rareRun.eval = function(override)
			local ok, out = pcall(calcFunc, override, false, fast)
			if not ok then rareRun.err = rareRun.err or StripEscapes(tostring(out)) end
			return ok and out or nil
		end
		rareRun.wear = rareWear
		rareRun.co = coroutine.create(rareJob)
	end
	local run = rareRun
	if not run then error("RAREOPT:NOT_STARTED", 0) end
	if build() ~= run.b or rareSig(b) ~= run.sig then rareRun = nil; error("RAREOPT:STALE", 0) end
	run.deadline = GetTime() + (a.budget or 300)
	-- the calcs view keeps PoB from repeating the Full DPS pass the score does not read
	local mode = b.viewMode
	b.viewMode = "CALCS"
	rareWear(run)
	local ok, props, skipped = coroutine.resume(run.co, run)
	local after = (ok and coroutine.status(run.co) == "dead") and run.eval(nil) or nil
	rareRestore(run)
	b.viewMode = mode
	if not ok then rareRun = nil; error(props, 0) end
	if coroutine.status(run.co) ~= "dead" then return { progress = run.progress, slot = run.cur } end
	rareRun = nil
	return { done = true, aim = run.aim, itemLevel = run.itemLevel, proposals = props, skipped = skipped,
		total = after and rareDelta(run.baseOut, after) or nil, calcError = run.err }
end

-- equip one proposal: its item text goes into the build like a pasted item, in its slot (one undo step on Items)
function api.rare_opt_apply(a)
	assert(type(a.raw) == "string" and a.slot, "RAREOPT:STALE")
	return api.item_add({ raw = a.raw, slot = a.slot })
end

-- ------------------------------------------------------------------ build review (Otimizar tab)
-- What is wrong with the open build, worst first, after PoB Redux's sanity_check (MIT). Every number comes from
-- PoB2's own output. Findings carry a code and numbers, never prose: the UI words them in the player's language.
-- severity: high | medium | low; tab: where the player fixes it (tree, skills, items, config)
local REVIEW_ORDER = { high = 1, medium = 2, low = 3 }
function api.build_review()
	local b = build()
	local o = b.calcsTab.mainOutput or {}
	local spec = b.spec
	local level = b.characterLevel or 1
	local used, ascUsed, _, _, ws1, ws2 = spec:CountAllocNodes()
	local findings = {}
	local function add(severity, code, tab, vars) findings[#findings + 1] = { severity = severity, code = code, tab = tab, vars = vars or {} } end

	-- resistances: 75% cap for the elements, chaos below zero
	local low, worst = {}, 75
	for _, el in ipairs({ "Fire", "Cold", "Lightning" }) do
		local v = finite(o[el .. "Resist"])
		if v < 75 then low[#low + 1] = { el = el, v = v }; worst = math.min(worst, v) end
	end
	if #low > 0 then add(worst < 50 and "high" or "medium", "resUncapped", "items", { list = low, worst = worst }) end
	local chaos = finite(o.ChaosResist)
	local env = b.calcsTab.mainEnv
	if chaos < 0 and not (env and env.modDB:Flag(nil, "ChaosInoculation")) then
		add("low", "chaosNegative", "items", { v = chaos })
	end

	-- passive points: unspent points for this level (too many is PoB's own warning, listed below)
	local quest = 0
	for _, act in ipairs(b.acts or {}) do if level >= act.level then quest = act.questPoints end end
	local spent = used - math.min(ws1, ws2)
	local avail = math.max(0, level - 1) + quest + finite(o.ExtraPoints)
	if spent + 1 < avail then add("low", "pointsUnspent", "tree", { spent = spent, avail = avail }) end
	local asc = spec.curAscendClassName
	if (not asc or asc == "None") and level >= 20 then add("medium", "noAscendancy", "tree")
	elseif asc and asc ~= "None" and ascUsed < 8 and level >= 60 then add("medium", "ascPartial", "tree", { n = ascUsed }) end
	if level >= 60 and ws1 + ws2 == 0 then add("low", "noWeaponSetPoints", "tree") end

	-- main skill: supports in its group; gems PoB flags as broken
	local group = b.skillsTab.socketGroupList[b.mainSocketGroup]
	if group then
		local supports, skill = 0, nil
		for _, gem in ipairs(group.gemList) do
			local ge = gem.gemData and gem.gemData.grantedEffect
			if gem.enabled ~= false and ge then
				if ge.support then supports = supports + 1 elseif not skill then skill = gem.gemData.name or gem.nameSpec end
			end
		end
		if skill and not group.source and supports < 4 then add(supports < 2 and "high" or "medium", "fewSupports", "skills", { skill = skill, n = supports }) end
	end
	for gi, g in ipairs(b.skillsTab.socketGroupList) do
		for _, gem in ipairs(g.gemList) do
			if gem.errMsg then add("high", "gemError", "skills", { gem = gem.nameSpec or "?", group = gi, msg = StripEscapes(tostring(gem.errMsg)) }) end
		end
	end

	-- spirit left over (30 is the cheapest herald), charm slots
	local spirit, free = finite(o.Spirit), finite(o.SpiritUnreserved)
	if free >= 30 then add(free >= spirit and "medium" or "low", "spiritUnused", "skills", { free = free, total = spirit }) end
	-- PoB2 writes output.CharmLimit only for the calcs breakdown: read the belt's slots from the mod database like CalcPerform
	local mdb = env and env.modDB
	local limit = mdb and math.min(mdb:Override(nil, "CharmLimit") or mdb:Sum("BASE", nil, "CharmLimit"), 3) or 0
	local equipped, empty = 0, 0
	for i = 1, 3 do
		local slot = b.itemsTab.slots["Charm " .. i]
		local filled = slot and slot.selItemId and slot.selItemId ~= 0
		if filled then equipped = equipped + 1 elseif i <= limit then empty = empty + 1 end
	end
	if limit > 0 and empty > 0 then add("medium", "charmsEmpty", "items", { empty = empty, limit = limit }) end
	if equipped > limit then add("low", "charmsOver", "items", { equipped = equipped, limit = limit }) end

	-- pools and movement
	local life, es = finite(o.Life), finite(o.EnergyShield)
	if level >= 30 and life < 500 and es < 500 then add("high", "poolsLow", "items", { life = life, es = es, level = level }) end
	local move = finite(o.MovementSpeedMod)
	if level >= 15 and move > 0 and move < 1.15 then add("medium", "movement", "items", { pct = math.floor((move - 1) * 100 + 0.5) }) end

	-- affixes spent on reduced attribute requirements
	local dead = {}
	for slotName, slot in pairs(b.itemsTab.slots) do
		local item = slot.selItemId and slot.selItemId ~= 0 and b.itemsTab.items[slot.selItemId]
		if item and not slot.nodeId then
			for _, mod in ipairs(item.explicitModLines or {}) do
				if (mod.line or ""):lower():find("reduced attribute requirements", 1, true) then dead[#dead + 1] = { item = item.name or "?", slot = slotName } end
			end
		end
	end
	if #dead > 0 then add("low", "deadAffix", "items", { list = dead }) end

	-- PoB's own sidebar warnings (requirements, reservation, too many points...): PoB's English text
	for _, l in ipairs(b.controls.warnings.lines or {}) do
		local text = StripEscapes(l)
		local low = text:lower()
		local tab = (low:find("passive") or low:find("ascendancy")) and "tree" or (low:find("gem") or low:find("spirit") or low:find("socket group") or low:find("mana")) and "skills" or low:find("requirement") and "items" or nil
		add("high", "pobWarning", tab, { text = text })
	end

	table.sort(findings, function(x, y)
		if REVIEW_ORDER[x.severity] ~= REVIEW_ORDER[y.severity] then return REVIEW_ORDER[x.severity] < REVIEW_ORDER[y.severity] end
		return x.code < y.code
	end)
	local counts = { high = 0, medium = 0, low = 0 }
	for _, f in ipairs(findings) do counts[f.severity] = counts[f.severity] + 1 end
	local dps = finite(o.FullDPS)
	if dps == 0 then dps = finite(o.CombinedDPS or o.TotalDPS) end
	local mainSkill = group and group.displayLabel and StripEscapes(group.displayLabel) or nil
	return {
		findings = findings, high = counts.high, medium = counts.medium, low = counts.low,
		summary = {
			level = level, className = spec.curClassName, ascendancy = (asc and asc ~= "None") and asc or nil, mainSkill = mainSkill,
			dps = dps, ehp = finite(o.TotalEHP),
			life = life, es = es, mana = finite(o.Mana), spirit = spirit, spiritFree = free,
			fire = finite(o.FireResist), cold = finite(o.ColdResist), lightning = finite(o.LightningResist), chaos = chaos,
			move = move, pointsSpent = spent, pointsAvail = avail, ascUsed = ascUsed,
		},
	}
end

-- ------------------------------------------------------------------ sets and loadouts
-- Tree specs, item sets, skill sets and config sets, mirroring PoB's *SetListControl / PassiveSpecListControl logic.
local function treeDropdownSync(b)
	local names = {}
	for i, spec in ipairs(b.treeTab.specList) do names[i] = spec.title or "Default" end
	b.itemsTab.controls.specSelect:SetList(names)
	b.itemsTab.controls.specSelect.selIndex = b.treeTab.activeSpec
end

-- item, skill and config sets share one shape: tab[sets][id], tab[order] = {id...}, tab[active] = id
local setKinds = {
	items = { tab = "itemsTab", sets = "itemSets", order = "itemSetOrderList", active = "activeItemSetId",
		activate = "SetActiveItemSet", new = "NewItemSet",
		copy = function(set) return copyTable(set) end },
	skills = { tab = "skillsTab", sets = "skillSets", order = "skillSetOrderList", active = "activeSkillSetId",
		activate = "SetActiveSkillSet", new = "NewSkillSet",
		copy = function(set)
			local n = copyTable(set, true)
			n.socketGroupList = {}
			for _, g in pairs(set.socketGroupList) do
				local ng = copyTable(g, true)
				ng.gemList = {}
				for i, gem in pairs(g.gemList) do ng.gemList[i] = copyTable(gem, true) end
				table.insert(n.socketGroupList, ng)
			end
			return n
		end },
	config = { tab = "configTab", sets = "configSets", order = "configSetOrderList", active = "activeConfigSetId",
		activate = "SetActiveConfigSet", new = "NewConfigSet",
		copy = function(set) return copyTable(set) end },
}

-- Tree over the game (GdE 0.8.0 Alt+T): every tree spec with its allocated nodes and class start, so the overlay can
-- colour what each tree adds, keeps and drops from the one before. Read only.
function api.tree_specs()
	local b = build()
	local out = { active = b.treeTab.activeSpec, list = {} }
	for i, spec in ipairs(b.treeTab.specList) do
		local nodes = {}
		for id in pairs(spec.allocNodes or {}) do nodes[#nodes + 1] = tonumber(id) end
		table.sort(nodes)
		local start = spec.curClass and spec.curClass.startNodeId
		out.list[i] = { title = spec.title or "Default", nodes = nodes, classId = spec.curClassId or 0, start = start and tonumber(start) or nil,
			ascendancy = spec.curAscendClassName ~= "None" and spec.curAscendClassName or nil }
	end
	return out
end

-- My build (GdE 0.8.4 "follow"): every skill set, tree spec and item set of the open build, read only. The main window
-- pairs them into stages by title (forge/js/gde/follow-core.js pairStages) and keeps a copy.
function api.follow_build()
	local b = build()
	local out = { name = b.buildName or "", className = b.spec.curClassName or "",
		ascendancy = b.spec.curAscendClassName ~= "None" and b.spec.curAscendClassName or "", skills = {}, trees = {}, items = {} }
	local st = b.skillsTab
	for _, id in ipairs(st.skillSetOrderList or {}) do
		local set = st.skillSets[id]
		if set then
			local groups = {}
			for _, g in ipairs(set.socketGroupList or {}) do
				if not g.source then
					local gems = {}
					for _, gem in ipairs(g.gemList or {}) do
						local ge = gem.gemData and gem.gemData.grantedEffect or gem.grantedEffect
						local name = gem.gemData and gem.gemData.name or gem.nameSpec
						if name and name ~= "" then
							gems[#gems + 1] = { name = name, support = ge and ge.support or false, level = gem.level, color = ge and ge.color or 0 }
						end
					end
					if #gems > 0 then groups[#groups + 1] = { label = g.label or "", enabled = g.enabled ~= false, gems = gems } end
				end
			end
			out.skills[#out.skills + 1] = { title = set.title or "Default", groups = groups }
		end
	end
	for _, spec in ipairs(b.treeTab.specList) do
		local nodes, asc = {}, 0
		for id, node in pairs(spec.allocNodes or {}) do
			if node.type ~= "ClassStart" and node.type ~= "AscendClassStart" then
				if node.ascendancyName then asc = asc + 1 else nodes[#nodes + 1] = tonumber(id) end
			end
		end
		table.sort(nodes)
		out.trees[#out.trees + 1] = { title = spec.title or "Default", nodes = nodes, asc = asc }
	end
	local tab = b.itemsTab
	for _, id in ipairs(tab.itemSetOrderList or {}) do
		local set = tab.itemSets[id]
		if set then
			local list = {}
			for slotName, slot in pairs(set) do
				local item = type(slot) == "table" and slot.selItemId and tab.items[slot.selItemId]
				if item and not slotName:match("Swap") and not slotName:match("Jewel") then
					local mods = {}
					for _, l in ipairs(item.explicitModLines or {}) do if #mods < 8 then mods[#mods + 1] = StripEscapes(l.line) end end
					list[#list + 1] = { slot = slotName, name = item.title or item.name or "", base = item.baseName or "", rarity = item.rarity or "", mods = mods }
				end
			end
			out.items[#out.items + 1] = { title = set.title or "Default", list = list }
		end
	end
	return out
end

function api.sets()
	local b = build()
	local out = { tree = { active = b.treeTab.activeSpec, list = {} } }
	for i, spec in ipairs(b.treeTab.specList) do
		out.tree.list[i] = { id = i, title = spec.title or "Default", points = spec:CountAllocNodes(),
			class = spec.curAscendClassName ~= "None" and spec.curAscendClassName or spec.curClassName,
			version = spec.treeVersion ~= latestTreeVersion and treeVersions[spec.treeVersion].display or nil }
	end
	for kind, k in pairs(setKinds) do
		local tab = b[k.tab]
		local o = { active = tab[k.active], list = {} }
		-- builds saved by an older version listed new sets twice: drop repeated ids (in place, so a save keeps one)
		local seen, order, i = {}, tab[k.order], 1
		while order[i] ~= nil do
			if seen[order[i]] or not tab[k.sets][order[i]] then table.remove(order, i) else seen[order[i]] = true; i = i + 1 end
		end
		for _, id in ipairs(order) do o.list[#o.list + 1] = { id = id, title = tab[k.sets][id].title or "Default" } end
		out[kind] = o
	end
	b:SyncLoadouts()
	local lo = b.controls.buildLoadouts
	out.loadouts = { sel = lo.selIndex, list = {} }
	for i, v in ipairs(lo.list) do out.loadouts.list[i] = { text = StripEscapes(v), special = v:sub(1, 4) == "^7^7" } end
	return out
end

local function setsChanged(b)
	b.modFlag = true
	b:SyncLoadouts()
	recalc()
	return api.sets()
end

function api.set_activate(a)
	local b = build()
	if a.kind == "tree" then
		b.treeTab:SetActiveSpec(a.id)
	else
		local k = assert(setKinds[a.kind], "tipo de conjunto inválido")
		b[k.tab][k.activate](b[k.tab], a.id)
	end
	return setsChanged(b)
end

function api.set_new(a)
	local b = build()
	local title = a.title and a.title:match("%S") and a.title or nil
	if a.kind == "tree" then
		local cur, spec = b.spec
		if a.copy then
			local src = assert(b.treeTab.specList[a.id], "árvore inexistente")
			spec = make("PassiveSpec", b, src.treeVersion)
			spec.jewels = copyTable(src.jewels)
			spec:RestoreUndoState(src:CreateUndoState())
			spec:BuildClusterJewelGraphs()
		else
			spec = make("PassiveSpec", b, latestTreeVersion)
			spec:SelectClass(cur.curClassId)
			spec:SelectAscendClass(cur.curAscendClassId)
			spec:SelectSecondaryAscendClass(cur.curSecondaryAscendClassId)
		end
		spec.title = title
		table.insert(b.treeTab.specList, spec)
		treeDropdownSync(b)
		if a.activate ~= false then b.treeTab:SetActiveSpec(#b.treeTab.specList) end
	else
		local k = assert(setKinds[a.kind], "tipo de conjunto inválido")
		local tab = b[k.tab]
		local set
		if a.copy then
			set = k.copy(assert(tab[k.sets][a.id], "conjunto inexistente"))
			set.id = 1
			while tab[k.sets][set.id] do set.id = set.id + 1 end
			tab[k.sets][set.id] = set
			table.insert(tab[k.order], set.id)
		else
			-- PoB's NewItemSet / NewSkillSet / NewConfigSet already put the id in the order list
			set = tab[k.new](tab)
		end
		set.title = title
		if tab.AddUndoState then tab:AddUndoState() end
		if a.activate ~= false then tab[k.activate](tab, set.id) end
	end
	return setsChanged(b)
end

function api.set_rename(a)
	local b = build()
	local title = assert(a.title and a.title:match("%S") and a.title, "nome vazio")
	if a.kind == "tree" then
		assert(b.treeTab.specList[a.id], "árvore inexistente").title = title
		treeDropdownSync(b)
	else
		local k = assert(setKinds[a.kind], "tipo de conjunto inválido")
		assert(b[k.tab][k.sets][a.id], "conjunto inexistente").title = title
	end
	return setsChanged(b)
end

function api.set_delete(a)
	local b = build()
	if a.kind == "tree" then
		local list = b.treeTab.specList
		assert(#list > 1, "o build precisa de pelo menos uma árvore")
		table.remove(list, a.id)
		if a.id == b.treeTab.activeSpec then
			b.treeTab:SetActiveSpec(math.max(1, a.id - 1))
		else
			b.treeTab.activeSpec = isValueInArray(list, b.spec)
		end
		treeDropdownSync(b)
	else
		local k = assert(setKinds[a.kind], "tipo de conjunto inválido")
		local tab = b[k.tab]
		local order = tab[k.order]
		assert(#order > 1, "o build precisa de pelo menos um conjunto")
		local index = assert(isValueInArray(order, a.id), "conjunto inexistente")
		table.remove(order, index)
		tab[k.sets][a.id] = nil
		if a.id == tab[k.active] then tab[k.activate](tab, order[math.max(1, index - 1)]) end
		if tab.AddUndoState then tab:AddUndoState() end
	end
	return setsChanged(b)
end

-- Loadouts: PoB's top-bar dropdown that switches tree/item/skill/config sets sharing one name.
function api.loadout_select(a)
	local b = build()
	b:SyncLoadouts()
	local lo = b.controls.buildLoadouts
	lo.selFunc(a.index, lo.list[a.index])
	return setsChanged(b)
end

function api.loadout_new(a)
	local name = assert(a.title and a.title:match("%S") and a.title, "nome vazio")
	for _, kind in ipairs({ "tree", "items", "skills", "config" }) do
		api.set_new({ kind = kind, title = name, activate = false })
	end
	local b = build()
	b:SyncLoadouts()
	for i, v in ipairs(b.controls.buildLoadouts.list) do
		if v == name then return api.loadout_select({ index = i }) end
	end
	return api.sets()
end

-- The raw dropdown value of one loadout (a.index in api.sets().loadouts.list); never one of PoB's own menu entries.
local function loadoutName(b, index)
	b:SyncLoadouts()
	local v = b.controls.buildLoadouts.list[index]
	assert(v and v:sub(1, 4) ~= "^7^7" and v ~= "No Loadouts", "loadout inexistente")
	return v
end

-- Renames the tree, item, skill and config sets of one loadout at once (PoB2's buildMode:RenameLoadout). A loadout
-- linked by braces ("Name {1}") keeps its link, so its sets still match.
function api.loadout_rename(a)
	local b = build()
	local old = loadoutName(b, a.index)
	local name = assert(a.title and a.title:match("%S") and a.title:gsub("^%s+", ""):gsub("%s+$", ""), "nome vazio")
	local link = old:match("%{([%w,]+)%}")
	if link and not name:match("%{[%w,]+%}") then name = name .. " {" .. link .. "}" end
	b:RenameLoadout(old, name)
	treeDropdownSync(b)
	return setsChanged(b)
end

-- Deletes the tree, item, skill and config sets of one loadout (PoB2's buildMode:DeleteLoadout keeps the last set of
-- each kind) and switches to another loadout. The build keeps at least one tree.
function api.loadout_delete(a)
	local b = build()
	local name = loadoutName(b, a.index)
	assert(#b.treeTab.specList > 1, "o build precisa de pelo menos uma árvore")
	local nextName
	for i, v in ipairs(b.controls.buildLoadouts.list) do
		if i ~= a.index and v:sub(1, 4) ~= "^7^7" and v ~= "No Loadouts" then nextName = v; break end
	end
	b:DeleteLoadout(name, nextName or name)
	-- DeleteLoadout leaves the tree index pointing past a removed spec when there was no other loadout to switch to
	if not b.treeTab.specList[b.treeTab.activeSpec] then b.treeTab:SetActiveSpec(#b.treeTab.specList) end
	treeDropdownSync(b)
	if b.itemsTab.AddUndoState then b.itemsTab:AddUndoState() end
	return setsChanged(b)
end

-- ------------------------------------------------------------------ configuration
local varList = LoadModule("Modules/ConfigOptions")
function api.config()
	local tab = build().configTab
	local input = tab.configSets[tab.activeConfigSetId].input
	local sections, cur = {}, nil
	for _, v in ipairs(varList) do
		if v.section then
			cur = { name = v.section, vars = {} }
			sections[#sections + 1] = cur
		elseif v.var and cur then
			local control = tab.varControls[v.var]
			local shown = true
			if control and control.shown then local ok, s = pcall(control.shown, control); shown = ok and s ~= false end
			if shown then
				local opt = { var = v.var, type = v.type, label = StripEscapes(v.label or v.var):gsub(":$", ""), value = input[v.var],
					tooltip = type(v.tooltip) == "string" and StripEscapes(v.tooltip) or nil }
				if v.list then
					opt.list = {}
					for i, it in ipairs(v.list) do opt.list[i] = { val = it.val, label = StripEscapes(it.label) } end
				end
				cur.vars[#cur.vars + 1] = opt
			end
		end
	end
	return sections
end

function api.config_set(a)
	local tab = build().configTab
	tab.configSets[tab.activeConfigSetId].input[a.var] = a.value
	tab:UpdateControls()
	tab:AddUndoState()
	tab:BuildModList()
	recalc()
	return api.config()
end

-- ------------------------------------------------------------------ notes
-- PoB's own notes palette (NotesTab's colour buttons), so the UI never keeps its own copy of the colours
local NOTE_COLOURS = { "NORMAL", "MAGIC", "RARE", "UNIQUE", "FIRE", "COLD", "LIGHTNING", "CHAOS", "STRENGTH", "DEXTERITY", "INTELLIGENCE" }
function api.notes()
	local palette = {}
	for _, k in ipairs(NOTE_COLOURS) do
		if colorCodes[k] then palette[#palette + 1] = { name = k:sub(1, 1) .. k:sub(2):lower(), code = colorCodes[k] } end
	end
	palette[#palette + 1] = { name = "Default", code = "^7" }
	return { text = build().notesTab.controls.edit.buf, palette = palette }
end
function api.notes_set(a)
	build().notesTab.controls.edit:SetText(a.text)
	return { ok = true }
end

-- ------------------------------------------------------------------ calcs (PoB's own sections)
-- Same sections, rows and formatting as PoB's Calcs tab (Modules/CalcSections + formatCalcStr)
function api.calcs()
	local tab = build().calcsTab
	-- like PoB, the Calcs skill (skill_select scope "calcs") is independent from the sidebar's main skill
	local actor = tab.input.showMinion and tab.calcsEnv.minion or tab.calcsEnv.player
	local function check(obj) local ok, v = pcall(tab.CheckFlag, tab, obj); return ok and v end
	local sections = {}
	for si, sec in ipairs(tab.sectionList) do
		if sec.id ~= "SkillSelect" and check(sec) then
			local subs = {}
			for ui, sub in ipairs(sec.subSection) do
				local rows = {}
				for ri, rowData in ipairs(sub.data) do
					if rowData.label and check(rowData) then
						local vals, bd = {}, {}
						for ci, colData in ipairs(rowData) do
							if colData.format and check(colData) then
								local ok, text = pcall(formatCalcStr, colData.format, actor, colData)
								vals[#vals + 1] = ok and runs(text) or {}
								-- the cell has a PoB breakdown (mod sources / formula) when it carries breakdown/modName entries
								if colData[1] then bd[#vals] = { si, ui, ri, ci } end
							else
								vals[#vals + 1] = {}
							end
						end
						rows[#rows + 1] = { label = StripEscapes(rowData.label), values = vals, bd = next(bd) and bd or nil }
					end
				end
				if #rows > 0 then
					local extra
					if sub.data.extra then local ok, t = pcall(formatCalcStr, sub.data.extra, actor); extra = ok and StripEscapes(t) or nil end
					subs[#subs + 1] = { label = sub.label, extra = extra, rows = rows, collapsed = sub.defaultCollapsed or false }
				end
			end
			if #subs > 0 then sections[#sections + 1] = { id = sec.id, group = sec.group, subs = subs } end
		end
	end
	return sections
end

-- The headline numbers above the Calcs sections (after PoB Redux, MIT): the Calcs skill's damage, the build's
-- effective HP and the biggest hit of each type it survives. Same calc as the sections (PoB's CALCS environment).
-- The gems of the socket group the Calcs tab shows (its own pick, input.skill_number), for the icon strip above the
-- numbers (after PoB Redux's Calcs header); active = the gem of the skill the sections are computed for.
local function calcsGroupGems(tab)
	local n = tab.input.skill_number
	local g = build().skillsTab.socketGroupList[n]
	if not g then return nil end
	local active
	local list = g.displaySkillListCalcs
	local sk = list and list[g.mainActiveSkillCalcs or 1]
	local src = sk and sk.activeEffect and sk.activeEffect.srcInstance
	local gems = {}
	for i, gem in ipairs(g.gemList) do
		gems[i] = gemInfo(gem)
		if gem == src then active = i end
	end
	return { index = n, label = g.displayLabel or g.label or "", gems = gems, active = active }
end

function api.calcs_summary()
	local tab = build().calcsTab
	local env = tab.calcsEnv
	local p = env and env.player and env.player.output or {}
	local m = tab.input.showMinion and env and env.minion and env.minion.output or nil
	local off = m or p
	local hits = {}
	for _, dt in ipairs({ "Physical", "Fire", "Cold", "Lightning", "Chaos" }) do
		hits[#hits + 1] = { type = dt, v = finite(p[dt .. "MaximumHitTaken"]) }
	end
	return {
		minion = m ~= nil,
		dps = finite(off.CombinedDPS or off.TotalDPS), hit = finite(off.AverageHit or off.AverageDamage),
		speed = finite(off.Speed), crit = finite(off.CritChance), dot = finite(off.TotalDot),
		fullDps = finite((tab.mainOutput or {}).FullDPS),
		ehp = finite(p.TotalEHP), life = finite(p.Life), es = finite(p.EnergyShield), mana = finite(p.Mana),
		spirit = finite(p.Spirit), spiritFree = finite(p.SpiritUnreserved), hits = hits,
		group = calcsGroupGems(tab),
	}
end

function api.dispatch(method, argsJson)
	local fn = api[method]
	if not fn or method == "dispatch" then error("Método desconhecido: " .. tostring(method)) end
	local args = argsJson and argsJson ~= "" and json.decode(argsJson) or {}
	pob.launch.promptMsg = nil
	local res = json.encode(fn(args) or json.null)
	-- PoB catches errors inside its own frame and shows them as a prompt; report those instead of hiding them
	local msg = pob.launch.promptMsg
	if msg then
		pob.launch.promptMsg = nil
		error(StripEscapes(msg):match("In '%w+': ([^\n]+)") or StripEscapes(msg), 0)
	end
	return res
end

-- The engine's PoB keeps its settings in the app's data folder, so its "default" build path would point there;
-- make the default the desktop PoB2's Builds folder (the one this app shares), keeping any path the user chose.
if main.buildPath == main.defaultBuildPath then main.buildPath = pob2BuildsDir end
main.defaultBuildPath = pob2BuildsDir

-- ------------------------------------------------------------------ http (Guia do Exilado tools)
-- GET for the in-window tools (poe.ninja prices, GGG pages). Only these hosts, https only; the host sends a
-- generic User-Agent and honours UMBRA_OFFLINE.
local httpHosts = { ["poe.ninja"] = true, ["www.pathofexile.com"] = true, ["web.poecdn.com"] = true }
function api.http_get(a)
	local url = type(a.url) == "string" and a.url or ""
	-- the host must end at "/", "?", "#" or the end: no port, no userinfo ("https://poe.ninja@evil/")
	local host = url:match("^https://([%w%.%-]+)[/?#]") or url:match("^https://([%w%.%-]+)$")
	if not host or not httpHosts[host:lower()] then error("host não permitido: " .. url, 0) end
	local code, body, err = __host_http(url, nil, nil, true) -- no redirects: a 3xx could leave the allow-list
	if err and code == 0 then error("falha de rede: " .. tostring(err), 0) end
	return { status = code, body = body }
end

pob.api = api
-- Start on an empty build, like PoB's "New" button (the launcher boots into the build list).
api.new_build()

-- Imported characters can carry tattoos newer than the installed tree data; PoB would crash on them.
-- Skip unknown replacements (the node keeps its normal stats) instead of aborting the whole import.
do
	local PassiveSpec = assert(common.classes.PassiveSpec, "PassiveSpec not loaded")
	local replace = PassiveSpec.ReplaceNode
	PassiveSpec.ReplaceNode = function(self, old, newNode)
		if not newNode then
			ConPrintf("Skipping unknown node replacement: %s", tostring(old and old.name))
			return 1
		end
		return replace(self, old, newNode)
	end

	-- Characters from a league newer than the installed tree data (new class/ascendancy names) make PoB pick a
	-- tree version that does not exist ("<latest>_alternate") and leave the spec without a tree. Fall back to the
	-- newest installed tree and keep the build's class when the character's class is unknown.
	local importNodes = PassiveSpec.ImportFromNodeList
	-- PoB2 signature: weaponSets sits between the hash list and the overrides
	PassiveSpec.ImportFromNodeList = function(self, className, classId, ascendClassId, secondary, hashes, weaponSets, overrides, masteries, treeVersion)
		if treeVersion and not treeVersions[treeVersion] then
			ConPrintf("Unknown tree version %s, using %s", treeVersion, latestTreeVersion)
			treeVersion = latestTreeVersion
		end
		local tree = main:LoadTree(treeVersion or self.treeVersion)
		if className and tree and not (tree.classNameMap[className] or tree.ascendNameMap[className] or tree.internalAscendNameMap[className]) then
			ConPrintf("Unknown class %s, keeping the build's class", className)
			className, classId, ascendClassId = nil, self.curClassId or 0, 0
		end
		return importNodes(self, className, classId, ascendClassId, secondary, hashes, weaponSets, overrides, masteries, treeVersion)
	end

	-- A previous failed import can leave the active spec without a tree; rebuild it before importing again.
	local ImportTab = assert(common.classes.ImportTab, "ImportTab not loaded")
	local importTree = ImportTab.ImportPassiveTreeAndJewels
	ImportTab.ImportPassiveTreeAndJewels = function(self, ...)
		if not self.build.spec.tree then self.build.spec:Init(latestTreeVersion) end
		return importTree(self, ...)
	end
end

