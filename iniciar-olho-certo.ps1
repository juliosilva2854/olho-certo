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
#   5. confere o Docker (daemon), detecta outra copia/programa na
#      porta 5432 (pergunta antes de parar container antigo, sem
#      apagar volume), sobe o banco (docker compose up -d db) e
#      espera ele ficar pronto por TCP real + healthcheck (o
#      'docker compose exec pg_isready' ja falhou no PS 5.1 com o
#      Postgres pronto; ele virou so diagnostico, mostrado uma vez).
#      Se o banco falhar, mostra docker compose ps + logs e pausa.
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
    # Sonda HTTP crua via TcpClient em 127.0.0.1, de proposito SEM
    # Invoke-WebRequest: ele passa pelo proxy do sistema (WinINET) e
    # resolve "localhost" por DNS, e em maquina com proxy configurado
    # a sonda nunca enxerga o servico local - o iniciador ficava
    # esperando ate o timeout com tudo no ar. Aqui e socket direto:
    # sem proxy, sem DNS, sem TLS. So le a linha de status.
    $porta = 80
    $caminho = "/"
    if ($Url -match '^https?://[^/:]+(?::(\d+))?(/\S*)?$') {
        if ($matches[1]) { $porta = [int]$matches[1] }
        if ($matches[2]) { $caminho = $matches[2] }
    } else {
        return $false
    }
    $cliente = New-Object System.Net.Sockets.TcpClient
    try {
        $async = $cliente.BeginConnect("127.0.0.1", $porta, $null, $null)
        if (-not $async.AsyncWaitHandle.WaitOne(1500)) { return $false }
        $cliente.EndConnect($async)
        $cliente.SendTimeout = 1500
        $cliente.ReceiveTimeout = 1500
        $fluxo = $cliente.GetStream()
        $pedido = "GET $caminho HTTP/1.1`r`nHost: 127.0.0.1:$porta`r`nConnection: close`r`n`r`n"
        $bytesPedido = [System.Text.Encoding]::ASCII.GetBytes($pedido)
        $fluxo.Write($bytesPedido, 0, $bytesPedido.Length)
        $buffer = New-Object byte[] 1024
        $lidos = $fluxo.Read($buffer, 0, $buffer.Length)
        if ($lidos -le 0) { return $false }
        $resposta = [System.Text.Encoding]::ASCII.GetString($buffer, 0, $lidos)
        return ($resposta -match '^HTTP/\d+(\.\d+)? 200( |\r|$)')
    } catch {
        return $false
    } finally {
        $cliente.Close()
    }
}

