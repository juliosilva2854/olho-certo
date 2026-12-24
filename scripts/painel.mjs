// Olho Certo — painel interativo de terminal (Node puro, zero dependencia).
//
// Uma tela so para ver e comandar banco (Docker), API, web do cliente e
// painel master: status ao vivo, logs rolando e teclas para
// iniciar/parar/reiniciar cada servico e todos de uma vez, abrir o
// navegador, rodar migrate/testes, atualizar (git pull) e sair
// mantendo ou parando os servicos.
//
// Entrada facil no Windows: olho-certo.bat na raiz (dois cliques).
// Linux/macOS: ./olho-certo.sh ou `node scripts/painel.mjs`.
//
// Compatibilidade com o iniciador/parador existentes (NAO quebra nada):
//   - mesmos logs: logs/api.log, logs/web.log, logs/admin.log (+ .err.log)
//   - mesmos PIDs: logs/api.pid, logs/web.pid, logs/admin.pid no formato
//     "PID;ticks" que o parar-olho-certo.ps1 ja entende e confere
//   - servicos sobem ocultos/em segundo plano, do mesmo jeito:
//     API via node_modules/.bin/tsx src/server.ts, web/master via
//     vite --host --port <porta> --strictPort (vite.cmd/tsx.cmd no Windows)
//   - banco via docker compose up -d db / stop (volume preservado)
//   - sonda HTTP crua em 127.0.0.1, sem proxy e sem DNS (igual ao .ps1)
//
// O painel NAO substitui a primeira instalacao: quem cria o
// services/api/.env (com JWT_SECRET forte), instala dependencias
// (npm ci) e resolve conflito de porta do banco com outra copia do
// projeto continua sendo o iniciar-olho-certo.bat. Se faltar algo
// disso, o painel avisa e aponta para o iniciador.
//
// Sem TTY (pipe/CI/redirecionamento) ele nao trava: imprime o status
// uma vez e sai. Comandos nao interativos:
//   node scripts/painel.mjs --status
//   node scripts/painel.mjs --iniciar tudo|banco|api|web|master
//   node scripts/painel.mjs --parar   tudo|banco|api|web|master
//   node scripts/painel.mjs --reiniciar tudo|banco|api|web|master
//   node scripts/painel.mjs --migrate | --testes | --atualizar

import { spawn, execFile } from "node:child_process";
import {
  existsSync, mkdirSync, openSync, closeSync, readFileSync,
  writeFileSync, unlinkSync, statSync, readSync,
} from "node:fs";
import net from "node:net";
import os from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = dirname(dirname(fileURLToPath(import.meta.url)));
const LOG_DIR = join(RAIZ, "logs");
const WINDOWS = process.platform === "win32";
const SEM_COR = !!process.env.NO_COLOR || !process.stdout.isTTY;

// ------------------------------------------------------------ .env da API
// Lista fechada, igual ao iniciador: so variaveis que a API conhece
// entram no ambiente dos filhos. Um .env adulterado nao consegue
// definir PATH/NODE_OPTIONS/ComSpec e sequestrar os comandos daqui.
// Variavel ja definida no terminal tem prioridade sobre o .env
// (comportamento padrao de dotenv; permite, por exemplo,
// ALLOW_MEMORY_STORE=1 node scripts/painel.mjs --iniciar api).
const ENV_PERMITIDAS = [
  "DATABASE_URL", "JWT_SECRET", "PORT", "HOST", "NODE_ENV",
  "CORS_ORIGINS", "ALLOW_MEMORY_STORE", "PIX_WEBHOOK_SECRET",
  "DELIVERY_WEBHOOK_SECRET", "BILLING_WEBHOOK_SECRET",
  "PLATFORM_ADMIN_EMAILS", "PUBLIC_BASE_URL", "APP_BASE_URL",
  "ALERT_SCAN_SECONDS", "BILLING_SCAN_SECONDS",
  "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REDIRECT_URI",
  "GOOGLE_ALLOWED_RETURN_ORIGINS", "TOTP_ENCRYPTION_KEY",
  "RETENTION_SCAN_SECONDS", "OCCUPANCY_RETENTION_DAYS",
  "RESOLVED_ALERT_RETENTION_DAYS", "AUDIT_RETENTION_DAYS", "TRUST_PROXY",
  "LOG_LEVEL",
];

