# Painel de terminal — tudo numa tela só

O painel é um terminal interativo (Node puro, **zero dependência
nova**) onde você vê e comanda o Olho Certo inteiro numa tela só:
status ao vivo de banco, API, web do cliente e painel master, os logs
rolando na mesma tela e teclas para iniciar/parar/reiniciar cada
serviço e todos de uma vez, abrir o navegador, rodar migrate e
testes, atualizar o código e sair mantendo ou parando os serviços.

## Como abrir

- **Windows:** dois cliques em **`olho-certo.bat`** na raiz do
  projeto (qualquer pasta). Ele só confere se o Node existe e abre o
  painel; o `chcp 65001` do `.bat` garante os acentos na tela.
- **Linux/macOS:** `./olho-certo.sh` ou `node scripts/painel.mjs`.

O arquivo principal é `scripts/painel.mjs` — fica em `scripts/`
porque é lá que já moram os utilitários Node do projeto
(`auditoria-*.mjs`); na raiz fica só a entrada fácil
(`olho-certo.bat` / `olho-certo.sh`).

> **Primeira vez nesta máquina?** Rode antes o
> `iniciar-olho-certo.bat`. É ele quem cria o `services/api/.env`
> (com `JWT_SECRET` forte e único), instala as dependências
> (`npm ci`), confere pré-requisitos e resolve o conflito de porta
> do banco com outra cópia do projeto (identifica o container
> antigo e pergunta antes de parar). O painel é o comando do dia a
> dia depois disso; se faltar `.env`/dependência/Docker, ele avisa
> e aponta para o iniciador em vez de improvisar.

## A tela

```
 OLHO CERTO — painel  C:\Projetos\olho-certo  18:31:18
──────────────────────────────────────────────────────────────
 ● BANCO  no ar        :5432  127.0.0.1:5432 (só neste PC)   [1]
 ● API    no ar        :3333  http://localhost:3333 · rede http://192.168.0.10:3333  PID 1234  [2]
 ● WEB    no ar        :5173  http://localhost:5173 · rede http://192.168.0.10:5173  [3]
 ● MASTER no ar        :5174  http://localhost:5174 · rede http://192.168.0.10:5174  [4]
──────────────────────────────────────────────────────────────
 Logs [filtro: todos]
 api    …linhas do logs/api.log…
 web    …linhas do logs/web.log…
 » mensagem da última ação
──────────────────────────────────────────────────────────────
 [1-4] liga/desliga · [Shift+1-4] reinicia · [i] inicia tudo · [p] para tudo · [o] sistema · [O] master
 [m] migrate · [t] testes · [a] atualizar · [f] filtro: todos · [c] limpa logs · [?] ajuda · [q] sair
```

- **Status ao vivo** (atualiza a cada segundo): `● no ar`,
  `○ parado` ou `◐ sem resposta` (porta ocupada/processo vivo sem
  responder HTTP — travado ou subindo). Cada linha mostra porta,
  URL `localhost`, URL no **IP da rede local** (quando detectado) e
  o PID quando conhecido. O banco não tem URL de rede de propósito:
  o compose escuta só em `127.0.0.1`.
- **Logs na mesma tela:** tail de `logs/api.log`, `logs/web.log`,
  `logs/admin.log` (e os `.err.log`), mais os logs do banco via
  `docker compose logs` e as mensagens do próprio painel
  (migrate/testes/git). As linhas da sonda `/health` do painel são
  escondidas da tela para não virar ruído (o arquivo fica intacto).
- A sonda de status é HTTP cru em `127.0.0.1`, sem proxy do sistema
  e sem DNS — igual à do iniciador. Para não encher o
  `logs/api.log` com a própria sonda, a API é sondada por HTTP a
  cada 10 s (TCP no meio; ações sempre sondam HTTP na hora).

## Mapa de teclas

| Tecla | O que faz |
|---|---|
| `1` `2` `3` `4` | liga/desliga **banco, API, web, master** |
| `Shift+1` … `Shift+4` (`! @ # $`) | **reinicia** o serviço |
| `i` | **inicia tudo**: banco → migrate → API → web → master |
| `p` | **para tudo** (pede confirmação; dados ficam no volume) |
| `o` | abre o **sistema do cliente** no navegador |
| `O` (`Shift+o`) | abre o **painel master** no navegador |
| `m` | roda as **migrations** |
| `t` | roda os **testes** (API + web, `npm test` de cada um) |
| `a` | **atualiza** o código (`git pull --ff-only`) |
| `f` | alterna o **filtro de logs**: todos → api → web → master → banco |
| `c` | **limpa os logs da tela** (não apaga os arquivos) |
| `↑` `↓` / `End` | rola os logs / volta para o fim |
| `?` | ajuda na tela |
| `q` | **sair**: pergunta manter os serviços no ar ou parar tudo (com confirmação) |
| `Ctrl+C` | sair **mantendo** os serviços no ar |

