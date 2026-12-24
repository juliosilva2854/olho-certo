#!/usr/bin/env node
// Auditoria estática das migrations (services/api/migrations/*.sql).
//
// Por que existe: em 2026-12-24 a 0019 tentou recriar o índice
// orders_tenant_closed_idx (criado na 0006) e a migration quebrou
// no PostgreSQL real do Julio com 42P07 "already exists" — os
// testes com MemoryStore não pegam isso. Este script pega, sem
// banco: nomes duplicados de tabela/índice/constraint/coluna,
// referências a tabelas ainda não criadas, DROP de objeto
// inexistente e comandos que quebram dentro da transação do
// runner (CONCURRENTLY). INSERT sem ON CONFLICT e DROP sem
// IF EXISTS viram aviso (o runner roda cada arquivo em transação
// e registra em schema_migrations, então reaplicação parcial não
// acontece; mas seed sem ON CONFLICT é frágil se o arquivo for
// editado depois de aplicado em algum banco).
//
// Uso: node scripts/auditoria-migrations.mjs
// Sai com código 1 se achar erro.

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(raiz, "services", "api", "migrations");
const arquivos = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort();

const erros = [];
const avisos = [];

// Remove comentários -- e strings '...' (com '' escapado) para os
// regex não casarem dentro de texto. Mantém quebras de linha p/
// o número da linha continuar certo.
function limpar(sql) {
  return sql
    .replace(/--[^\n]*/g, (m) => " ".repeat(m.length))
    .replace(/'(?:[^']|'')*'/g, (m) =>
      m.replace(/[^\n]/g, " "),
    );
}
const linhaDe = (sql, idx) => sql.slice(0, idx).split("\n").length;

// Estado acumulado na ordem das migrations.
const tabelas = new Map(); // nome -> arquivo
const indices = new Map(); // nome -> arquivo (índice e tabela dividem namespace no PG)
const constraints = new Map(); // "tabela.constraint" -> arquivo
const colunas = new Map(); // tabela -> Set(coluna)
const tipos = new Map();

function registrar(mapa, nome, arquivo, sql, idx, rotulo) {
  if (mapa.has(nome)) {
    erros.push(
      `${arquivo}:${linhaDe(sql, idx)} ${rotulo} "${nome}" duplicado ` +
        `(já criado em ${mapa.get(nome)}) — quebraria com 42P07`,
    );
  } else {
    mapa.set(nome, arquivo);
  }
}

