@echo off
cd /d "%~dp0\.."
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:3737/api/health' -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } } catch { exit 1 }"
if %errorlevel% neq 0 (
  wscript.exe "%~dp0start-background.vbs"
  timeout /t 2 /nobreak >nul
)
start "" "http://localhost:3737"
