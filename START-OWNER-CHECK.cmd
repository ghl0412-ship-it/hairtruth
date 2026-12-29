@echo off
chcp 65001 >nul
title HairTruth - Owner review
rem 이 PC에서만 연습한다. 세 탭을 모두 닫으면 연습 내역도 정리한다.
cd /d "%~dp0"
if exist "%ProgramFiles%\nodejs\node.exe" (
  "%ProgramFiles%\nodejs\node.exe" server\owner-check.cjs "%~1"
) else (
  node server\owner-check.cjs "%~1"
)
if errorlevel 1 (
  if /i not "%~1"=="--check" pause
  exit /b 1
)