for (const arquivo of arquivos) {
  const bruto = readFileSync(join(dir, arquivo), "utf8");
  const sql = limpar(bruto);
  const eventos = []; // [idx, fn] p/ processar em ordem no arquivo
  const em = (regex, fn) => {
    for (const m of sql.matchAll(regex)) eventos.push([m.index, () => fn(m)]);
  };

  em(/CREATE\s+TABLE\s+(IF\s+NOT\s+EXISTS\s+)?"?(\w+)"?/gi, (m) => {
    registrar(tabelas, m[2], arquivo, sql, m.index, "tabela");
    registrar(indices, m[2], arquivo, sql, m.index, "relação");
    if (!colunas.has(m[2])) colunas.set(m[2], new Set());
    // Colunas e constraints inline do corpo do CREATE TABLE.
    const abre = sql.indexOf("(", m.index);
    let prof = 0;
    let fecha = abre;
    for (let i = abre; i < sql.length; i++) {
      if (sql[i] === "(") prof++;
      else if (sql[i] === ")" && --prof === 0) { fecha = i; break; }
    }
    const corpo = sql.slice(abre + 1, fecha);
    for (const parte of corpo.split(/,\s*\n/)) {
      const t = parte.trim();
      const col = t.match(/^"?(\w+)"?\s+(uuid|text|integer|bigint|smallint|numeric|boolean|timestamptz|timestamp|date|jsonb|json|serial|bigserial|real|double|varchar|char|bytea)\b/i);
      if (col) {
        const set = colunas.get(m[2]);
        if (set.has(col[1]))
          erros.push(`${arquivo} coluna "${m[2]}.${col[1]}" duplicada no CREATE TABLE`);
        set.add(col[1]);
      }
      const cons = t.match(/CONSTRAINT\s+"?(\w+)"?/i);
      if (cons)
        registrar(constraints, `${m[2]}.${cons[1]}`, arquivo, sql, m.index, "constraint");
      const uniq = t.match(/^UNIQUE\s*\(([^)]+)\)/i);
      if (uniq) {
        // Nome automático do PG: tabela_col1_col2_key
        const auto = `${m[2]}_${uniq[1].split(",").map((c) => c.trim()).join("_")}_key`;
        registrar(constraints, `${m[2]}.${auto}`, arquivo, sql, m.index, "constraint (nome automático)");
        registrar(indices, auto, arquivo, sql, m.index, "relação (unique automático)");
      }
    }
  });

  em(/CREATE\s+(UNIQUE\s+)?INDEX\s+(CONCURRENTLY\s+)?(IF\s+NOT\s+EXISTS\s+)?"?(\w+)"?\s+ON\s+"?(\w+)"?/gi, (m) => {
    if (m[2])
      erros.push(`${arquivo}:${linhaDe(sql, m.index)} CREATE INDEX CONCURRENTLY não roda dentro da transação do runner`);
    if (!tabelas.has(m[5]))
      erros.push(`${arquivo}:${linhaDe(sql, m.index)} índice "${m[4]}" em tabela ainda não criada: "${m[5]}"`);
    registrar(indices, m[4], arquivo, sql, m.index, "índice");
  });

  em(/ALTER\s+TABLE\s+"?(\w+)"?/gi, (m) => {
    if (!tabelas.has(m[1]))
      erros.push(`${arquivo}:${linhaDe(sql, m.index)} ALTER TABLE em tabela ainda não criada: "${m[1]}"`);
  });

  // ADD COLUMN pode vir várias vezes no mesmo ALTER (multilinha).
  em(/ADD\s+COLUMN\s+(IF\s+NOT\s+EXISTS\s+)?"?(\w+)"?/gi, (m) => {
    const antes = sql.slice(0, m.index);
    const alter = [...antes.matchAll(/ALTER\s+TABLE\s+"?(\w+)"?/gi)].pop();
    const tabela = alter?.[1];
    if (!tabela || !colunas.has(tabela)) return;
    const set = colunas.get(tabela);
    if (set.has(m[2]) && !m[1])
      erros.push(`${arquivo}:${linhaDe(sql, m.index)} coluna "${tabela}.${m[2]}" já existe (ADD COLUMN sem IF NOT EXISTS)`);
    set.add(m[2]);
  });

  em(/ADD\s+CONSTRAINT\s+"?(\w+)"?/gi, (m) => {
    const antes = sql.slice(0, m.index);
    const alter = [...antes.matchAll(/ALTER\s+TABLE\s+"?(\w+)"?/gi)].pop();
    registrar(constraints, `${alter?.[1]}.${m[1]}`, arquivo, sql, m.index, "constraint");
  });

  em(/DROP\s+CONSTRAINT\s+(IF\s+EXISTS\s+)?"?(\w+)"?/gi, (m) => {
    const antes = sql.slice(0, m.index);
    const alter = [...antes.matchAll(/ALTER\s+TABLE\s+"?(\w+)"?/gi)].pop();
    const chave = `${alter?.[1]}.${m[2]}`;
    // Constraint inline de coluna (CHECK na definição) ganha nome
    // automático tabela_coluna_check e não aparece no registro.
    const automatica = new RegExp(`^${alter?.[1]}_\\w+_check$`).test(m[2]);
    if (!constraints.has(chave) && !automatica && !m[1])
      avisos.push(`${arquivo}:${linhaDe(sql, m.index)} DROP CONSTRAINT "${m[2]}" sem IF EXISTS e sem registro prévio — conferir se o nome automático confere`);
    constraints.delete(chave);
    if (!m[1] && !automatica)
      avisos.push(`${arquivo}:${linhaDe(sql, m.index)} DROP CONSTRAINT "${m[2]}" sem IF EXISTS (ok se o nome estiver certo; frágil)`);
  });

  em(/DROP\s+INDEX\s+(IF\s+EXISTS\s+)?"?(\w+)"?/gi, (m) => {
    if (!indices.has(m[2]) && !m[1])
      erros.push(`${arquivo}:${linhaDe(sql, m.index)} DROP INDEX "${m[2]}" inexistente (sem IF EXISTS)`);
    indices.delete(m[2]);
  });

  em(/DROP\s+TABLE\s+(IF\s+EXISTS\s+)?"?(\w+)"?/gi, (m) => {
    if (!tabelas.has(m[2]) && !m[1])
      erros.push(`${arquivo}:${linhaDe(sql, m.index)} DROP TABLE "${m[2]}" inexistente (sem IF EXISTS)`);
    tabelas.delete(m[2]);
    indices.delete(m[2]);
    colunas.delete(m[2]);
  });

  em(/CREATE\s+TYPE\s+"?(\w+)"?/gi, (m) =>
    registrar(tipos, m[1], arquivo, sql, m.index, "tipo"));
  em(/ALTER\s+TYPE\s+"?(\w+)"?\s+ADD\s+VALUE\s+(IF\s+NOT\s+EXISTS\s+)?/gi, (m) => {
    if (!m[2])
      avisos.push(`${arquivo}:${linhaDe(sql, m.index)} ALTER TYPE ADD VALUE sem IF NOT EXISTS`);
  });

  em(/REFERENCES\s+"?(\w+)"?\s*\(/gi, (m) => {
    if (!tabelas.has(m[1]))
      erros.push(`${arquivo}:${linhaDe(sql, m.index)} REFERENCES tabela ainda não criada: "${m[1]}"`);
  });

  em(/INSERT\s+INTO\s+"?(\w+)"?/gi, (m) => {
    const resto = sql.slice(m.index, sql.indexOf(";", m.index));
    if (!/ON\s+CONFLICT/i.test(resto) && !/WHERE\s+NOT\s+EXISTS/i.test(resto))
      avisos.push(`${arquivo}:${linhaDe(sql, m.index)} INSERT INTO "${m[1]}" sem ON CONFLICT (seed não idempotente)`);
  });

  eventos.sort((a, b) => a[0] - b[0]).forEach(([, fn]) => fn());
}

console.log(
  `Migrations auditadas: ${arquivos.length} (${arquivos[0]} … ${arquivos.at(-1)})`,
);
console.log(
  `Objetos: ${tabelas.size} tabelas, ${indices.size} relações (tabelas+índices), ` +
    `${constraints.size} constraints nomeadas/automáticas registradas`,
);
for (const a of avisos) console.log(`AVISO  ${a}`);
for (const e of erros) console.log(`ERRO   ${e}`);
console.log(
  erros.length
    ? `\n${erros.length} erro(s) — migration quebraria em banco real.`
    : "\nSem duplicados nem referências quebradas.",
);
process.exit(erros.length ? 1 : 0);
