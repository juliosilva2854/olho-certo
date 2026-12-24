@echo off
title Olho Certo - painel
rem Painel interativo do Olho Certo: status, logs e comandos numa
rem tela so (scripts\painel.mjs, Node puro). Dois cliques aqui.
rem %~dp0 e a pasta deste .bat, onde quer que o projeto esteja.
rem chcp 65001 = UTF-8, para os acentos do painel sairem certos.
chcp 65001 >nul
where node >nul 2>&1
if not errorlevel 1 goto executar
echo Node.js nao encontrado nesta maquina.
echo Instale o Node.js 24 LTS em https://nodejs.org e tente de novo.
echo Na primeira vez, rode tambem o iniciar-olho-certo.bat: ele cria
echo o .env, instala as dependencias e sobe o banco.
pause
exit /b 1
:executar
node "%~dp0scripts\painel.mjs" %*
set "CODIGO=%ERRORLEVEL%"
if "%CODIGO%"=="0" exit /b 0
echo.
echo O painel fechou com erro (codigo %CODIGO%). Veja a mensagem acima.
pause
exit /b %CODIGO%
