@echo off
chcp 65001 >nul
title HairTruth - Offline Receipt Check
cd /d "%~dp0"
if exist "%ProgramFiles%\nodejs\node.exe" (
  "%ProgramFiles%\nodejs\node.exe" server\receipt-lab.cjs
) else (
  node server\receipt-lab.cjs
)
if errorlevel 1 pause
