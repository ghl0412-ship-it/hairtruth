@echo off
chcp 65001 >nul
rem 이 파일을 더블클릭하면 연습 계정과 가상 접수 내역 두 건이 있는 새 창이 열린다.
cd /d "%~dp0"
if exist "%ProgramFiles%\nodejs\node.exe" (
  "%ProgramFiles%\nodejs\node.exe" server\preview-member.cjs
) else (
  node server\preview-member.cjs
)
rem 열리지 않은 경우에만 안내를 읽을 수 있도록 잠시 기다린다.
if errorlevel 1 pause
