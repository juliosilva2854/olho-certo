/**
 * Cobrança da assinatura do Olho Certo (painel do vendedor).
 *
 * Adaptador SIMULADO (sandbox): nenhum gateway real é chamado,
 * nenhum Pix/boleto/cartão de verdade é gerado — as instruções de
 * pagamento são fictícias e marcadas como simuladas. A interface
 * `BillingProvider` é o contrato p/ plugar Asaas/Stripe/Pagar.me
 * depois (ver docs/plataforma-vendedor.md): o provedor real cria a
 * cobrança, devolve externalId + instruções, e confirma pelo webhook
 * HMAC idempotente (POST /webhooks/billing/:provider).
 *
 * Régua (evaluateBilling, relógio injetável igual ao motor de
 * alertas da fase 5; varredura periódica no server + botão no painel):
 *   trial vencido          -> inadimplente (sem fatura: não há plano
 *                             pago contratado; admin troca o plano e
 *                             gera a cobrança, ou estende o trial)
 *   ativa, nextBillingAt   -> gera fatura do ciclo (vencimento =
 *     chegou                  nextBillingAt) e avança o ciclo
 *   fatura aberta vencida  -> fatura vencida + assinatura inadimplente
 *   inadimplente há mais   -> assinatura suspensa + tenant suspenso
 *     que graceDays           (tenants.status, trava de acesso atual)
 *   fatura paga            -> assinatura ativa + tenant reativado
 *                             (payInvoice; vale p/ webhook e manual)
 *   cancelada e período    -> tenant suspenso
 *     acabou
 * Cada transição grava platform_audit_log (ator null = régua/webhook)
 * e aparece no painel — não há envio de e-mail (não existe provedor
 * de e-mail real; nada é inventado aqui).
 */
import { randomBytes } from "node:crypto";
import { ApiError, conflict } from "./errors.js";
import {
  PLAN_FEATURE_LABELS, TRIAL_DAYS,
  type BillingMethod, type Plan, type PlanFeature,
  type Store, type Subscription, type SubscriptionInvoice,
  type SubscriptionWithPlan, type Tenant,
} from "./store.js";

/** Segredo sandbox do webhook de cobrança simulada (documentado). */
export const SANDBOX_BILLING_WEBHOOK_SECRET =
  "olho-certo-billing-sandbox-secret";
export const SIMULATED_BILLING_PROVIDER = "simulated";

export interface BillingCharge {
  provider: string;
  externalId: string;
  /** Instruções fictícias, marcadas como simuladas. */
  paymentInstructions: string;
  simulated: true;
}

export interface BillingProvider {
  readonly name: string;
  readonly simulated: boolean;
  createCharge(input: {
    amountCents: number;
    method: BillingMethod;
    description: string;
    dueAt: Date;
  }): Promise<BillingCharge>;
}

/**
 * Provedor sandbox: gera externalId e instruções fictícias por método
 * (Pix copia-e-cola, linha digitável de boleto, link de cartão),
 * sempre com o selo SIMULADO. Pagamento só acontece via webhook
 * assinado ou "marcar como paga" no painel.
 */
export class SimulatedBillingProvider implements BillingProvider {
  readonly name = SIMULATED_BILLING_PROVIDER;
  readonly simulated = true;

  async createCharge(input: {
    amountCents: number;
    method: BillingMethod;
    description: string;
    dueAt: Date;
  }): Promise<BillingCharge> {
    const externalId = `sim_${randomBytes(9).toString("hex")}`;
    const valor = (input.amountCents / 100).toFixed(2).replace(".", ",");
    const vencimento = input.dueAt.toISOString().slice(0, 10);
    const instructions: Record<BillingMethod, string> = {
      pix:
        `PIX SIMULADO (sandbox, sem valor real) — copia e cola fictício: ` +
        `00020126SIMULADO-${externalId}52040000530398654` +
        `${input.amountCents}5802BR5913OLHO CERTO6009SAO PAULO` +
        `62070503***6304SIMU · R$ ${valor} · vence ${vencimento}`,
      boleto:
        `BOLETO SIMULADO (sandbox, sem valor real) — linha digitável ` +
        `fictícia: 23793.38128 60007.827136 95000.063305 9 ` +
        `${externalId.replace(/\D/g, "").padEnd(14, "0").slice(0, 14)}` +
        ` · R$ ${valor} · vence ${vencimento}`,
      cartao:
        `CARTÃO SIMULADO (sandbox, sem valor real) — link fictício de ` +
        `pagamento: https://sandbox.olhocerto.invalid/cobranca/` +
        `${externalId} · R$ ${valor} · vence ${vencimento}`,
    };
    return {
      provider: this.name,
      externalId,
      paymentInstructions: instructions[input.method],
      simulated: true,
    };
  }
}

