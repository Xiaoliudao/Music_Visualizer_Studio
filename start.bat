@echo off
setlocal
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
where node.exe >nul 2>&1
if errorlevel 1 goto no_node
node scripts\launch.mjs %*
if errorlevel 1 goto failed
popd
exit /b 0

:no_node
echo Install Node.js 22.18 or later with npm, reopen this window, then run start.bat.
:failed
echo Music Visualizer Studio could not start. See the diagnostic above.
pause
popd
exit /b 1
