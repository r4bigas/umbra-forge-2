-- Headless host for Path of Building Community's Lua engine.
-- Replaces the SimpleGraphic runtime (window, renderer, input) with no-op stubs so PoB's own
-- Modules/Classes run unchanged: every calculation, item, gem and config option is PoB's.
-- The Rust host sets the working directory to the PoB install and provides:
--   __host_inflate(str), __host_deflate(str), __host_user_dir (string), __host_time() (ms),
--   __host_overrides (path -> text), __host_overrides_version, __host_pob_version (strings, may be nil)

arg = {} -- command-line args (PoB checks them for a build path)

local callbacks = {}
local mainObject

function SetCallback(name, fn) callbacks[name] = fn end
function GetCallback(name) return callbacks[name] end
function SetMainObject(obj) mainObject = obj end
local function runCallback(name, ...)
	if callbacks[name] then return callbacks[name](...) end
	if mainObject and mainObject[name] then return mainObject[name](mainObject, ...) end
end

-- Image handles (never drawn)
local imageHandle = {}
imageHandle.__index = imageHandle
function NewImageHandle() return setmetatable({}, imageHandle) end
function imageHandle:Load() self.valid = true end
function imageHandle:Unload() self.valid = false end
function imageHandle:IsValid() return self.valid end
function imageHandle:SetLoadingPriority() end
function imageHandle:ImageSize() return 1, 1 end

-- Rendering
function RenderInit() end
function GetScreenSize() return 1920, 1080 end
function GetVirtualScreenSize() return 1920, 1080 end
function GetScreenScale() return 1 end
function GetDPIScaleOverridePercent() return 1 end
function SetDPIScaleOverridePercent() end
function SetClearColor() end
function SetDrawLayer() end
-- Draw capture: while __draw is a table, strings and solid rectangles are recorded so PoB's drawn-only
-- screens (Compare) can be reproduced by the UI. Outside a capture every draw call is a no-op.
__draw = nil
local function hex(r, g, b, a)
	return string.format("#%02x%02x%02x%02x", math.floor((r or 1) * 255 + 0.5), math.floor((g or 1) * 255 + 0.5),
		math.floor((b or 1) * 255 + 0.5), math.floor((a or 1) * 255 + 0.5))
end
local codeHex = { ["0"] = "#000000ff", ["1"] = "#ff4040ff", ["2"] = "#40ff40ff", ["3"] = "#6060ffff", ["4"] = "#ffff40ff",
	["5"] = "#ff40ffff", ["6"] = "#40ffffff", ["7"] = "#ffffffff", ["8"] = "#b4b4b4ff", ["9"] = "#808080ff" }
function SetViewport(x, y, w, h)
	local d = __draw
	if d then d.vx, d.vy, d.vw = x or 0, y or 0, w or d.width end
end
function SetDrawColor(r, g, b, a)
	local d = __draw
	if not d then return end
	if type(r) == "string" then
		local x = r:match("^%^x(%x%x%x%x%x%x)")
		d.color = x and "#" .. x:lower() .. "ff" or codeHex[r:match("^%^(%d)") or "7"] or "#ffffffff"
	else
		d.color = hex(r, g, b, a)
	end
