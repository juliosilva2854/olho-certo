// Endereço da rede local (LAN) e origens privadas.
//
// Uso: rodando local (iniciador/ZIP), o web é aberto no PC mas os
// links gerados (QR da mesa, delivery próprio, convite) precisam
// funcionar no celular — "localhost" no celular é o próprio celular.
// A API detecta o IPv4 privado da máquina e expõe em /health (só fora
// de produção) para o web montar links com o IP da rede. Em produção
// quem manda é PUBLIC_BASE_URL (domínio) e nenhum IP interno vaza.

import { networkInterfaces } from "node:os";

/** IPv4 privado (RFC 1918) ou loopback? */
export function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) ||
      p < 0 || p > 255))
    return false;
  const [a, b] = parts as [number, number, number, number];
  return a === 10 || a === 127 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168);
}

/**
 * Origem de rede local? (localhost, IP privado, *.local, qualquer
 * porta, http/https). Usado p/ liberar CORS em desenvolvimento quando
 * o web é aberto pelo IP — nunca em produção.
 */
export function isPrivateLanOrigin(origin: string): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase();
  return host === "localhost" || host.endsWith(".local") ||
    isPrivateIpv4(host);
}

/** IPv4s privados da máquina (sem loopback), melhor candidato primeiro. */
export function lanIpv4Addresses(
  interfaces: ReturnType<typeof networkInterfaces> = networkInterfaces(),
): string[] {
  const found: { ip: string; score: number }[] = [];
  for (const [name, addrs] of Object.entries(interfaces)) {
    for (const addr of addrs ?? []) {
      if (addr.family !== "IPv4" || addr.internal) continue;
      if (!isPrivateIpv4(addr.address)) continue;
      // Adaptadores virtuais (Docker/Hyper-V/VirtualBox/VMware) costumam
      // ser 172.x ou ter nome revelador: vão para o fim da fila.
      let score = 0;
      if (addr.address.startsWith("192.168.")) score += 3;
      else if (addr.address.startsWith("10.")) score += 2;
      else score += 1;
      if (/virtual|vmware|vethernet|docker|hyper-v|wsl/i.test(name))
        score -= 5;
      found.push({ ip: addr.address, score });
    }
  }
  return found.sort((a, b) => b.score - a.score).map((f) => f.ip);
}

/**
 * Host não-público? (loopback, RFC 1918, link-local incl. metadata
 * 169.254.169.254, CGNAT, multicast/reservado, IPv6 local, localhost
 * e sufixos internos). Usado p/ recusar URL de imagem/logo apontando
 * p/ a rede interna de quem abre o cardápio (o navegador do cliente
 * buscaria o endereço interno — SSRF via <img>). Não resolve DNS:
 * hostname público que resolve p/ IP privado continua possível, mas
 * a API nunca busca a URL no servidor.
 */
export function isNonPublicHost(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (host === "localhost" || host.endsWith(".localhost") ||
      host.endsWith(".local") || host.endsWith(".internal") ||
      host.endsWith(".intranet") || host.endsWith(".home.arpa"))
    return true;
  if (host.includes(":")) {
    // IPv6 literal: loopback, unspecified, link-local fe80::/10,
    // unique-local fc00::/7 e IPv4-mapeado de endereço não-público.
    if (host === "::1" || host === "::") return true;
    const mapped = host.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isNonPublicHost(mapped[1]!);
    const first = parseInt(host.split(":")[0] || "0", 16);
    return (first >= 0xfe80 && first <= 0xfebf) ||
      (first >= 0xfc00 && first <= 0xfdff) || first >= 0xff00;
  }
  const parts = host.split(".").map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) ||
      p < 0 || p > 255))
    return false; // hostname comum (não é IP literal)
  const [a, b] = parts as [number, number, number, number];
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 0 || b === 168)) ||
    (a === 198 && (b === 18 || b === 19));
}

/** IP LAN principal da máquina, ou null se não houver rede privada. */
export function primaryLanIp(): string | null {
  return lanIpv4Addresses()[0] ?? null;
}