const DAY_MS = 24 * 3600 * 1000;
export const addDays = (date: Date, days: number) =>
  new Date(date.getTime() + days * DAY_MS);
/** +1 mês de calendário (31/jan -> 28/fev, sem estourar o mês). */
export function addOneMonth(date: Date): Date {
  const next = new Date(date);
  const day = next.getUTCDate();
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const lastDay = new Date(Date.UTC(
    next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day, lastDay));
  return next;
}

/** Espelho denormalizado tenants.plan/trial_ends_at a partir da assinatura. */
export async function syncTenantMirror(
  store: Store, tenantId: string, plan: Plan,
  subscription: Subscription,
): Promise<void> {
  await store.updateTenantAdmin(tenantId, {
    plan: plan.slug,
    trialEndsAt: subscription.trialEndsAt,
  });
}

export interface BillingEvaluation {
  invoicesCreated: number;
  invoicesOverdue: number;
  trialsExpired: number;
  subscriptionsSuspended: number;
  tenantsSuspended: number;
}

/**
 * Varredura da régua com relógio injetável. Idempotente: rodar de
 * novo no mesmo instante não duplica fatura nem transição.
 */
export async function evaluateBilling(
  store: Store, now: Date,
  provider: BillingProvider = new SimulatedBillingProvider(),
): Promise<BillingEvaluation> {
  const result: BillingEvaluation = {
    invoicesCreated: 0, invoicesOverdue: 0, trialsExpired: 0,
    subscriptionsSuspended: 0, tenantsSuspended: 0,
  };
  const all = await store.listAllSubscriptions();
  // Só a assinatura corrente de cada tenant entra na régua
  // (cancelada antiga é histórico; a corrente cancelada suspende
  // o tenant quando o período pago acaba).
  const currentByTenant = new Map<string, typeof all[number]>();
  for (const entry of all) {
    const existing = currentByTenant.get(entry.tenant.id);
    if (!existing ||
        entry.subscription.createdAt > existing.subscription.createdAt)
      currentByTenant.set(entry.tenant.id, entry);
  }
  const invoices = await store.listInvoices();

  for (const { subscription, plan, tenant } of currentByTenant.values()) {
    let sub = subscription;
    const audit = (action: string, details: Record<string, unknown>) =>
      store.addPlatformAudit(null, action, tenant.id, details);

    if (sub.status === "cancelada") {
      const periodEnd = sub.currentPeriodEnd ?? sub.nextBillingAt;
      if (tenant.status === "active" &&
          (!periodEnd || periodEnd.getTime() <= now.getTime())) {
        await store.updateTenantAdmin(tenant.id, { status: "suspended" });
        result.tenantsSuspended += 1;
        await audit("billing.tenant_suspended_cancelled", {
          subscriptionId: sub.id,
        });
      }
      continue;
    }

    // 1) Trial vencido sem plano pago -> inadimplente (graça corre
    //    a partir do fim do trial).
    if (sub.status === "trial" && sub.trialEndsAt &&
        sub.trialEndsAt.getTime() <= now.getTime()) {
      sub = (await store.updateSubscription(sub.id, {
        status: "inadimplente",
      })) ?? sub;
      result.trialsExpired += 1;
      await audit("billing.trial_expired", {
        subscriptionId: sub.id, plan: plan.slug,
        trialEndsAt: sub.trialEndsAt?.toISOString() ?? null,
        graceDays: sub.graceDays,
        graceUntil: addDays(sub.trialEndsAt!, sub.graceDays).toISOString(),
      });
    }

    // 2) Ciclo mensal: chegou a próxima cobrança de plano pago ativo
    //    -> gera a fatura do ciclo (uma por varredura; se ficou muito
    //    tempo sem rodar, não empilha faturas retroativas).
    if (sub.status === "ativa" && plan.priceCents > 0 &&
        sub.nextBillingAt && sub.nextBillingAt.getTime() <= now.getTime()) {
      const open = invoices.some((i) =>
        i.subscriptionId === sub.id &&
        (i.status === "aberta" || i.status === "vencida"));
      if (!open) {
        const method = sub.paymentMethod ?? "pix";
        // Fatura do ciclo vence 3 dias depois da virada (prazo p/
        // pagar); a graça corre desse vencimento.
        const dueAt = addDays(sub.nextBillingAt, 3);
        const charge = await provider.createCharge({
          amountCents: plan.priceCents, method,
          description: `Assinatura Olho Certo — plano ${plan.name} (mensal)`,
          dueAt,
        });
        const invoice = await store.createInvoice({
          tenantId: tenant.id, subscriptionId: sub.id,
          amountCents: plan.priceCents, method,
          provider: charge.provider, externalId: charge.externalId,
          description:
            `Assinatura Olho Certo — plano ${plan.name} (mensal)`,
          paymentInstructions: charge.paymentInstructions,
          dueAt,
        });
        invoices.push(invoice);
        result.invoicesCreated += 1;
        await audit("billing.invoice_created", {
          invoiceId: invoice.id, subscriptionId: sub.id,
          amountCents: invoice.amountCents, method,
          dueAt: invoice.dueAt.toISOString(), simulated: true,
        });
      }
      const advanced = addOneMonth(sub.nextBillingAt);
      sub = (await store.updateSubscription(sub.id, {
        nextBillingAt: advanced.getTime() <= now.getTime()
          ? addOneMonth(now) : advanced,
        currentPeriodStart: sub.nextBillingAt,
        currentPeriodEnd: advanced,
      })) ?? sub;
    }

    // 3) Fatura aberta vencida -> vencida + inadimplente.
    const subInvoices = invoices.filter(
      (i) => i.subscriptionId === sub.id);
    for (const invoice of subInvoices) {
      if (invoice.status === "aberta" &&
          invoice.dueAt.getTime() < now.getTime()) {
        const updated = await store.updateInvoice(invoice.id, {
          status: "vencida",
        });
        if (updated) Object.assign(invoice, updated);
        result.invoicesOverdue += 1;
        await audit("billing.invoice_overdue", {
          invoiceId: invoice.id, subscriptionId: sub.id,
          amountCents: invoice.amountCents,
          dueAt: invoice.dueAt.toISOString(),
          graceDays: sub.graceDays,
          graceUntil: addDays(invoice.dueAt, sub.graceDays).toISOString(),
        });
        if (sub.status === "ativa" || sub.status === "trial") {
          sub = (await store.updateSubscription(sub.id, {
            status: "inadimplente",
          })) ?? sub;
          await audit("billing.subscription_overdue", {
            subscriptionId: sub.id, invoiceId: invoice.id,
          });
        }
      }
    }

    // 4) Inadimplente além da graça -> suspensa + tenant suspenso.
    //    A graça corre do vencimento mais antigo em aberto; trial
    //    vencido sem fatura corre do fim do trial.
    if (sub.status === "inadimplente") {
      const overdue = subInvoices
        .filter((i) => i.status === "vencida")
        .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
      const graceStart = overdue[0]?.dueAt ??
        (plan.slug === "trial" ? sub.trialEndsAt : null);
      if (graceStart &&
          addDays(graceStart, sub.graceDays).getTime() <= now.getTime()) {
        sub = (await store.updateSubscription(sub.id, {
          status: "suspensa",
        })) ?? sub;
        result.subscriptionsSuspended += 1;
        if (tenant.status === "active") {
          await store.updateTenantAdmin(tenant.id, {
            status: "suspended",
          });
          result.tenantsSuspended += 1;
        }
        await audit("billing.subscription_suspended", {
          subscriptionId: sub.id, plan: plan.slug,
          graceDays: sub.graceDays,
          overdueSince: graceStart.toISOString(),
          invoiceId: overdue[0]?.id ?? null,
        });
      }
    }
  }
  return result;
}

