@echo off
chcp 65001 >nul
title HairTruth - Cloud Test
cd /d "%~dp0"
echo 서울 초대 전용 시험 검사입니다. API 키나 비밀번호를 입력하지 마세요.
if exist "%ProgramFiles%\nodejs\node.exe" (
  "%ProgramFiles%\nodejs\node.exe" server\check-cloud.cjs --seoul
) else (
  node server\check-cloud.cjs --seoul
)
if errorlevel 1 (
  echo 검사를 마치지 못했습니다. 표시된 단계를 확인하세요.
  pause
  exit /b 1
)
echo 검사 완료. Supabase에서 시험 자료 정리 여부를 별도로 확인하세요.
pause
