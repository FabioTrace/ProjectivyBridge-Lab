@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoLogo -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0ProjectivyBridge-Lab.ps1"
if errorlevel 1 (
  echo.
  echo O laboratorio foi encerrado com erro. Veja a mensagem acima.
  pause
)
endlocal
