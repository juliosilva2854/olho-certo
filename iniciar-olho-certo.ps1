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
#   7. sobe API (3333), web do cliente (5173) e painel master
#      (5174, plataforma separada) em SEGUNDO PLANO, sem janela
#      visivel; logs em logs\api.log e logs\web.log, PIDs salvos
#   8. so abre o navegador depois que /health e o web respondem de
#      verdade; se algo falhar, mostra o fim do log e nao abre nada
#
# Para depurar vendo os terminais: iniciar-olho-certo.bat -Visivel
# Para parar tudo: parar-olho-certo.bat
# Rodar de novo com tudo no ar nao quebra: servico ja respondendo e
# reaproveitado, nenhum processo duplicado e aberto.
#
# Obs.: textos sem acento de proposito. O PowerShell 5.1 le .ps1 sem BOM
# como ANSI e acento em UTF-8 viraria caractere quebrado na tela.

param([switch]$Visivel)

$ErrorActionPreference = "Continue"
if ($env:OLHO_CERTO_VISIVEL -eq "1") { $Visivel = $true }

# ---------------------------------------------------------------- raiz
$root = $PSScriptRoot
if ([string]::IsNullOrEmpty($root)) { $root = (Get-Location).Path }
Set-Location $root

$apiDir = Join-Path $root "services\api"
$webDir = Join-Path $root "apps\web"
$adminDir = Join-Path $root "apps\admin"
$envFile = Join-Path $apiDir ".env"
$envExample = Join-Path $apiDir ".env.example"
$logDir = Join-Path $root "logs"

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
    # Lista fechada: so as variaveis que a API conhece entram no processo.
    # Sem isso, um .env adulterado (ex.: vindo num ZIP) podia definir
    # PATH, NODE_OPTIONS, ComSpec etc. e sequestrar os comandos que este
    # iniciador roda em seguida (git, npm, docker, node).
    $permitidas = @(
        "DATABASE_URL", "JWT_SECRET", "PORT", "HOST", "NODE_ENV",
        "CORS_ORIGINS", "ALLOW_MEMORY_STORE", "PIX_WEBHOOK_SECRET",
        "DELIVERY_WEBHOOK_SECRET", "BILLING_WEBHOOK_SECRET",
        "PLATFORM_ADMIN_EMAILS", "PUBLIC_BASE_URL", "APP_BASE_URL",
        "ALERT_SCAN_SECONDS", "BILLING_SCAN_SECONDS")
    foreach ($linha in (Get-Content $Caminho)) {
        if ($linha -match '^\s*([^#=\s]+)\s*=(.*)$') {
            $nome = $matches[1].Trim()
            if ($permitidas -notcontains $nome) { continue }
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
    (-not (Test-Path $apiDir)) -or (-not (Test-Path $webDir)) -or
    (-not (Test-Path $adminDir))) {
    Erro-E-Sair "Nao achei a estrutura do projeto aqui (docker-compose.yml, services\api, apps\web, apps\admin). Coloque iniciar-olho-certo.bat e .ps1 na raiz do projeto clonado e tente de novo."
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
        Write-Host "Rodando git pull --ff-only..."
        # --ff-only: nunca cria merge nem executa codigo de um historico
        # divergente sem voce ver; se nao der fast-forward, ele para aqui.
        & git pull --ff-only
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
            # $ no e-mail e padrao de substituicao do -replace: escapa.
            $emailSeguro = $emailAdmin.Replace('$', '$$')
            $conteudo = $conteudo -replace '(?m)^PLATFORM_ADMIN_EMAILS=.*$', "PLATFORM_ADMIN_EMAILS=$emailSeguro"
        } else {
            $conteudo = $conteudo.TrimEnd() + "`r`nPLATFORM_ADMIN_EMAILS=$emailAdmin`r`n"
        }
        [System.IO.File]::WriteAllText($envFile, $conteudo, $utf8SemBom)
        Write-Host "Gravei PLATFORM_ADMIN_EMAILS=$emailAdmin no .env." -ForegroundColor Green
    } else {
        Write-Host "Sem e-mail por enquanto. Para virar admin depois, edite PLATFORM_ADMIN_EMAILS em services\api\.env e reinicie a API." -ForegroundColor Yellow
    }
}