/**
 * Baixa de fatura (webhook do gateway ou "marcar como paga" manual):
 * paga -> assinatura ativa e tenant reativado automaticamente.
 * Já paga = duplicate (idempotente); cancelada = 409.
 */
export async function payInvoice(
  store: Store, invoice: SubscriptionInvoice,
  input: {
    method?: BillingMethod;
    paidAt: Date;
    actorId: string | null;
    source: "webhook" | "manual";
  },
): Promise<{ invoice: SubscriptionInvoice; duplicate: boolean }> {
  if (invoice.status === "paga") return { invoice, duplicate: true };
  if (invoice.status === "cancelada")
    throw conflict("Fatura cancelada não pode ser paga");
  const paid = await store.updateInvoice(invoice.id, {
    status: "paga", paidAt: input.paidAt,
    ...(input.method ? { method: input.method } : {}),
  });
  if (!paid) throw conflict("Fatura não encontrada");
  const current = await store.getCurrentSubscription(invoice.tenantId);
  let reactivated = false;
  if (current && current.subscription.id === invoice.subscriptionId &&
      current.subscription.status !== "cancelada") {
    const sub = current.subscription;
    const nextBillingAt =
      !sub.nextBillingAt || sub.nextBillingAt.getTime() <= input.paidAt.getTime()
        ? addOneMonth(input.paidAt) : sub.nextBillingAt;
    await store.updateSubscription(sub.id, {
      status: "ativa",
      paymentMethod: paid.method,
      nextBillingAt,
      currentPeriodStart: input.paidAt,
      currentPeriodEnd: nextBillingAt,
    });
    const tenant = await store.getTenant(invoice.tenantId);
    if (tenant?.status === "suspended") {
      await store.updateTenantAdmin(tenant.id, { status: "active" });
      reactivated = true;
    }
  }
  await store.addPlatformAudit(
    input.actorId, "billing.invoice_paid", invoice.tenantId, {
      invoiceId: paid.id, amountCents: paid.amountCents,
      method: paid.method, source: input.source, reactivated,
      simulated: paid.provider === SIMULATED_BILLING_PROVIDER,
    });
  return { invoice: paid, duplicate: false };
}

