@echo off
chcp 65001 >nul
title HairTruth - Local
cd /d "%~dp0"
if not exist "server\launch.cjs" (
  echo 프로젝트 폴더 안의 START-LOCAL.cmd를 실행하세요.
  pause
  exit /b 1
)
if exist "%ProgramFiles%\nodejs\node.exe" (
  "%ProgramFiles%\nodejs\node.exe" server\launch.cjs
) else (
  node server\launch.cjs
)
if errorlevel 1 pause
