@echo off
chcp 65001 >nul
title Mocap en casa
rem Doble clic para arrancar. Cierra esta ventana para apagar la página.
cd /d "%~dp0"
set "PATH=%USERPROFILE%\node-v22.24.0-win-x64;%PATH%"

where node >nul 2>nul
if errorlevel 1 (
  echo No encuentro Node.js en %USERPROFILE%\node-v22.24.0-win-x64
  echo Revisa que la carpeta siga ahí.
  pause
  exit /b 1
)

if not exist node_modules (
  echo Instalando dependencias por primera vez...
  call npm.cmd install
  if errorlevel 1 (
    echo La instalación falló. Revisa la conexión a internet.
    pause
    exit /b 1
  )
)

echo Arrancando Mocap en casa. El navegador se abrirá solo.
echo Para apagarla, cierra esta ventana.
echo.
call npm.cmd run dev
echo.
echo La página se detuvo.
pause
