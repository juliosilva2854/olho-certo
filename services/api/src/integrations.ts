/**
 * Adaptadores plugáveis da fase 4: Pix (BR Code EMV), TEF, fiscal
 * (NFC-e/SAT/MFE) e impressão ESC/POS.
 *
 * TODOS os provedores desta fase são SIMULADOS/sandbox: nenhum chama
 * PSP, adquirente ou SEFAZ de verdade, nenhum usa credencial real e
 * documento fiscal gerado aqui NÃO tem valor fiscal. A interface é o
 * contrato: um provedor real entra depois implementando a mesma
 * interface, com segredo resolvido fora do banco (só secret_ref fica
 * gravado; ver migration 0005).
 *
 * Módulo puro/testável: sem acesso a store/rede (exceto relógio/hash).
 */
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type {
  FiscalDocumentStatus, FiscalDocumentType, FiscalSnapshotItem,
  OrderItem, PrintJobKind,
} from "./store.js";

/** Segredo sandbox do webhook de delivery simulado (fase 6). Sem
 * DELIVERY_WEBHOOK_SECRET no ambiente, é ele que valida o webhook
 * (pedido marcado sandbox). Com a env definida, só ela vale. */
export const SANDBOX_DELIVERY_WEBHOOK_SECRET =
  "olho-certo-delivery-sandbox-secret";

/** Segredo sandbox do webhook Pix simulado (documentado, sem valor real). */
export const SANDBOX_WEBHOOK_SECRET = "olho-certo-sandbox-webhook-secret";

/** Provedores que são sandbox (não chamam serviço externo real). */
export const SIMULATED_PROVIDERS = ["simulated", "static", "escpos"];
export const isSimulatedProvider = (provider: string) =>
  SIMULATED_PROVIDERS.includes(provider);

export const formatBRL = (cents: number) =>
  `R$ ${(cents / 100).toFixed(2).replace(".", ",")}`;

// ---------------------------------------------------------------- Pix
// BR Code = EMV QRCPS-MPM conforme o Manual do BCB: campos TLV
// (id 2 dígitos + tamanho 2 dígitos + valor), GUI "br.gov.bcb.pix" no
// campo 26 (subcampo 01 = chave estática, 25 = URL dinâmica), moeda
// 986, país BR e CRC16-CCITT (0xFFFF) no campo 63.

/** CRC16-CCITT (polinômio 0x1021, init 0xFFFF) do BR Code. */
export function crc16(payload: string): number {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit++)
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

const tlv = (id: string, value: string) => {
  if (value.length > 99) throw new Error(`Campo EMV ${id} excede 99 caracteres`);
  return `${id}${String(value.length).padStart(2, "0")}${value}`;
};

/** Nome/cidade do recebedor: sem acento, maiúsculo, truncado (BCB). */
function normalizeMerchant(value: string, max: number, fallback: string) {
  const clean = value
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toUpperCase().replace(/[^A-Z0-9 ]+/g, " ")
    .replace(/\s+/g, " ").trim().slice(0, max).trim();
  return clean || fallback;
}

function amountField(amountCents?: number) {
  if (amountCents === undefined) return "";
  if (!Number.isInteger(amountCents) || amountCents <= 0)
    throw new Error("amountCents deve ser inteiro positivo");
  return tlv("54", (amountCents / 100).toFixed(2));
}

function finishBrCode(body: string): string {
  const withCrcId = `${body}6304`;
  return withCrcId +
    crc16(withCrcId).toString(16).toUpperCase().padStart(4, "0");
}

export interface StaticPixInput {
  pixKey: string;
  merchantName: string;
  merchantCity: string;
  amountCents?: number;
  txid?: string;
}

