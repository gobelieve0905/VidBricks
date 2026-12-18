@echo off
setlocal
if /i "%~1"=="-InspectProject" goto inspect
if not exist "%~dp0VidBricks.exe" goto missing
start "" "%~dp0VidBricks.exe"
exit /b %errorlevel%

:inspect
"%~dp0runtime\node.exe" "%~dp0workspace.mjs" inspect "%~2"
exit /b %errorlevel%

:missing
echo VidBricks.exe is missing. Extract the entire ZIP before starting VidBricks.
pause
exit /b 1
