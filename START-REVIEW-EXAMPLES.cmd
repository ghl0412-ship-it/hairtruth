@echo off
chcp 65001 >nul
rem 확인을 마친 공개용 금액표 두 장으로만 이 PC에서 검수 연습을 시작한다.
cd /d "%~dp0"
if exist "%ProgramFiles%\nodejs\node.exe" (
  "%ProgramFiles%\nodejs\node.exe" server\preview-reviewer.cjs --reference
) else (
  node server\preview-reviewer.cjs --reference
)
rem 참고 자료가 없는 PC에서는 기존 연습 창으로 바꾸는 방법을 알려 준다.
if errorlevel 1 (
  echo 참고 자료가 없으면 START-REVIEWER-PREVIEW.cmd로 가상 영수증 연습을 열 수 있어요.
  pause
  exit /b 1
)
