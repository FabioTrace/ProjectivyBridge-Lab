@echo off
setlocal
cd /d "%~dp0"
title ProjectivyBridge Lab - Compilador da Sonda
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Compilar-Sonda.ps1"
set "RC=%ERRORLEVEL%"
echo.
if not "%RC%"=="0" echo A compilacao nao foi concluida. Veja os detalhes acima.
pause
exit /b %RC%