/**
 * Troca/contrata plano (ação do admin): atualiza assinatura corrente
 * (ou cria, se a anterior foi cancelada) e o espelho no tenant.
 * Plano pago -> ativa; trial -> trial com fim em trialDays (padrão
 * TRIAL_DAYS) ou na data informada. Não gera fatura nem reativa
 * tenant suspenso sozinho: cobrança e reativação são ações próprias
 * (pagar reativa; estender trial reativa).
 */
export async function assignPlan(
  store: Store, tenant: Tenant, plan: Plan,
  input: {
    now: Date;
    paymentMethod?: BillingMethod | null;
    trialEndsAt?: Date | null;
    trialDays?: number;
  },
): Promise<SubscriptionWithPlan> {
  const isTrial = plan.slug === "trial";
  const trialEndsAt = isTrial
    ? input.trialEndsAt ?? addDays(input.now, input.trialDays ?? TRIAL_DAYS)
    : input.trialEndsAt ?? null;
  const fields = {
    planId: plan.id,
    status: (isTrial ? "trial" : "ativa") as Subscription["status"],
    paymentMethod: input.paymentMethod ?? null,
    trialEndsAt,
    nextBillingAt: isTrial ? null : addOneMonth(input.now),
    currentPeriodStart: input.now,
    currentPeriodEnd: isTrial ? trialEndsAt : addOneMonth(input.now),
    graceDays: plan.graceDays,
    cancelledAt: null,
  };
  const current = await store.getCurrentSubscription(tenant.id);
  let subscription: Subscription;
  if (current && current.subscription.status !== "cancelada") {
    subscription = (await store.updateSubscription(
      current.subscription.id, fields)) ?? current.subscription;
  } else {
    subscription = await store.createSubscription({
      tenantId: tenant.id, ...fields, startedAt: input.now,
    });
  }
  await syncTenantMirror(store, tenant.id, plan, subscription);
  return { subscription, plan };
}

