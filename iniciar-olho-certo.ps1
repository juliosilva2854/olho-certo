# Olho Certo - iniciador portatil para Windows (PowerShell 5.1)
#
# Como usar: deixe este arquivo e o iniciar-olho-certo.bat na RAIZ do
# projeto (a pasta que tem o docker-compose.yml) e de dois cliques no
# .bat. Funciona em qualquer pasta e qualquer maquina Windows: tudo e
# relativo a pasta deste script ($PSScriptRoot), nenhum caminho fixo.
#
# O que ele faz, na ordem:
#   1. confere git, Node.js (>= 20; o projeto usa Node 24), npm e Docker
#   2. pergunta se quer atualizar o codigo (git pull), se for repo git
#   3. cria services\api\.env na primeira vez e pede o e-mail do admin
#   4. roda npm install na API e no web, se faltar node_modules
#   5. sobe o banco (docker compose up -d db) e espera ele ficar pronto
#   6. carrega o .env e roda as migrations (npm run migrate)
#   7. abre API (3333) e web (5173) em janelas separadas com titulo
#   8. espera http://localhost:3333/health e abre o navegador
#
# Rodar de novo com tudo no ar nao quebra: portas ja em uso sao
# detectadas e nenhuma janela duplicada e aberta.
#
# Obs.: textos sem acento de proposito. O PowerShell 5.1 le .ps1 sem BOM
# como ANSI e acento em UTF-8 viraria caractere quebrado na tela.

$ErrorActionPreference = "Continue"

# ---------------------------------------------------------------- raiz
$root = $PSScriptRoot
if ([string]::IsNullOrEmpty($root)) { $root = (Get-Location).Path }
Set-Location $root

$apiDir = Join-Path $root "services\api"
$webDir = Join-Path $root "apps\web"
$envFile = Join-Path $apiDir ".env"
$envExample = Join-Path $apiDir ".env.example"

# ------------------------------------------------------------- helpers
function Pausar {
    param([string]$Mensagem = "Pressione Enter para fechar")
    [void](Read-Host $Mensagem)
}

function Erro-E-Sair {
    param([string]$Mensagem)
    Write-Host ""
    Write-Host "ERRO: $Mensagem" -ForegroundColor Red
    Pausar
    exit 1
}

function Perguntar-SimNao {
    param([string]$Pergunta, [bool]$PadraoSim = $true)
    if ($PadraoSim) { $sufixo = "[S/n]" } else { $sufixo = "[s/N]" }
    while ($true) {
        $resp = Read-Host "$Pergunta $sufixo"
        if ([string]::IsNullOrWhiteSpace($resp)) { return $PadraoSim }
        $resp = $resp.Trim().ToLower()
        if ($resp -eq "s" -or $resp -eq "sim") { return $true }
        if ($resp -eq "n" -or $resp -eq "nao") { return $false }
        Write-Host "Responda S (sim) ou N (nao)." -ForegroundColor Yellow
    }
}

function Test-Comando {
    param([string]$Nome)
    return ($null -ne (Get-Command $Nome -ErrorAction SilentlyContinue))
}

function Test-PortaEmUso {
    param([int]$Porta)
    $cliente = New-Object System.Net.Sockets.TcpClient
    try {
        $async = $cliente.BeginConnect("127.0.0.1", $Porta, $null, $null)
        $conectou = $async.AsyncWaitHandle.WaitOne(600)
        if ($conectou) {
            $cliente.EndConnect($async)
            return $true
        }
        return $false
    } catch {
        return $false
    } finally {
        $cliente.Close()
    }
}

function Test-HttpOk {
    param([string]$Url)
    try {
        $r = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 2
        return ($r.StatusCode -eq 200)
    } catch {
        return $false
    }
}

function Carregar-Env {
    param([string]$Caminho)
    if (-not (Test-Path $Caminho)) { return }
    foreach ($linha in (Get-Content $Caminho)) {
        if ($linha -match '^\s*([^#=\s]+)\s*=(.*)$') {
            $nome = $matches[1].Trim()
            $valor = $matches[2].Trim()
            if ($valor.Length -ge 2) {
                $primeiro = $valor.Substring(0, 1)
                $ultimo = $valor.Substring($valor.Length - 1, 1)
                if (($primeiro -eq '"' -and $ultimo -eq '"') -or ($primeiro -eq "'" -and $ultimo -eq "'")) {
                    $valor = $valor.Substring(1, $valor.Length - 2)
                }
            }
            [Environment]::SetEnvironmentVariable($nome, $valor, "Process")
        }
    }
}

