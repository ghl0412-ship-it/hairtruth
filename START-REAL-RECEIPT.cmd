@echo off
chcp 65001 >nul
rem 개인 영수증을 확인하는 오프라인 창만 연다. 서버나 임시 DB를 실행하지 않는다.
title HairTruth - Offline Receipt
cd /d "%~dp0"
if exist "%ProgramFiles%\nodejs\node.exe" (
  "%ProgramFiles%\nodejs\node.exe" server\real-receipt.cjs
) else (
  node server\real-receipt.cjs
)
if errorlevel 1 pause