// ---- Limites e recursos do plano ----

const upgradeHint =
  "Faça upgrade de plano ou fale com o suporte da plataforma para liberar.";

export function planLimitError(
  plan: Plan, resourceLabel: string, limit: number, current: number,
): ApiError {
  return new ApiError(409, "PLAN_LIMIT",
    `Limite do plano ${plan.name} atingido: ${resourceLabel} ` +
    `(${current} de ${limit}). ${upgradeHint}`,
    { plan: plan.slug, limit, current, upgrade: true });
}

export function planFeatureError(plan: Plan, feature: PlanFeature): ApiError {
  return new ApiError(403, "PLAN_FEATURE",
    `${PLAN_FEATURE_LABELS[feature]} não está incluído no plano ` +
    `${plan.name}. ${upgradeHint}`,
    { plan: plan.slug, feature, upgrade: true });
}

/** Recurso desligado no plano -> 403 claro (bypass é do chamador). */
export function assertPlanFeature(plan: Plan, feature: PlanFeature): void {
  if (!plan.features[feature]) throw planFeatureError(plan, feature);
}

/** Criar além do limite -> 409 amigável de upgrade. */
export function assertPlanLimit(
  plan: Plan, resourceLabel: string,
  limit: number | null, current: number,
): void {
  if (limit !== null && current >= limit)
    throw planLimitError(plan, resourceLabel, limit, current);
}

// ---- Métricas da plataforma (painel do vendedor) ----

export interface PlatformMetrics {
  mrrCents: number;
  revenueMonthCents: number;
  revenueMonthInvoices: number;
  openInvoicesCents: number;
  overdueInvoicesCents: number;
  subscriptionsByStatus: Record<string, number>;
  trialsEnding7d: Array<{
    tenantId: string; tenantName: string; trialEndsAt: string;
  }>;
  overdue: Array<{
    tenantId: string; tenantName: string; planSlug: string;
    status: string; overdueCents: number; oldestDueAt: string | null;
  }>;
  churn30d: { cancelled: number; ratePct: number | null };
  /** Novos estabelecimentos por mês (12 meses) + acumulado. */
  growth: Array<{ month: string; newTenants: number; totalTenants: number }>;
  tenantsTotal: number;
  tenantsSuspended: number;
}

const monthKeyInTz = (date: Date, tz: string) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit",
  }).formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value ?? "0000";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  return `${year}-${month}`;
};