# docker compose (plugin novo) ou docker-compose (antigo)
$script:UsaPluginCompose = $false
$script:UltimoExitCompose = 0
function Invoke-Compose {
    param([string[]]$Argumentos)
    if ($script:UsaPluginCompose) {
        & docker compose @Argumentos | Out-Host
    } else {
        & docker-compose @Argumentos | Out-Host
    }
    $script:UltimoExitCompose = $LASTEXITCODE
}

# ------------------------------------------------- a pasta esta certa?
Write-Host "=== Olho Certo - iniciador ===" -ForegroundColor Green
Write-Host "Pasta do projeto: $root"
Write-Host ""

if ((-not (Test-Path (Join-Path $root "docker-compose.yml"))) -or
    (-not (Test-Path $apiDir)) -or (-not (Test-Path $webDir))) {
    Erro-E-Sair "Nao achei a estrutura do projeto aqui (docker-compose.yml, services\api, apps\web). Coloque iniciar-olho-certo.bat e .ps1 na raiz do projeto clonado e tente de novo."
}

# ------------------------------------------------------- pre-requisitos
$faltando = @()

$temGit = Test-Comando "git"
if (-not $temGit) {
    Write-Host "Aviso: git nao encontrado. Sem ele nao da para atualizar o codigo (git pull), mas o resto funciona." -ForegroundColor Yellow
    Write-Host "  Para instalar: https://git-scm.com/download/win"
}

$temNode = Test-Comando "node"
if (-not $temNode) {
    $faltando += "Node.js 24 LTS - baixe em https://nodejs.org (botao LTS) e instale com as opcoes padrao."
} else {
    $versaoNode = & node --version 2>$null
    $majorNode = 0
    if ("$versaoNode" -match 'v(\d+)\.') { $majorNode = [int]$matches[1] }
    if ($majorNode -lt 20) {
        $faltando += "Node.js atual e o $versaoNode, velho demais (precisa 20 ou mais; o projeto usa Node 24). Atualize em https://nodejs.org (botao LTS)."
    } elseif ($majorNode -lt 24) {
        Write-Host "Aviso: Node $versaoNode detectado. Funciona, mas o projeto usa Node 24 (engines >=24); se algo estranho acontecer, atualize em https://nodejs.org" -ForegroundColor Yellow
    } else {
        Write-Host "Node $versaoNode OK."
    }
}

if (-not (Test-Comando "npm")) {
    $faltando += "npm nao encontrado. Ele vem junto com o Node.js: reinstale o Node 24 LTS de https://nodejs.org"
}

$temDocker = Test-Comando "docker"
if (-not $temDocker) {
    $faltando += "Docker nao encontrado. Instale o Docker Desktop em https://www.docker.com/products/docker-desktop e abra ele uma vez antes de rodar este script."
} else {
    & docker compose version 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) {
        $script:UsaPluginCompose = $true
    } elseif (Test-Comando "docker-compose") {
        $script:UsaPluginCompose = $false
    } else {
        $faltando += "Docker existe, mas sem o Compose (nem 'docker compose' nem 'docker-compose'). Atualize o Docker Desktop: https://www.docker.com/products/docker-desktop"
    }
}

if ($faltando.Count -gt 0) {
    Write-Host ""
    Write-Host "Falta instalar o seguinte nesta maquina:" -ForegroundColor Red
    foreach ($item in $faltando) { Write-Host "  - $item" -ForegroundColor Red }
    Write-Host ""
    Write-Host "Instale, feche e abra de novo (para o Windows reconhecer os comandos) e rode o iniciador outra vez."
    Pausar
    exit 1
}

# ------------------------------------------------------------ git pull
if ($temGit -and (Test-Path (Join-Path $root ".git"))) {
    if (Perguntar-SimNao "Atualizar o codigo antes (git pull)?" $true) {
        Write-Host "Rodando git pull..."
        & git pull
        if ($LASTEXITCODE -ne 0) {
            Write-Host "O git pull falhou (sem internet, conflito ou alteracao local?)." -ForegroundColor Yellow
            if (-not (Perguntar-SimNao "Continuar mesmo assim, com o codigo atual?" $true)) {
                Write-Host "Ok, nada foi iniciado."
                Pausar
                exit 0
            }
        }
    }
}

