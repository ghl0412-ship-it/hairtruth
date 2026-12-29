@echo off
chcp 65001 >nul
title HairTruth - STEP 3
rem 이 PC에서만 회원과 승인 내역을 보관하는 개발판을 시작합니다.
cd /d "%~dp0"
if exist "%ProgramFiles%\nodejs\node.exe" (
  "%ProgramFiles%\nodejs\node.exe" server\care-preview.cjs --step3
) else (
  node server\care-preview.cjs --step3
)
if errorlevel 1 pause
