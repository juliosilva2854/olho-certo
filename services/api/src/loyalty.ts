/**
 * Regras puras de fidelidade e cupons (migration 0018),
 * compartilhadas pelas rotas e pelos dois stores: defaults da
 * configuração, validação completa do cupom (validade, canal,
 * compra mínima, limites, primeira compra, aniversário, telefone
 * restrito), resgate de pontos (saldo/mínimo/combinação) e cálculo
 * do ganho. A gravação atômica (uso do cupom, débito FIFO dos
 * lotes, expiração) é de cada store, na mesma transação do
 * fechamento/aplicação — aqui nada é persistido.
 */
import { randomBytes } from "node:crypto";
import { badRequest, conflict } from "./errors.js";
import type {
  BenefitQuote, Coupon, LoyaltyAccount, LoyaltySettings,
  OrderBenefitsInput,
} from "./store.js";

/** Defaults sem linha gravada (espelham a migration 0018). */
export const loyaltySettingsDefaults = (
  tenantId: string,
): Omit<LoyaltySettings, "updatedAt"> => ({
  tenantId,
  enabled: true,
  pointsPerReal: 1,
  pointValueCents: 5,
  minRedeemPoints: 100,
  pointsExpiryDays: 180,
  allowCombineCouponPoints: true,
  publicTokenHash: null,
});

export type LoyaltyConfig = Omit<LoyaltySettings, "updatedAt">;

/** Código do cupom normalizado (maiúsculas, sem espaços das pontas). */
export function normalizeCouponCode(raw: string): string {
  return raw.trim().toUpperCase();
}

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function randomCode(length: number): string {
  const bytes = randomBytes(length);
  let code = "";
  for (const b of bytes) code += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return code;
}

/**
 * Código de acesso do cliente (telefone + código consultam o saldo
 * e autorizam resgate no canal público). 8 caracteres de alfabeto
 * sem ambíguos; no banco fica só o hash SHA-256.
 */
export function newAccessCode(): string {
  return randomCode(8);
}

/** Código único do cupom de retorno p/ cliente sumido. */
export function newReturnCouponCode(): string {
  return `VOLTA-${randomCode(6)}`;
}

/** Pontos ganhos pelo total pago (após descontos), truncando. */
export function earnPointsFor(
  settings: LoyaltyConfig, totalCents: number,
): number {
  if (!settings.enabled || totalCents <= 0) return 0;
  return Math.floor((totalCents / 100) * settings.pointsPerReal);
}

/** Vencimento de um lote ganho/ajustado em `at` (null = nunca). */
export function pointsExpiryAt(
  settings: LoyaltyConfig, at: Date,
): Date | null {
  if (settings.pointsExpiryDays === null) return null;
  return new Date(
    at.getTime() + settings.pointsExpiryDays * 24 * 3600 * 1000);
}

/** Dia/mês de `now` no fuso da casa (aniversário é data local). */
function localDayMonth(now: Date): { day: number; month: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit",
  }).formatToParts(now);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? "0");
  return { day: get("day"), month: get("month") };
}

/** Aniversário "YYYY-MM-DD" cai na janela do cupom hoje? */
export function birthdayMatches(
  birthday: string, window: "day" | "month", now: Date,
): boolean {
  const [, monthStr, dayStr] = birthday.split("-");
  const month = Number(monthStr);
  const day = Number(dayStr);
  if (!month || !day) return false;
  const today = localDayMonth(now);
  if (month !== today.month) return false;
  return window === "month" || day === today.day;
}

export interface BenefitEvaluationContext {
  settings: LoyaltyConfig;
  benefits: OrderBenefitsInput;
  /** Base da compra mínima/percentual (itens, sem taxa de entrega). */
  baseCents: number;
  /** Cupom achado pelo código (null se código não existe). */
  coupon: Coupon | null;
  /** Usos ativos do cupom (total e deste telefone). */
  couponUsesTotal: number;
  couponUsesByPhone: number;
  /** Conta do telefone, saldo JÁ líquido de lotes vencidos. */
  account: LoyaltyAccount | null;
  /** Compras anteriores do telefone (primeira compra). */
  priorPurchases: number;
}

/**
 * Valida cupom + resgate e devolve a cotação. Lança 400/409 com
 * mensagem pronta p/ cliente/equipe. Desconto nunca passa da base
 * (total nunca fica negativo): cupom fixo maior que a compra é
 * limitado à base; pontos acima do restante são recusados p/ o
 * cliente não queimar ponto à toa.
 */