# ------------------------------------------------- .env na primeira vez
if (-not (Test-Path $envFile)) {
    if (-not (Test-Path $envExample)) {
        Erro-E-Sair "Nao achei services\api\.env nem o .env.example para copiar. O clone do projeto parece incompleto."
    }
    Copy-Item $envExample $envFile
    Write-Host ""
    Write-Host "Primeira vez aqui: criei o services\api\.env a partir do exemplo." -ForegroundColor Yellow
    Write-Host "Qual e-mail voce vai usar para se cadastrar no sistema?"
    Write-Host "Ele vira o admin da plataforma (PLATFORM_ADMIN_EMAILS). Enter vazio pula (da para editar o .env depois)."
    $emailAdmin = ""
    while ($true) {
        $emailAdmin = Read-Host "E-mail do admin"
        if ([string]::IsNullOrWhiteSpace($emailAdmin)) { $emailAdmin = ""; break }
        $emailAdmin = $emailAdmin.Trim()
        if ($emailAdmin -match '^[^@\s]+@[^@\s]+\.[^@\s]+$') { break }
        Write-Host "Isso nao parece um e-mail valido. Tente de novo ou aperte Enter para pular." -ForegroundColor Yellow
    }
    if ($emailAdmin -ne "") {
        # Le/grava como UTF-8 sem BOM para nao estragar os comentarios do .env
        $utf8SemBom = New-Object System.Text.UTF8Encoding($false)
        $conteudo = [System.IO.File]::ReadAllText($envFile, [System.Text.Encoding]::UTF8)
        if ($conteudo -match '(?m)^PLATFORM_ADMIN_EMAILS=.*$') {
            $conteudo = $conteudo -replace '(?m)^PLATFORM_ADMIN_EMAILS=.*$', "PLATFORM_ADMIN_EMAILS=$emailAdmin"
        } else {
            $conteudo = $conteudo.TrimEnd() + "`r`nPLATFORM_ADMIN_EMAILS=$emailAdmin`r`n"
        }
        [System.IO.File]::WriteAllText($envFile, $conteudo, $utf8SemBom)
        Write-Host "Gravei PLATFORM_ADMIN_EMAILS=$emailAdmin no .env." -ForegroundColor Green
    } else {
        Write-Host "Sem e-mail por enquanto. Para virar admin depois, edite PLATFORM_ADMIN_EMAILS em services\api\.env e reinicie a API." -ForegroundColor Yellow
    }
}

# Carrega o .env neste processo (migrate e leitura da DATABASE_URL)
Carregar-Env $envFile

# ---------------------------------------------------------- npm install
foreach ($alvo in @(@{ Nome = "API"; Pasta = $apiDir }, @{ Nome = "web"; Pasta = $webDir })) {
    if (-not (Test-Path (Join-Path $alvo.Pasta "node_modules"))) {
        Write-Host ""
        Write-Host "Instalando dependencias do $($alvo.Nome) (npm install) - pode demorar na primeira vez..."
        Push-Location $alvo.Pasta
        & npm install
        $exitNpm = $LASTEXITCODE
        Pop-Location
        if ($exitNpm -ne 0) {
            Erro-E-Sair "O npm install do $($alvo.Nome) falhou (veja o erro acima). Confira a internet e rode o iniciador de novo."
        }
    }
}

# ------------------------------------------------------------- o banco
Write-Host ""
Write-Host "Subindo o banco de dados (Docker)..."
Invoke-Compose @("up", "-d", "db")
if ($script:UltimoExitCompose -ne 0) {
    Erro-E-Sair "O Docker nao subiu o banco. Abra o Docker Desktop, espere ele ficar verde/pronto e rode o iniciador de novo."
}

# Usuario/banco/porta a partir da DATABASE_URL do .env (padrao do compose)
$dbUsuario = "pdv"
$dbNome = "pdv"
$dbPorta = 5432
if ($env:DATABASE_URL -match '^postgres(?:ql)?://([^:]+):[^@]*@([^:/]+)(?::(\d+))?/([^?\s]+)') {
    $dbUsuario = $matches[1]
    if ($matches[3]) { $dbPorta = [int]$matches[3] }
    $dbNome = $matches[4]
}

Write-Host "Esperando o banco ficar pronto (porta $dbPorta)..."
$bancoPronto = $false
for ($i = 0; $i -lt 45; $i++) {
    if ($script:UsaPluginCompose) {
        & docker compose exec -T db pg_isready -U $dbUsuario -d $dbNome 2>$null | Out-Null
    } else {
        & docker-compose exec -T db pg_isready -U $dbUsuario -d $dbNome 2>$null | Out-Null
    }
    if ($LASTEXITCODE -eq 0) { $bancoPronto = $true; break }
    Start-Sleep -Seconds 2
}
if (-not $bancoPronto) {
    Erro-E-Sair "O banco nao ficou pronto em 90 segundos. Veja o que houve com: docker compose logs db  (rode na pasta do projeto). Depois rode o iniciador de novo."
}
Write-Host "Banco pronto." -ForegroundColor Green

