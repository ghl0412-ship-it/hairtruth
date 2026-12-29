@echo off
chcp 65001 >nul
title HairTruth - Local practice
rem 이 실행 파일은 연습용 회원과 검수자를 준비합니다. 운영 서버는 사용하지 않습니다.
cd /d "%~dp0"
if exist "%ProgramFiles%\nodejs\node.exe" (
  "%ProgramFiles%\nodejs\node.exe" server\user-test.cjs "%~1"
) else (
  node server\user-test.cjs "%~1"
)
if errorlevel 1 (
  if /i not "%~1"=="--check" pause
  exit /b 1
)