# JWT_SECRET forte e unico desta maquina. O .env nasce de uma copia do
# .env.example, cujo segredo e publico/conhecido: com a API aberta na
# rede local (HOST 0.0.0.0), qualquer aparelho da rede poderia forjar
# token de login. Se o segredo atual for curto ou o do exemplo, gera
# um aleatorio de 32 bytes e grava no .env (sessoes abertas caem, e so
# entrar de novo). Segredo forte ja definido nao e tocado.
function Garantir-JwtForte {
    param([string]$Caminho)
    if (-not (Test-Path $Caminho)) { return }
    $utf8SemBom = New-Object System.Text.UTF8Encoding($false)
    $conteudo = [System.IO.File]::ReadAllText(
        $Caminho, [System.Text.Encoding]::UTF8)
    $atual = ""
    if ($conteudo -match '(?m)^JWT_SECRET=(.*)$') {
        $atual = $matches[1].Trim().Trim('"').Trim("'")
    }
    $fraco = ($atual.Length -lt 32) -or
        ($atual -match '(?i)dev|test|sandbox|exemplo|example|troque|change|placeholder|nao-usar')
    if (-not $fraco) { return }
    $bytes = New-Object byte[] 32
    $rng = New-Object System.Security.Cryptography.RNGCryptoServiceProvider
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $novo = -join ($bytes | ForEach-Object { $_.ToString("x2") })
    if ($conteudo -match '(?m)^JWT_SECRET=.*$') {
        $conteudo = $conteudo -replace '(?m)^JWT_SECRET=.*$',
            "JWT_SECRET=$novo"
    } else {
        $conteudo = $conteudo.TrimEnd() + "`r`nJWT_SECRET=$novo`r`n"
    }
    [System.IO.File]::WriteAllText($Caminho, $conteudo, $utf8SemBom)
    Write-Host "Gerei um JWT_SECRET forte e unico no services\api\.env (o do exemplo e conhecido; nao compartilhe esse arquivo)." -ForegroundColor Yellow
}
Garantir-JwtForte $envFile

# Carrega o .env neste processo (migrate e leitura da DATABASE_URL)
Carregar-Env $envFile

