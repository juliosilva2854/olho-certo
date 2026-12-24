# Olho Certo - parar tudo (Windows / PowerShell 5.1)
#
# Encerra a API e o web que o iniciador subiu em segundo plano (pelos
# PIDs salvos em logs\api.pid, logs\web.pid e logs\admin.pid; se o
# arquivo sumiu, procura quem esta nas portas 3333/5173/5174 e so encerra se for processo deste
# projeto) e para o banco no Docker (os dados ficam no volume).
# Se outro container continuar na porta 5432 (copia antiga do
# projeto), avisa no fim, sem parar nada de outra pasta sozinho.
# Textos sem acento de proposito (PowerShell 5.1 sem BOM le como ANSI).

$ErrorActionPreference = "Continue"

$root = $PSScriptRoot
if ([string]::IsNullOrEmpty($root)) { $root = (Get-Location).Path }
Set-Location $root
$logDir = Join-Path $root "logs"

Write-Host "=== Olho Certo - parar ===" -ForegroundColor Green
Write-Host "Pasta do projeto: $root"
Write-Host ""

function Parar-PeloPid {
    param([string]$Nome, [string]$Base)
    $pidFile = Join-Path $logDir "$Base.pid"
    if (-not (Test-Path $pidFile)) { return $false }
    $linhaPid = (Get-Content $pidFile -ErrorAction SilentlyContinue |
        Select-Object -First 1)
    Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
    # Formato novo: "PID;horario-de-inicio". Confere os dois antes de
    # encerrar: numero de PID e reusado pelo Windows, e matar pelo
    # numero sozinho podia encerrar programa de outra pessoa.
    $partes = "$linhaPid" -split ';'
    $pidSalvo = $partes[0].Trim()
    if ($pidSalvo -notmatch '^\d+$') { return $false }
    $processo = Get-Process -Id ([int]$pidSalvo) -ErrorAction SilentlyContinue
    if (-not $processo) {
        Write-Host "$Nome ja estava parado (PID $pidSalvo nao existe mais)."
        return $true
    }
    if ($partes.Count -ge 2 -and $partes[1].Trim() -match '^\d+$') {
        $inicioSalvo = [long]$partes[1].Trim()
        $inicioReal = $processo.StartTime.ToUniversalTime().Ticks
        if ([Math]::Abs($inicioReal - $inicioSalvo) -gt 20000000) {
            Write-Host "$Nome : o PID $pidSalvo agora e de outro processo (comecou em outro horario). Nao vou encerrar nada por ele." -ForegroundColor Yellow
            return $false
        }
    } elseif ($processo.ProcessName -notin @("cmd", "node")) {
        # Arquivo antigo (so o numero): so encerra se parecer o servico.
        Write-Host "$Nome : o PID $pidSalvo e do processo '$($processo.ProcessName)', nao parece o Olho Certo. Nao vou encerrar." -ForegroundColor Yellow
        return $false
    }
    Write-Host "Encerrando $Nome (PID $pidSalvo e processos filhos)..."
    & taskkill.exe /PID $pidSalvo /T /F 2>$null | Out-Null
    return $true
}

function Parar-PelaPorta {
    param([string]$Nome, [int]$Porta)
    # Reserva: sem arquivo de PID, procura o dono da porta e so encerra
    # se a linha de comando apontar para este projeto (nunca mata
    # programa de outra pessoa que por acaso use a mesma porta).
    try {
        $conexoes = Get-NetTCPConnection -LocalPort $Porta `
            -State Listen -ErrorAction Stop
    } catch {
        return
    }
    foreach ($conexao in $conexoes) {
        $dono = $conexao.OwningProcess
        $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $dono" `
            -ErrorAction SilentlyContinue
        $linha = ""
        if ($proc) { $linha = "$($proc.CommandLine)" }
        if ($linha -and $linha.IndexOf($root,
                [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
            Write-Host "Encerrando $Nome na porta $Porta (PID $dono)..."
            & taskkill.exe /PID $dono /T /F 2>$null | Out-Null
        } elseif ($linha -match 'tsx|vite') {
            Write-Host "A porta $Porta esta com um processo que parece do Olho Certo (PID $dono), mas nao confirmei a pasta. Nao vou encerrar sozinho; feche manualmente se for o caso." -ForegroundColor Yellow
        }
    }
}

$apiParada = Parar-PeloPid "API" "api"
$webParado = Parar-PeloPid "Web" "web"
$adminParado = Parar-PeloPid "Painel master" "admin"
if (-not $apiParada) { Parar-PelaPorta "API" 3333 }
if (-not $webParado) { Parar-PelaPorta "Web" 5173 }
if (-not $adminParado) { Parar-PelaPorta "Painel master" 5174 }

Write-Host ""
if (-not (Test-Path (Join-Path $root "docker-compose.yml"))) {
    Write-Host "Nao achei o docker-compose.yml aqui; banco nao foi parado." -ForegroundColor Yellow
} elseif ($null -eq (Get-Command docker -ErrorAction SilentlyContinue)) {
    Write-Host "Docker nao encontrado nesta maquina - banco nao foi parado aqui." -ForegroundColor Yellow
} else {
    & docker compose version 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) {
        Write-Host "Parando o banco (docker compose stop)..."
        & docker compose stop
    } elseif ($null -ne (Get-Command docker-compose -ErrorAction SilentlyContinue)) {
        Write-Host "Parando o banco (docker-compose stop)..."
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

# Outra copia do projeto pode continuar com a porta 5432 mesmo
# depois de parar esta pasta. So avisa (quem pergunta antes de
# parar container antigo e o iniciador); nada e encerrado aqui.
if ($null -ne (Get-Command docker -ErrorAction SilentlyContinue)) {
    try {
        $linhasDocker = & docker ps --format "{{.Names}}|{{.Ports}}" 2>$null
        if ($LASTEXITCODE -eq 0) {
            foreach ($linhaDocker in @($linhasDocker)) {
                $partesDocker = "$linhaDocker" -split '\|', 2
                if ($partesDocker.Count -ge 2 -and
                    $partesDocker[1] -match '(^|[^0-9])5432->') {
                    $nomeContainer = $partesDocker[0].Trim()
                    Write-Host ""
                    Write-Host "Aviso: o container '$nomeContainer' continua usando a porta 5432." -ForegroundColor Yellow
                    Write-Host "Se ele for de uma copia antiga do projeto (outra pasta), o"
                    Write-Host "iniciador desta copia detecta e pergunta antes de parar ele."
                    Write-Host "Manualmente seria: docker stop $nomeContainer"
                    Write-Host "(parar nao apaga dados nem volume)."
                }
            }
        }
    } catch { }
}

Write-Host ""
Write-Host "Tudo parado. Para subir de novo: iniciar-olho-certo.bat"
[void](Read-Host "Pressione Enter para fechar")
