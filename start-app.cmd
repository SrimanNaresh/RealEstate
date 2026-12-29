@echo off
rem Double-click to run PromoterDesk on this PC. It keeps running until its (minimised) window is closed.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. & pause & exit /b 1)
start "PromoterDesk - keep open" /min node start-app.mjs %*