# ---------------------------------------------------------- npm install
foreach ($alvo in @(
    @{ Nome = "API"; Pasta = $apiDir; Bin = "node_modules\.bin\tsx.cmd" },
    @{ Nome = "web"; Pasta = $webDir; Bin = "node_modules\.bin\vite.cmd" },
    @{ Nome = "painel master"; Pasta = $adminDir; Bin = "node_modules\.bin\vite.cmd" })) {
    # node_modules pela metade (ZIP interrompido, install cancelado)
    # tambem dispara install: confere o executavel, nao so a pasta.
    if (-not (Test-Path (Join-Path $alvo.Pasta $alvo.Bin))) {
        Write-Host ""
        Write-Host "Instalando dependencias do $($alvo.Nome) (npm install) - pode demorar na primeira vez..."
        Push-Location $alvo.Pasta
        if (Test-Path "package-lock.json") {
            # npm ci instala EXATAMENTE o package-lock (com integridade),
            # sem resolver versao nova na hora: reproduzivel e auditavel.
            & npm ci
            $exitNpm = $LASTEXITCODE
            if ($exitNpm -ne 0) {
                Write-Host "npm ci falhou (lock fora de sincronia?); tentando npm install como reserva..." -ForegroundColor Yellow
                & npm install
                $exitNpm = $LASTEXITCODE
            }
        } else {
            & npm install
            $exitNpm = $LASTEXITCODE
        }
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
    # So aceita nome simples: esses valores viram argumento do pg_isready.
    if ($matches[1] -match '^[A-Za-z0-9_-]+$') { $dbUsuario = $matches[1] }
    if ($matches[3]) { $dbPorta = [int]$matches[3] }
    if ($matches[4] -match '^[A-Za-z0-9_-]+$') { $dbNome = $matches[4] }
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

# --------------------------------------- API e web em segundo plano
# Sem janela visivel (a nao ser com -Visivel, para depurar): logs em
# logs\api.log / logs\web.log (+ .err.log) e PID em logs\*.pid, que o
# parar-olho-certo.bat usa para encerrar. Os processos filhos herdam
# as variaveis do .env ja carregadas neste processo.
if (-not (Test-Path $logDir)) {
    New-Item -ItemType Directory -Path $logDir | Out-Null
}
if ([string]::IsNullOrWhiteSpace($env:HOST)) { $env:HOST = "0.0.0.0" }
$apiPorta = 3333
if ($env:PORT -match '^\d+$') { $apiPorta = [int]$env:PORT }
$webPorta = 5173
$adminPorta = 5174
$apiHealth = "http://localhost:$apiPorta/health"
$webUrl = "http://localhost:$webPorta"
$adminUrl = "http://localhost:$adminPorta"

function Get-IpRedeLocal {
    # IPv4 privado da interface com gateway (a rede de verdade, nao
    # adaptador virtual do Docker/VirtualBox/Hyper-V).
    try {
        $candidatos = @()
        foreach ($cfg in (Get-NetIPConfiguration -ErrorAction Stop)) {
            if (-not $cfg.IPv4DefaultGateway) { continue }
            foreach ($ip in $cfg.IPv4Address) {
                $endereco = $ip.IPAddress
                if ($endereco -match '^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)') {
                    $pontos = 0
                    if ($endereco -like "192.168.*") { $pontos += 3 }
                    elseif ($endereco -like "10.*") { $pontos += 2 }
                    else { $pontos += 1 }
                    if ($cfg.InterfaceAlias -match 'Virtual|VMware|vEthernet|Docker|Hyper-V|WSL') {
                        $pontos -= 5
                    }
                    $candidatos += [pscustomobject]@{ Ip = $endereco; Pontos = $pontos }
                }
            }
        }
        if ($candidatos.Count -gt 0) {
            return ($candidatos | Sort-Object Pontos -Descending |
                Select-Object -First 1).Ip
        }
    } catch {
        # Sem Get-NetIPConfiguration (Windows antigo): tenta o basico.
    }
    try {
        $ip = [System.Net.Dns]::GetHostAddresses(
            [System.Net.Dns]::GetHostName()) |
            Where-Object {
                $_.AddressFamily -eq 'InterNetwork' -and
                $_.IPAddressToString -match '^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)'
            } | Select-Object -First 1
        if ($ip) { return $ip.IPAddressToString }
    } catch { }
    return $null
}

function Mostrar-FimDoLog {
    param([string]$Nome, [string]$Base)
    foreach ($arquivo in @("$Base.err.log", "$Base.log")) {
        $caminho = Join-Path $logDir $arquivo
        if ((Test-Path $caminho) -and
            (Get-Item $caminho).Length -gt 0) {
            Write-Host ""
            Write-Host "--- ultimas linhas de logs\$arquivo ($Nome) ---" -ForegroundColor Yellow
            Get-Content $caminho -Tail 40 | ForEach-Object { Write-Host $_ }
            Write-Host "--- fim de logs\$arquivo ---" -ForegroundColor Yellow
        }
    }
}

function Iniciar-Servico {
    param([string]$Nome, [string]$Pasta, [string]$Base, [string]$Comando)
    $logOut = Join-Path $logDir "$Base.log"
    $logErr = Join-Path $logDir "$Base.err.log"
    $pidFile = Join-Path $logDir "$Base.pid"
    $argumentos = @{
        FilePath         = "cmd.exe"
        ArgumentList     = @("/c", $Comando)
        WorkingDirectory = $Pasta
        PassThru         = $true
    }
    if ($Visivel) {
        $argumentos.WindowStyle = "Normal"
    } else {
        $argumentos.WindowStyle = "Hidden"
        $argumentos.RedirectStandardOutput = $logOut
        $argumentos.RedirectStandardError = $logErr
    }
    $processo = Start-Process @argumentos
    # PID + horario de inicio: o parar confere os dois, para nunca
    # encerrar um processo estranho que reusou o numero do PID.
    $inicio = $processo.StartTime.ToUniversalTime().Ticks
    Set-Content -Path $pidFile -Value "$($processo.Id);$inicio" -Encoding ASCII
    Write-Host "$Nome subindo em segundo plano (PID $($processo.Id), log em logs\$Base.log)."
    return $processo
}

function Parar-ProcessoIniciado {
    param($Processo, [string]$Base)
    if ($Processo -and -not $Processo.HasExited) {
        & taskkill.exe /PID $Processo.Id /T /F 2>$null | Out-Null
    }
    $pidFile = Join-Path $logDir "$Base.pid"
    if (Test-Path $pidFile) { Remove-Item $pidFile -Force }
}

$apiJaNoAr = Test-HttpOk $apiHealth
$webJaNoAr = Test-HttpOk $webUrl
$adminJaNoAr = Test-HttpOk $adminUrl

if ((-not $apiJaNoAr) -and (Test-PortaEmUso $apiPorta)) {
    Erro-E-Sair "A porta $apiPorta esta ocupada, mas $apiHealth nao responde. Pode ser uma API antiga travada ou outro programa. Rode o parar-olho-certo.bat (ou feche o programa da porta $apiPorta) e tente de novo. Nada foi aberto."
}
if ((-not $webJaNoAr) -and (Test-PortaEmUso $webPorta)) {
    Erro-E-Sair "A porta $webPorta esta ocupada, mas $webUrl nao responde. Rode o parar-olho-certo.bat (ou feche o programa da porta $webPorta) e tente de novo. Nada foi aberto."
}
if ((-not $adminJaNoAr) -and (Test-PortaEmUso $adminPorta)) {
    Erro-E-Sair "A porta $adminPorta esta ocupada, mas $adminUrl nao responde. Rode o parar-olho-certo.bat (ou feche o programa da porta $adminPorta) e tente de novo. Nada foi aberto."
}

$procApi = $null
$procWeb = $null
$procAdmin = $null
Write-Host ""
if ($apiJaNoAr) {
    Write-Host "A API ja esta respondendo em $apiHealth - reaproveitando." -ForegroundColor Yellow
    Write-Host "(Atualizou o codigo? Rode o parar-olho-certo.bat e o iniciador de novo.)"
} else {
    # Binario local direto (sem npx): npx poderia baixar pacote da rede
    # se o binario faltasse; aqui so roda o que o npm ci instalou.
    $procApi = Iniciar-Servico "API" $apiDir "api" ".\node_modules\.bin\tsx.cmd src\server.ts"
}
if ($webJaNoAr) {
    Write-Host "O web ja esta respondendo em $webUrl - reaproveitando." -ForegroundColor Yellow
} else {
    $procWeb = Iniciar-Servico "Web" $webDir "web" ".\node_modules\.bin\vite.cmd --host --port 5173"
}
if ($adminJaNoAr) {
    Write-Host "O painel master ja esta respondendo em $adminUrl - reaproveitando." -ForegroundColor Yellow
} else {
    $procAdmin = Iniciar-Servico "Painel master" $adminDir "admin" ".\node_modules\.bin\vite.cmd --host --port 5174"
}

# So abre o navegador com API e web respondendo de verdade. Se um dos
# dois morrer ou nao responder, mostra o log e encerra o que subiu -
# nunca abre tela quebrada calado.
Write-Host ""
Write-Host "Esperando API ($apiHealth), web ($webUrl) e painel master ($adminUrl) responderem..."
$pronto = $false
$falha = $null
for ($i = 0; $i -lt 60; $i++) {
    if ($procApi -and $procApi.HasExited) {
        $falha = "A API encerrou sozinha (codigo $($procApi.ExitCode))."
        break
    }
    if ($procWeb -and $procWeb.HasExited) {
        $falha = "O web encerrou sozinho (codigo $($procWeb.ExitCode))."
        break
    }
    if ($procAdmin -and $procAdmin.HasExited) {
        $falha = "O painel master encerrou sozinho (codigo $($procAdmin.ExitCode))."
        break
    }
    if ((Test-HttpOk $apiHealth) -and (Test-HttpOk $webUrl) -and
        (Test-HttpOk $adminUrl)) {
        $pronto = $true
        break
    }
    Start-Sleep -Seconds 2
}
if (-not $pronto -and -not $falha) {
    $falha = "API, web ou painel master nao responderam em 120 segundos."
}
if (-not $pronto) {
    Write-Host ""
    Write-Host "ERRO: $falha" -ForegroundColor Red
    Mostrar-FimDoLog "API" "api"
    Mostrar-FimDoLog "web" "web"
    Mostrar-FimDoLog "painel master" "admin"
    Write-Host ""
    Write-Host "Encerrando o que foi iniciado agora. Corrija o erro acima"
    Write-Host "(logs completos na pasta logs) e rode o iniciador de novo."
    Write-Host "Para ver os terminais ao vivo: iniciar-olho-certo.bat -Visivel"
    if ($procApi) { Parar-ProcessoIniciado $procApi "api" }
    if ($procWeb) { Parar-ProcessoIniciado $procWeb "web" }
    if ($procAdmin) { Parar-ProcessoIniciado $procAdmin "admin" }
    Pausar
    exit 1
}

$ipRede = Get-IpRedeLocal
Write-Host ""
Write-Host "Tudo no ar, sem janela de terminal aberta." -ForegroundColor Green
Write-Host "  Sistema do cliente (neste PC):  $webUrl"
Write-Host "  Painel master (so voce, admin): $adminUrl" -ForegroundColor Green
if ($ipRede) {
    Write-Host "  Cliente na rede (celular):      http://${ipRede}:$webPorta" -ForegroundColor Green
    Write-Host "  Painel master na rede:          http://${ipRede}:$adminPorta"
    Write-Host "  Os QRs e links gerados no sistema ja usam esse IP."
    Write-Host "  Se o celular nao abrir, o Windows pode ter bloqueado no"
    Write-Host "  firewall: permita o Node.js em rede PRIVADA quando ele perguntar"
    Write-Host "  (ou em Configuracoes > Firewall > Permitir um aplicativo)."
} else {
    Write-Host "  Nao detectei IP de rede local; confira se o PC esta no Wi-Fi/cabo"
    Write-Host "  da mesma rede do celular para usar os QRs."
}
Write-Host ""
Write-Host "Logs: logs\api.log, logs\web.log e logs\admin.log"
Write-Host "Para parar tudo (API, web, painel master e banco): parar-olho-certo.bat"
Write-Host "Abrindo $webUrl no navegador..."
Start-Process $webUrl
Pausar "Pressione Enter para fechar esta janela (o sistema continua rodando em segundo plano)"
