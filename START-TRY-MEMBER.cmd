@echo off
setlocal
chcp 65001 >nul
rem 이 파일을 열 때마다 회원 한 명이 쓸 새 연습 공간을 만든다.
cd /d "%~dp0"
rem 자동 확인에는 별도의 화면을 띄우지 않는다.
set "mode="
if /i "%~1"=="--check" set "mode=--check"
if exist "%ProgramFiles%\nodejs\node.exe" (
  "%ProgramFiles%\nodejs\node.exe" server\try-member.cjs %mode%
) else (
  node server\try-member.cjs %mode%
)
rem 창을 닫으면 연습 자료를 지운다. 오류가 있을 때만 안내를 읽을 시간을 준다.
if errorlevel 1 (
  if not defined mode pause
  exit /b 1
)
