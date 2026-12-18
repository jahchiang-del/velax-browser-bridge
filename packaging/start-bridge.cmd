@echo off
chcp 65001 >nul
cd /d "%~dp0server"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   没有找到 Node.js。请先安装 Node.js 18+： https://nodejs.org/
  echo.
  pause
  exit /b 1
)
echo.
echo   启动 Velax Browser Bridge ... 关掉这个窗口即停止本地桥。
echo.
node server.js
pause
