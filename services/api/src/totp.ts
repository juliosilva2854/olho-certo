// TOTP (RFC 6238) do admin da plataforma — 2FA opcional do painel
// master. Sem dependência nova: HMAC-SHA1 + base32 na mão, como o JWT
// mínimo de security.ts.
//
// - Segredo: 20 bytes aleatórios, guardado CIFRADO (AES-256-GCM) no
//   banco; a chave deriva de TOTP_ENCRYPTION_KEY (env) ou, na falta,
//   do JWT_SECRET com separação de domínio. Trocar essa chave torna o
//   segredo ilegível: os códigos de recuperação continuam valendo
//   para entrar e desativar/reconfigurar o 2FA (documentado em
//   docs/seguranca-frontend-lgpd.md).
// - Código: 6 dígitos, janela de 30s, tolerância de ±1 janela para
//   relógio torto. Replay é barrado pelo last_used_step no store
//   (um código aceito nunca vale de novo, nem na janela seguinte).
// - Recuperação: 8 códigos de uso único, 80 bits cada; no banco só o
//   SHA-256 do código normalizado (entropia alta dispensa scrypt).

import {
  createCipheriv, createDecipheriv, createHash, createHmac,
  randomBytes, timingSafeEqual,
} from "node:crypto";

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer | null {
  const clean = text.toUpperCase().replace(/[\s=-]/g, "");
  if (!clean || /[^A-Z2-7]/.test(clean)) return null;
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    value = (value << 5) | BASE32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** Novo segredo TOTP em base32 (160 bits), p/ o otpauth:// e o QR. */
export function newTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

/** URI otpauth:// que os apps autenticadores leem do QR. */
export function totpUri(secret: string, accountEmail: string): string {
  const label = encodeURIComponent(`Olho Certo:${accountEmail}`);
  const params = new URLSearchParams({
    secret, issuer: "Olho Certo", algorithm: "SHA1", digits: "6",
    period: "30",
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

function hotp(secret: Buffer, counter: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", secret).update(msg).digest();
  const offset = (digest[digest.length - 1] ?? 0) & 0x0f;
  const binary =
    (((digest[offset] ?? 0) & 0x7f) << 24) |
    (((digest[offset + 1] ?? 0) & 0xff) << 16) |
    (((digest[offset + 2] ?? 0) & 0xff) << 8) |
    ((digest[offset + 3] ?? 0) & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

/**
 * Confere um código de 6 dígitos. Retorna o passo (janela) que
 * casou — o chamador grava como last_used_step e rejeita passo
 * <= último usado (anti-replay) — ou null se não casou.
 */
export function verifyTotpCode(
  secretBase32: string,
  code: string,
  nowMs = Date.now(),
): number | null {
  const secret = base32Decode(secretBase32);
  const clean = code.replace(/\s/g, "");
  if (!secret || !/^\d{6}$/.test(clean)) return null;
  const step = Math.floor(nowMs / 30_000);
  for (const candidate of [step - 1, step, step + 1]) {
    const expected = Buffer.from(hotp(secret, candidate));
    const given = Buffer.from(clean);
    if (expected.length === given.length &&
        timingSafeEqual(expected, given))
      return candidate;
  }
  return null;
}

// ---- Cifra do segredo em repouso (AES-256-GCM) ----

function encryptionKey(keyMaterial: string): Buffer {
  return createHash("sha256")
    .update(`olho-certo:totp-secret:v1:${keyMaterial}`)
    .digest();
}

/** Formato gravado: v1.<iv>.<tag>.<ciphertext> (base64url). */
export function encryptTotpSecret(
  secretBase32: string, keyMaterial: string,
): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv(
    "aes-256-gcm", encryptionKey(keyMaterial), iv);
  const ciphertext = Buffer.concat([
    cipher.update(secretBase32, "utf8"), cipher.final(),
  ]);
  return [
    "v1", iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

/** null = chave trocada ou dado adulterado (nunca lança). */
export function decryptTotpSecret(
  stored: string, keyMaterial: string,
): string | null {
  const parts = stored.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") return null;
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm", encryptionKey(keyMaterial),
      Buffer.from(parts[1] ?? "", "base64url"));
    decipher.setAuthTag(Buffer.from(parts[2] ?? "", "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(parts[3] ?? "", "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

// ---- Códigos de recuperação (uso único) ----

/** XXXX-XXXX-XXXX-XXXX em base32 (80 bits). */
export function newRecoveryCode(): string {
  const raw = base32Encode(randomBytes(10));
  return [0, 4, 8, 12].map((i) => raw.slice(i, i + 4)).join("-");
}

export function normalizeRecoveryCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z2-7]/g, "");
}

export function hashRecoveryCode(code: string): string {
  return createHash("sha256")
    .update(`olho-certo:recovery:${normalizeRecoveryCode(code)}`)
    .digest("hex");
}

/** Parece código de recuperação (e não TOTP de 6 dígitos)? */
export function looksLikeRecoveryCode(code: string): boolean {
  return normalizeRecoveryCode(code).length >= 12;
}