Detalhes que importam:

- **Fechar o painel não derruba o sistema.** Os serviços rodam em
  segundo plano, sem janela visível, igual ao iniciador. Só param
  se você apertar `p` ou escolher “para tudo e sai” no `q`.
- **Ligar serviço já no ar reaproveita** (não duplica processo).
  Porta ocupada sem responder não é morta no escuro: o painel
  avisa e você decide.
- **`i` (inicia tudo)** sobe o banco, roda o migrate e só então
  API/web/master — se o banco ou o migrate falhar, o resto não
  sobe sobre um banco quebrado. Sem Docker na máquina, ele avisa e
  segue sem banco (a API só sobe com `DATABASE_URL` válido ou
  `ALLOW_MEMORY_STORE=1`).
- **`a` (atualizar)** não reinicia nada sozinho: depois do
  `git pull`, reinicie os serviços (`Shift+1-4` ou parar/iniciar
  tudo) e reabra o painel. Sem `.git` (cópia ZIP) ou sem git
  instalado, ele explica em vez de falhar calado.
- **`o`/`O`** só abrem o navegador com o serviço respondendo —
  nada de tela quebrada.
- Banco com `DATABASE_URL` remoto (fora desta máquina): o painel
  mostra o status dele, mas não tenta ligar/desligar pelo Docker
  local.

## Compatibilidade com iniciar/parar existentes

O painel **não quebra** `iniciar-olho-certo.bat` nem
`parar-olho-certo.bat` — eles continuam funcionando como antes e
podem ser misturados com o painel:

- mesmos logs: `logs/api.log`, `logs/web.log`, `logs/admin.log`
  (+ `.err.log`), em modo *append*;
- mesmos PIDs: `logs/api.pid`, `logs/web.pid`, `logs/admin.pid` no
  formato `PID;ticks` que o `parar-olho-certo.ps1` já confere
  (PID + horário de início, para nunca matar processo que reusou o
  número). O painel confere do mesmo jeito antes de encerrar, e na
  reserva pela porta só encerra se a linha de comando apontar para
  esta pasta do projeto;
- mesmos comandos de subida, ocultos: API via
  `node_modules/.bin/tsx src/server.ts`, web/master via
  `vite --host --port <porta> --strictPort` (`.cmd` no Windows),
  incluindo gerar os ícones do PWA antes do web;
- banco via `docker compose up -d db` / `docker compose stop`
  (**volume preservado**, nunca `down -v`). Parar só o banco usa
  `stop db`; parar tudo usa `docker compose stop` igual ao
  `parar-olho-certo.bat`;
- o `.env` da API é lido com a mesma lista fechada de variáveis do
  iniciador (um `.env` adulterado não define `PATH`/`NODE_OPTIONS`
  para sequestrar comandos). Variável já definida no terminal tem
  prioridade sobre o `.env`.

## Sem terminal (pipe/CI) e comandos

Sem TTY (pipe, redirecionamento, CI) o painel **não trava**
esperando tecla: imprime o status uma vez e sai. Os mesmos comandos
servem para script/automação (código de saída 0/1 conforme o
resultado):

```bash
node scripts/painel.mjs --status
node scripts/painel.mjs --iniciar   tudo|banco|api|web|master
node scripts/painel.mjs --parar     tudo|banco|api|web|master
node scripts/painel.mjs --reiniciar tudo|banco|api|web|master
node scripts/painel.mjs --migrate
node scripts/painel.mjs --testes
node scripts/painel.mjs --atualizar
node scripts/painel.mjs --ajuda
```

`--iniciar/--parar/--reiniciar` sem alvo valem `tudo`. Os comandos
aceitam os mesmos argumentos pelo `olho-certo.bat --status` etc.

## Limites honestos

- O painel **não instala dependências nem cria `.env`** e **não
  resolve conflito de porta do banco** com outra cópia do projeto:
  nesses casos ele avisa e manda para o `iniciar-olho-certo.bat`,
  que é quem sabe fazer isso com segurança (perguntando antes).
- Sem Docker Desktop aberto, o banco não sobe; o painel orienta
  abrir e tentar de novo (não fica esperando em loop).
- Os logs podem conter informação sensível de desenvolvimento
  (ex.: link de recuperação de senha) — a pasta `logs/` já está no
  `.gitignore`; não compartilhe os arquivos.
- A tela precisa de um terminal de verdade com suporte a ANSI
  (Windows Terminal ou o console do Windows 10/11 servem). Com
  `NO_COLOR=1` o painel desliga as cores.
