@echo off
setlocal
set "STUDIO_PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
"%STUDIO_PS%" -NoLogo -NoProfile -NonInteractive -STA -ExecutionPolicy RemoteSigned -File "%~dp0Studio.ps1" %*
if not errorlevel 1 exit /b 0
if not "%~1"=="" exit /b 1
echo.
echo Studio could not start. Extract the entire ZIP before running Studio.cmd.
echo If Windows blocks Studio.ps1, unblock the trusted ZIP in Properties and extract it again.
pause
exit /b 1
