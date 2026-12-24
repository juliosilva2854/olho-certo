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

/** IP LAN principal da máquina, ou null se não houver rede privada. */
export function primaryLanIp(): string | null {
  return lanIpv4Addresses()[0] ?? null;
}