/** BR Code estático: a chave Pix vai no próprio código (sem PSP). */
export function buildStaticPixBrCode(input: StaticPixInput): string {
  const pixKey = input.pixKey.trim();
  if (!pixKey) throw new Error("pixKey é obrigatória no BR Code estático");
  const txid = (input.txid ?? "***").replace(/[^A-Za-z0-9*]/g, "").slice(0, 25)
    || "***";
  const merchantAccount = tlv("00", "br.gov.bcb.pix") + tlv("01", pixKey);
  return finishBrCode(
    tlv("00", "01") + tlv("01", "11") + tlv("26", merchantAccount) +
    tlv("52", "0000") + tlv("53", "986") + amountField(input.amountCents) +
    tlv("58", "BR") +
    tlv("59", normalizeMerchant(input.merchantName, 25, "RECEBEDOR")) +
    tlv("60", normalizeMerchant(input.merchantCity, 15, "CIDADE")) +
    tlv("62", tlv("05", txid)),
  );
}

export interface DynamicPixInput {
  /** URL do payload dinâmico (com ou sem https://; gravada sem esquema). */
  url: string;
  merchantName: string;
  merchantCity: string;
  amountCents?: number;
}

/** BR Code dinâmico: aponta p/ a URL da cobrança no PSP (subcampo 25). */
export function buildDynamicPixBrCode(input: DynamicPixInput): string {
  const url = input.url.trim().replace(/^https?:\/\//i, "");
  if (!url) throw new Error("url é obrigatória no BR Code dinâmico");
  const merchantAccount = tlv("00", "br.gov.bcb.pix") + tlv("25", url);
  return finishBrCode(
    tlv("00", "01") + tlv("01", "12") + tlv("26", merchantAccount) +
    tlv("52", "0000") + tlv("53", "986") + amountField(input.amountCents) +
    tlv("58", "BR") +
    tlv("59", normalizeMerchant(input.merchantName, 25, "RECEBEDOR")) +
    tlv("60", normalizeMerchant(input.merchantCity, 15, "CIDADE")) +
    tlv("62", tlv("05", "***")),
  );
}

export interface ParsedPixBrCode {
  pointOfInitiationMethod: string | null;
  gui: string | null;
  pixKey: string | null;
  url: string | null;
  merchantCategoryCode: string | null;
  currency: string | null;
  amountCents: number | null;
  country: string | null;
  merchantName: string | null;
  merchantCity: string | null;
  txid: string | null;
  crc: string;
}

function parseTlv(payload: string): Map<string, string> {
  const fields = new Map<string, string>();
  let pos = 0;
  while (pos < payload.length) {
    const id = payload.slice(pos, pos + 2);
    const len = Number(payload.slice(pos + 2, pos + 4));
    if (!/^\d{2}$/.test(id) || !Number.isInteger(len) ||
        pos + 4 + len > payload.length)
      throw new Error("BR Code malformado");
    fields.set(id, payload.slice(pos + 4, pos + 4 + len));
    pos += 4 + len;
  }
  return fields;
}

/** Valida o CRC e extrai os campos; CRC adulterado -> Error. */
export function parsePixBrCode(code: string): ParsedPixBrCode {
  const payload = code.trim();
  if (payload.length < 8 || payload.slice(-8, -4) !== "6304")
    throw new Error("BR Code sem campo CRC (63)");
  const crc = payload.slice(-4).toUpperCase();
  const expected = crc16(payload.slice(0, -4))
    .toString(16).toUpperCase().padStart(4, "0");
  if (crc !== expected) throw new Error("CRC do BR Code inválido");
  const fields = parseTlv(payload.slice(0, -8));
  const account = fields.get("26") ? parseTlv(fields.get("26")!) : new Map();
  const additional = fields.get("62") ? parseTlv(fields.get("62")!) : new Map();
  const amount = fields.get("54");
  const txid = additional.get("05") ?? null;
  return {
    pointOfInitiationMethod: fields.get("01") ?? null,
    gui: account.get("00") ?? null,
    pixKey: account.get("01") ?? null,
    url: account.get("25") ?? null,
    merchantCategoryCode: fields.get("52") ?? null,
    currency: fields.get("53") ?? null,
    amountCents: amount === undefined
      ? null : Math.round(Number(amount) * 100),
    country: fields.get("58") ?? null,
    merchantName: fields.get("59") ?? null,
    merchantCity: fields.get("60") ?? null,
    txid: txid === "***" ? null : txid,
    crc,
  };
}

// ------------------------------------------------------- interfaces

export interface PixChargeInput {
  amountCents: number;
  expiresInSeconds?: number;
  merchantName: string;
  merchantCity: string;
  /** Identificador único da cobrança (txid); gerado se ausente. */
  txid?: string;
  orderId?: string;
}
export interface PixCharge {
  externalId: string;
  txid: string;
  payload: string; // BR Code copia-e-cola
  expiresAt: Date;
}
export interface PixProvider {
  readonly provider: string;
  readonly simulated: boolean;
  createDynamicCharge(input: PixChargeInput): Promise<PixCharge>;
}

export type TefOutcome = "approved" | "declined";
export interface TefStartInput {
  amountCents: number;
  externalId: string;
  outcome?: TefOutcome;
}
export interface TefResult {
  externalId: string;
  status: TefOutcome | "pending" | "cancelled";
  nsu: string | null;
  authCode: string | null;
  failureReason: string | null;
}
export interface TefProvider {
  readonly provider: string;
  readonly simulated: boolean;
  start(input: TefStartInput): Promise<TefResult>;
  status(externalId: string): Promise<TefResult>;
  cancel(externalId: string): Promise<TefResult>;
}

export type FiscalOutcome = "authorize" | "reject" | "offline";
export interface FiscalIssueInput {
  documentType: FiscalDocumentType;
  totalCents: number;
  items: FiscalSnapshotItem[];
  cnpj?: string;
  uf?: string;
  regime?: string;
  environment?: string;
  outcome?: FiscalOutcome;
  /** Semente determinística (ex.: orderId) p/ número/código da chave. */
  seed?: string;
  issuedAt?: Date;
}
export interface FiscalIssueResult {
  status: Extract<FiscalDocumentStatus,
    "authorized" | "rejected" | "contingency">;
  accessKey: string | null;
  protocol: string | null;
  xmlRef: string | null;
  reason: string | null;
  issuedAt: Date;
}
export interface FiscalProvider {
  readonly provider: string;
  readonly simulated: boolean;
  issue(input: FiscalIssueInput): Promise<FiscalIssueResult>;
  cancel(input: {
    accessKey: string | null; reason?: string;
  }): Promise<{ status: "cancelled"; protocol: string | null }>;
}

// ------------------------------------------------- provedores sandbox

const sha256Hex = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const digitsFromHash = (seed: string, length: number) => {
  let out = "";
  let round = 0;
  while (out.length < length) {
    const hex = sha256Hex(`${seed}:${round++}`);
    for (const ch of hex) out += String(parseInt(ch, 16) % 10);
  }
  return out.slice(0, length);
};

/**
 * Pix SIMULADO (sandbox): gera BR Code dinâmico apontando p/ um domínio
 * fictício; nenhum PSP é chamado e o pagamento só "acontece" via
 * webhook assinado ou rota simulate-pay. Determinístico dado o txid.
 */
export class SimulatedPixProvider implements PixProvider {
  readonly provider = "simulated";
  readonly simulated = true;
  async createDynamicCharge(input: PixChargeInput): Promise<PixCharge> {
    const txid = (input.txid ?? randomUUID().replace(/-/g, ""))
      .replace(/[^A-Za-z0-9]/g, "").slice(0, 25);
    const externalId = `sim-pix-${txid}`;
    const payload = buildDynamicPixBrCode({
      url: `pix.simulado.olhocerto.local/qr/${externalId}`,
      merchantName: input.merchantName,
      merchantCity: input.merchantCity,
      amountCents: input.amountCents,
    });
    return {
      externalId, txid, payload,
      expiresAt: new Date(
        Date.now() + (input.expiresInSeconds ?? 900) * 1000),
    };
  }
}

/**
 * TEF SIMULADO (sandbox): aprova/recusa conforme outcome (padrão
 * approved). NSU/código de autorização determinísticos, derivados do
 * external_id — mesmo external_id, mesmo NSU/auth.
 */
export class SimulatedTefProvider implements TefProvider {
  readonly provider = "simulated";
  readonly simulated = true;
  private results = new Map<string, TefResult>();
  constructor(private defaultOutcome: TefOutcome = "approved") {}

  async start(input: TefStartInput): Promise<TefResult> {
    const outcome = input.outcome ?? this.defaultOutcome;
    const result: TefResult = outcome === "approved"
      ? {
          externalId: input.externalId, status: "approved",
          nsu: digitsFromHash(`nsu:${input.externalId}`, 6),
          authCode: sha256Hex(`auth:${input.externalId}`)
            .slice(0, 6).toUpperCase(),
          failureReason: null,
        }
      : {
          externalId: input.externalId, status: "declined",
          nsu: null, authCode: null,
          failureReason: "Transação recusada pelo emissor (simulado/sandbox)",
        };
    this.results.set(input.externalId, result);
    return { ...result };
  }
  async status(externalId: string): Promise<TefResult> {
    return this.results.get(externalId) ?? {
      externalId, status: "pending", nsu: null, authCode: null,
      failureReason: null,
    };
  }
  async cancel(externalId: string): Promise<TefResult> {
    const result: TefResult = {
      externalId, status: "cancelled", nsu: null, authCode: null,
      failureReason: null,
    };
    this.results.set(externalId, result);
    return { ...result };
  }
}

const UF_CODES: Record<string, string> = {
  RO: "11", AC: "12", AM: "13", RR: "14", PA: "15", AP: "16", TO: "17",
  MA: "21", PI: "22", CE: "23", RN: "24", PB: "25", PE: "26", AL: "27",
  SE: "28", BA: "29", MG: "31", ES: "32", RJ: "33", SP: "35", PR: "41",
  SC: "42", RS: "43", MS: "50", MT: "51", GO: "52", DF: "53",
};

/** DV módulo 11 da chave de acesso (pesos 2..9 da direita p/ esquerda). */
function accessKeyCheckDigit(first43: string): string {
  let sum = 0;
  let weight = 2;
  for (let i = first43.length - 1; i >= 0; i--) {
    sum += Number(first43[i]) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const dv = 11 - (sum % 11);
  return String(dv >= 10 ? 0 : dv);
}

/**
 * Chave de acesso plausível de 44 dígitos:
 * cUF(2) + AAMM(4) + CNPJ(14) + modelo(2: 65 NFC-e, 59 SAT/MFE) +
 * série(3) + número(9) + tpEmis(1) + código numérico(8) + DV mod11.
 * É só formato: documento simulado não existe na SEFAZ.
 */
export function buildAccessKey(input: {
  uf?: string; cnpj?: string; documentType: FiscalDocumentType;
  contingency?: boolean; seed: string; issuedAt?: Date;
}): string {
  const issuedAt = input.issuedAt ?? new Date();
  const aamm = `${String(issuedAt.getFullYear()).slice(2)}` +
    String(issuedAt.getMonth() + 1).padStart(2, "0");
  const cnpj = (input.cnpj ?? "").replace(/\D/g, "").padStart(14, "0")
    .slice(-14);
  const model = input.documentType === "nfce" ? "65" : "59";
  const first43 =
    (UF_CODES[(input.uf ?? "SP").toUpperCase()] ?? "35") + aamm + cnpj +
    model + "001" + digitsFromHash(`numero:${input.seed}`, 9) +
    (input.contingency ? "9" : "1") +
    digitsFromHash(`codigo:${input.seed}`, 8);
  return first43 + accessKeyCheckDigit(first43);
}

/**
 * Fiscal SIMULADO (sandbox): autoriza, rejeita ou entra em contingência
 * (offline) conforme outcome. NÃO transmite nada à SEFAZ; chave,
 * protocolo e xml_ref são fictícios (xml_ref "simulated://...").
 */
export class SimulatedFiscalProvider implements FiscalProvider {
  readonly provider = "simulated";
  readonly simulated = true;
  constructor(private defaultOutcome: FiscalOutcome = "authorize") {}

  async issue(input: FiscalIssueInput): Promise<FiscalIssueResult> {
    const outcome = input.outcome ?? this.defaultOutcome;
    const issuedAt = input.issuedAt ?? new Date();
    const seed = input.seed ?? randomUUID();
    const accessKey = buildAccessKey({
      uf: input.uf, cnpj: input.cnpj, documentType: input.documentType,
      contingency: outcome === "offline", seed, issuedAt,
    });
    if (outcome === "reject")
      return {
        status: "rejected", accessKey, protocol: null, xmlRef: null,
        reason: "Rejeição simulada (sandbox): documento não autorizado",
        issuedAt,
      };
    if (outcome === "offline")
      return {
        status: "contingency", accessKey, protocol: null,
        xmlRef: `simulated://fiscal/${accessKey}.xml`,
        reason: "Emissão em contingência (simulado/sandbox): " +
          "SEFAZ indisponível no cenário simulado",
        issuedAt,
      };
    return {
      status: "authorized", accessKey,
      protocol: digitsFromHash(`protocolo:${seed}`, 15),
      xmlRef: `simulated://fiscal/${accessKey}.xml`,
      reason: null, issuedAt,
    };
  }

  async cancel(input: { accessKey: string | null; reason?: string }) {
    return {
      status: "cancelled" as const,
      protocol: digitsFromHash(
        `cancelamento:${input.accessKey ?? "sem-chave"}`, 15),
    };
  }
}

// --------------------------------------------------- snapshot fiscal

export interface FiscalConfigLike {
  cnpj?: string;
  ie?: string;
  regime?: "simples" | "presumido" | "real";
  uf?: string;
  environment?: "homologacao" | "producao";
  documentType?: FiscalDocumentType;
  defaultNcm?: string;
  defaultCfop?: string;
  defaultCsosn?: string;
  cancelWindowMinutes?: number;
}
export interface FiscalDefaults {
  ncm?: string | null;
  cfop?: string | null;
  csosn?: string | null;
}

/**
 * Placeholders genéricos quando ninguém configurou a classificação:
 * NCM 21069090 (preparações alimentícias diversas — comum em
 * restaurante, mas é PLACEHOLDER: o contador precisa revisar),
 * CFOP 5102 (venda dentro do estado) e CSOSN 102 (Simples Nacional,
 * sem crédito). Regime não-Simples sem CSOSN informado fica null
 * (CST é outro campo, fora desta fase).
 */
export const FISCAL_PLACEHOLDERS = {
  ncm: "21069090", cfop: "5102", csosnSimples: "102",
} as const;

export interface FiscalSnapshot {
  orderId: string;
  totalCents: number;
  subtotalCents: number;
  discountCents: number;
  serviceFeeCents: number;
  items: FiscalSnapshotItem[];
}

/**
 * Monta o snapshot fiscal da comanda fechada. Resolução por campo:
 * snapshot do item (produto ?? categoria, gravado no lançamento) >
 * default da config fiscal do tenant > defaults do chamador >
 * placeholder genérico documentado acima.
 */
export function buildFiscalSnapshot(
  order: {
    id: string; totalCents: number; subtotalCents: number;
    discountCents: number; serviceFeeCents: number;
  },
  items: Array<Pick<OrderItem,
    "productId" | "productName" | "quantity" | "unitPriceCents" |
    "ncm" | "cfop" | "csosn" | "status">>,
  config: FiscalConfigLike = {},
  defaults: FiscalDefaults = {},
): FiscalSnapshot {
  const regime = config.regime ?? "simples";
  return {
    orderId: order.id,
    totalCents: order.totalCents,
    subtotalCents: order.subtotalCents,
    discountCents: order.discountCents,
    serviceFeeCents: order.serviceFeeCents,
    items: items
      .filter((i) => i.status !== "cancelled")
      .map((i) => ({
        productId: i.productId,
        name: i.productName,
        quantity: i.quantity,
        unitPriceCents: i.unitPriceCents,
        totalCents: i.quantity * i.unitPriceCents,
        ncm: i.ncm ?? config.defaultNcm ?? defaults.ncm ??
          FISCAL_PLACEHOLDERS.ncm,
        cfop: i.cfop ?? config.defaultCfop ?? defaults.cfop ??
          FISCAL_PLACEHOLDERS.cfop,
        csosn: i.csosn ?? config.defaultCsosn ?? defaults.csosn ??
          (regime === "simples" ? FISCAL_PLACEHOLDERS.csosnSimples : null),
      })),
  };
}

export interface DanfeInput {
  tenantName?: string;
  cnpj?: string;
  type: FiscalDocumentType;
  status: FiscalDocumentStatus;
  accessKey: string | null;
  protocol: string | null;
  reason?: string | null;
  totalCents: number;
  items: FiscalSnapshotItem[];
  issuedAt?: Date | null;
  simulated?: boolean;
}

const groupAccessKey = (key: string | null) =>
  key ? key.replace(/(.{4})/g, "$1 ").trim() : "(sem chave)";

/** DANFE simplificado em texto (não é o layout oficial da SEFAZ). */
export function buildDanfeText(input: DanfeInput): string {
  const title = input.type === "nfce" ? "DANFE NFC-e"
    : input.type === "sat" ? "Extrato SAT" : "Extrato MFE";
  const lines: string[] = [
    title + " (simplificado)",
    ...(input.simulated
      ? ["DOCUMENTO SIMULADO (SANDBOX) - SEM VALOR FISCAL"] : []),
    ...(input.tenantName ? [input.tenantName] : []),
    ...(input.cnpj ? [`CNPJ: ${input.cnpj}`] : []),
    `Status: ${input.status}`,
    ...(input.issuedAt
      ? [`Emissao: ${input.issuedAt.toISOString()}`] : []),
    "-".repeat(42),
    ...input.items.map((i) =>
      `${i.quantity}x ${i.name} - ${formatBRL(i.totalCents)}` +
      ` (NCM ${i.ncm} CFOP ${i.cfop}` +
      `${i.csosn ? ` CSOSN ${i.csosn}` : ""})`),
    "-".repeat(42),
    `TOTAL: ${formatBRL(input.totalCents)}`,
    `Chave de acesso: ${groupAccessKey(input.accessKey)}`,
    ...(input.protocol ? [`Protocolo: ${input.protocol}`] : []),
    ...(input.reason ? [`Motivo: ${input.reason}`] : []),
  ];
  return lines.join("\n");
}

const escapeHtml = (value: string) => value
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** DANFE simplificado em HTML (todo texto do usuário escapado). */
export function buildDanfeHtml(input: DanfeInput): string {
  const title = input.type === "nfce" ? "DANFE NFC-e"
    : input.type === "sat" ? "Extrato SAT" : "Extrato MFE";
  const rows = input.items.map((i) =>
    `<tr><td>${i.quantity}x ${escapeHtml(i.name)}</td>` +
    `<td>${escapeHtml(i.ncm)}</td><td>${escapeHtml(i.cfop)}</td>` +
    `<td>${escapeHtml(i.csosn ?? "-")}</td>` +
    `<td>${formatBRL(i.totalCents)}</td></tr>`).join("");
  return [
    `<section class="danfe">`,
    `<h1>${title} (simplificado)</h1>`,
    ...(input.simulated
      ? [`<p><strong>DOCUMENTO SIMULADO (SANDBOX) - SEM VALOR FISCAL` +
         `</strong></p>`] : []),
    ...(input.tenantName ? [`<p>${escapeHtml(input.tenantName)}</p>`] : []),
    ...(input.cnpj ? [`<p>CNPJ: ${escapeHtml(input.cnpj)}</p>`] : []),
    `<p>Status: ${escapeHtml(input.status)}</p>`,
    `<table><thead><tr><th>Item</th><th>NCM</th><th>CFOP</th>` +
      `<th>CSOSN</th><th>Valor</th></tr></thead><tbody>${rows}</tbody></table>`,
    `<p><strong>TOTAL: ${formatBRL(input.totalCents)}</strong></p>`,
    `<p>Chave de acesso: ${escapeHtml(groupAccessKey(input.accessKey))}</p>`,
    ...(input.protocol
      ? [`<p>Protocolo: ${escapeHtml(input.protocol)}</p>`] : []),
    ...(input.reason ? [`<p>Motivo: ${escapeHtml(input.reason)}</p>`] : []),
    `</section>`,
  ].join("\n");
}

// --------------------------------------------------------- ESC/POS

export type PrintWidth = 32 | 42 | 48;

const stripAccents = (value: string) => value
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const fitLine = (line: string, width: number) =>
  stripAccents(line).slice(0, width);
const centerLine = (line: string, width: number) => {
  const text = fitLine(line, width);
  const pad = Math.max(0, Math.floor((width - text.length) / 2));
  return " ".repeat(pad) + text;
};
const separator = (width: number) => "-".repeat(width);

/**
 * Bytes ESC/POS: init (ESC @), título centralizado/negrito, linhas à
 * esquerda, avanço e corte total (GS V 0) no fim. Texto sem acento
 * (codepage padrão das térmicas). Quem entrega ao hardware é o agente
 * de impressão local; aqui só geramos os bytes.
 */
export function buildEscPosReceipt(input: {
  title: string;
  lines: string[];
  width?: PrintWidth;
}): Buffer {
  const width = input.width ?? 42;
  const parts: Buffer[] = [
    Buffer.from([0x1b, 0x40]),             // ESC @ init
    Buffer.from([0x1b, 0x61, 0x01]),       // ESC a 1 centralizado
    Buffer.from([0x1b, 0x45, 0x01]),       // ESC E 1 negrito
    Buffer.from(`${fitLine(input.title, width)}\n`, "ascii"),
    Buffer.from([0x1b, 0x45, 0x00]),       // negrito off
    Buffer.from([0x1b, 0x61, 0x00]),       // alinhado à esquerda
    Buffer.from(
      input.lines.map((l) => `${fitLine(l, width)}\n`).join(""), "ascii"),
    Buffer.from("\n\n", "ascii"),
    Buffer.from([0x1d, 0x56, 0x00]),       // GS V 0 corte total
  ];
  return Buffer.concat(parts);
}

export interface TicketOrderLike {
  id: string;
  tableLabel?: string | null;
  customerName?: string | null;
  type?: string;
}
export interface TicketItemLike {
  productName: string;
  quantity: number;
  note?: string;
  station?: string;
  status?: string;
  unitPriceCents?: number;
  /** Adicionais escolhidos (0016), p/ praça e conta. */
  modifiers?: Array<{
    groupName: string; optionName: string;
    priceCents: number; quantity: number;
  }>;
  /** Componentes do combo / metades da pizza (0016). */
  components?: Array<{
    kind: string; slotName: string | null; productName: string;
    quantity: number; extraPriceCents: number; note: string;
  }>;
}

/** Linhas de detalhe do item: metades/componentes e adicionais. */
function itemDetailLines(item: TicketItemLike, withPrices: boolean) {
  const lines: string[] = [];
  for (const comp of item.components ?? []) {
    const label = comp.kind === "pizza_half"
      ? `1/2 ${comp.productName}`
      : `${comp.quantity}x ${comp.productName}` +
        (comp.slotName ? ` (${comp.slotName})` : "");
    lines.push(`   + ${label}` +
      (withPrices && comp.extraPriceCents > 0
        ? ` ${formatBRL(comp.extraPriceCents)}` : ""));
    if (comp.note) lines.push(`     obs: ${comp.note}`);
  }
  for (const mod of item.modifiers ?? []) {
    lines.push(`   + ${mod.quantity}x ${mod.optionName}` +
      (withPrices && mod.priceCents > 0
        ? ` ${formatBRL(mod.priceCents * mod.quantity)}` : ""));
  }
  return lines;
}

const orderHeading = (order: TicketOrderLike) =>
  order.tableLabel ? `Mesa: ${order.tableLabel}`
    : order.customerName ? `Cliente: ${order.customerName}`
    : `Comanda ${order.id.slice(0, 8)}`;

/** Comanda de praça (cozinha/bar/balcão) em texto p/ térmica. */
export function formatStationTicketText(input: {
  kind: Exclude<PrintJobKind, "bill">;
  order: TicketOrderLike;
  items: TicketItemLike[];
  width?: PrintWidth;
  tenantName?: string;
}): string {
  const width = input.width ?? 42;
  const stationName = { kitchen: "COZINHA", bar: "BAR",
    counter: "BALCAO" }[input.kind];
  const lines = [
    centerLine(stationName, width),
    ...(input.tenantName ? [centerLine(input.tenantName, width)] : []),
    separator(width),
    fitLine(orderHeading(input.order), width),
    separator(width),
  ];
  for (const item of input.items) {
    lines.push(fitLine(`${item.quantity}x ${item.productName}`, width));
    for (const line of itemDetailLines(item, false))
      lines.push(fitLine(line, width));
    if (item.note) lines.push(fitLine(`   obs: ${item.note}`, width));
  }
  if (input.items.length === 0) lines.push("(sem itens nesta praca)");
  lines.push(separator(width));
  return lines.join("\n");
}

/** Conta (bill) em texto p/ térmica: itens, totais e pagamentos. */
export function formatBillText(input: {
  order: TicketOrderLike;
  items: TicketItemLike[];
  subtotalCents: number;
  discountCents?: number;
  serviceFeeCents?: number;
  totalCents: number;
  paidCents?: number;
  width?: PrintWidth;
  tenantName?: string;
}): string {
  const width = input.width ?? 42;
  const moneyLine = (label: string, cents: number) => {
    const value = formatBRL(cents);
    const left = fitLine(label, Math.max(0, width - value.length - 1));
    return left + " ".repeat(Math.max(1, width - left.length - value.length)) +
      value;
  };
  const lines = [
    centerLine("CONTA", width),
    ...(input.tenantName ? [centerLine(input.tenantName, width)] : []),
    separator(width),
    fitLine(orderHeading(input.order), width),
    separator(width),
  ];
  for (const item of input.items) {
    const total = (item.unitPriceCents ?? 0) * item.quantity;
    lines.push(moneyLine(`${item.quantity}x ${item.productName}`, total));
    for (const line of itemDetailLines(item, true))
      lines.push(fitLine(line, width));
  }
  lines.push(separator(width));
  lines.push(moneyLine("Subtotal", input.subtotalCents));
  if (input.discountCents)
    lines.push(moneyLine("Desconto", -input.discountCents));
  if (input.serviceFeeCents)
    lines.push(moneyLine("Taxa de servico", input.serviceFeeCents));
  lines.push(moneyLine("TOTAL", input.totalCents));
  if (input.paidCents !== undefined) {
    lines.push(moneyLine("Pago", input.paidCents));
    lines.push(moneyLine("Restante",
      Math.max(input.totalCents - input.paidCents, 0)));
  }
  lines.push(separator(width));
  return lines.join("\n");
}

// ---------------------------------------------------- webhook HMAC

/** Assinatura do webhook: HMAC-SHA256 hex do corpo cru. */
export function signWebhookPayload(secret: string, rawBody: string): string {
  return createHmac("sha256", secret).update(rawBody).digest("hex");
}

/** Verificação timing-safe; aceita prefixo opcional "sha256=". */
export function verifyWebhookSignature(
  secret: string, rawBody: string, signature: string | undefined | null,
): boolean {
  if (!signature) return false;
  const given = signature.trim().replace(/^sha256=/i, "");
  const expected = signWebhookPayload(secret, rawBody);
  if (given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}
