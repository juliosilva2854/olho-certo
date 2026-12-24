#!/usr/bin/env node
// Auditoria estática de responsividade do Olho Certo (sem navegador).
//
// Uso:  node scripts/auditoria-responsividade.mjs
//
// O que ela verifica nos CSS dos dois apps + index.html:
//  1. Breakpoints das 7 faixas (320–374, 375–599, 600–899, 900–1199,
//     1200–1599, 1600–2559, 2560+) e queries de orientação, ponteiro,
//     hover, movimento reduzido e cores forçadas.
//  2. Larguras fixas (width/min-width) acima de 320px fora de wrappers
//     com rolagem própria — candidatas a scroll horizontal no celular.
//  3. minmax(Npx, 1fr) sem o guarda min(100%, Npx) — estoura quando o
//     contêiner é mais estreito que N.
//  4. 100vw "cru" (inclui a barra de rolagem) e 100vh (barra do navegador
//     móvel) — devem ser dvw/dvh/svh ou calc() com desconto.
//  5. Animações/transições fora de transform/opacity (60fps):
//     transition: all, transition de width/padding, @keyframes mexendo
//     em width/height/top/left/box-shadow/background-position.
//  6. Guardas presentes: overflow-x: clip, safe-area-inset, dvh+svh,
//     container queries, content-visibility, foco visível, alvos de
//     toque >= 44px em pointer: coarse, imagens fluidas.
//  7. Viewport dos dois index.html (viewport-fit=cover +
//     interactive-widget=resizes-content p/ teclado virtual).
//
// Sai com código 1 se houver erro; avisos não reprovam. Isto NÃO
// substitui o teste visual (DevTools/TV) — ver docs/responsividade.md.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const CSS_FILES = [
  "apps/web/src/styles.css",
  "apps/admin/src/styles.css",
  "apps/admin/src/admin.css",
];
const HTML_FILES = ["apps/web/index.html", "apps/admin/index.html"];

const errors = [];
const warnings = [];
const ok = [];
const err = (file, msg) => errors.push(`${file}: ${msg}`);
const warn = (file, msg) => warnings.push(`${file}: ${msg}`);

// Seletores cuja largura fixa é intencional e contida:
// - .data-table: vive dentro de .table-wrap (overflow-x: auto) e vira
//   cards em telas estreitas;
// - .auth-hero::after: círculo decorativo, pai com overflow: hidden;
// - .qr-print-card img: folha de impressão A4.
const FIXED_WIDTH_ALLOW = [/\.data-table\b/, /\.auth-hero::after/, /\.qr-print-card img/];
// Keyframes que animam propriedades de pintura, mas minúsculas e
// pontuais (traço do check de sucesso em SVG).
const KEYFRAME_PAINT_ALLOW = new Set(["check-circle", "check-mark"]);

function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

// Parser raso: devolve [{selector, body, context}] com o contexto de
// @media/@container/@keyframes que envolve a regra.
function parseRules(css) {
  const rules = [];
  const stack = [];
  let buf = "";
  let i = 0;
  const clean = stripComments(css);
  while (i < clean.length) {
    const ch = clean[i];
    if (ch === "{") {
      stack.push(buf.trim().replace(/\s+/g, " "));
      buf = "";
    } else if (ch === "}") {
      const body = buf.trim();
      const selector = stack.pop() ?? "";
      if (body && !selector.startsWith("@")) {
        rules.push({ selector, body, context: [...stack] });
      }
      buf = "";
    } else {
      buf += ch;
    }
    i += 1;
  }
  if (stack.length !== 0) throw new Error(`chaves desbalanceadas (${stack.length} abertas)`);
  return rules;
}

function declarations(body) {
  const out = [];
  for (const part of body.split(";")) {
    const idx = part.indexOf(":");
    if (idx === -1) continue;
    out.push([part.slice(0, idx).trim().toLowerCase(), part.slice(idx + 1).trim()]);
  }
  return out;
}