# ------------------------------------------------------------ migrations
Write-Host ""
Write-Host "Rodando as migrations (npm run migrate)..."
Push-Location $apiDir
& npm run migrate
$exitMigrate = $LASTEXITCODE
Pop-Location
if ($exitMigrate -ne 0) {
    Erro-E-Sair "As migrations falharam (veja o erro acima). Nada foi aberto. Corrija e rode o iniciador de novo."
}

# ------------------------------------------------- API e web (janelas)
$apiJaNoAr = Test-HttpOk "http://localhost:3333/health"
$apiPortaOcupada = Test-PortaEmUso 3333
$webPortaOcupada = Test-PortaEmUso 5173

function Abrir-Janela {
    param([string]$Titulo, [string]$Comando)
    # -EncodedCommand evita problema de aspas/espacos no caminho da pasta
    $codificado = [Convert]::ToBase64String([System.Text.Encoding]::Unicode.GetBytes($Comando))
    Start-Process powershell -WorkingDirectory $root -ArgumentList @(
        "-NoExit", "-ExecutionPolicy", "Bypass", "-EncodedCommand", $codificado)
}

$apiDirEsc = $apiDir.Replace("'", "''")
$webDirEsc = $webDir.Replace("'", "''")

if ($apiJaNoAr) {
    Write-Host ""
    Write-Host "A API ja esta no ar em http://localhost:3333 - nao vou abrir outra janela." -ForegroundColor Yellow
    Write-Host "(Se voce atualizou o codigo agora, feche a janela da API e rode o iniciador de novo para ela pegar a versao nova.)"
} elseif ($apiPortaOcupada) {
    Write-Host ""
    Write-Host "Aviso: a porta 3333 esta ocupada, mas /health nao responde. Pode ser uma API subindo ou outro programa." -ForegroundColor Yellow
    Write-Host "Nao vou abrir outra janela da API. Se nao subir, feche o que usa a porta 3333 e rode de novo."
} else {
    $apiCmd = "`$Host.UI.RawUI.WindowTitle = 'Olho Certo - API (porta 3333)'; " +
        "Set-Location '$apiDirEsc'; " +
        "Get-Content .env | ForEach-Object { if (`$_ -match '^\s*([^#=\s]+)\s*=(.*)$') { [Environment]::SetEnvironmentVariable(`$matches[1].Trim(), `$matches[2].Trim(), 'Process') } }; " +
        "Write-Host 'Olho Certo - API em http://localhost:3333 (Ctrl+C para parar)' -ForegroundColor Green; " +
        "npm run dev"
    Write-Host ""
    Write-Host "Abrindo a API em janela separada (porta 3333)..."
    Abrir-Janela "Olho Certo - API" $apiCmd
}

if ($webPortaOcupada) {
    Write-Host "O web ja parece estar no ar em http://localhost:5173 - nao vou abrir outra janela." -ForegroundColor Yellow
} else {
    $webCmd = "`$Host.UI.RawUI.WindowTitle = 'Olho Certo - Web (porta 5173)'; " +
        "Set-Location '$webDirEsc'; " +
        "Write-Host 'Olho Certo - Web em http://localhost:5173 (Ctrl+C para parar)' -ForegroundColor Green; " +
        "npm run dev"
    Write-Host "Abrindo o web em janela separada (porta 5173)..."
    Abrir-Janela "Olho Certo - Web" $webCmd
}

# ------------------------------------------- espera a API e abre o site
if (-not $apiJaNoAr) {
    Write-Host ""
    Write-Host "Esperando a API responder em http://localhost:3333/health ..."
    $apiPronta = $false
    for ($i = 0; $i -lt 45; $i++) {
        if (Test-HttpOk "http://localhost:3333/health") { $apiPronta = $true; break }
        Start-Sleep -Seconds 2
    }
    if (-not $apiPronta) {
        Write-Host "A API ainda nao respondeu depois de 90 segundos." -ForegroundColor Yellow
        Write-Host "Olhe a janela 'Olho Certo - API': o erro (se houver) esta la."
        Write-Host "Quando ela subir, abra http://localhost:5173 no navegador."
        Pausar
        exit 1
    }
}

# Da um tempinho para o Vite subir antes de abrir o navegador
for ($i = 0; $i -lt 15; $i++) {
    if (Test-PortaEmUso 5173) { break }
    Start-Sleep -Seconds 1
}

Write-Host ""
Write-Host "Tudo no ar. Abrindo http://localhost:5173 no navegador..." -ForegroundColor Green
Start-Process "http://localhost:5173"

Write-Host ""
Write-Host "Para parar: feche as janelas da API e do web (ou Ctrl+C nelas)"
Write-Host "e, se quiser desligar o banco tambem, rode o parar-olho-certo.bat."
Pausar "Pressione Enter para fechar esta janela (API e web continuam rodando)"
