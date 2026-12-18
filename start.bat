@echo off

rem One-click launcher: starts backend + frontend hidden, opens the web UI in an app window.
rem Closing that window stops all services.
rem Keep this file pure ASCII: non-ASCII bytes make cmd.exe mis-parse the batch.
start "" powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0launch.ps1"
exit /b