function lerEnvArquivo() {
  const valores = {};
  const caminho = join(RAIZ, "services", "api", ".env");
  if (!existsSync(caminho)) return valores;
  let texto = "";
  try { texto = readFileSync(caminho, "utf8"); } catch { return valores; }
  for (const linha of texto.split(/\r?\n/)) {
    const m = linha.match(/^\s*([^#=\s]+)\s*=(.*)$/);
    if (!m || !ENV_PERMITIDAS.includes(m[1].trim())) continue;
    let valor = m[2].trim();
    if (valor.length >= 2 &&
        ((valor[0] === '"' && valor.at(-1) === '"') ||
         (valor[0] === "'" && valor.at(-1) === "'"))) {
      valor = valor.slice(1, -1);
    }
    valores[m[1].trim()] = valor;
  }
  return valores;
}

const ENV_ARQUIVO = lerEnvArquivo();
function env(nome, padrao = "") {
  if (process.env[nome] !== undefined && process.env[nome] !== "") {
    return process.env[nome];
  }
  return ENV_ARQUIVO[nome] ?? padrao;
}

const PORTA_API = Number(env("PORT", "3333")) || 3333;
const BANCO_URL = env("DATABASE_URL").match(
  /^postgres(?:ql)?:\/\/[^@]*@([^:/]+)(?::(\d+))?\//);
const HOST_BANCO = BANCO_URL?.[1] ?? "127.0.0.1";
const PORTA_BANCO = BANCO_URL?.[2] ? Number(BANCO_URL[2]) : 5432;
// Banco fora desta máquina não é o do docker compose: o painel mostra
// o status dele, mas não tenta ligar/desligar pelo Docker local.
const BANCO_REMOTO = !["127.0.0.1", "localhost", "::1"].includes(HOST_BANCO);

const SERVICOS = {
  banco: {
    id: "banco", rotulo: "BANCO", tecla: "1", porta: PORTA_BANCO,
    descricao: "PostgreSQL (Docker)",
  },
  api: {
    id: "api", rotulo: "API", tecla: "2", porta: PORTA_API,
    pasta: join(RAIZ, "services", "api"), base: "api",
    caminhoSonda: "/health", descricao: "API Fastify",
  },
  web: {
    id: "web", rotulo: "WEB", tecla: "3", porta: 5173,
    pasta: join(RAIZ, "apps", "web"), base: "web",
    caminhoSonda: "/", descricao: "sistema do cliente",
  },
  master: {
    id: "master", rotulo: "MASTER", tecla: "4", porta: 5174,
    pasta: join(RAIZ, "apps", "admin"), base: "admin",
    caminhoSonda: "/", descricao: "painel master (só admin)",
  },
};
const ORDEM = ["banco", "api", "web", "master"];
const ALIASES = { admin: "master", sistema: "web", cliente: "web" };

// estado ao vivo: 'no-ar' | 'parado' | 'sem-resposta' | 'desconhecido'
const estado = Object.fromEntries(ORDEM.map((id) => [id, {
  situacao: "desconhecido", pid: null, detalhe: "",
}]));
let ipRedeCache = { ip: null, quando: 0 };
let dockerCache = { compose: undefined, daemon: null, quando: 0 };

// ------------------------------------------------------------- utilidades
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const semAnsi = (s) => s.replace(/\x1b\[[0-9;]*m/g, "").replace(/\r/g, "");

function ipRedeLocal() {
  if (Date.now() - ipRedeCache.quando < 30_000) return ipRedeCache.ip;
  let melhor = null;
  for (const [nome, enderecos] of Object.entries(os.networkInterfaces())) {
    for (const e of enderecos ?? []) {
      if (e.family !== "IPv4" || e.internal) continue;
      const ip = e.address;
      if (!/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) continue;
      let pontos = ip.startsWith("192.168.") ? 3 : ip.startsWith("10.") ? 2 : 1;
      if (/virtual|vmware|vethernet|docker|hyper-v|wsl|vbox|veth/i.test(nome)) {
        pontos -= 5;
      }
      if (!melhor || pontos > melhor.pontos) melhor = { ip, pontos };
    }
  }
  ipRedeCache = { ip: melhor?.ip ?? null, quando: Date.now() };
  return ipRedeCache.ip;
}

// Sonda HTTP crua em 127.0.0.1 (socket direto: sem proxy do sistema,
// sem DNS de "localhost", sem TLS) — mesma razao do iniciador .ps1.
function sondaHttp(porta, caminho) {
  return new Promise((resolve) => {
    const cliente = net.connect({ host: "127.0.0.1", port: porta });
    let dados = "";
    let fim = false;
    const terminar = (r) => {
      if (fim) return;
      fim = true;
      cliente.destroy();
      resolve(r);
    };
    cliente.setTimeout(1500, () => terminar("sem-resposta"));
    cliente.on("connect", () => {
      cliente.write(
        `GET ${caminho} HTTP/1.1\r\nHost: 127.0.0.1:${porta}\r\n` +
        "Connection: close\r\n\r\n");
    });
    cliente.on("data", (d) => {
      dados += d.toString("latin1");
      if (dados.includes("\r\n")) {
        terminar(/^HTTP\/\d+(\.\d+)? 200( |\r|$)/.test(dados)
          ? "no-ar" : "sem-resposta");
      }
    });
    cliente.on("error", (e) =>
      terminar(e.code === "ECONNREFUSED" ? "parado" : "sem-resposta"));
    cliente.on("close", () => terminar(dados ? "sem-resposta" : "parado"));
  });
}

// Prontidao real do Postgres: SSLRequest (8 bytes) e o byte de resposta
// 'S'/'N'. So um Postgres pronto responde isso (igual ao iniciador).
function sondaPostgres(porta, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const cliente = net.connect({ host, port: porta });
    let fim = false;
    const terminar = (r) => {
      if (fim) return;
      fim = true;
      cliente.destroy();
      resolve(r);
    };
    cliente.setTimeout(1500, () => terminar("sem-resposta"));
    cliente.on("connect", () => {
      cliente.write(Buffer.from([0, 0, 0, 8, 4, 210, 22, 47]));
    });
    cliente.on("data", (d) =>
      terminar(d[0] === 83 || d[0] === 78 ? "no-ar" : "sem-resposta"));
    cliente.on("error", (e) =>
      terminar(e.code === "ECONNREFUSED" ? "parado" : "sem-resposta"));
    cliente.on("close", () => terminar("sem-resposta"));
  });
}

function executar(cmd, args, { cwd = RAIZ, timeout = 30_000, aoLinha } = {}) {
  return new Promise((resolve) => {
    let filho;
    try {
      filho = spawn(cmd, args, {
        cwd, windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (e) {
      resolve({ codigo: -1, saida: "", erro: String(e) });
      return;
    }
    let saida = "", erro = "", restoOut = "", restoErr = "";
    const timer = setTimeout(() => {
      try { filho.kill("SIGKILL"); } catch { /* ja morreu */ }
    }, timeout);
    const alimentar = (trecho, ehErro) => {
      if (ehErro) erro += trecho; else saida += trecho;
      if (!aoLinha) return;
      let resto = (ehErro ? restoErr : restoOut) + trecho;
      const linhas = resto.split(/\r?\n/);
      resto = linhas.pop() ?? "";
      for (const l of linhas) if (l.trim()) aoLinha(semAnsi(l));
      if (ehErro) restoErr = resto; else restoOut = resto;
    };
    filho.stdout.on("data", (d) => alimentar(d.toString("utf8"), false));
    filho.stderr.on("data", (d) => alimentar(d.toString("utf8"), true));
    filho.on("error", (e) => {
      clearTimeout(timer);
      resolve({ codigo: -1, saida, erro: erro || String(e) });
    });
    filho.on("close", (codigo) => {
      clearTimeout(timer);
      if (aoLinha) {
        for (const resto of [restoOut, restoErr]) {
          if (resto.trim()) aoLinha(semAnsi(resto));
        }
      }
      resolve({ codigo: codigo ?? -1, saida, erro });
    });
  });
}

function comandoExiste(nome) {
  return new Promise((resolve) => {
    execFile(WINDOWS ? "where" : "which", [nome],
      { windowsHide: true, timeout: 5_000 },
      (e) => resolve(!e));
  });
}

// --------------------------------------------------------------- PID/log
// Formato compativel com iniciar/parar .ps1: "PID;ticks" onde ticks e o
// horario de inicio no relogio do .NET (100ns desde 0001-01-01 UTC).
// O parar confere PID + horario para nunca matar processo que reusou
// o numero; o painel grava no mesmo formato e confere do mesmo jeito.
function ticksAgora() {
  return (621355968000000000n + BigInt(Date.now()) * 10000n).toString();
}
function ticksParaMs(ticks) {
  try {
    return Number((BigInt(ticks) - 621355968000000000n) / 10000n);
  } catch { return null; }
}

function lerPid(svc) {
  try {
    const linha = readFileSync(join(LOG_DIR, `${svc.base}.pid`), "utf8")
      .split(/\r?\n/)[0].trim();
    const [pidTxt, ticks] = linha.split(";");
    const pid = Number(pidTxt);
    if (!Number.isInteger(pid) || pid <= 0) return null;
    return { pid, ticks: ticks?.trim() || null };
  } catch { return null; }
}

function processoVivo(pid) {
  try { process.kill(pid, 0); return true; }
  catch (e) { return e.code === "EPERM"; }
}

// Quem e o dono deste PID? Nome, linha de comando e horario de inicio,
// para conferir que e processo DESTE projeto antes de encerrar.
async function infoProcesso(pid) {
  if (!processoVivo(pid)) return null;
  if (WINDOWS) {
    const script =
      `$p = Get-CimInstance Win32_Process -Filter "ProcessId = ${pid}"; ` +
      "if ($p) { [pscustomobject]@{ nome = $p.Name; " +
      "cmd = $p.CommandLine; " +
      "criado = $p.CreationDate.ToUniversalTime().ToString('o') } " +
      "| ConvertTo-Json -Compress }";
    const r = await executar("powershell.exe",
      ["-NoProfile", "-Command", script], { timeout: 10_000 });
    try {
      const j = JSON.parse(r.saida.trim());
      return {
        nome: String(j.nome ?? "").replace(/\.exe$/i, "").toLowerCase(),
        cmdline: String(j.cmd ?? ""),
        inicioMs: j.criado ? Date.parse(j.criado) : null,
      };
    } catch { /* cai para o tasklist abaixo */ }
    const t = await executar("tasklist.exe",
      ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { timeout: 10_000 });
    const m = t.saida.match(/^"([^"]+)"/m);
    if (!m) return null;
    return {
      nome: m[1].replace(/\.exe$/i, "").toLowerCase(),
      cmdline: "", inicioMs: null,
    };
  }
  if (process.platform === "linux") {
    try {
      const cmdline = readFileSync(`/proc/${pid}/cmdline`, "utf8")
        .split("\0").filter(Boolean).join(" ");
      let inicioMs = null;
      try {
        const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
        const resto = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
        const startTicks = Number(resto[19]); // campo 22 do /proc/<pid>/stat
        const btime = Number(
          readFileSync("/proc/stat", "utf8").match(/^btime (\d+)/m)?.[1]);
        if (startTicks && btime) {
          inicioMs = (btime + startTicks / 100) * 1000; // CLK_TCK=100
        }
      } catch { /* horario fica desconhecido */ }
      return {
        nome: (cmdline.split(" ")[0] ?? "").split("/").pop().toLowerCase(),
        cmdline, inicioMs,
      };
    } catch { return null; }
  }
  // macOS e outros POSIX
  const r = await executar("ps",
    ["-p", String(pid), "-o", "comm=,command="], { timeout: 5_000 });
  const linha = r.saida.trim();
  if (!linha) return null;
  const [nome, ...resto] = linha.split(/\s+/);
  return {
    nome: (nome ?? "").split("/").pop().toLowerCase(),
    cmdline: resto.join(" "), inicioMs: null,
  };
}

// Decide se pode encerrar o PID salvo, espelhando as regras do
// parar-olho-certo.ps1 (nunca matar programa de outra pessoa).
async function conferirPidDoProjeto(svc, salvo) {
  const info = await infoProcesso(salvo.pid);
  if (!info) return { pode: false, jaParado: true, motivo: "PID não existe mais" };
  const inicioSalvoMs = salvo.ticks ? ticksParaMs(salvo.ticks) : null;
  const horarioConfere = inicioSalvoMs !== null && info.inicioMs !== null
    ? Math.abs(info.inicioMs - inicioSalvoMs) <= 2000
    : null;
  if (horarioConfere === false) {
    return {
      pode: false, info,
      motivo: `o PID ${salvo.pid} agora é de outro processo ` +
        "(começou em outro horário); não vou encerrar nada por ele",
    };
  }
  const cmd = info.cmdline.toLowerCase();
  const raiz = RAIZ.toLowerCase();
  if (cmd && cmd.includes(raiz)) return { pode: true, info };
  if (horarioConfere === true) return { pode: true, info };
  if (!salvo.ticks && ["cmd", "node"].includes(info.nome)) {
    return { pode: true, info }; // arquivo antigo, só o número (paridade .ps1)
  }
  if (/tsx|vite/.test(cmd)) {
    return {
      pode: false, info,
      motivo: `o PID ${salvo.pid} parece do Olho Certo, mas não confirmei ` +
        "a pasta (pode ser outra cópia); feche manualmente se for o caso",
    };
  }
  return {
    pode: false, info,
    motivo: `o PID ${salvo.pid} é do processo "${info.nome}", ` +
      "não parece o Olho Certo; não vou encerrar",
  };
}

// ------------------------------------------------------------------ logs
// Anel de linhas exibidas na tela (tail dos logs/*.log + mensagens do
// painel + saida de migrate/testes/git). Filtrável por servico.
const FILTROS = ["todos", "api", "web", "master", "banco"];
let filtro = "todos";
let linhasLog = [];        // { servico, texto }
let rolagem = 0;           // linhas acima do fim (0 = colado no fim)
let interativo = false;
let mensagem = "Pronto. [1-4] liga/desliga · [i] inicia tudo · [?] ajuda";
let ocupado = false;

function registrar(servico, texto, silencioso = false) {
  for (const parte of String(texto).split(/\r?\n/)) {
    const limpa = semAnsi(parte).replace(/\t/g, "  ");
    if (!limpa.trim()) continue;
    linhasLog.push({ servico, texto: limpa });
    if (rolagem > 0) rolagem++; // mantém a janela onde o usuário está
  }
  if (linhasLog.length > 800) {
    linhasLog = linhasLog.slice(linhasLog.length - 800);
  }
  if (!interativo && !silencioso) {
    console.log(`[${servico}] ${semAnsi(String(texto))}`);
  }
}
const registrarPainel = (texto) => registrar("painel", texto);

function avisar(texto) {
  mensagem = texto;
  if (!interativo) console.log(texto);
  registrar("painel", texto, true); // já impresso acima no modo texto
}

// Tail incremental dos arquivos de log (o servico escreve, a gente le).
const offsetsLog = new Map();
function lerTailArquivo(servico, caminho, inicial = false) {
  let tamanho;
  try { tamanho = statSync(caminho).size; } catch { return; }
  let offset = offsetsLog.get(caminho) ?? 0;
  if (inicial) offset = Math.max(0, tamanho - 65_536);
  if (tamanho < offset) offset = 0; // arquivo truncado/rotacionado
  if (tamanho === offset) { offsetsLog.set(caminho, offset); return; }
  const ler = Math.min(tamanho - offset, 262_144);
  const buf = Buffer.alloc(ler);
  let fd;
  try {
    fd = openSync(caminho, "r");
    readSync(fd, buf, 0, ler, offset);
  } catch { return; } finally { if (fd !== undefined) closeSync(fd); }
  offsetsLog.set(caminho, offset + ler);
  let texto = buf.toString("utf8");
  if (inicial && offset > 0) {
    texto = texto.slice(texto.indexOf("\n") + 1); // descarta linha cortada
  }
  const linhas = texto.split(/\r?\n/).filter((l) => l.trim())
    // A sonda de status do próprio painel bate em /health: essas
    // linhas são ruído na tela (o arquivo de log fica intacto).
    .filter((l) => servico !== "api" || !l.includes('"url":"/health"'));
  // Na carga inicial, só o fim interessa; depois, tudo que chegou.
  for (const l of inicial ? linhas.slice(-60) : linhas) {
    registrar(servico, l);
  }
}

function acompanharLogs(inicial = false) {
  for (const id of ["api", "web", "master"]) {
    const svc = SERVICOS[id];
    lerTailArquivo(id, join(LOG_DIR, `${svc.base}.log`), inicial);
    lerTailArquivo(id, join(LOG_DIR, `${svc.base}.err.log`), inicial);
  }
}

// Logs do banco vêm do Docker (não há arquivo). Busca espaçada e só
// quando o filtro mostra banco/todos, para não pesar.
let ultimoLogBanco = "";
let buscandoLogBanco = false;
async function atualizarLogBanco() {
  if (buscandoLogBanco || (filtro !== "todos" && filtro !== "banco")) return;
  const compose = await detectarCompose();
  if (!compose) return;
  buscandoLogBanco = true;
  try {
    const r = await executar(compose.cmd,
      [...compose.args, "logs", "--tail", "30", "db"], { timeout: 10_000 });
    const texto = (r.saida + r.erro).trim();
    if (texto && texto !== ultimoLogBanco) {
      const primeira = ultimoLogBanco === "";
      const novas = texto.split(/\r?\n/)
        .filter((l) => l.trim() && !ultimoLogBanco.includes(l));
      ultimoLogBanco = texto;
      for (const l of novas.slice(primeira ? -10 : -30)) {
        registrar("banco", l.replace(/^\S+\s*\|\s*/, ""));
      }
    }
  } finally { buscandoLogBanco = false; }
}

// ---------------------------------------------------------------- docker
async function detectarCompose() {
  if (dockerCache.compose !== undefined &&
      Date.now() - dockerCache.quando < 15_000) {
    return dockerCache.compose;
  }
  let compose = null;
  if (await comandoExiste("docker")) {
    const v = await executar("docker", ["compose", "version"],
      { timeout: 10_000 });
    if (v.codigo === 0) compose = { cmd: "docker", args: ["compose"] };
  }
  if (!compose && await comandoExiste("docker-compose")) {
    compose = { cmd: "docker-compose", args: [] };
  }
  dockerCache = { compose, daemon: dockerCache.daemon, quando: Date.now() };
  return compose;
}

async function dockerDaemonOk() {
  if (dockerCache.daemon !== null &&
      Date.now() - dockerCache.quando < 15_000) {
    return dockerCache.daemon;
  }
  const r = await executar("docker", ["info"], { timeout: 10_000 });
  dockerCache.daemon = r.codigo === 0;
  dockerCache.quando = Date.now();
  return dockerCache.daemon;
}

async function rodarCompose(args, timeout = 120_000) {
  const compose = await detectarCompose();
  if (!compose) return null;
  return executar(compose.cmd, [...compose.args, ...args], {
    timeout,
    aoLinha: (l) => registrarPainel(`docker: ${l}`),
  });
}

// ------------------------------------------------------------- status
// A API registra cada requisição no log: sondar /health a cada
// segundo encheria logs/api.log de ruído do próprio painel. No
// ciclo de tela, a API é sondada por HTTP a cada 10s e por TCP
// (porta aberta/fechada) no meio; ações forçam a sonda HTTP.
let ultimaSondaHttpApi = 0;
let ultimoResultadoApi = "desconhecido";
function sondaTcp(porta) {
  return new Promise((resolve) => {
    const cliente = net.connect({ host: "127.0.0.1", port: porta });
    cliente.setTimeout(1000, () => { cliente.destroy(); resolve(false); });
    cliente.on("connect", () => { cliente.destroy(); resolve(true); });
    cliente.on("error", () => resolve(false));
  });
}
async function sondaApi(forcarHttp) {
  if (forcarHttp || Date.now() - ultimaSondaHttpApi > 10_000) {
    ultimaSondaHttpApi = Date.now();
    ultimoResultadoApi = await sondaHttp(
      SERVICOS.api.porta, SERVICOS.api.caminhoSonda);
    return ultimoResultadoApi;
  }
  if (!await sondaTcp(SERVICOS.api.porta)) {
    ultimoResultadoApi = "parado";
  }
  return ultimoResultadoApi;
}

let atualizandoStatus = false;
async function atualizarStatus(forcarHttp = true) {
  if (atualizandoStatus) return estado;
  atualizandoStatus = true;
  try {
  const [banco, api, web, master] = await Promise.all([
    sondaPostgres(SERVICOS.banco.porta, HOST_BANCO),
    sondaApi(forcarHttp),
    sondaHttp(SERVICOS.web.porta, SERVICOS.web.caminhoSonda),
    sondaHttp(SERVICOS.master.porta, SERVICOS.master.caminhoSonda),
  ]);
  estado.banco.situacao = banco;
  estado.api.situacao = api;
  estado.web.situacao = web;
  estado.master.situacao = master;
  for (const id of ["api", "web", "master"]) {
    const salvo = lerPid(SERVICOS[id]);
    estado[id].pid = salvo && processoVivo(salvo.pid) ? salvo.pid : null;
    if (estado[id].situacao === "parado" && estado[id].pid) {
      estado[id].situacao = "sem-resposta"; // processo vivo, porta fechada
      estado[id].detalhe = "subindo ou travado";
    } else {
      estado[id].detalhe = "";
    }
  }
  const compose = await detectarCompose();
  estado.banco.detalhe = BANCO_REMOTO
    ? "remoto (fora do Docker local)"
    : compose ? "" : "Docker não encontrado";
  return estado;
  } finally { atualizandoStatus = false; }
}

async function esperarSituacao(id, alvo, timeoutMs) {
  const fim = Date.now() + timeoutMs;
  while (Date.now() < fim) {
    await atualizarStatus();
    if (estado[id].situacao === alvo) return true;
    await dormir(700);
  }
  await atualizarStatus();
  return estado[id].situacao === alvo;
}

// ------------------------------------------------------- iniciar / parar
function comandoServico(svc) {
  // Mesmo comando do iniciador: binário local direto (sem npx, que
  // poderia baixar pacote da rede se o binário faltasse).
  if (svc.id === "api") {
    return WINDOWS
      ? { cmd: "cmd.exe", args: ["/c", ".\\node_modules\\.bin\\tsx.cmd src\\server.ts"],
          bin: join(svc.pasta, "node_modules", ".bin", "tsx.cmd") }
      : { cmd: join(svc.pasta, "node_modules", ".bin", "tsx"),
          args: ["src/server.ts"],
          bin: join(svc.pasta, "node_modules", ".bin", "tsx") };
  }
  const viteArgs = `--host --port ${svc.porta} --strictPort`;
  return WINDOWS
    ? { cmd: "cmd.exe",
        args: ["/c", `.\\node_modules\\.bin\\vite.cmd ${viteArgs}`],
        bin: join(svc.pasta, "node_modules", ".bin", "vite.cmd") }
    : { cmd: join(svc.pasta, "node_modules", ".bin", "vite"),
        args: ["--host", "--port", String(svc.porta), "--strictPort"],
        bin: join(svc.pasta, "node_modules", ".bin", "vite") };
}

function ambienteFilho(svc) {
  const filho = { ...process.env };
  for (const nome of ENV_PERMITIDAS) {
    if (!filho[nome] && ENV_ARQUIVO[nome] !== undefined) {
      filho[nome] = ENV_ARQUIVO[nome];
    }
  }
  if (!filho.HOST) filho.HOST = "0.0.0.0";
  if (svc.id !== "api") delete filho.PORT; // vite usa --port explícito
  filho.NO_COLOR = "1";
  filho.FORCE_COLOR = "0";
  return filho;
}

async function iniciarBanco() {
  await atualizarStatus();
  if (estado.banco.situacao === "no-ar") {
    avisar("Banco já está no ar — reaproveitando.");
    return true;
  }
  if (BANCO_REMOTO) {
    avisar(`Banco remoto (${HOST_BANCO}:${PORTA_BANCO}) não está ` +
      "respondendo e não é o do Docker local: o painel não liga ele. " +
      "Confira o servidor do banco / a DATABASE_URL.");
    return false;
  }
  const compose = await detectarCompose();
  if (!compose) {
    avisar("Docker não encontrado: sem ele o banco não sobe. Instale/abre o " +
      "Docker Desktop (https://www.docker.com/products/docker-desktop).");
    return false;
  }
  if (!await dockerDaemonOk()) {
    avisar("O Docker não está respondendo (daemon parado). Abra o Docker " +
      "Desktop, espere ficar pronto e tente de novo.");
    return false;
  }
  avisar("Subindo o banco (docker compose up -d db)...");
  const r = await rodarCompose(["up", "-d", "db"]);
  if (!r || r.codigo !== 0) {
    avisar("O Docker não subiu o banco (veja as linhas 'docker:' no log). " +
      "Se for porta 5432 ocupada por outra cópia do projeto, rode o " +
      "iniciar-olho-certo.bat: ele identifica e pergunta antes de parar.");
    return false;
  }
  avisar("Esperando o banco ficar pronto (127.0.0.1:" +
    `${SERVICOS.banco.porta})...`);
  if (await esperarSituacao("banco", "no-ar", 60_000)) {
    avisar("Banco pronto.");
    return true;
  }
  avisar("Banco não ficou pronto em 60s. Veja o filtro [banco] nos logs " +
    "ou rode o iniciar-olho-certo.bat para o diagnóstico completo. " +
    "Não apague o volume: isso apaga os dados.");
  return false;
}

async function pararBanco(todosCompose = false) {
  if (BANCO_REMOTO && !todosCompose) {
    avisar(`Banco remoto (${HOST_BANCO}:${PORTA_BANCO}): o painel não ` +
      "desliga banco de outro servidor.");
    return false;
  }
  const compose = await detectarCompose();
  if (!compose) {
    avisar("Docker não encontrado — banco não foi parado aqui.");
    return false;
  }
  // stop preserva o volume/dados (nunca down -v).
  const args = todosCompose ? ["stop"] : ["stop", "db"];
  avisar(`Parando o banco (docker compose ${args.join(" ")})...`);
  const r = await rodarCompose(args, 60_000);
  if (!r || r.codigo !== 0) {
    avisar("O Docker não respondeu ao stop. Se o Docker Desktop já " +
      "estiver fechado, o banco já está parado.");
    return false;
  }
  avisar("Banco parado. Os dados ficam guardados no volume do Docker.");
  await atualizarStatus();
  return true;
}

async function iniciarServico(id) {
  if (id === "banco") return iniciarBanco();
  const svc = SERVICOS[id];
  await atualizarStatus();
  if (estado[id].situacao === "no-ar") {
    avisar(`${svc.rotulo} já está respondendo na porta ${svc.porta} — ` +
      "reaproveitando. (Atualizou o código? Reinicie com Shift+" +
      `${svc.tecla}.)`);
    return true;
  }
  if (estado[id].situacao === "sem-resposta") {
    avisar(`A porta ${svc.porta} está ocupada, mas o ${svc.rotulo} não ` +
      "responde (processo travado ou outro programa). Pare com " +
      `[${svc.tecla}] ou feche o programa da porta e tente de novo.`);
    return false;
  }
  const comando = comandoServico(svc);
  if (!existsSync(comando.bin)) {
    avisar(`Faltam dependências do ${svc.rotulo} (não achei ` +
      `${comando.bin}). Rode o iniciar-olho-certo.bat uma vez ` +
      "(ele instala com npm ci) e volte ao painel.");
    return false;
  }
  if (id === "api" && !env("DATABASE_URL") &&
      env("ALLOW_MEMORY_STORE") !== "1") {
    avisar("API sem DATABASE_URL e sem ALLOW_MEMORY_STORE=1: ela não " +
      "sobe assim. Rode o iniciar-olho-certo.bat (cria o .env) ou " +
      "configure services/api/.env.");
    return false;
  }
  if (id === "api" && env("DATABASE_URL") && !BANCO_REMOTO &&
      estado.banco.situacao !== "no-ar") {
    avisar("Banco não está respondendo: ligue o banco com [1] antes " +
      "da API (ou [i] inicia tudo na ordem).");
    return false;
  }
  if (id === "web") {
    // Ícones PNG do PWA não ficam no Git: gera igual ao iniciador
    // (o vite é chamado direto, sem o predev do npm).
    const icones = await executar(process.execPath,
      [join(svc.pasta, "scripts", "gerar-icones.mjs")],
      { cwd: svc.pasta, timeout: 30_000 });
    if (icones.codigo !== 0) {
      avisar("Não consegui gerar os ícones do PWA " +
        "(apps/web/scripts/gerar-icones.mjs). Veja o erro e tente de novo.");
      registrarPainel(icones.erro || icones.saida);
      return false;
    }
  }
  mkdirSync(LOG_DIR, { recursive: true });
  const fdOut = openSync(join(LOG_DIR, `${svc.base}.log`), "a");
  const fdErr = openSync(join(LOG_DIR, `${svc.base}.err.log`), "a");
  let filho;
  try {
    filho = spawn(comando.cmd, comando.args, {
      cwd: svc.pasta,
      env: ambienteFilho(svc),
      detached: true,          // sobrevive ao fechamento do painel
      windowsHide: true,       // sem janela visível no Windows
      stdio: ["ignore", fdOut, fdErr],
    });
  } catch (e) {
    closeSync(fdOut); closeSync(fdErr);
    avisar(`Não consegui iniciar o ${svc.rotulo}: ${e.message}`);
    return false;
  }
  closeSync(fdOut); closeSync(fdErr);
  filho.unref();
  writeFileSync(join(LOG_DIR, `${svc.base}.pid`),
    `${filho.pid};${ticksAgora()}`, "ascii");
  avisar(`${svc.rotulo} subindo em segundo plano (PID ${filho.pid}, ` +
    `log em logs/${svc.base}.log)...`);
  const fim = Date.now() + 30_000;
  while (Date.now() < fim) {
    await atualizarStatus();
    if (estado[id].situacao === "no-ar") {
      avisar(`${svc.rotulo} no ar: http://localhost:${svc.porta}` +
        (id === "api" ? "/health" : ""));
      return true;
    }
    if (!processoVivo(filho.pid)) {
      avisar(`O ${svc.rotulo} encerrou sozinho ao subir. Veja o fim de ` +
        `logs/${svc.base}.err.log (filtro [${id}] na tela).`);
      acompanharLogs();
      return false;
    }
    await dormir(700);
  }
  avisar(`O ${svc.rotulo} não respondeu em 30s (PID ${filho.pid} segue ` +
    `rodando). Veja logs/${svc.base}.log.`);
  return false;
}

// Reserva sem arquivo de PID: acha o dono da porta e só encerra se a
// linha de comando apontar para este projeto (igual ao parar .ps1).
async function pidNaPorta(porta) {
  if (WINDOWS) {
    const script =
      `$c = Get-NetTCPConnection -LocalPort ${porta} -State Listen ` +
      "-ErrorAction SilentlyContinue | Select-Object -First 1; " +
      "if ($c) { $c.OwningProcess }";
    const r = await executar("powershell.exe",
      ["-NoProfile", "-Command", script], { timeout: 10_000 });
    const pid = Number(r.saida.trim());
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  }
  const ss = await executar("ss", ["-H", "-ltnp", `sport = :${porta}`],
    { timeout: 5_000 });
  const m = ss.saida.match(/pid=(\d+)/);
  if (m) return Number(m[1]);
  const lsof = await executar("lsof",
    ["-ti", `tcp:${porta}`, "-sTCP:LISTEN"], { timeout: 5_000 });
  const pid = Number(lsof.saida.trim().split(/\s+/)[0]);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

async function encerrarPid(pid) {
  if (WINDOWS) {
    await executar("taskkill.exe", ["/PID", String(pid), "/T", "/F"],
      { timeout: 15_000 });
  } else {
    try { process.kill(-pid, "SIGTERM"); }        // grupo inteiro
    catch { try { process.kill(pid, "SIGTERM"); } catch { /* sumiu */ } }
    const fim = Date.now() + 5_000;
    while (Date.now() < fim && processoVivo(pid)) await dormir(250);
    if (processoVivo(pid)) {
      try { process.kill(-pid, "SIGKILL"); }
      catch { try { process.kill(pid, "SIGKILL"); } catch { /* sumiu */ } }
    }
  }
}

async function pararServico(id) {
  if (id === "banco") return pararBanco(false);
  const svc = SERVICOS[id];
  const salvo = lerPid(svc);
  let parou = false; // encerrou um processo de verdade
  if (salvo) {
    const conferencia = await conferirPidDoProjeto(svc, salvo);
    if (conferencia.jaParado) {
      // PID salvo morreu, mas a porta pode estar com outro processo
      // do projeto (ex.: subiu pelo iniciador depois): cai para a
      // reserva pela porta abaixo em vez de declarar vitória.
      avisar(`PID salvo do ${svc.rotulo} (${salvo.pid}) não existe mais; ` +
        "conferindo a porta...");
      try { unlinkSync(join(LOG_DIR, `${svc.base}.pid`)); } catch { /* ok */ }
    } else if (!conferencia.pode) {
      avisar(`${svc.rotulo}: ${conferencia.motivo}.`);
    } else {
      avisar(`Encerrando ${svc.rotulo} (PID ${salvo.pid} e filhos)...`);
      await encerrarPid(salvo.pid);
      parou = true;
      try { unlinkSync(join(LOG_DIR, `${svc.base}.pid`)); } catch { /* ok */ }
    }
  }
  if (!parou) {
    const dono = await pidNaPorta(svc.porta);
    if (dono) {
      const info = await infoProcesso(dono);
      const cmd = (info?.cmdline ?? "").toLowerCase();
      if (cmd.includes(RAIZ.toLowerCase())) {
        avisar(`Encerrando ${svc.rotulo} na porta ${svc.porta} (PID ${dono})...`);
        await encerrarPid(dono);
        parou = true;
        try { unlinkSync(join(LOG_DIR, `${svc.base}.pid`)); } catch { /* ok */ }
      } else if (/tsx|vite/.test(cmd)) {
        avisar(`A porta ${svc.porta} está com um processo que parece do ` +
          `Olho Certo (PID ${dono}), mas não confirmei a pasta. Não vou ` +
          "encerrar sozinho; feche manualmente se for o caso.");
      } else {
        avisar(`A porta ${svc.porta} está com outro programa (PID ${dono}` +
          `${info?.nome ? `, ${info.nome}` : ""}); não vou encerrar.`);
      }
    }
  }
  await atualizarStatus();
  if (estado[id].situacao === "parado") {
    avisar(`${svc.rotulo} parado.`);
    return true;
  }
  if (parou) {
    // processo morreu mas a porta ainda fecha: espera um pouco
    if (await esperarSituacao(id, "parado", 8_000)) {
      avisar(`${svc.rotulo} parado.`);
      return true;
    }
  }
  avisar(`${svc.rotulo} continua respondendo na porta ${svc.porta}.`);
  return false;
}

async function alternarServico(id) {
  await atualizarStatus();
  const ligado = estado[id].situacao !== "parado";
  return ligado ? pararServico(id) : iniciarServico(id);
}

async function reiniciarServico(id) {
  avisar(`Reiniciando ${SERVICOS[id].rotulo}...`);
  await atualizarStatus();
  if (estado[id].situacao !== "parado") {
    if (!await pararServico(id)) return false;
  }
  return iniciarServico(id);
}

async function iniciarTudo() {
  avisar("Iniciando tudo: banco → migrate → API → web → master...");
  const bancoOk = await iniciarBanco();
  if (!bancoOk) {
    const compose = await detectarCompose();
    if (compose) {
      avisar("Banco não subiu; não vou subir o resto sobre um banco " +
        "quebrado. Corrija o item acima e tente de novo.");
      return false;
    }
    avisar("Sem Docker nesta máquina: seguindo sem banco (a API só sobe " +
      "com DATABASE_URL válido ou ALLOW_MEMORY_STORE=1).");
  } else if (env("DATABASE_URL")) {
    if (!await rodarMigrate()) {
      avisar("Migrations falharam; nada mais foi iniciado. Corrija e " +
        "tente de novo (o banco continua no ar).");
      return false;
    }
  }
  let tudo = true;
  for (const id of ["api", "web", "master"]) {
    if (!await iniciarServico(id)) tudo = false;
  }
  await atualizarStatus();
  const ip = ipRedeLocal();
  if (tudo) {
    avisar(`Tudo no ar. Sistema: http://localhost:${SERVICOS.web.porta}` +
      (ip ? ` · rede http://${ip}:${SERVICOS.web.porta}` : "") +
      ` · Master: http://localhost:${SERVICOS.master.porta}` +
      (ip ? ` · rede http://${ip}:${SERVICOS.master.porta}` : "") +
      ". [o] abre o sistema, [O] abre o master.");
  } else {
    avisar("Nem tudo subiu — veja as mensagens e os logs na tela.");
  }
  return tudo;
}

async function pararTudo() {
  avisar("Parando tudo: master → web → API → banco...");
  let tudo = true;
  for (const id of ["master", "web", "api"]) {
    if (!await pararServico(id)) tudo = false;
  }
  // Igual ao parar-olho-certo: compose stop (todos os serviços do
  // compose), preservando o volume. Banco já parado/sem Docker não
  // transforma o parar-tudo em falha se o resto parou.
  await atualizarStatus();
  if (BANCO_REMOTO) {
    avisar("Banco remoto não foi parado (não é o Docker local).");
  } else if (estado.banco.situacao !== "parado" || await detectarCompose()) {
    if (!await pararBanco(true)) {
      await atualizarStatus();
      if (estado.banco.situacao !== "parado") tudo = false;
    }
  }
  await atualizarStatus();
  avisar(tudo
    ? "Tudo parado. Os dados ficam no volume do Docker."
    : "Nem tudo parou — veja as mensagens acima.");
  return tudo;
}

async function reiniciarTudo() {
  avisar("Reiniciando tudo...");
  await pararTudo();
  return iniciarTudo();
}

// ------------------------------------------------- migrate/testes/git/web
async function rodarMigrate() {
  if (!env("DATABASE_URL")) {
    avisar("Sem DATABASE_URL (services/api/.env): migrate não roda. " +
      "Rode o iniciar-olho-certo.bat para criar o .env.");
    return false;
  }
  await atualizarStatus();
  if (estado.banco.situacao !== "no-ar" &&
      /@(localhost|127\.0\.0\.1)[:/]/.test(env("DATABASE_URL"))) {
    avisar("Banco não está respondendo: ligue o banco com [1] antes " +
      "do migrate.");
    return false;
  }
  const svc = SERVICOS.api;
  const comando = WINDOWS
    ? { cmd: "cmd.exe", args: ["/c", ".\\node_modules\\.bin\\tsx.cmd src\\migrate.ts"] }
    : { cmd: join(svc.pasta, "node_modules", ".bin", "tsx"),
        args: ["src/migrate.ts"] };
  if (!existsSync(join(svc.pasta, "node_modules", ".bin",
      WINDOWS ? "tsx.cmd" : "tsx"))) {
    avisar("Faltam dependências da API: rode o iniciar-olho-certo.bat.");
    return false;
  }
  avisar("Rodando as migrations...");
  const r = await executarComEnv(comando, svc);
  avisar(r.codigo === 0
    ? "Migrations em dia."
    : "Migrations falharam — veja as linhas 'migrate:' no log.");
  return r.codigo === 0;
}

// executar() com o ambiente da API (inclui o .env permitido).
function executarComEnv(comando, svc) {
  return new Promise((resolve) => {
    const filho = spawn(comando.cmd, comando.args, {
      cwd: svc.pasta, env: ambienteFilho(svc), windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let resto = "";
    const alimentar = (d) => {
      resto += d.toString("utf8");
      const linhas = resto.split(/\r?\n/);
      resto = linhas.pop() ?? "";
      for (const l of linhas) {
        if (l.trim()) registrarPainel(`migrate: ${semAnsi(l)}`);
      }
    };
    filho.stdout.on("data", alimentar);
    filho.stderr.on("data", alimentar);
    const timer = setTimeout(() => {
      try { filho.kill("SIGKILL"); } catch { /* já morreu */ }
    }, 180_000);
    filho.on("error", () => { clearTimeout(timer); resolve({ codigo: -1 }); });
    filho.on("close", (codigo) => {
      clearTimeout(timer);
      if (resto.trim()) registrarPainel(`migrate: ${semAnsi(resto)}`);
      resolve({ codigo: codigo ?? -1 });
    });
  });
}

async function rodarTestes() {
  const alvos = [
    { nome: "API", pasta: SERVICOS.api.pasta },
    { nome: "web", pasta: SERVICOS.web.pasta },
  ];
  let tudo = true;
  for (const alvo of alvos) {
    avisar(`Rodando testes do ${alvo.nome} (npm test)...`);
    const comando = WINDOWS
      ? { cmd: "cmd.exe", args: ["/c", "npm test"] }
      : { cmd: "npm", args: ["test"] };
    const r = await executar(comando.cmd, comando.args, {
      cwd: alvo.pasta, timeout: 600_000,
      aoLinha: (l) => registrarPainel(`testes ${alvo.nome}: ${l}`),
    });
    const resumo = (r.saida + r.erro)
      .match(/(?:#|ℹ)\s*(?:tests|pass|fail)\s+\d+/g)?.join(" · ");
    avisar(r.codigo === 0
      ? `Testes do ${alvo.nome}: OK${resumo ? ` (${resumo})` : ""}.`
      : `Testes do ${alvo.nome}: FALHARAM — veja 'testes ${alvo.nome}:' no log.`);
    if (r.codigo !== 0) tudo = false;
  }
  return tudo;
}

async function atualizarCodigo() {
  if (!existsSync(join(RAIZ, ".git"))) {
    avisar("Esta pasta não é um repositório git (cópia ZIP?): não dá " +
      "para atualizar com git pull. Baixe/clone a versão nova ou rode " +
      "o iniciador na pasta clonada.");
    return false;
  }
  if (!await comandoExiste("git")) {
    avisar("git não encontrado nesta máquina. Instale em " +
      "https://git-scm.com/download/win e tente de novo.");
    return false;
  }
  avisar("Atualizando o código (git pull --ff-only)...");
  const r = await executar("git", ["pull", "--ff-only"], {
    timeout: 180_000,
    aoLinha: (l) => registrarPainel(`git: ${l}`),
  });
  if (r.codigo !== 0) {
    avisar("O git pull falhou (sem internet, conflito ou alteração " +
      "local?) — veja as linhas 'git:' no log. Nada foi reiniciado.");
    return false;
  }
  avisar("Código atualizado. Reinicie os serviços para valer " +
    "([Shift+1-4] um a um ou parar/iniciar tudo) e reabra o painel; " +
    "nada reinicia sozinho.");
  return true;
}

async function abrirNavegador(id) {
  const svc = SERVICOS[id];
  await atualizarStatus();
  if (estado[id].situacao !== "no-ar") {
    avisar(`O ${svc.rotulo} está parado — ligue com [${svc.tecla}] ` +
      "antes de abrir o navegador (não abro tela quebrada).");
    return false;
  }
  const url = `http://localhost:${svc.porta}`;
  avisar(`Abrindo ${url} no navegador...`);
  try {
    const filho = WINDOWS
      ? spawn("cmd.exe", ["/c", "start", "", url],
          { detached: true, windowsHide: true, stdio: "ignore" })
      : spawn(process.platform === "darwin" ? "open" : "xdg-open", [url],
          { detached: true, stdio: "ignore" });
    filho.unref();
    return true;
  } catch (e) {
    avisar(`Não consegui abrir o navegador: ${e.message}. Abra ${url} na mão.`);
    return false;
  }
}

// ------------------------------------------------------------ tela (TTY)
const COR = SEM_COR ? {} : {
  reset: "\x1b[0m", verde: "\x1b[32m", vermelho: "\x1b[31m",
  amarelo: "\x1b[33m", ciano: "\x1b[36m", fraco: "\x1b[2m",
  forte: "\x1b[1m",
};
const cor = (nome, texto) =>
  SEM_COR ? texto : `${COR[nome] ?? ""}${texto}${COR.reset}`;

// Corta pela largura VISÍVEL (sequências ANSI de cor não contam),
// para nenhuma linha quebrar e bagunçar o redraw da tela única.
function cortar(texto, largura) {
  const tokens = texto.match(/\x1b\[[0-9;]*m|[\s\S]/g) ?? [];
  const totalVisivel = tokens.filter((t) => !t.startsWith("\x1b[")).length;
  if (totalVisivel <= largura) return texto;
  let visivel = 0;
  let saida = "";
  for (const token of tokens) {
    if (token.startsWith("\x1b[")) { saida += token; continue; }
    if (visivel >= largura - 1) {
      return saida + "…" + (SEM_COR ? "" : COR.reset);
    }
    saida += token;
    visivel++;
  }
  return saida;
}
const preencher = (texto, largura) =>
  texto + " ".repeat(Math.max(0, largura - [...texto].length));

const ROTULO_SITUACAO = {
  "no-ar": ["●", "no ar", "verde"],
  "parado": ["○", "parado", "vermelho"],
  "sem-resposta": ["◐", "sem resposta", "amarelo"],
  "desconhecido": ["?", "verificando", "fraco"],
};

function linhaServico(id, largura) {
  const svc = SERVICOS[id];
  const st = estado[id];
  const [simbolo, texto, corNome] = ROTULO_SITUACAO[st.situacao];
  const ip = ipRedeLocal();
  let enderecos;
  if (id === "banco") {
    enderecos = BANCO_REMOTO ? `${HOST_BANCO}:${svc.porta} (remoto)`
      : `127.0.0.1:${svc.porta} (só neste PC)`;
  } else {
    enderecos = `http://localhost:${svc.porta}` +
      (ip ? `  ·  rede http://${ip}:${svc.porta}` : "");
  }
  const extras = [
    st.pid ? `PID ${st.pid}` : "",
    st.detalhe,
  ].filter(Boolean).join(" · ");
  const esquerda =
    ` ${cor(corNome, simbolo)} ${preencher(svc.rotulo, 7)}` +
    `${cor(corNome, preencher(texto, 13))}:${svc.porta}  ${enderecos}` +
    (extras ? `  ${cor("fraco", extras)}` : "");
  const direita = cor("fraco", `[${svc.tecla}]`);
  const visivel = [...semAnsi(esquerda)].length;
  const espacos = Math.max(1, largura - visivel - 3);
  return cortar(esquerda + " ".repeat(espacos) + direita, largura);
}

let modo = "normal"; // normal | ajuda | sair | confirmar-parar | confirmar-sair-matando
const AJUDA = [
  "Mapa de teclas",
  "",
  "  1 / 2 / 3 / 4   liga/desliga banco, API, web, master",
  "  Shift+1..4      reinicia o serviço (! @ # $)",
  "  i               inicia tudo (banco → migrate → API → web → master)",
  "  p               para tudo (confirma; dados ficam no volume)",
  "  o / O           abre sistema / painel master no navegador",
  "  m               roda as migrations",
  "  t               roda os testes (API + web)",
  "  a               atualiza o código (git pull --ff-only)",
  "  f               filtro de logs (todos/api/web/master/banco)",
  "  c               limpa os logs da tela (arquivos intactos)",
  "  ↑ / ↓           rola os logs · End volta para o fim",
  "  ?               esta ajuda",
  "  q               sair (pergunta: manter ou parar tudo)",
  "  Ctrl+C          sair mantendo os serviços no ar",
  "",
  "Fechar o painel não derruba o sistema: os serviços rodam em",
  "segundo plano (logs em logs/*.log, PIDs em logs/*.pid, os",
  "mesmos do iniciar/parar-olho-certo.bat). Primeira vez nesta",
  "máquina? Rode o iniciar-olho-certo.bat antes (cria o .env,",
  "instala dependências, resolve conflito de porta do banco).",
  "",
  "Qualquer tecla volta.",
];

function montarTela() {
  const largura = Math.max(40, process.stdout.columns || 80);
  const altura = Math.max(12, process.stdout.rows || 24);
  const hora = new Date().toLocaleTimeString("pt-BR");
  const linhas = [];
  linhas.push(cortar(
    `${cor("forte", " OLHO CERTO")} — painel  ${cor("fraco", RAIZ)}` +
    `  ${cor("fraco", hora)}`, largura));
  linhas.push(cor("fraco", "─".repeat(largura)));
  for (const id of ORDEM) linhas.push(linhaServico(id, largura));
  linhas.push(cor("fraco", "─".repeat(largura)));

  const rodape = [
    cortar(` ${cor("ciano", "»")} ${mensagem}`, largura),
    cor("fraco", "─".repeat(largura)),
    cortar(" [1-4] liga/desliga · [Shift+1-4] reinicia · [i] inicia tudo" +
      " · [p] para tudo · [o] sistema · [O] master", largura),
    cortar(` [m] migrate · [t] testes · [a] atualizar · [f] filtro: ` +
      `${filtro} · [c] limpa logs · [?] ajuda · [q] sair`, largura),
  ];
  if (modo === "sair") {
    rodape[0] = cor("amarelo",
      " Sair do painel: [Enter] mantém os serviços no ar · " +
      "[x] para tudo e sai · [Esc] cancela");
  } else if (modo === "confirmar-sair-matando") {
    rodape[0] = cor("vermelho",
      " Tem certeza? Para API, web, master e banco e sai. [s] sim · [n] não");
  } else if (modo === "confirmar-parar") {
    rodape[0] = cor("amarelo",
      " Parar TUDO (API, web, master e banco)? Dados ficam no volume. " +
      "[s] sim · [n] não");
  } else if (ocupado) {
    rodape[0] = cortar(
      ` ${cor("amarelo", "◐")} ${mensagem} ${cor("fraco", "(aguarde)")}`,
      largura);
  }

  if (modo === "ajuda") {
    // Ajuda usa a tela quase toda (cabe num terminal de 24 linhas).
    const corpo = [linhas[0], linhas[1],
      ...AJUDA.map((l) => cortar(" " + l, largura))];
    while (corpo.length < altura - 2) corpo.push("");
    return [...corpo.slice(0, altura - 2), rodape[2], rodape[3]]
      .map((l) => `\x1b[2K${l}`)
      .join("\r\n");
  }
  const areaUtil = altura - linhas.length - rodape.length - 1;
  {
    linhas.push(cortar(
      ` Logs ${cor("fraco", `[filtro: ${filtro}]`)}` +
      (rolagem > 0 ? cor("amarelo", `  ↑ rolado ${rolagem} linhas (End volta)`) : ""),
      largura));
    const visiveis = linhasLog.filter(
      (l) => filtro === "todos" || l.servico === filtro);
    const fim = Math.max(0, visiveis.length - rolagem);
    const inicio = Math.max(0, fim - (areaUtil - 1));
    const janela = visiveis.slice(inicio, fim);
    for (let i = 0; i < areaUtil - 1 - janela.length; i++) linhas.push("");
    for (const l of janela) {
      const tag = preencher(l.servico, 6);
      const corTag = { api: "ciano", web: "verde", master: "amarelo",
        banco: "fraco", painel: "forte" }[l.servico] ?? "fraco";
      linhas.push(cortar(` ${cor(corTag, tag)} ${l.texto}`, largura));
    }
  }
  while (linhas.length < altura - rodape.length) linhas.push("");
  return [...linhas.slice(0, altura - rodape.length), ...rodape]
    .map((l) => `\x1b[2K${l}`)
    .join("\r\n");
}

let telaAtiva = false;
function desenhar() {
  if (!telaAtiva) return;
  process.stdout.write(`\x1b[H${montarTela()}`);
}

function restaurarTerminal() {
  if (!telaAtiva) return;
  telaAtiva = false;
  try { process.stdin.setRawMode(false); } catch { /* sem TTY */ }
  process.stdin.pause();
  process.stdout.write("\x1b[?25h\x1b[?1049l"); // cursor + tela normal
}

function sair(manterServicos, texto) {
  restaurarTerminal();
  console.log(texto ?? (manterServicos
    ? "Painel fechado. Os serviços continuam rodando em segundo plano " +
      "(para parar: parar-olho-certo.bat ou reabra o painel e aperte p)."
    : "Painel fechado e serviços parados. Dados guardados no volume."));
  process.exit(0);
}

// Serializa as ações: tecla durante uma ação não dispara outra em cima.
async function acao(fn) {
  if (ocupado) {
    mensagem = "Ação em andamento — aguarde terminar.";
    desenhar();
    return false;
  }
  ocupado = true;
  desenhar();
  try {
    return await fn();
  } catch (e) {
    avisar(`Erro inesperado: ${e.message}`);
    return false;
  } finally {
    ocupado = false;
    await atualizarStatus().catch(() => {});
    desenhar();
  }
}

const TECLA_SERVICO = { 1: "banco", 2: "api", 3: "web", 4: "master" };
const TECLA_REINICIAR = { "!": "banco", "@": "api", "#": "web", "$": "master" };

async function tratarTecla(tecla) {
  if (modo === "ajuda") { modo = "normal"; desenhar(); return; }
  if (modo === "sair") {
    if (tecla === "\r" || tecla === "\n" || tecla === "q") sair(true);
    else if (tecla === "x" || tecla === "X") {
      modo = "confirmar-sair-matando"; desenhar();
    } else if (tecla === "\x1b") { modo = "normal"; desenhar(); }
    return;
  }
  if (modo === "confirmar-sair-matando") {
    if (tecla === "s" || tecla === "S") {
      modo = "normal";
      const parou = await acao(() => pararTudo());
      sair(!parou, parou ? undefined
        : "Painel fechado, mas nem tudo parou — confira com " +
          "parar-olho-certo.bat ou reabra o painel.");
    } else { modo = "normal"; desenhar(); }
    return;
  }
  if (modo === "confirmar-parar") {
    modo = "normal";
    if (tecla === "s" || tecla === "S") await acao(() => pararTudo());
    else { mensagem = "Parar tudo cancelado."; desenhar(); }
    return;
  }
  if (tecla === "\x03") sair(true); // Ctrl+C mantém os serviços
  else if (tecla === "q" || tecla === "Q") { modo = "sair"; desenhar(); }
  else if (tecla === "?") { modo = "ajuda"; desenhar(); }
  else if (TECLA_SERVICO[tecla]) {
    await acao(() => alternarServico(TECLA_SERVICO[tecla]));
  } else if (TECLA_REINICIAR[tecla]) {
    await acao(() => reiniciarServico(TECLA_REINICIAR[tecla]));
  } else if (tecla === "i" || tecla === "I") await acao(iniciarTudo);
  else if (tecla === "p" || tecla === "P") {
    modo = "confirmar-parar"; desenhar();
  } else if (tecla === "o") await acao(() => abrirNavegador("web"));
  else if (tecla === "O") await acao(() => abrirNavegador("master"));
  else if (tecla === "m" || tecla === "M") await acao(rodarMigrate);
  else if (tecla === "t" || tecla === "T") await acao(rodarTestes);
  else if (tecla === "a" || tecla === "A") await acao(atualizarCodigo);
  else if (tecla === "f" || tecla === "F") {
    filtro = FILTROS[(FILTROS.indexOf(filtro) + 1) % FILTROS.length];
    rolagem = 0;
    mensagem = `Filtro de logs: ${filtro}.`;
    atualizarLogBanco();
    desenhar();
  } else if (tecla === "c" || tecla === "C") {
    linhasLog = [];
    rolagem = 0;
    mensagem = "Logs limpos da tela (arquivos em logs/ intactos).";
    desenhar();
  } else if (tecla === "\x1b[A") { rolagem += 3; desenhar(); }      // ↑
  else if (tecla === "\x1b[B") { rolagem = Math.max(0, rolagem - 3); desenhar(); }
  else if (tecla === "\x1b[F" || tecla === "\x1b[4~") { rolagem = 0; desenhar(); }
}

async function modoInterativo() {
  interativo = true;
  mkdirSync(LOG_DIR, { recursive: true });
  acompanharLogs(true);
  await atualizarStatus();
  process.stdout.write("\x1b[?1049h\x1b[?25l"); // tela alternativa, sem cursor
  telaAtiva = true;
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding("utf8");
  let fila = Promise.resolve();
  process.stdin.on("data", (dados) => {
    // Uma tecla por vez, na ordem (sequências de escape inteiras).
    const teclas = dados.match(/\x1b\[[0-9;]*[A-Za-z~]|\x1b|[\s\S]/g) ?? [];
    for (const tecla of teclas) {
      fila = fila.then(() => tratarTecla(tecla)).catch(() => {});
    }
  });
  process.stdout.on("resize", desenhar);
  process.on("SIGTERM", () => sair(true));
  desenhar();
  setInterval(async () => {
    acompanharLogs();
    await atualizarStatus(false).catch(() => {});
    atualizarLogBanco();
    desenhar();
  }, 1000);
}

// ------------------------------------------------------- modo texto / CLI
function textoSituacao(id) {
  const svc = SERVICOS[id];
  const st = estado[id];
  const [, texto] = ROTULO_SITUACAO[st.situacao];
  const ip = ipRedeLocal();
  const endereco = id === "banco"
    ? (BANCO_REMOTO ? `${HOST_BANCO}:${svc.porta} (remoto)`
      : `127.0.0.1:${svc.porta} (só neste PC)`)
    : `http://localhost:${svc.porta}` +
      (ip ? ` · rede http://${ip}:${svc.porta}` : "");
  return `${preencher(svc.rotulo, 7)} ${preencher(texto, 13)} ` +
    `:${svc.porta}  ${endereco}` +
    (st.pid ? `  PID ${st.pid}` : "") +
    (st.detalhe ? `  (${st.detalhe})` : "");
}

async function imprimirStatus() {
  await atualizarStatus();
  console.log(`Olho Certo — status (${RAIZ})`);
  for (const id of ORDEM) console.log("  " + textoSituacao(id));
}

const AJUDA_CLI = `Olho Certo — painel de terminal

Uso interativo (tela única com status, logs e teclas):
  olho-certo.bat                 (Windows, dois cliques)
  ./olho-certo.sh                (Linux/macOS)
  node scripts/painel.mjs

Comandos (sem tela; também é o que acontece sem TTY/pipe/CI):
  node scripts/painel.mjs --status
  node scripts/painel.mjs --iniciar   tudo|banco|api|web|master
  node scripts/painel.mjs --parar     tudo|banco|api|web|master
  node scripts/painel.mjs --reiniciar tudo|banco|api|web|master
  node scripts/painel.mjs --migrate
  node scripts/painel.mjs --testes
  node scripts/painel.mjs --atualizar

Teclas na tela: 1-4 liga/desliga · Shift+1-4 reinicia · i inicia tudo ·
p para tudo · o abre sistema · O abre master · m migrate · t testes ·
a atualizar · f filtro de logs · c limpa logs · ? ajuda · q sair.
Detalhes: docs/painel-terminal.md`;

async function principal() {
  const estruturaOk =
    existsSync(join(RAIZ, "docker-compose.yml")) &&
    existsSync(join(RAIZ, "services", "api")) &&
    existsSync(join(RAIZ, "apps", "web")) &&
    existsSync(join(RAIZ, "apps", "admin"));
  if (!estruturaOk) {
    console.error("Não achei a estrutura do projeto (docker-compose.yml, " +
      "services/api, apps/web, apps/admin). O painel fica em " +
      "scripts/painel.mjs dentro da raiz do Olho Certo.");
    process.exit(1);
  }
  const [comando, alvoBruto] = process.argv.slice(2);
  const alvo = ALIASES[alvoBruto] ?? alvoBruto;

  if (!comando) {
    if (process.stdin.isTTY && process.stdout.isTTY) {
      await modoInterativo();
      return;
    }
    // Sem TTY (pipe/CI): não trava esperando tecla — status e sai.
    await imprimirStatus();
    console.log("\nSem terminal interativo (pipe/CI): mostrei o status " +
      "e saí. Para a tela com teclas, rode num terminal de verdade; " +
      "para comandar daqui, use --iniciar/--parar/--reiniciar " +
      "(--ajuda mostra tudo).");
    return;
  }

  mkdirSync(LOG_DIR, { recursive: true });
  let ok = true;
  if (comando === "--ajuda" || comando === "-h" || comando === "--help") {
    console.log(AJUDA_CLI);
  } else if (comando === "--status") {
    await imprimirStatus();
  } else if (["--iniciar", "--parar", "--reiniciar"].includes(comando)) {
    if (alvo === "tudo" || alvo === undefined) {
      ok = comando === "--iniciar" ? await iniciarTudo()
        : comando === "--parar" ? await pararTudo()
        : await reiniciarTudo();
    } else if (ORDEM.includes(alvo)) {
      ok = comando === "--iniciar" ? await iniciarServico(alvo)
        : comando === "--parar" ? await pararServico(alvo)
        : await reiniciarServico(alvo);
    } else {
      console.error(`Alvo desconhecido: "${alvoBruto}". Use ` +
        "tudo|banco|api|web|master.");
      process.exit(2);
    }
    await imprimirStatus();
  } else if (comando === "--migrate") ok = await rodarMigrate();
  else if (comando === "--testes") ok = await rodarTestes();
  else if (comando === "--atualizar") ok = await atualizarCodigo();
  else {
    console.error(`Comando desconhecido: "${comando}".\n\n${AJUDA_CLI}`);
    process.exit(2);
  }
  process.exit(ok ? 0 : 1);
}

principal().catch((e) => {
  restaurarTerminal();
  console.error(`Erro no painel: ${e.stack ?? e.message}`);
  process.exit(1);
});
