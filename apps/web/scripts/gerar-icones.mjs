// Gera os ícones PNG do PWA a partir do desenho do logo (o mesmo SVG de
// src/components.tsx e do favicon), só com Node puro + zlib nativo —
// nenhuma dependência nova.
//
// Por que gerar em vez de commitar os PNGs: binário no repositório
// atrapalha (diff, push, revisão) e o desenho é simples de rasterizar.
// Os PNGs gerados ficam fora do Git (.gitignore) e este script roda
// automaticamente em predev/prebuild/prepreview do web e no iniciador
// (iniciar-olho-certo.ps1), antes de subir o Vite.
//
// Uso: node scripts/gerar-icones.mjs [--force]
// Sem --force, ícone que já existe é mantido (predev fica instantâneo);
// apague os PNGs ou passe --force para regenerar (ex.: mudou o logo).

import { deflateSync } from "node:zlib";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const aqui = dirname(fileURLToPath(import.meta.url));
const destino = join(aqui, "..", "public", "icons");
const forcar = process.argv.includes("--force");

// Cores do tema claro/acento verde (styles.css): fundo creme, contorno
// grafite suave, olho tingido, íris verde, check branco.
const FUNDO = [0xfa, 0xf6, 0xef];
const CONTORNO = [0x2e, 0x2a, 0x24];
const OLHO = [0xe2, 0xf2, 0xe6];
const IRIS = [0x17, 0x72, 0x45];
const CHECK = [0xff, 0xff, 0xff];

// Logo no viewBox 0 0 64 64 (idêntico ao componente Logo).
// Olho: M5 32 C13.5 17.5 22.5 10 32 10 s18.5 7.5 27 22
//      c-8.5 14.5 -17.5 22 -27 22 S13.5 46.5 5 32 Z
const CURVAS_OLHO = [
  [[5, 32], [13.5, 17.5], [22.5, 10], [32, 10]],
  [[32, 10], [40.5, 10], [50.5, 17.5], [59, 32]],
  [[59, 32], [50.5, 46.5], [40.5, 54], [32, 54]],
  [[32, 54], [23.5, 54], [13.5, 46.5], [5, 32]],
];
const IRIS_CENTRO = [32, 32];
const IRIS_RAIO = 12.5;
// Check: M25.5 32.8 l4.6 4.6 8.4-9.4
const CHECK_PONTOS = [[25.5, 32.8], [30.1, 37.4], [38.5, 28]];
const TRACO_OLHO = 4; // strokeWidth do contorno
const TRACO_CHECK = 4.4;

function achatarBezier([p0, p1, p2, p3], passos) {
  const pontos = [];
  for (let i = 0; i <= passos; i++) {
    const t = i / passos;
    const u = 1 - t;
    pontos.push([
      u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
    ]);
  }
  return pontos;
}

const OLHO_POLIGONO = CURVAS_OLHO.flatMap((c) => achatarBezier(c, 28));

function distanciaSegmento2(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const comp2 = dx * dx + dy * dy;
  let t = comp2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / comp2;
  t = Math.max(0, Math.min(1, t));
  const ex = ax + t * dx - px;
  const ey = ay + t * dy - py;
  return ex * ex + ey * ey;
}

function pertoDaLinha(px, py, pontos, metadeTraco, fechar) {
  const limite2 = metadeTraco * metadeTraco;
  const n = fechar ? pontos.length : pontos.length - 1;
  for (let i = 0; i < n; i++) {
    const a = pontos[i];
    const b = pontos[(i + 1) % pontos.length];
    // Rejeição rápida pela caixa do segmento expandida pelo traço.
    if (
      px < Math.min(a[0], b[0]) - metadeTraco ||
      px > Math.max(a[0], b[0]) + metadeTraco ||
      py < Math.min(a[1], b[1]) - metadeTraco ||
      py > Math.max(a[1], b[1]) + metadeTraco
    ) {
      continue;
    }
    if (distanciaSegmento2(px, py, a, b) <= limite2) return true;
  }
  return false;
}

// Intervalos [x0, x1] do interior do olho numa linha horizontal y
// (scanline): cruza as arestas do polígono com a linha.
function intervalosDoOlho(y) {
  const cruzamentos = [];
  for (let i = 0; i < OLHO_POLIGONO.length; i++) {
    const [ax, ay] = OLHO_POLIGONO[i];
    const [bx, by] = OLHO_POLIGONO[(i + 1) % OLHO_POLIGONO.length];
    if ((ay <= y && by > y) || (by <= y && ay > y)) {
      cruzamentos.push(ax + ((y - ay) / (by - ay)) * (bx - ax));
    }
  }
  cruzamentos.sort((a, b) => a - b);
  const intervalos = [];
  for (let i = 0; i + 1 < cruzamentos.length; i += 2) {
    intervalos.push([cruzamentos[i], cruzamentos[i + 1]]);
  }
  return intervalos;
}

