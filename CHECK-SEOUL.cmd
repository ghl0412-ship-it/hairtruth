@echo off
chcp 65001 >nul
title HairTruth - Seoul
cd /d "%~dp0"
if not exist "server\browser-check.cjs" (
  echo 헤어트루스 프로젝트 폴더에서 실행하세요.
  pause
  exit /b 1
)
echo 서울 시험 서버에만 가상 자료로 가입, 접수, 검수, 탈퇴를 검사합니다.
echo 서버 주소 확인 후 시험용 비밀 키를 이 창에만 입력하세요. 중단하려면 Ctrl+C를 누르세요.
if exist "%ProgramFiles%\nodejs\node.exe" (
  "%ProgramFiles%\nodejs\node.exe" server\browser-check.cjs --seoul
) else (
  node server\browser-check.cjs --seoul
)
if errorlevel 1 (
  echo 서울 직접 연결 검사를 마치지 못했습니다. 위 안내를 확인하세요.
  pause
  exit /b 1
)
echo 서울 시험 서버 검사 성공. 시험 계정 3개 삭제를 확인했습니다.
pause
