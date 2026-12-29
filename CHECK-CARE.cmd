@echo off
chcp 65001 >nul
title HairTruth - Care QA
cd /d "%~dp0"
echo 서울 전용 서버 검사입니다. 키나 비밀번호를 입력하지 마세요.
if exist "%ProgramFiles%\nodejs\node.exe" (
  "%ProgramFiles%\nodejs\node.exe" server\check-care.cjs --seoul
) else (
  node server\check-care.cjs --seoul
)
if errorlevel 1 (
  echo 검사 미완료. 표시된 단계를 확인하세요.
  pause
  exit /b 1
)
echo 자동 검사 완료. 서울 서버에 남은 데이터는 별도로 확인합니다.
pause
