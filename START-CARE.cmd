@echo off
chcp 65001 >nul
title HairTruth - Care Preview
cd /d "%~dp0"
if exist "%ProgramFiles%\nodejs\node.exe" (
  "%ProgramFiles%\nodejs\node.exe" server\care-preview.cjs
) else (
  node server\care-preview.cjs
)
if errorlevel 1 pause
