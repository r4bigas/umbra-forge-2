@echo off
rem Builds lua51.lib (import library) from Path of Building's own lua51.dll. Run once, from any shell.
setlocal
call "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" >nul 2>nul
set DLL=%APPDATA%\Path of Building Community (PoE2)\lua51.dll
if not "%POB_DIR%"=="" set DLL=%POB_DIR%\lua51.dll
cd /d "%~dp0"
dumpbin /exports "%DLL%" > exports.txt
powershell -NoProfile -Command "$t = Get-Content exports.txt; $i = [array]::IndexOf(($t | %% { $_.Trim().StartsWith('ordinal') }), $true); 'LIBRARY lua51','EXPORTS' + ($t[($i+1)..($t.Length-1)] | ? { $_ -match '^\s+\d+\s+[0-9A-F]+\s+[0-9A-F]+\s+(\S+)' } | %% { $Matches[1] }) | Set-Content lua51.def"
lib /nologo /def:lua51.def /out:lua51.lib /machine:x64
del exports.txt lua51.exp 2>nul
