@echo off
:: Double-click to start every service. The same as: npm run start-all
cd /d "%~dp0"
node scripts\start-all.js
if errorlevel 1 pause
