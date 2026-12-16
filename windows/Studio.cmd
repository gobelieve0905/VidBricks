@echo off
setlocal
if /i "%~1"=="-InspectProject" goto inspect
if not exist "%~dp0Studio.exe" goto missing
start "" "%~dp0Studio.exe"
exit /b %errorlevel%

:inspect
"%~dp0runtime\node.exe" "%~dp0workspace.mjs" inspect "%~2"
exit /b %errorlevel%

:missing
echo Studio.exe is missing. Extract the entire ZIP before starting Studio.
pause
exit /b 1
