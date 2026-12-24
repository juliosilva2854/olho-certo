// Rede local: web aberto pelo IP (celular) precisa falar com a API.
// Regressão do teste real via ZIP: CORS só liberava localhost:5173 e
// os links gerados saíam com localhost — no celular, nada comunicava.

import assert from "node:assert/strict";
import { test } from "node:test";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { MemoryStore } from "../src/memory-store.js";
import {
  isPrivateIpv4, isPrivateLanOrigin, lanIpv4Addresses,
} from "../src/network.js";

function setup(extra: object = {}) {
  return buildApp(new MemoryStore(), {
    jwtSecret: "segredo-de-teste-com-32-caracteres!!",
    ...extra,
  });
}

async function preflight(app: ReturnType<typeof buildApp>, origin: string) {
  return app.inject({
    method: "OPTIONS", url: "/auth/login",
    headers: {
      origin,
      "access-control-request-method": "POST",
      "access-control-request-headers": "content-type",
    },
  });
}

test("CORS dev: origem pelo IP da rede local é liberada", async () => {
  const app = setup();
  for (const origin of [
    "http://192.168.18.13:5173",
    "http://10.0.0.5:5173",
    "http://172.20.1.2:5173",
    "http://localhost:5173",
    "http://meu-pc.local:5173",
  ]) {
    const res = await preflight(app, origin);
    assert.equal(res.statusCode, 204, origin);
    assert.equal(
      res.headers["access-control-allow-origin"], origin, origin);
  }
  await app.close();
});

test("CORS dev: origem pública continua sem liberação", async () => {
  const app = setup();
  const res = await preflight(app, "https://site-malicioso.example.com");
  assert.equal(res.headers["access-control-allow-origin"], undefined);
  await app.close();
});

test("CORS produção: IP da rede local NÃO é liberado sozinho", async () => {
  const app = setup({
    nodeEnv: "production",
    corsOrigins: ["https://app.exemplo.com"],
  });
  const lan = await preflight(app, "http://192.168.18.13:5173");
  assert.equal(lan.headers["access-control-allow-origin"], undefined);
  const dominio = await preflight(app, "https://app.exemplo.com");
  assert.equal(
    dominio.headers["access-control-allow-origin"],
    "https://app.exemplo.com");
  await app.close();
});

test("/health expõe lanIp fora de produção e esconde em produção", async () => {
  const dev = setup();
  const resDev = await dev.inject({ method: "GET", url: "/health" });
  assert.equal(resDev.statusCode, 200);
  assert.ok("lanIp" in resDev.json(), resDev.body);
  await dev.close();

  const prod = setup({ nodeEnv: "production" });
  const resProd = await prod.inject({ method: "GET", url: "/health" });
  assert.equal(resProd.statusCode, 200);
  assert.ok(!("lanIp" in resProd.json()), resProd.body);
  await prod.close();
});

test("/health devolve PUBLIC_BASE_URL configurada p/ os links", async () => {
  const app = setup({
    nodeEnv: "production",
    publicBaseUrl: "https://app.exemplo.com",
  });
  const res = await app.inject({ method: "GET", url: "/health" });
  assert.equal(res.json().publicBaseUrl, "https://app.exemplo.com");
  await app.close();
});

test("config: PUBLIC_BASE_URL tem prioridade; localhost antigo é ignorado em dev", () => {
  const prod = loadConfig({
    NODE_ENV: "production",
    JWT_SECRET: "x".repeat(40),
    PUBLIC_BASE_URL: "https://app.exemplo.com/",
    APP_BASE_URL: "http://localhost:5173",
  } as NodeJS.ProcessEnv);
  assert.equal(prod.publicBaseUrl, "https://app.exemplo.com");
  assert.equal(prod.appBaseUrl, "https://app.exemplo.com");

  // .env antigo (ZIP anterior) trazia APP_BASE_URL=localhost: em dev
  // isso não pode prender os links gerados em localhost.
  const dev = loadConfig({
    APP_BASE_URL: "http://localhost:5173",
  } as NodeJS.ProcessEnv);
  assert.equal(dev.publicBaseUrl, undefined);

  const devDominio = loadConfig({
    PUBLIC_BASE_URL: "https://teste.exemplo.com",
  } as NodeJS.ProcessEnv);
  assert.equal(devDominio.publicBaseUrl, "https://teste.exemplo.com");
});

test("network: classifica IP privado e origem LAN", () => {
  assert.equal(isPrivateIpv4("192.168.0.10"), true);
  assert.equal(isPrivateIpv4("172.31.255.1"), true);
  assert.equal(isPrivateIpv4("172.32.0.1"), false);
  assert.equal(isPrivateIpv4("8.8.8.8"), false);
  assert.equal(isPrivateIpv4("999.1.1.1"), false);
  assert.equal(isPrivateLanOrigin("http://192.168.0.10:5173"), true);
  assert.equal(isPrivateLanOrigin("https://exemplo.com"), false);
  assert.equal(isPrivateLanOrigin("não é url"), false);
  // Adaptador virtual vai para o fim; IP real da rede vem primeiro.
  const ips = lanIpv4Addresses({
    "vEthernet (WSL)": [{
      address: "172.25.0.1", family: "IPv4", internal: false,
      netmask: "255.255.240.0", mac: "00:00:00:00:00:00", cidr: null,
    }],
    "Wi-Fi": [{
      address: "192.168.18.13", family: "IPv4", internal: false,
      netmask: "255.255.255.0", mac: "00:00:00:00:00:00", cidr: null,
    }],
  } as ReturnType<typeof import("node:os").networkInterfaces>);
  assert.deepEqual(ips, ["192.168.18.13", "172.25.0.1"]);
});