const allCss = new Map();
for (const file of CSS_FILES) {
  const css = readFileSync(join(root, file), "utf8");
  allCss.set(file, css);
  let rules;
  try {
    rules = parseRules(css);
  } catch (e) {
    err(file, e.message);
    continue;
  }

  for (const { selector, body, context } of rules) {
    const inPrint = context.some((c) => c.includes("@media print"));
    const inKeyframes = context.find((c) => c.startsWith("@keyframes"));
    for (const [prop, value] of declarations(body)) {
      // 2. Larguras fixas > 320px
      if (
        (prop === "width" || prop === "min-width") &&
        /^\d+(\.\d+)?px$/.test(value) &&
        parseFloat(value) > 320 &&
        !inPrint &&
        !FIXED_WIDTH_ALLOW.some((re) => re.test(selector))
      ) {
        err(file, `${selector} { ${prop}: ${value} } — largura fixa > 320px pode gerar scroll horizontal`);
      }
      // 3. minmax sem guarda
      if (prop === "grid-template-columns") {
        for (const m of value.matchAll(/minmax\(\s*(\d+(?:\.\d+)?)px\s*,/g)) {
          err(
            file,
            `${selector} usa minmax(${m[1]}px, …) sem min(100%, ${m[1]}px) — estoura contêiner estreito`,
          );
        }
      }
      // 4. 100vw cru / vh puro
      if (/(?<![\w-])100vw(?![\w-])/.test(value) && !value.includes("calc(")) {
        err(file, `${selector} { ${prop}: ${value} } — 100vw inclui a barra de rolagem`);
      }
      if (/(?<![\w-])\d+(?:\.\d+)?vh(?![\w-])/.test(value)) {
        warn(file, `${selector} { ${prop}: ${value} } — prefira svh/dvh (barra do navegador móvel)`);
      }
      // 5. Transições fora de transform/opacity
      if (prop === "transition" || prop === "transition-property") {
        if (/(^|[\s,])all([\s,]|$)/.test(value)) {
          err(file, `${selector} { transition: ${value} } — "all" anima layout; liste as propriedades`);
        }
        if (/(^|[\s,])(width|height|padding|margin|top|left|right|bottom)([\s,]|$)/.test(value)) {
          err(file, `${selector} { transition: ${value} } — transição de layout custa 60fps`);
        }
      }
      if (inKeyframes && ["width", "height", "top", "left", "right", "bottom", "box-shadow", "background-position"].includes(prop)) {
        const name = inKeyframes.replace("@keyframes ", "").trim();
        if (!KEYFRAME_PAINT_ALLOW.has(name)) {
          err(file, `@keyframes ${name} anima ${prop} — use transform/opacity`);
        }
      }
    }
  }
}

// 1 + 6. Presença de breakpoints e guardas (nos dois styles.css principais)
const REQUIRED = [
  [/max-width:\s*374/, "faixa celular pequeno (≤374px)"],
  [/max-width:\s*599/, "faixa celular (≤599px)"],
  [/min-width:\s*600px/, "faixa tablet retrato (≥600px)"],
  [/max-width:\s*899/, "limite do shell mobile (≤899px)"],
  [/min-width:\s*900px/, "faixa tablet paisagem/notebook pequeno (≥900px)"],
  [/min-width:\s*1200px/, "faixa notebook (≥1200px)"],
  [/min-width:\s*1600px/, "faixa monitor (≥1600px)"],
  [/min-width:\s*2560px/, "faixa ultrawide/TV (≥2560px)"],
  [/orientation:\s*landscape/, "orientação paisagem"],
  [/orientation:\s*portrait/, "orientação retrato"],
  [/pointer:\s*coarse/, "ponteiro grosso (toque)"],
  [/hover:\s*none/, "sem hover (toque)"],
  [/prefers-reduced-motion:\s*reduce/, "movimento reduzido"],
  [/forced-colors:\s*active/, "cores forçadas (alto contraste)"],
  [/overflow-x:\s*clip/, "guarda overflow-x: clip"],
  [/env\(safe-area-inset-bottom\)/, "safe-area inferior"],
  [/env\(safe-area-inset-top\)/, "safe-area superior"],
  [/100dvh/, "dvh (teclado/barra dinâmica)"],
  [/100svh/, "svh (altura estável)"],
  [/@container/, "container queries"],
  [/content-visibility:\s*auto/, "content-visibility em listas longas"],
  [/:focus-visible/, "foco visível"],
  [/img[^{]*\{[^}]*max-width:\s*100%/, "imagens fluidas (max-width: 100%)"],
  [/aspect-ratio/, "aspect-ratio (sem layout shift)"],
  [/clamp\(/, "tipografia/espaço fluidos com clamp()"],
  [/scrollbar-gutter:\s*stable/, "scrollbar-gutter (sem shift ao travar rolagem)"],
];
for (const file of CSS_FILES.slice(0, 2)) {
  const css = allCss.get(file);
  for (const [re, label] of REQUIRED) {
    if (!re.test(css)) err(file, `faltando: ${label} (${re})`);
  }
  // Alvos de toque: bloco pointer: coarse precisa elevar a 44px.
  const coarseBlocks = [...css.matchAll(/@media[^{]*pointer:\s*coarse[^{]*\{([\s\S]*?)\n\}/g)];
  if (!coarseBlocks.some((m) => /min-(height|width):\s*44px/.test(m[1]))) {
    err(file, "bloco (pointer: coarse) sem min-height/min-width de 44px");
  }
}

// 7. Viewport
for (const file of HTML_FILES) {
  const html = readFileSync(join(root, file), "utf8");
  if (!/name="viewport"[^>]*viewport-fit=cover/.test(html)) {
    err(file, "viewport sem viewport-fit=cover (safe-area não funciona)");
  }
  if (!/name="viewport"[^>]*interactive-widget=resizes-content/.test(html)) {
    err(file, "viewport sem interactive-widget=resizes-content (teclado cobre a ação)");
  }
  if (/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(\.0)?\b/.test(html)) {
    err(file, "viewport bloqueia zoom do usuário (acessibilidade)");
  }
}

for (const w of warnings) console.log(`AVISO  ${w}`);
for (const e of errors) console.log(`ERRO   ${e}`);
if (errors.length === 0) {
  console.log(
    `OK — auditoria de responsividade passou (${CSS_FILES.length} CSS + ${HTML_FILES.length} HTML, ${warnings.length} aviso(s)).`,
  );
} else {
  console.log(`\n${errors.length} erro(s), ${warnings.length} aviso(s).`);
  process.exit(1);
}
