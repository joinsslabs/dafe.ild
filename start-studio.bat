@echo off
title Dafeild Studio + MCP Hub
if not exist "%~dp0node_modules" call npm install --prefix "%~dp0."
echo Starting Dafeild Studio on http://localhost:3456 ...
start http://localhost:3456
node "%~dp0server.js"
pause
