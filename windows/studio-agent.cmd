@echo off
setlocal
set "PATH=%~dp0runtime;%PATH%"
set "npm_execpath=%~dp0npm\bin\npm-cli.js"
"%~dp0runtime\node.exe" "%~dp0agent\bin.mjs" %*
