// Links para OUTRO dispositivo (QR da mesa, folha de QRs, delivery
// próprio, convite de equipe, acompanhamento do pedido).
//
// "localhost" nesses links não funciona no celular (é o próprio
// celular). Prioridade da base:
//   1. VITE_PUBLIC_BASE_URL / PUBLIC_BASE_URL da API (domínio, produção)
//   2. a própria origem, se o web já foi aberto pelo IP/domínio
//   3. IP da rede local detectado pela API (GET /health -> lanIp),
//      mantendo a porta do web — caso de abrir no PC por localhost e
//      gerar o QR para o cliente escanear
//   4. a origem atual (último recurso)

import { API_URL } from "./api";

const configured = (
  import.meta.env.VITE_PUBLIC_BASE_URL as string | undefined
)?.replace(/\/+$/, "");

let cachedBase: string | null = configured ?? null;
let inFlight: Promise<string> | null = null;

function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" ||
    hostname === "::1" || hostname === "";
}

/** Base pública (sem barra final), resolvendo o IP LAN se preciso. */
export function getPublicBaseUrl(): Promise<string> {
  if (cachedBase) return Promise.resolve(cachedBase);
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const { protocol, hostname, port, origin } = window.location;
    if (!isLoopback(hostname)) {
      cachedBase = origin;
      return cachedBase;
    }
    try {
      const res = await fetch(`${API_URL}/health`);
      const data = (await res.json().catch(() => null)) as
        | { lanIp?: string | null; publicBaseUrl?: string }
        | null;
      if (data?.publicBaseUrl) {
        cachedBase = data.publicBaseUrl.replace(/\/+$/, "");
      } else if (data?.lanIp) {
        cachedBase =
          `${protocol}//${data.lanIp}${port ? `:${port}` : ""}`;
      }
    } catch {
      // API fora do ar: cai para a origem atual abaixo.
    }
    cachedBase ??= origin;
    return cachedBase;
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** Aquece o cache no boot para os links síncronos já saírem certos. */
export function warmPublicBaseUrl(): void {
  void getPublicBaseUrl().catch(() => undefined);
}

/** Link público completo a partir de um caminho ("/menu/..."). */
export async function publicUrl(path: string): Promise<string> {
  const base = await getPublicBaseUrl();
  return `${base}${path.startsWith("/") ? "" : "/"}${path}`;
}

/**
 * Versão síncrona (renderização): usa o cache aquecido; se ainda não
 * resolveu, a origem atual — que já é o IP quando o cliente está no
 * celular. Prefira publicUrl() ao gerar QR/link copiável.
 */
export function publicUrlSync(path: string): string {
  const base = cachedBase ?? window.location.origin;
  return `${base}${path.startsWith("/") ? "" : "/"}${path}`;
}
