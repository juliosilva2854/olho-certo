@echo off
title Olho Certo - iniciador
rem %~dp0 e a pasta deste .bat, onde quer que o projeto esteja.
rem PowerShell pelo caminho padrao do Windows; o where so vale para
rem nome simples no PATH (where com caminho completo falha).
set "PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if exist "%PS%" goto executar
set "PS=powershell"
where powershell >nul 2>&1
if not errorlevel 1 goto executar
echo PowerShell nao encontrado nesta maquina. Ele ja vem no Windows;
echo se foi removido, reative em "Ativar ou desativar recursos do Windows".
pause
exit /b 1
:executar
"%PS%" -NoProfile -ExecutionPolicy Bypass -File "%~dp0iniciar-olho-certo.ps1" %*
exit /b %ERRORLEVEL%