// Rasteriza com supersampling e reduz por média (antialiasing simples).
// escalaLogo: fração da largura do ícone ocupada pelo viewBox de 64.
function rasterizar(tamanho, escalaLogo) {
  const SS = 3;
  const grande = tamanho * SS;
  const escala = (grande * escalaLogo) / 64;
  const desloc = (grande - 64 * escala) / 2;
  const acumulado = new Float64Array(tamanho * tamanho * 3);

  for (let gy = 0; gy < grande; gy++) {
    const y = (gy + 0.5 - desloc) / escala; // coordenada no viewBox
    const intervalos = intervalosDoOlho(y);
    const linhaSaida = Math.floor(gy / SS);
    for (let gx = 0; gx < grande; gx++) {
      const x = (gx + 0.5 - desloc) / escala;
      let cor = FUNDO;
      if (x >= 0 && x <= 64 && y >= 0 && y <= 64) {
        const dentroDoOlho = intervalos.some(([a, b]) => x >= a && x <= b);
        if (dentroDoOlho) cor = OLHO;
        const dxIris = x - IRIS_CENTRO[0];
        const dyIris = y - IRIS_CENTRO[1];
        if (dxIris * dxIris + dyIris * dyIris <= IRIS_RAIO * IRIS_RAIO) {
          cor = IRIS;
          if (pertoDaLinha(x, y, CHECK_PONTOS, TRACO_CHECK / 2, false)) cor = CHECK;
        }
        if (pertoDaLinha(x, y, OLHO_POLIGONO, TRACO_OLHO / 2, true)) cor = CONTORNO;
      }
      const idx = (linhaSaida * tamanho + Math.floor(gx / SS)) * 3;
      acumulado[idx] += cor[0];
      acumulado[idx + 1] += cor[1];
      acumulado[idx + 2] += cor[2];
    }
  }

  const pixels = Buffer.alloc(tamanho * tamanho * 3);
  const amostras = SS * SS;
  for (let i = 0; i < acumulado.length; i++) {
    pixels[i] = Math.round(acumulado[i] / amostras);
  }
  return pixels;
}

// --- PNG mínimo: IHDR + IDAT (zlib) + IEND, RGB 8 bits, sem filtro. ---
const TABELA_CRC = (() => {
  const tabela = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tabela[n] = c;
  }
  return tabela;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = TABELA_CRC[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function blocoPng(tipo, dados) {
  const tamanho = Buffer.alloc(4);
  tamanho.writeUInt32BE(dados.length);
  const corpo = Buffer.concat([Buffer.from(tipo, "ascii"), dados]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(corpo));
  return Buffer.concat([tamanho, corpo, crc]);
}

function codificarPng(tamanho, pixels) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(tamanho, 0);
  ihdr.writeUInt32BE(tamanho, 4);
  ihdr[8] = 8; // bits por canal
  ihdr[9] = 2; // RGB
  const bruto = Buffer.alloc(tamanho * (1 + tamanho * 3));
  for (let y = 0; y < tamanho; y++) {
    bruto[y * (1 + tamanho * 3)] = 0; // filtro: nenhum
    pixels.copy(bruto, y * (1 + tamanho * 3) + 1, y * tamanho * 3, (y + 1) * tamanho * 3);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    blocoPng("IHDR", ihdr),
    blocoPng("IDAT", deflateSync(bruto, { level: 9 })),
    blocoPng("IEND", Buffer.alloc(0)),
  ]);
}

// "any"/apple: logo grande com respiro. Maskable: logo dentro da zona
// segura central (círculo de 80%), fundo creme de ponta a ponta.
const ICONES = [
  { arquivo: "icon-192.png", tamanho: 192, escalaLogo: 0.84 },
  { arquivo: "icon-512.png", tamanho: 512, escalaLogo: 0.84 },
  { arquivo: "icon-maskable-512.png", tamanho: 512, escalaLogo: 0.62 },
  { arquivo: "apple-touch-icon.png", tamanho: 180, escalaLogo: 0.84 },
];

mkdirSync(destino, { recursive: true });
for (const icone of ICONES) {
  const caminho = join(destino, icone.arquivo);
  if (!forcar && existsSync(caminho)) continue;
  const png = codificarPng(icone.tamanho, rasterizar(icone.tamanho, icone.escalaLogo));
  writeFileSync(caminho, png);
  console.log(`ícone gerado: public/icons/${icone.arquivo} (${icone.tamanho}x${icone.tamanho}, ${png.length} bytes)`);
}
