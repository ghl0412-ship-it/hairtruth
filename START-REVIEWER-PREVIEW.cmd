@echo off
chcp 65001 >nul
rem 가상 영수증 두 건이 있는 검수자 전용 연습 창을 연다. 운영 서버에 연결하지 않는다.
cd /d "%~dp0"
if exist "%ProgramFiles%\nodejs\node.exe" (
  "%ProgramFiles%\nodejs\node.exe" server\preview-reviewer.cjs
) else (
  node server\preview-reviewer.cjs
)
rem 시작하지 못한 경우에만 오류를 볼 수 있게 잠시 기다린다.
if errorlevel 1 (
  pause
  exit /b 1
)