export async function computePlatformMetrics(
  store: Store, now: Date,
): Promise<PlatformMetrics> {
  const tz = "America/Sao_Paulo";
  const [tenants, subscriptions, invoices] = await Promise.all([
    store.listAllTenants(), store.listAllSubscriptions(),
    store.listInvoices(),
  ]);
  const tenantName = new Map(tenants.map((t) => [t.id, t.name]));
  // Corrente por tenant (a mais recente) p/ MRR/status; canceladas
  // antigas contam só no churn.
  const currentByTenant = new Map<string, typeof subscriptions[number]>();
  for (const entry of subscriptions) {
    const existing = currentByTenant.get(entry.tenant.id);
    if (!existing ||
        entry.subscription.createdAt > existing.subscription.createdAt)
      currentByTenant.set(entry.tenant.id, entry);
  }
  const current = [...currentByTenant.values()];

  const subscriptionsByStatus: Record<string, number> = {
    trial: 0, ativa: 0, inadimplente: 0, cancelada: 0, suspensa: 0,
  };
  let mrrCents = 0;
  for (const { subscription, plan } of current) {
    subscriptionsByStatus[subscription.status] =
      (subscriptionsByStatus[subscription.status] ?? 0) + 1;
    // MRR: receita recorrente contratada (ativa + inadimplente em
    // graça; suspensa/cancelada/trial fora).
    if (subscription.status === "ativa" ||
        subscription.status === "inadimplente")
      mrrCents += plan.priceCents;
  }

  const currentMonth = monthKeyInTz(now, tz);
  const paidThisMonth = invoices.filter((i) =>
    i.status === "paga" && i.paidAt &&
    monthKeyInTz(i.paidAt, tz) === currentMonth);
  const sum = (list: SubscriptionInvoice[]) =>
    list.reduce((total, i) => total + i.amountCents, 0);

  const trialsEnding7d = current
    .filter(({ subscription }) =>
      subscription.status === "trial" && subscription.trialEndsAt &&
      subscription.trialEndsAt.getTime() >= now.getTime() &&
      subscription.trialEndsAt.getTime() <= addDays(now, 7).getTime())
    .sort((a, b) =>
      a.subscription.trialEndsAt!.getTime() -
      b.subscription.trialEndsAt!.getTime())
    .map(({ subscription, tenant }) => ({
      tenantId: tenant.id,
      tenantName: tenantName.get(tenant.id) ?? tenant.name,
      trialEndsAt: subscription.trialEndsAt!.toISOString(),
    }));

  const overdue = current
    .filter(({ subscription }) =>
      subscription.status === "inadimplente" ||
      subscription.status === "suspensa")
    .map(({ subscription, plan, tenant }) => {
      const open = invoices.filter((i) =>
        i.subscriptionId === subscription.id &&
        (i.status === "vencida" || i.status === "aberta"));
      const oldest = open
        .map((i) => i.dueAt).sort((a, b) => a.getTime() - b.getTime())[0];
      return {
        tenantId: tenant.id,
        tenantName: tenantName.get(tenant.id) ?? tenant.name,
        planSlug: plan.slug,
        status: subscription.status,
        overdueCents: sum(open.filter((i) => i.status === "vencida")),
        oldestDueAt: oldest?.toISOString() ?? null,
      };
    })
    .sort((a, b) => b.overdueCents - a.overdueCents);

  const cancelled30d = subscriptions.filter(({ subscription }) =>
    subscription.cancelledAt &&
    subscription.cancelledAt.getTime() >= addDays(now, -30).getTime() &&
    subscription.cancelledAt.getTime() <= now.getTime()).length;
  const payingBase = current.filter(({ subscription }) =>
    subscription.status === "ativa" ||
    subscription.status === "inadimplente").length;
  const churnDenominator = payingBase + cancelled30d;

  const growth: PlatformMetrics["growth"] = [];
  const createdByMonth = new Map<string, number>();
  for (const tenant of tenants) {
    const key = monthKeyInTz(tenant.createdAt, tz);
    createdByMonth.set(key, (createdByMonth.get(key) ?? 0) + 1);
  }
  for (let offset = 11; offset >= 0; offset--) {
    const ref = new Date(Date.UTC(
      now.getUTCFullYear(), now.getUTCMonth() - offset, 15));
    const key = monthKeyInTz(ref, tz);
    const cumulative = tenants.filter(
      (t) => monthKeyInTz(t.createdAt, tz) <= key).length;
    growth.push({
      month: key,
      newTenants: createdByMonth.get(key) ?? 0,
      totalTenants: cumulative,
    });
  }

  return {
    mrrCents,
    revenueMonthCents: sum(paidThisMonth),
    revenueMonthInvoices: paidThisMonth.length,
    openInvoicesCents: sum(invoices.filter((i) => i.status === "aberta")),
    overdueInvoicesCents: sum(invoices.filter((i) => i.status === "vencida")),
    subscriptionsByStatus,
    trialsEnding7d,
    overdue,
    churn30d: {
      cancelled: cancelled30d,
      ratePct: churnDenominator === 0 ? null
        : Math.round((cancelled30d / churnDenominator) * 1000) / 10,
    },
    growth,
    tenantsTotal: tenants.length,
    tenantsSuspended: tenants.filter((t) => t.status === "suspended").length,
  };
}