function Carregar-Env {
    param([string]$Caminho)
    if (-not (Test-Path $Caminho)) { return }
    # Lista fechada: so as variaveis que a API conhece entram no processo.
    # Mantenha em sincronia com services/api/src/config.ts (+ LOG_LEVEL
    # em app.ts): variavel fora da lista e ignorada em silencio, pois a
    # API nao le o .env sozinha - quem carrega e este iniciador.
    # Sem isso, um .env adulterado (ex.: vindo num ZIP) podia definir
    # PATH, NODE_OPTIONS, ComSpec etc. e sequestrar os comandos que este
    # iniciador roda em seguida (git, npm, docker, node).
    $permitidas = @(
        "DATABASE_URL", "JWT_SECRET", "PORT", "HOST", "NODE_ENV",
        "CORS_ORIGINS", "ALLOW_MEMORY_STORE", "PIX_WEBHOOK_SECRET",
        "DELIVERY_WEBHOOK_SECRET", "BILLING_WEBHOOK_SECRET",
        "PLATFORM_ADMIN_EMAILS", "PUBLIC_BASE_URL", "APP_BASE_URL",
        "ALERT_SCAN_SECONDS", "BILLING_SCAN_SECONDS",
        "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET",
        "GOOGLE_REDIRECT_URI", "GOOGLE_ALLOWED_RETURN_ORIGINS",
        "TOTP_ENCRYPTION_KEY", "RETENTION_SCAN_SECONDS",
        "OCCUPANCY_RETENTION_DAYS", "RESOLVED_ALERT_RETENTION_DAYS",
        "AUDIT_RETENTION_DAYS", "TRUST_PROXY", "LOG_LEVEL")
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

# ------------------------------------------- diagnostico do banco
# A sonda antiga (docker compose exec -T db pg_isready) ja falhou em
# maquina real com o Postgres pronto e aceitando conexoes: o exec no
# PowerShell 5.1 nao e confiavel como unica prova de prontidao.
# Agora quem decide e: resposta real do Postgres numa conexao TCP
# em 127.0.0.1:<porta> e/ou o healthcheck via docker inspect.
# O pg_isready via exec roda uma unica vez, so como diagnostico,
# e o erro dele e mostrado na tela.
$script:ParouContainerAntigo = $false
$script:SondaExecTestada = $false
$script:ErroSondaExec = ""
$script:ErroDockerPs = $false

function Invoke-ComposeCapturar {
    param([string[]]$Argumentos)
    if ($script:UsaPluginCompose) {
        $saida = & docker compose @Argumentos 2>$null
    } else {
        $saida = & docker-compose @Argumentos 2>$null
    }
    $script:UltimoExitCompose = $LASTEXITCODE
    if ($null -eq $saida) { return "" }
    return (($saida | ForEach-Object { "$_" }) -join "`r`n")
}

function Test-DockerDaemon {
    & docker info 2>$null | Out-Null
    return ($LASTEXITCODE -eq 0)
}

function Garantir-DockerDaemon {
    if (Test-DockerDaemon) { return }
    Write-Host ""
    Write-Host "O Docker nao esta respondendo (daemon parado)." -ForegroundColor Yellow
    Write-Host "Abra o Docker Desktop e espere ele ficar pronto (icone verde/"
    Write-Host "estavel na bandeja do Windows). Sem ele o banco nao sobe."
    for ($tentativa = 0; $tentativa -lt 10; $tentativa++) {
        if (-not (Perguntar-SimNao "Ja abriu o Docker Desktop e ele ficou pronto? Tentar de novo?" $true)) {
            Write-Host "Ok, nada foi iniciado. Abra o Docker Desktop e rode o iniciador de novo."
            Pausar
            exit 1
        }
        if (Test-DockerDaemon) {
            Write-Host "Docker respondendo. Continuando..." -ForegroundColor Green
            return
        }
        Write-Host "Ainda nao respondeu. Espere o Docker Desktop terminar de abrir." -ForegroundColor Yellow
    }
    Erro-E-Sair "O Docker continua sem responder. Feche e abra o Docker Desktop, espere ficar pronto e rode o iniciador de novo."
}

function Get-InfoContainer {
    param([string]$Id)
    if ([string]::IsNullOrWhiteSpace($Id)) { return $null }
    $saida = & docker inspect $Id 2>$null
    if ($LASTEXITCODE -ne 0 -or $null -eq $saida) { return $null }
    try {
        $lista = (($saida | ForEach-Object { "$_" }) -join "`n") |
            ConvertFrom-Json
    } catch {
        return $null
    }
    $c = @($lista)[0]
    if ($null -eq $c) { return $null }
    $rotulos = $null
    $imagem = ""
    if ($c.Config) {
        $rotulos = $c.Config.Labels
        $imagem = "$($c.Config.Image)"
    }
    $pegarRotulo = {
        param([string]$Nome)
        if ($rotulos -and $rotulos.PSObject.Properties[$Nome]) {
            return "$($rotulos.PSObject.Properties[$Nome].Value)"
        }
        return ""
    }
    $status = ""
    $reiniciando = $false
    $codigoSaida = 0
    $health = ""
    if ($c.State) {
        $status = "$($c.State.Status)"
        $reiniciando = [bool]$c.State.Restarting
        $codigoSaida = [int]$c.State.ExitCode
        if ($c.State.Health) { $health = "$($c.State.Health.Status)" }
    }
    return [pscustomobject]@{
        Id           = "$($c.Id)"
        Nome         = ("$($c.Name)").TrimStart("/")
        Imagem       = $imagem
        Status       = $status
        Restarting   = $reiniciando
        RestartCount = [int]$c.RestartCount
        ExitCode     = $codigoSaida
        Health       = $health
        Projeto      = (& $pegarRotulo "com.docker.compose.project")
        Pasta        = (& $pegarRotulo "com.docker.compose.project.working_dir")
        Servico      = (& $pegarRotulo "com.docker.compose.service")
    }
}

function Get-ContainerProprioId {
    $saida = Invoke-ComposeCapturar @("ps", "-q", "db")
    foreach ($linha in ($saida -split "`r?`n")) {
        $linha = $linha.Trim()
        if ($linha -match '^[0-9a-fA-F]{12,64}$') { return $linha }
    }
    return ""
}

function Test-MesmoContainer {
    param([string]$A, [string]$B)
    if ([string]::IsNullOrWhiteSpace($A) -or
        [string]::IsNullOrWhiteSpace($B)) { return $false }
    return ($A.StartsWith($B, [System.StringComparison]::OrdinalIgnoreCase) -or
        $B.StartsWith($A, [System.StringComparison]::OrdinalIgnoreCase))
}

function Test-PastaIgualRaiz {
    param([string]$Pasta)
    if ([string]::IsNullOrWhiteSpace($Pasta)) { return $false }
    $normalizada = $Pasta.Replace("/", "\").TrimEnd("\")
    $raiz = $root.Replace("/", "\").TrimEnd("\")
    return ($normalizada -ieq $raiz)
}

function Get-ContainersNaPorta {
    param([int]$Porta)
    $script:ErroDockerPs = $false
    $saida = & docker ps --format "{{.ID}}|{{.Names}}|{{.Ports}}" 2>$null
    if ($LASTEXITCODE -ne 0) {
        $script:ErroDockerPs = $true
        return @()
    }
    $achados = @()
    foreach ($linha in @($saida)) {
        $partes = "$linha" -split '\|', 3
        if ($partes.Count -lt 3) { continue }
        # Porta do host exata: "127.0.0.1:5432->5432/tcp" casa,
        # "127.0.0.1:15432->..." nao casa.
        if ($partes[2] -match "(^|[^0-9])$Porta->") {
            $info = Get-InfoContainer $partes[0].Trim()
            if ($info) {
                $achados += $info
            } else {
                $achados += [pscustomobject]@{
                    Id = $partes[0].Trim(); Nome = $partes[1].Trim()
                    Imagem = ""; Status = "running"; Restarting = $false
                    RestartCount = 0; ExitCode = 0; Health = ""
                    Projeto = ""; Pasta = ""; Servico = ""
                }
            }
        }
    }
    return $achados
}

function Get-ProcessoNaPorta {
    param([int]$Porta)
    $pidDono = 0
    try {
        $conexao = Get-NetTCPConnection -LocalPort $Porta -State Listen `
            -ErrorAction Stop | Select-Object -First 1
        if ($conexao) { $pidDono = [int]$conexao.OwningProcess }
    } catch {
        # Sem Get-NetTCPConnection utilizavel: tenta o netstat abaixo.
    }
    if ($pidDono -le 0) {
        try {
            foreach ($linha in (& netstat.exe -ano 2>$null)) {
                if ("$linha" -match "[:.]$Porta\s+\S+\s+LISTENING\s+(\d+)") {
                    $pidDono = [int]$matches[1]
                    break
                }
            }
        } catch { }
    }
    if ($pidDono -le 0) { return $null }
    $nome = ""
    $caminho = ""
    $proc = Get-Process -Id $pidDono -ErrorAction SilentlyContinue
    if ($proc) {
        $nome = $proc.ProcessName
        try { $caminho = "$($proc.Path)" } catch { }
    }
    $cim = Get-CimInstance Win32_Process -Filter "ProcessId = $pidDono" `
        -ErrorAction SilentlyContinue
    if ($cim) {
        if (-not $nome) { $nome = "$($cim.Name)" }
        if (-not $caminho) { $caminho = "$($cim.ExecutablePath)" }
    }
    return [pscustomobject]@{
        Pid = $pidDono; Nome = $nome; Caminho = $caminho
    }
}

function Test-PostgresTcp {
    param([int]$Porta)
    # Fala o protocolo do Postgres: manda um SSLRequest e espera o
    # byte de resposta ('S' aceita SSL, 'N' sem SSL). So um Postgres
    # de verdade e pronto responde isso; o proxy do Docker com o
    # backend caido, um Postgres ainda subindo (responde erro) ou
    # outro programa na porta nao passam neste teste.
    $cliente = New-Object System.Net.Sockets.TcpClient
    try {
        $async = $cliente.BeginConnect("127.0.0.1", $Porta, $null, $null)
        if (-not $async.AsyncWaitHandle.WaitOne(1500)) { return $false }
        $cliente.EndConnect($async)
        $fluxo = $cliente.GetStream()
        $fluxo.ReadTimeout = 1500
        $fluxo.WriteTimeout = 1500
        # SSLRequest: tamanho 8 + codigo 80877103, big-endian.
        $pedido = [byte[]](0, 0, 0, 8, 4, 210, 22, 47)
        $fluxo.Write($pedido, 0, $pedido.Length)
        $fluxo.Flush()
        $resposta = $fluxo.ReadByte()
        return ($resposta -eq 83 -or $resposta -eq 78)
    } catch {
        return $false
    } finally {
        $cliente.Close()
    }
}

function Test-PgIsReadyExec {
    param([string]$Usuario, [string]$Banco)
    # Sonda antiga, agora so diagnostico: roda no maximo uma vez e
    # guarda o erro para ser mostrado. Nunca decide a prontidao.
    if ($script:SondaExecTestada) {
        return ($script:ErroSondaExec -eq "")
    }
    $script:SondaExecTestada = $true
    $arquivoErro = Join-Path ([System.IO.Path]::GetTempPath()) `
        ("olho-certo-pg-isready-" + [guid]::NewGuid().ToString("N") + ".log")
    try {
        if ($script:UsaPluginCompose) {
            $saida = & docker compose exec -T db pg_isready `
                -U $Usuario -d $Banco 2>$arquivoErro
        } else {
            $saida = & docker-compose exec -T db pg_isready `
                -U $Usuario -d $Banco 2>$arquivoErro
        }
        $codigo = $LASTEXITCODE
        if ($codigo -ne 0) {
            $detalhe = ""
            if (Test-Path $arquivoErro) {
                $detalhe = Get-Content $arquivoErro -Raw `
                    -ErrorAction SilentlyContinue
            }
            if ([string]::IsNullOrWhiteSpace("$detalhe") -and $saida) {
                $detalhe = ($saida | ForEach-Object { "$_" }) -join " "
            }
            $detalhe = ("$detalhe" -replace '\s+', ' ').Trim()
            if ($detalhe.Length -gt 300) {
                $detalhe = $detalhe.Substring(0, 300) + "..."
            }
            if ($detalhe) {
                $script:ErroSondaExec = "codigo $codigo - $detalhe"
            } else {
                $script:ErroSondaExec = "codigo $codigo, sem mensagem"
            }
            return $false
        }
        return $true
    } catch {
        $script:ErroSondaExec = $_.Exception.Message
        return $false
    } finally {
        Remove-Item $arquivoErro -Force -ErrorAction SilentlyContinue
    }
}

function Mostrar-DiagnosticoBanco {
    Write-Host ""
    Write-Host "--- diagnostico automatico do banco ---" -ForegroundColor Yellow
    if ($script:ErroSondaExec) {
        Write-Host "Sonda 'docker compose exec -T db pg_isready' falhou: $($script:ErroSondaExec)"
        Write-Host "(Ela e so diagnostico; a prontidao e medida por TCP/health.)"
        Write-Host ""
    }
    Write-Host "> docker compose ps"
    $ps = Invoke-ComposeCapturar @("ps")
    if ([string]::IsNullOrWhiteSpace($ps)) {
        Write-Host "(sem saida - o Docker Desktop esta aberto e pronto?)"
    } else {
        $ps -split "`r?`n" | ForEach-Object { Write-Host $_ }
    }
    Write-Host ""
    Write-Host "> docker compose logs --tail 40 db"
    $logs = Invoke-ComposeCapturar @("logs", "--tail", "40", "db")
    if ([string]::IsNullOrWhiteSpace($logs)) {
        Write-Host "(sem logs do container do banco)"
    } else {
        $logs -split "`r?`n" | ForEach-Object { Write-Host $_ }
    }
    Write-Host "--- fim do diagnostico ---" -ForegroundColor Yellow
}

function Falhar-Banco {
    param([string]$Mensagem, [string[]]$Dicas = @())
    Write-Host ""
    Write-Host "ERRO: $Mensagem" -ForegroundColor Red
    Mostrar-DiagnosticoBanco
    if ($Dicas.Count -gt 0) {
        Write-Host ""
        Write-Host "O que fazer:" -ForegroundColor Yellow
        foreach ($dica in $Dicas) { Write-Host "  - $dica" }
    }
    Write-Host ""
    Write-Host "Nada foi aberto. Corrija o item acima e rode o iniciador de novo."
    Pausar
    exit 1
}

function Resolver-ConflitoPortaBanco {
    param([int]$Porta)
    # Retorna $true se a porta esta livre ou e do container DESTA
    # copia. Container de outra copia: mostra quem e e pergunta
    # antes de parar (parar nao apaga dados nem volume). Programa
    # fora do Docker: identifica e orienta, sem encerrar nada.
    $proprioId = Get-ContainerProprioId
    $candidatos = @(Get-ContainersNaPorta $Porta)
    if ($script:ErroDockerPs) {
        Write-Host "Nao consegui listar os containers (docker ps falhou)." -ForegroundColor Red
        Write-Host "Confira se o Docker Desktop esta aberto e pronto e tente de novo."
        return $false
    }
    foreach ($cand in $candidatos) {
        $ehProprio = $false
        if ($proprioId -and (Test-MesmoContainer $cand.Id $proprioId)) {
            $ehProprio = $true
        }
        if ($cand.Pasta -and (Test-PastaIgualRaiz $cand.Pasta)) {
            $ehProprio = $true
        }
        if ($ehProprio) { continue }
        Write-Host ""
        Write-Host "A porta $Porta (banco) ja esta ocupada por OUTRO container:" -ForegroundColor Yellow
        Write-Host "  Container: $($cand.Nome)"
        if ($cand.Imagem) { Write-Host "  Imagem:    $($cand.Imagem)" }
        if ($cand.Projeto) { Write-Host "  Projeto:   $($cand.Projeto)" }
        if ($cand.Pasta) {
            Write-Host "  Pasta:     $($cand.Pasta)"
        } else {
            Write-Host "  Pasta:     (nao identificada; nao e esta copia: $root)"
        }
        Write-Host "Isso costuma ser uma copia antiga do Olho Certo (outra pasta,"
        Write-Host "ex.: um ZIP anterior) com o banco ainda ligado. Duas copias nao"
        Write-Host "conseguem usar a porta $Porta ao mesmo tempo."
        Write-Host "Parar esse container NAO apaga dados nem volume: ele pode ser"
        Write-Host "religado depois com 'docker start $($cand.Nome)' ou pelo"
        Write-Host "iniciador daquela outra pasta."
        if (-not (Perguntar-SimNao "Parar o container antigo '$($cand.Nome)' agora para liberar a porta?" $false)) {
            Write-Host "Sem parar o antigo, esta copia nao consegue subir o banco." -ForegroundColor Yellow
            Write-Host "Quando quiser, pare ele manualmente com:"
            Write-Host "  docker stop $($cand.Nome)"
            Write-Host "(so parar; nao use 'docker compose down -v' na outra pasta,"
            Write-Host "pois o -v apaga o volume com os dados daquela copia.)"
            return $false
        }
        Write-Host "Parando $($cand.Nome) (sem apagar nada)..."
        & docker stop $cand.Id 2>$null | Out-Null
        if ($LASTEXITCODE -ne 0) {
            Write-Host "O Docker nao conseguiu parar '$($cand.Nome)'." -ForegroundColor Red
            Write-Host "Tente manualmente: docker stop $($cand.Nome)"
            return $false
        }
        $script:ParouContainerAntigo = $true
        Write-Host "Container antigo parado; dados e volume preservados." -ForegroundColor Green
    }
    # Ainda sobrou alguem na porta? Container proprio = tudo certo.
    $restantes = @(Get-ContainersNaPorta $Porta)
    $temProprio = $false
    foreach ($cand in $restantes) {
        $ehProprio = $false
        if ($proprioId -and (Test-MesmoContainer $cand.Id $proprioId)) {
            $ehProprio = $true
        }
        if ($cand.Pasta -and (Test-PastaIgualRaiz $cand.Pasta)) {
            $ehProprio = $true
        }
        if ($ehProprio) {
            $temProprio = $true
        } else {
            Write-Host "A porta $Porta continua ocupada pelo container '$($cand.Nome)'." -ForegroundColor Red
            return $false
        }
    }
    if ($temProprio) { return $true }
    $processo = Get-ProcessoNaPorta $Porta
    $ocupada = Test-PortaEmUso $Porta
    if (-not $ocupada -and $processo -and $candidatos.Count -eq 0 -and
        $processo.Nome -notmatch '(?i)docker|wsl|vpnkit') {
        $ocupada = $true
    }
    if (-not $ocupada) { return $true }
    Write-Host ""
    Write-Host "A porta $Porta (banco) esta ocupada por um programa fora do Docker:" -ForegroundColor Yellow
    if ($processo) {
        Write-Host "  Processo: $($processo.Nome) (PID $($processo.Pid))"
        if ($processo.Caminho) { Write-Host "  Caminho:  $($processo.Caminho)" }
    } else {
        Write-Host "  (nao consegui identificar o processo dono da porta)"
    }
    if ($processo -and $processo.Nome -match '(?i)postgres') {
        Write-Host "Parece um PostgreSQL instalado direto no Windows. Pare o servico"
        Write-Host "dele (Win+R, services.msc, servico 'postgresql...', Parar) ou"
        Write-Host "mude a porta dele; depois rode o iniciador de novo."
    } elseif ($processo -and $processo.Nome -match '(?i)docker|wsl|vpnkit') {
        Write-Host "Parece o proxy do Docker Desktop travado sem container atras."
        Write-Host "Reinicie o Docker Desktop (icone na bandeja, Restart) e tente de novo."
    } else {
        Write-Host "Feche esse programa (ou mude a porta dele) e rode o iniciador"
        Write-Host "de novo. Nao vou encerrar programa de outra pessoa sozinho."
    }
    Write-Host "Se esse Postgres fora do Docker for de proposito, ajuste a porta"
    Write-Host "no docker-compose.yml e na DATABASE_URL do services\api\.env juntos."
    return $false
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
Garantir-DockerDaemon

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

# Outra copia do projeto (ou outro programa) na porta do banco?
# Resolve ANTES de subir: sem isso o compose falha com 'port is
# already allocated' ou, pior, a API conversa com o banco errado.
if (-not (Resolver-ConflitoPortaBanco $dbPorta)) {
    Write-Host ""
    Write-Host "Banco nao iniciado por causa do conflito na porta $dbPorta (acima)."
    Pausar
    exit 1
}

Write-Host "Subindo o banco de dados (Docker)..."
Invoke-Compose @("up", "-d", "db")
if ($script:UltimoExitCompose -ne 0) {
    # Corrida rara: alguem pegou a porta entre a checagem e o up.
    # Reconfere (perguntando antes de parar qualquer container) e,
    # se liberou agora, tenta subir uma segunda vez.
    $parouAntes = $script:ParouContainerAntigo
    $liberou = Resolver-ConflitoPortaBanco $dbPorta
    if ($liberou -and $script:ParouContainerAntigo -and -not $parouAntes) {
        Write-Host "Tentando subir o banco de novo..."
        Invoke-Compose @("up", "-d", "db")
    }
}
if ($script:UltimoExitCompose -ne 0) {
    if (-not (Test-DockerDaemon)) {
        Falhar-Banco "O Docker parou de responder ao subir o banco." @(
            "Abra o Docker Desktop, espere ele ficar pronto (icone estavel na bandeja) e rode o iniciador de novo.")
    }
    Falhar-Banco "O Docker nao subiu o banco (veja o erro do compose acima)." @(
        "Se o erro acima fala 'port is already allocated', outra copia ou programa esta na porta ${dbPorta}: pare ele (sem apagar volume) e tente de novo.",
        "Se fala de download de imagem/rede, confira a internet e tente de novo.",
        "Confira nos logs acima se o container morreu ao iniciar.")
}

# Prontidao de verdade, sem depender do exec: TCP falando o
# protocolo do Postgres em 127.0.0.1:<porta> e/ou healthcheck do
# container (docker inspect). Durante a espera, container morto ou
# reiniciando em loop falha cedo com os logs, sem 90s de espera cega.
Write-Host "Esperando o banco ficar pronto (127.0.0.1:$dbPorta)..."
$bancoPronto = $false
$comoFicouPronto = ""
$idBanco = ""
$restartInicial = $null
$vezesReiniciando = 0
$vezesTcpOk = 0
$falhasInspect = 0
for ($i = 0; $i -lt 45; $i++) {
    if (-not $idBanco) { $idBanco = Get-ContainerProprioId }
    $info = $null
    if ($idBanco) { $info = Get-InfoContainer $idBanco }
    if ($info) {
        $falhasInspect = 0
        if ($null -eq $restartInicial) {
            $restartInicial = $info.RestartCount
        }
        if ($info.Status -eq "exited" -or $info.Status -eq "dead") {
            Falhar-Banco "O container do banco parou sozinho (estado: $($info.Status), codigo de saida: $($info.ExitCode)). Nao adianta esperar os 90 segundos." @(
                "Leia o fim dos logs acima: e la que o Postgres diz o motivo (senha, volume ou permissao, por exemplo).",
                "Nao apague o volume para 'resolver': isso apaga os dados. Se nao entender o log, guarde um print dele.")
        }
        $deltaRestart = $info.RestartCount - $restartInicial
        if ($info.Restarting) {
            $vezesReiniciando++
        } elseif ($deltaRestart -eq 0) {
            $vezesReiniciando = 0
        }
        if ($deltaRestart -ge 3 -or $vezesReiniciando -ge 3) {
            Falhar-Banco "O container do banco esta reiniciando em loop (reinicios: $($info.RestartCount))." @(
                "Leia o fim dos logs acima para achar o motivo da queda repetida.",
                "Nao apague o volume para 'resolver': isso apaga os dados.")
        }
    } elseif ($idBanco) {
        $falhasInspect++
        if ($falhasInspect -ge 3) {
            if (-not (Test-DockerDaemon)) {
                Falhar-Banco "O Docker parou de responder durante a espera do banco." @(
                    "Abra o Docker Desktop, espere ele ficar pronto e rode o iniciador de novo.")
            }
            Falhar-Banco "O container do banco sumiu durante a espera (o docker inspect nao acha mais ele)." @(
                "Veja o 'docker compose ps' acima e rode o iniciador de novo.")
        }
    }
    $tcpOk = Test-PostgresTcp $dbPorta
    if ($tcpOk) { $vezesTcpOk++ } else { $vezesTcpOk = 0 }
    $healthOk = ($info -and $info.Health -eq "healthy")
    # TCP respondendo o protocolo ja prova que da para conectar;
    # o healthcheck confirma. Se o health demorar/divergir, 3 TCPs
    # seguidos (uns 6s) tambem aceitam, para nao repetir a espera
    # cega quando so a sonda esta quebrada.
    if ($tcpOk -and ($healthOk -or -not $info -or -not $info.Health -or
            $vezesTcpOk -ge 3)) {
        $bancoPronto = $true
        $comoFicouPronto = "TCP 127.0.0.1:$dbPorta respondendo"
        if ($healthOk) { $comoFicouPronto += " + healthcheck healthy" }
        break
    }
    if ($healthOk -and (Test-PortaEmUso $dbPorta)) {
        $bancoPronto = $true
        $comoFicouPronto = "healthcheck healthy + porta $dbPorta aberta"
        break
    }
    if ($i -gt 0 -and ($i % 8) -eq 0) {
        $estado = "desconhecido"
        $health = "sem healthcheck"
        if ($info) {
            $estado = $info.Status
            if ($info.Health) { $health = $info.Health }
        }
        $tcpTexto = "sem resposta"
        if ($tcpOk) { $tcpTexto = "responde" }
        Write-Host "  ...ainda esperando ($($i * 2)s; container: $estado; health: $health; TCP: $tcpTexto)"
    }
    Start-Sleep -Seconds 2
}
if (-not $bancoPronto) {
    [void](Test-PgIsReadyExec $dbUsuario $dbNome)
    Falhar-Banco "O banco nao ficou pronto em 90 segundos (TCP 127.0.0.1:$dbPorta sem resposta de Postgres e/ou healthcheck sem ficar 'healthy')." @(
        "Veja o 'docker compose ps' e os logs acima: container 'exited'/'restarting' ou erro no log indica o motivo.",
        "Se o log diz 'ready to accept connections' mas o TCP nao responde, confira se outra copia/programa pegou a porta $dbPorta e reinicie o Docker Desktop.",
        "Nao apague o volume para 'resolver': isso apaga os dados.")
}
# A sonda antiga roda uma vez, so para diagnostico: se ela falhar
# com o banco respondendo de verdade, avisa e segue normalmente.
if (-not (Test-PgIsReadyExec $dbUsuario $dbNome)) {
    Write-Host "Aviso: a sonda antiga 'docker compose exec -T db pg_isready' falhou ($($script:ErroSondaExec)), mas o banco respondeu de verdade ($comoFicouPronto). Seguindo normalmente." -ForegroundColor Yellow
}
Write-Host "Banco pronto ($comoFicouPronto)." -ForegroundColor Green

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

# Icones PNG do PWA nao ficam no Git: gera a partir do desenho do logo
# (Node puro, sem dependencia). O iniciador chama o vite direto, sem
# passar pelo npm, entao o predev do web nao rodaria sozinho aqui.
# Icone que ja existe e mantido; apagar os PNGs forca regenerar.
Push-Location $webDir
& node "scripts\gerar-icones.mjs"
$exitIcones = $LASTEXITCODE
Pop-Location
if ($exitIcones -ne 0) {
    Erro-E-Sair "Nao consegui gerar os icones do PWA (apps\web\scripts\gerar-icones.mjs). Veja o erro acima e rode o iniciador de novo."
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
    $procWeb = Iniciar-Servico "Web" $webDir "web" ".\node_modules\.bin\vite.cmd --host --port 5173 --strictPort"
}
if ($adminJaNoAr) {
    Write-Host "O painel master ja esta respondendo em $adminUrl - reaproveitando." -ForegroundColor Yellow
} else {
    $procAdmin = Iniciar-Servico "Painel master" $adminDir "admin" ".\node_modules\.bin\vite.cmd --host --port 5174 --strictPort"
}

# So abre o navegador com API e web respondendo de verdade. Se um dos
# dois morrer ou nao responder, mostra o log e encerra o que subiu -
# nunca abre tela quebrada calado.
Write-Host ""
Write-Host "Esperando API ($apiHealth), web ($webUrl) e painel master ($adminUrl) responderem..."
$pronto = $false
$falha = $null
$apiOk = $apiJaNoAr
$webOk = $webJaNoAr
$adminOk = $adminJaNoAr
$statusAnterior = ""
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
    if (-not $apiOk) { $apiOk = Test-HttpOk $apiHealth }
    if (-not $webOk) { $webOk = Test-HttpOk $webUrl }
    if (-not $adminOk) { $adminOk = Test-HttpOk $adminUrl }
    $statusApi = if ($apiOk) { "ok" } else { "aguardando" }
    $statusWeb = if ($webOk) { "ok" } else { "aguardando" }
    $statusAdmin = if ($adminOk) { "ok" } else { "aguardando" }
    $status = "  API: $statusApi | web: $statusWeb | painel master: $statusAdmin"
    if ($status -ne $statusAnterior) {
        Write-Host $status
        $statusAnterior = $status
    }
    if ($apiOk -and $webOk -and $adminOk) {
        $pronto = $true
        break
    }
    Start-Sleep -Seconds 2
}
if (-not $pronto -and -not $falha) {
    $faltando = @()
    if (-not $apiOk) { $faltando += "API ($apiHealth)" }
    if (-not $webOk) { $faltando += "web ($webUrl)" }
    if (-not $adminOk) { $faltando += "painel master ($adminUrl)" }
    $falha = "Nao respondeu em 120 segundos: " + ($faltando -join ", ") + "."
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