export function evaluateBenefits(
  ctx: BenefitEvaluationContext,
): BenefitQuote {
  const { settings, benefits, baseCents } = ctx;
  const now = benefits.at;
  const phone = benefits.phone;
  let couponQuote: BenefitQuote["coupon"] = null;
  let couponDiscountCents = 0;

  if (benefits.couponCode) {
    const coupon = ctx.coupon;
    if (!coupon)
      throw badRequest("Cupom não encontrado; confira o código");
    if (!coupon.active)
      throw conflict("Este cupom não está mais ativo");
    if (!coupon.channels.includes(benefits.channel)) {
      const labels = {
        salao: "no salão/PDV", qr: "no cardápio QR",
        delivery: "no delivery",
      } as const;
      throw conflict(
        `Este cupom não vale ${labels[benefits.channel]}`);
    }
    if (coupon.startsAt && now < coupon.startsAt)
      throw conflict("Este cupom ainda não começou a valer");
    if (coupon.endsAt && now > coupon.endsAt)
      throw conflict("Este cupom já venceu");
    if (baseCents < coupon.minOrderCents)
      throw badRequest(
        "Compra abaixo do valor mínimo deste cupom",
        { minOrderCents: coupon.minOrderCents, baseCents });
    if (coupon.restrictedPhone) {
      if (!phone)
        throw badRequest(
          "Informe o telefone para usar este cupom");
      if (phone !== coupon.restrictedPhone)
        throw conflict("Este cupom é de outro cliente");
    }
    if (coupon.firstPurchaseOnly) {
      if (!phone)
        throw badRequest(
          "Informe o telefone: este cupom é só para a primeira compra");
      if (ctx.priorPurchases > 0)
        throw conflict(
          "Este cupom é só para a primeira compra deste telefone");
    }
    if (coupon.birthdayOnly) {
      if (!phone)
        throw badRequest(
          "Informe o telefone: este cupom é de aniversário");
      const birthday = benefits.birthday ?? ctx.account?.birthday;
      if (!birthday)
        throw badRequest(
          "Cadastre seu aniversário para usar o cupom de aniversário");
      if (!birthdayMatches(birthday, coupon.birthdayWindow, now))
        throw conflict(coupon.birthdayWindow === "day"
          ? "Este cupom só vale no dia do seu aniversário"
          : "Este cupom só vale no mês do seu aniversário");
    }
    if (coupon.totalLimit !== null &&
        ctx.couponUsesTotal >= coupon.totalLimit)
      throw conflict("Este cupom já atingiu o limite de usos");
    if (coupon.perCustomerLimit !== null) {
      if (!phone)
        throw badRequest(
          "Informe o telefone para usar este cupom");
      if (ctx.couponUsesByPhone >= coupon.perCustomerLimit)
        throw conflict(
          "Você já usou este cupom o máximo de vezes permitido");
    }
    couponDiscountCents = coupon.discountType === "percent"
      ? Math.round(baseCents * coupon.discountValue / 100)
      : Math.round(coupon.discountValue);
    couponDiscountCents = Math.min(couponDiscountCents, baseCents);
    couponQuote = {
      id: coupon.id, code: coupon.code,
      description: coupon.description,
      discountCents: couponDiscountCents,
    };
  }

  let loyaltyDiscountCents = 0;
  const redeemPoints = benefits.redeemPoints;
  if (redeemPoints > 0) {
    if (!settings.enabled)
      throw conflict(
        "O programa de pontos está desligado neste estabelecimento");
    if (!phone)
      throw badRequest(
        "Informe o telefone para resgatar pontos");
    if (couponQuote && !settings.allowCombineCouponPoints)
      throw conflict(
        "Nesta casa cupom e pontos não podem ser usados juntos; " +
        "escolha um dos dois");
    if (redeemPoints < settings.minRedeemPoints)
      throw badRequest(
        `Resgate mínimo de ${settings.minRedeemPoints} pontos`,
        { minRedeemPoints: settings.minRedeemPoints });
    const balance = ctx.account?.pointsBalance ?? 0;
    if (redeemPoints > balance)
      throw conflict(
        "Saldo de pontos insuficiente para este resgate",
        { pointsBalance: balance, redeemPoints });
    loyaltyDiscountCents = redeemPoints * settings.pointValueCents;
    if (couponDiscountCents + loyaltyDiscountCents > baseCents)
      throw badRequest(
        "O desconto passa do valor da compra; resgate menos pontos",
        { baseCents, couponDiscountCents, loyaltyDiscountCents });
  }

  return {
    coupon: couponQuote,
    redeemPoints,
    loyaltyDiscountCents,
    totalDiscountCents: couponDiscountCents + loyaltyDiscountCents,
    account: ctx.account ? {
      id: ctx.account.id, phone: ctx.account.phone,
      name: ctx.account.name,
      pointsBalance: ctx.account.pointsBalance,
      birthday: ctx.account.birthday,
    } : null,
  };
}
