# Olho Certo - parar o banco (Windows / PowerShell 5.1)
#
# Para os containers do docker-compose.yml desta pasta (o banco).
# A API e o web rodam nas janelas que o iniciador abriu: feche essas
# janelas (ou aperte Ctrl+C nelas) para parar os dois.
# Textos sem acento de proposito (PowerShell 5.1 sem BOM le como ANSI).

$ErrorActionPreference = "Continue"

$root = $PSScriptRoot
if ([string]::IsNullOrEmpty($root)) { $root = (Get-Location).Path }
Set-Location $root

Write-Host "=== Olho Certo - parar ===" -ForegroundColor Green
Write-Host "Pasta do projeto: $root"
Write-Host ""

if (-not (Test-Path (Join-Path $root "docker-compose.yml"))) {
    Write-Host "ERRO: nao achei o docker-compose.yml aqui. Coloque este arquivo na raiz do projeto." -ForegroundColor Red
    [void](Read-Host "Pressione Enter para fechar")
    exit 1
}

if ($null -eq (Get-Command docker -ErrorAction SilentlyContinue)) {
    Write-Host "Docker nao encontrado nesta maquina - nada para parar aqui." -ForegroundColor Yellow
    Write-Host "Se ele foi desinstalado, baixe em https://www.docker.com/products/docker-desktop"
} else {
    & docker compose version 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) {
        Write-Host "Parando os containers (docker compose stop)..."
        & docker compose stop
    } elseif ($null -ne (Get-Command docker-compose -ErrorAction SilentlyContinue)) {
        Write-Host "Parando os containers (docker-compose stop)..."
        & docker-compose stop
    } else {
        Write-Host "Docker sem o Compose (nem 'docker compose' nem 'docker-compose'). Atualize o Docker Desktop." -ForegroundColor Yellow
        [void](Read-Host "Pressione Enter para fechar")
        exit 1
    }

    if ($LASTEXITCODE -ne 0) {
        Write-Host "O Docker nao respondeu ao stop. Se o Docker Desktop ja estiver fechado, o banco ja esta parado." -ForegroundColor Yellow
    } else {
        Write-Host "Banco parado. Os dados ficam guardados no volume do Docker." -ForegroundColor Green
    }
}

Write-Host ""
Write-Host "Lembrete: a API e o web nao param por aqui."
Write-Host "Feche as janelas 'Olho Certo - API' e 'Olho Certo - Web' (ou Ctrl+C nelas)."
[void](Read-Host "Pressione Enter para fechar")