end
function DrawImage(handle, x, y, w, h)
	local d = __draw
	if d and not handle and w and h and w > 0 and h > 0 then
		d.items[#d.items + 1] = { t = "r", x = d.vx + x, y = d.vy + y, w = w, h = h, c = d.color }
	end
end
function DrawImageRotated() end
function DrawImageQuad() end
function DrawString(x, y, align, height, font, text)
	local d = __draw
	if not d or text == nil or text == "" then return end
	local vw = d.vw or d.width
	local ax, m = d.vx + x, "l"
	if align == "RIGHT_X" then m = "r"
	elseif align == "CENTER_X" then m = "c"
	elseif align == "CENTER" then ax, m = d.vx + vw / 2 + x, "c"
	elseif align == "RIGHT" then ax, m = d.vx + vw - x, "r" end
	d.items[#d.items + 1] = { t = "s", x = ax, y = d.vy + y, m = m, h = height, f = font, c = d.color, s = tostring(text) }
end
-- Real-ish text widths only while capturing (layouts that measure text need them); elsewhere PoB keeps the old behaviour.
function DrawStringWidth(height, font, text)
	if not __draw then return 1 end
	local longest = 0 -- like SimpleGraphic: a multi-line string is as wide as its widest line
	for line in (StripEscapes(tostring(text or "")) .. "\n"):gmatch("([^\n]*)\n") do longest = math.max(longest, #line) end
	return math.floor(longest * height * (font == "FIXED" and 0.6 or 0.52) + 0.5)
end
function DrawStringCursorIndex() return 0 end
function StripEscapes(text) return (text:gsub("%^%d", ""):gsub("%^x%x%x%x%x%x%x", "")) end
function GetAsyncCount() return 0 end

-- System
function NewFileSearch() end
function SetWindowTitle() end
function SetForeground() end
function GetCursorPos() return 0, 0 end
function SetCursorPos() end
function ShowCursor() end
function IsKeyDown() return false end
function Copy(text) __clipboard = text end -- picked up by api.lua and copied by the UI
function Paste() return "" end
function Inflate(data) return __host_inflate(data) end
function Deflate(data) return __host_deflate(data) end
function GetTime() return __host_time() end
function GetScriptPath() return "." end
-- Distinct from GetScriptPath so Main.lua never takes its "standalone" branch (userPath "./" = the install);
-- PoB2 only uses the runtime path for self-updates, which the host refuses.
function GetRuntimePath() return __host_user_dir end
-- Without a trailing slash, like SimpleGraphic: Main.lua appends "/Path of Building (PoE2)/".
function GetUserPath() return (__host_user_dir:gsub("/$", "")) end
function MakeDir(path) __host_mkdir(path) end -- no console window in the GUI app
function RemoveDir() end
function SetWorkDir() end
function GetWorkDir() return "." end
-- Sub-scripts: the Rust host runs only PoB2's own LaunchServer.lua (the OAuth return server) in a worker thread and
-- refuses every other script (self-update checks, uploads, etc.), so the app never modifies the PoB install.
function LaunchSubScript(script, funcList, subList, ...)
	if type(script) ~= "string" then return nil end
	return __host_subscript_launch(script, ...)
end
function AbortSubScript() end
function IsSubScriptRunning(id) return __host_subscript_running(id) end
function GetCloudProvider() return nil, nil, nil end
function ConPrintf(fmt, ...) io.stderr:write(string.format(fmt, ...), "\n") end
function ConPrintTable() end
function ConExecute() end
function ConClear() end
function SpawnProcess() end
function OpenURL(url) __open_url = url end
function SetProfiling() end
function Restart() end
function Exit() end
function TakeScreenshot() end

-- Override layer: on patch day, files shipped in engine/overrides/ (__host_overrides: PoB-relative path -> text)
-- replace PoB's own, but only while overrides/VERSION is newer than the installed PoB. The install is never written.
local function versionParts(v)
	local t = {}
	for n in tostring(v):gmatch("%d+") do t[#t + 1] = tonumber(n) end
	return t
end
local function versionNewer(a, b)
	local pa, pb = versionParts(a), versionParts(b)
	for i = 1, math.max(#pa, #pb) do
		local x, y = pa[i] or 0, pb[i] or 0
		if x ~= y then return x > y end
	end
	return false
end
local overrideActive = __host_overrides_version ~= nil and versionNewer(__host_overrides_version, __host_pob_version or "0")
local overrideServed = {}
function overrideFor(path)
	if not overrideActive or type(path) ~= "string" then return nil end
	local key = path:gsub("\\", "/"):gsub("^%./", "")
	local text = __host_overrides[key]
	if text then overrideServed[key] = true end
	return text
end
function __override_state()
	local served = {}
	for k in pairs(overrideServed) do served[#served + 1] = k end
	table.sort(served)
	return { version = __host_overrides_version, active = overrideActive and true or false, served = served }
end

-- In-memory read-only file with the read formats PoB uses.
local function textFile(text)
	local pos = 1
	local f = {}
	function f:read(fmt)
		if type(fmt) == "number" then
			if pos > #text then return nil end
			local r = text:sub(pos, pos + fmt - 1); pos = pos + fmt; return r
		end
		fmt = tostring(fmt or "l"):gsub("^%*", ""):sub(1, 1)
		if fmt == "a" then local r = text:sub(pos); pos = #text + 1; return r end
		if pos > #text then return nil end
		local e = text:find("\n", pos, true) or #text + 1
		local r = text:sub(pos, fmt == "L" and e or e - 1)
		pos = e + 1
		return r
	end
	function f:lines() return function() return self:read("l") end end
	function f:close() end
	return f
end
-- Write guard: the working directory is the PoB install, so any relative write, delete or rename would land in
-- it (first.run, Settings.xml, Data/*.bin caches, ../<league>_currency_values.json). Absolute paths (builds
-- folder, app user dir) are untouched.
local function isRelative(path)
	return type(path) == "string" and not path:match("^%a:[/\\]") and not path:match("^[/\\]")
end
local rawOpen, rawRemove, rawRename = io.open, os.remove, os.rename
io.open = function(path, mode)
	mode = mode or "r"
	-- TradeQuery caches currency rates next to the install (../<league>_currency_values.json): keep it in the app user dir
	local currency = type(path) == "string" and path:gsub("\\", "/"):match("^%.%./([^/]+_currency_values%.json)$")
	if currency then return rawOpen(__host_user_dir .. currency, mode) end
	if isRelative(path) and (mode:match("[wa+]") or path:gsub("\\", "/"):gsub("^%./", "") == "first.run") then
		return nil, "read-only: " .. path
	end
	local text = mode:match("^rb?$") and overrideFor(path)
	if text then return textFile(text) end
	return rawOpen(path, mode)
end
os.remove = function(path)
	if isRelative(path) then return nil, "read-only: " .. tostring(path) end
	return rawRemove(path)
end
os.rename = function(from, to)
	if isRelative(from) or isRelative(to) then return nil, "read-only: " .. tostring(from) end
	return rawRename(from, to)
end
local rawLoadfile, rawDofile = loadfile, dofile
function loadfile(path, ...)
	local text = overrideFor(path)
	if text then return loadstring(text, "@" .. path) end
	return rawLoadfile(path, ...)
end
function dofile(path)
	local fn, err = loadfile(path)
	if not fn then error(err, 2) end
	return fn()
end
-- A TreeData/<ver>/tree.lua that GameVersions.lua does not list becomes a known, latest tree.
local function registerOverrideTrees()
	if not overrideActive then return end
	local added = {}
	for key in pairs(__host_overrides) do
		local v = key:match("^TreeData/(%d+_%d+)/tree%.lua$")
		if v and not treeVersions[v] then added[#added + 1] = v end
	end
	if #added == 0 then return end -- keep PoB's own latestTreeVersion
	table.sort(added)
	for _, v in ipairs(added) do
		local major, minor = v:match("(%d+)_(%d+)")
		table.insert(treeVersionList, v)
		-- PoB compares .num as a decimal (3.30 == 3.3 sorts below 3.29), so keep it just above the previous tree
		treeVersions[v] = { display = major .. "." .. minor, num = treeVersions[treeVersionList[#treeVersionList - 1]].num + minor / 10000,
			url = "https://www.pathofexile.com/passive-skill-tree/" .. major .. "." .. minor .. ".0/" }
	end
	latestTreeVersion = treeVersionList[#treeVersionList]
end

function LoadModule(fileName, ...)
	if not fileName:match("%.lua$") then fileName = fileName .. ".lua" end
	local fn, err = loadfile(fileName)
	if not fn then error("LoadModule() error loading '" .. fileName .. "': " .. err) end
	if fileName == "GameVersions.lua" then
		local r = { fn(...) }
		registerOverrideTrees()
		return unpack(r)
	end
	return fn(...)
end
function PCall(fn, ...)
	local ret = { pcall(fn, ...) }
	if ret[1] then table.remove(ret, 1); return nil, unpack(ret) end
	return ret[2]
end
function PLoadModule(fileName, ...)
	if not fileName:match("%.lua$") then fileName = fileName .. ".lua" end
	local fn, err = loadfile(fileName)
	if not fn then return "PLoadModule() error loading '" .. fileName .. "': " .. err end
	return PCall(fn, ...)
end

local rawRequire = require
function require(name)
	if name == "lcurl.safe" then return nil end -- no network from the engine
	return rawRequire(name)
end

dofile("Launch.lua")
-- PoB downloads through lcurl in a sub-script thread; here they go through the Rust host (blocking), and the
-- callback runs on the next frame, as PoB's own async download would (PoB2's Trader sets up controls after the call).
local pendingDownloads = {}
mainObject.DownloadPage = function(self, url, callback, params)
	params = params or {}
	local code, body, err, header = __host_http(url, params.header, params.body)
	if not err and code ~= 200 then err = "Response code: " .. tostring(code) end
	if not err and #body == 0 then err = "No data returned" end
	pendingDownloads[#pendingDownloads + 1] = function() callback({ header = header or "", body = body }, err) end
end
runCallback("OnInit")
runCallback("OnFrame")
if mainObject.promptMsg then error("PoB startup failed: " .. tostring(mainObject.promptMsg)) end

-- deliver finished sub-scripts the way SimpleGraphic does (OnSubFinished / OnSubError), then run a frame
local function pollSubScripts()
	local done = pendingDownloads
	pendingDownloads = {}
	-- one failing callback must not drop the others; the first error is raised after all have run
	local firstErr
	for _, cb in ipairs(done) do
		local ok, err = pcall(cb)
		if not ok and not firstErr then firstErr = err end
	end
	for _, r in ipairs(__host_subscript_poll()) do
		if mainObject.subScripts and mainObject.subScripts[r.id] then
			if r.ok then mainObject:OnSubFinished(r.id, unpack(r.values, 1, r.values.n))
			else mainObject:OnSubError(r.id, r.err) end
		end
	end
	if firstErr then error(firstErr, 0) end
end
pob = { launch = mainObject, frame = function() pollSubScripts(); runCallback("OnFrame") end,
	busy = function() return next(mainObject.subScripts or {}) ~= nil or #pendingDownloads > 0 end }
