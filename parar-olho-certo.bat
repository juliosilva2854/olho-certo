@echo off
title Olho Certo - parar
rem Para o banco a partir da pasta deste .bat (%~dp0), sem caminho fixo.
where powershell >nul 2>&1
if errorlevel 1 (
    echo PowerShell nao encontrado nesta maquina. Ele ja vem no Windows;
    echo se foi removido, reative em "Ativar ou desativar recursos do Windows".
    pause
    exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0parar-olho-certo.ps1" %*
exit /b %ERRORLEVEL%
