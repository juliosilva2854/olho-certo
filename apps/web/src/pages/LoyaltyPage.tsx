// Fidelidade e cupons (0018): configuração do programa de pontos,
// link público de saldo (telefone + código de acesso), cupons com
// regras completas, clientes com saldo/histórico, ajuste manual com
// motivo e clientes sumidos com cupom de retorno único + mensagem
// pronta p/ copiar. Gestão: dono/gerente. Caixa/garçom aplicam na
// comanda (PDV); cozinha sem acesso. O servidor valida tudo.

import {
  useCallback, useEffect, useMemo, useState, type FormEvent,
} from "react";
import { errorMessage } from "../api";
import { useAuth } from "../auth";
import {
  ConfirmDialog, EmptyState, ErrorState, Modal, SkeletonList,
  Switch, useToast,
} from "../components";
import { Icon } from "../icons";
import {
  BUSINESS_TIME_ZONE, centsToInput, copyText, formatDate,
  formatDateTime, formatPercent, formatPhone, formatPrice,
  isoToZonedLocalInput, parsePercent, parsePriceToCents,
  zonedLocalInputToIso,
} from "../lib";
import { publicUrl } from "../public-url";
import {
  adjustLoyaltyPoints, createCoupon, createLoyaltyAccount,
  createReturnCoupon, deleteCoupon, getLoyaltyAccount,
  getLoyaltyConfig, listCoupons, listLapsedLoyaltyAccounts,
  listLoyaltyAccounts, resetLoyaltyAccessCode,
  rotateLoyaltyPublicToken, updateCoupon, updateLoyaltyAccount,
  updateLoyaltyConfig,
} from "../resources";
import {
  BENEFIT_CHANNEL_LABELS, LOYALTY_MOVEMENT_LABELS,
  canApplyBenefits, canManageLoyalty,
  type BenefitChannel, type Coupon, type CouponInput,
  type LoyaltyAccount, type LoyaltyConfig, type LoyaltyMovement,
} from "../types";

const CHANNELS = Object.keys(
  BENEFIT_CHANNEL_LABELS) as BenefitChannel[];

function couponDiscountLabel(coupon: Coupon): string {
  return coupon.discountType === "percent"
    ? `${formatPercent(coupon.discountValue)} de desconto`
    : `${formatPrice(coupon.discountValue)} de desconto`;
}
function couponRulesLabel(coupon: Coupon): string {
  const parts: string[] = [];
  if (coupon.minOrderCents > 0)
    parts.push(`mín. ${formatPrice(coupon.minOrderCents)}`);
  if (coupon.startsAt)
    parts.push(`desde ${formatDateTime(coupon.startsAt)}`);
  if (coupon.endsAt)
    parts.push(`até ${formatDateTime(coupon.endsAt)}`);
  if (coupon.totalLimit !== null)
    parts.push(`limite total ${coupon.totalLimit}`);
  if (coupon.perCustomerLimit !== null)
    parts.push(`${coupon.perCustomerLimit} por cliente`);
  if (coupon.firstPurchaseOnly) parts.push("1ª compra");
  if (coupon.birthdayOnly)
    parts.push(coupon.birthdayWindow === "day"
      ? "aniversário (dia)" : "aniversário (mês)");
  if (coupon.restrictedPhone)
    parts.push(`só ${formatPhone(coupon.restrictedPhone)}`);
  parts.push(coupon.channels
    .map((c) => BENEFIT_CHANNEL_LABELS[c]).join(", "));
  return parts.join(" · ");
}

export function LoyaltyPage() {
  const { activeTenant } = useAuth();
  const toast = useToast();
  const tenantId = activeTenant?.id;
  const manager = canManageLoyalty(activeTenant?.role);

  const [config, setConfig] = useState<LoyaltyConfig | null>(null);
  const [coupons, setCoupons] = useState<Coupon[] | null>(null);
  const [accounts, setAccounts] = useState<LoyaltyAccount[] | null>(
    null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [couponForm, setCouponForm] =
    useState<Coupon | "new" | null>(null);
  const [accountFormOpen, setAccountFormOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [lapsedDays, setLapsedDays] = useState("30");
  const [lapsed, setLapsed] = useState<LoyaltyAccount[] | null>(
    null);
  const [confirming, setConfirming] = useState<{
    title: string; message: string; confirmLabel: string;
    run: () => Promise<void>;
  } | null>(null);

  const load = useCallback(async () => {
    if (!tenantId) return;
    try {
      const loadedConfig = await getLoyaltyConfig(tenantId);
      setConfig(loadedConfig);
      if (manager) {
        const [loadedCoupons, loadedAccounts] = await Promise.all([
          listCoupons(tenantId), listLoyaltyAccounts(tenantId),
        ]);
        setCoupons(loadedCoupons);
        setAccounts(loadedAccounts);
      }
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [tenantId, manager]);

  useEffect(() => { void load(); }, [load]);

  const visibleAccounts = useMemo(() => {
    const term = search.trim().toLowerCase();
    const digits = term.replace(/\D/g, "");
    return (accounts ?? []).filter((a) =>
      !term ||
      (a.name ?? "").toLowerCase().includes(term) ||
      (digits && a.phone.includes(digits)));
  }, [accounts, search]);

  if (!activeTenant || !tenantId) return null;

  if (!canApplyBenefits(activeTenant.role)) {
    return (
      <div className="page">
        <header className="page-header">
          <div>
            <h1>Fidelidade e Cupons</h1>
            <p className="page-subtitle">
              Pontos e cupons são do salão e do caixa.
            </p>
          </div>
        </header>
        <EmptyState
          icon="sparkle"
          title="Tela restrita ao salão"
          message="Seu papel é cozinha: sua tela principal é o KDS. Fidelidade e cupons ficam com garçom, caixa, gerente e dono."
        />
      </div>
    );
  }

  async function run(
    id: string, action: () => Promise<void>, success: string,
  ) {
    setBusy(id);
    try {
      await action();
      toast("success", success);
      await load();
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  const totalPoints = (accounts ?? [])
    .reduce((sum, a) => sum + a.pointsBalance, 0);
  const activeCoupons = (coupons ?? []).filter((c) => c.active);

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>Fidelidade e Cupons</h1>
          <p className="page-subtitle">
            Pontos e cupons de {activeTenant.name}
          </p>
        </div>
        {manager && (
          <div className="page-actions">
            <button
              type="button" className="button button-secondary"
              onClick={() => setLinkOpen(true)}
            >
              <Icon name="qr" size={17} /> Link de saldo
            </button>
            <button
              type="button" className="button button-secondary"
              onClick={() => setAccountFormOpen(true)}
            >
              <Icon name="plus" size={17} /> Novo cliente
            </button>
            <button
              type="button" className="button button-primary"
              onClick={() => setCouponForm("new")}
            >
              <Icon name="plus" size={17} /> Novo cupom
            </button>
          </div>
        )}
      </header>

      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !config ? (
        <SkeletonList rows={5} label="Carregando fidelidade…" />
      ) : (
        <>
          <div className="summary-grid">
            <div className="summary-card">
              <span className="summary-label">Programa de pontos</span>
              <strong>{config.enabled ? "Ligado" : "Desligado"}</strong>
              <small>
                {config.pointsPerReal} ponto(s) por R$ 1 · ponto vale{" "}
                {formatPrice(config.pointValueCents)}
              </small>
            </div>
            <div className="summary-card">
              <span className="summary-label">Clientes</span>
              <strong>{manager ? (accounts?.length ?? 0) : "—"}</strong>
              <small>
                {manager
                  ? `${totalPoints} pontos em circulação`
                  : "gestão com dono/gerente"}
              </small>
            </div>
            <div className="summary-card">
              <span className="summary-label">Cupons ativos</span>
              <strong>
                {manager ? activeCoupons.length : "—"}
              </strong>
              <small>
                {manager
                  ? `${coupons?.length ?? 0} cadastrados`
                  : "aplicação na comanda do PDV"}
              </small>
            </div>
            <div className="summary-card">
              <span className="summary-label">Link de saldo</span>
              <strong>
                {config.hasPublicToken ? "Gerado" : "Não gerado"}
              </strong>
              <small>cliente consulta com telefone + código</small>
            </div>
          </div>

          {!manager && (
            <div className="alert alert-info" role="status">
              Você aplica cupom e resgata pontos na comanda do PDV
              (fechamento) — o servidor valida saldo, limites e
              validade. Configurar o programa, cupons e clientes é
              tarefa de dono/gerente.
            </div>
          )}

          {manager && (
            <>
              <ConfigCard
                config={config}
                busy={busy === "config"}
                onSave={(patch) => run("config", async () => {
                  setConfig(await updateLoyaltyConfig(
                    tenantId, patch));
                }, "Programa de fidelidade atualizado.")}
              />

              <section className="card" aria-label="Cupons">
                <div className="card-head-row">
                  <h2>Cupons</h2>
                  <button
                    type="button"
                    className="button button-secondary button-small"
                    onClick={() => setCouponForm("new")}
                  >
                    <Icon name="plus" size={15} /> Novo cupom
                  </button>
                </div>
                {!coupons || coupons.length === 0 ? (
                  <EmptyState
                    icon="sparkle" title="Nenhum cupom ainda"
                    message="Crie cupons de percentual ou valor fixo, com validade, limites, canal e regras de primeira compra ou aniversário."
                  />
                ) : (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Código</th><th>Desconto</th>
                          <th>Regras</th><th>Usos</th>
                          <th>Estado</th><th aria-label="Ações" />
                        </tr>
                      </thead>
                      <tbody>
                        {coupons.map((coupon) => (
                          <tr key={coupon.id}>
                            <td>
                              <strong>{coupon.code}</strong>
                              {coupon.description && (
                                <><br /><small className="muted">
                                  {coupon.description}
                                </small></>
                              )}
                            </td>
                            <td>{couponDiscountLabel(coupon)}</td>
                            <td><small>{couponRulesLabel(coupon)}</small></td>
                            <td className="num">
                              {coupon.redemptionCount}
                              {coupon.totalLimit !== null
                                ? ` / ${coupon.totalLimit}` : ""}
                            </td>
                            <td>
                              <span className={`badge ${
                                coupon.active
                                  ? "badge-on" : "badge-off"}`}>
                                {coupon.active ? "Ativo" : "Inativo"}
                              </span>
                            </td>
                            <td>
                              <div className="item-actions">
                                <button
                                  type="button"
                                  className="button button-small button-ghost"
                                  onClick={() => setCouponForm(coupon)}
                                >
                                  Editar
                                </button>
                                <button
                                  type="button"
                                  className="button button-small button-ghost"
                                  disabled={busy !== null}
                                  onClick={() => void run(
                                    `coupon-toggle-${coupon.id}`,
                                    async () => {
                                      await updateCoupon(
                                        tenantId, coupon.id,
                                        { active: !coupon.active });
                                    },
                                    coupon.active
                                      ? "Cupom desativado."
                                      : "Cupom ativado.")}
                                >
                                  {coupon.active
                                    ? "Desativar" : "Ativar"}
                                </button>
                                <button
                                  type="button"
                                  className="button button-small button-ghost button-text-danger"
                                  disabled={busy !== null}
                                  onClick={() => setConfirming({
                                    title: "Excluir cupom",
                                    message:
                                      `Excluir o cupom ${coupon.code}? ` +
                                      "Cupom já usado não pode ser " +
                                      "excluído (desative).",
                                    confirmLabel: "Excluir cupom",
                                    run: () => run(
                                      `coupon-delete-${coupon.id}`,
                                      async () => {
                                        await deleteCoupon(
                                          tenantId, coupon.id);
                                      }, "Cupom excluído."),
                                  })}
                                >
                                  Excluir
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="card" aria-label="Clientes">
                <div className="card-head-row">
                  <h2>Clientes e saldos</h2>
                  <label className="field">
                    <span className="sr-only">Buscar cliente</span>
                    <input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Buscar por nome ou telefone…"
                      inputMode="search"
                    />
                  </label>
                </div>
                {visibleAccounts.length === 0 ? (
                  <EmptyState
                    icon="users" title="Nenhum cliente encontrado"
                    message="Clientes entram sozinhos ao fechar comanda identificada por telefone (PDV, QR ou delivery), ou cadastre manualmente."
                  />
                ) : (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Cliente</th><th>Saldo</th>
                          <th>Total gasto</th><th>Compras</th>
                          <th>Última compra</th>
                          <th aria-label="Ações" />
                        </tr>
                      </thead>
                      <tbody>
                        {visibleAccounts.map((account) => (
                          <tr key={account.id}>
                            <td>
                              <strong>
                                {account.name ?? "Sem nome"}
                              </strong>
                              <br />
                              <small className="muted">
                                {formatPhone(account.phone)}
                                {account.birthday
                                  ? ` · aniversário ${formatDate(account.birthday)}`
                                  : ""}
                              </small>
                            </td>
                            <td className="num">
                              <strong>{account.pointsBalance}</strong>{" "}
                              pts
                              <br />
                              <small className="muted">
                                vale {formatPrice(
                                  account.pointsBalance *
                                  config.pointValueCents)}
                              </small>
                            </td>
                            <td className="num">
                              {formatPrice(account.totalSpentCents)}
                            </td>
                            <td className="num">
                              {account.purchasesCount}
                            </td>
                            <td>
                              {account.lastPurchaseAt
                                ? formatDate(account.lastPurchaseAt)
                                : "—"}
                            </td>
                            <td>
                              <button
                                type="button"
                                className="button button-small button-ghost"
                                onClick={() => setDetailId(account.id)}
                              >
                                Histórico
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="card" aria-label="Clientes sumidos">
                <div className="card-head-row">
                  <h2>Clientes sumidos</h2>
                </div>
                <p className="muted">
                  Quem já comprou e não volta há X dias. Gere um cupom
                  de retorno único (só p/ aquele telefone) e copie a
                  mensagem pronta p/ mandar no WhatsApp — o envio é
                  manual, nada é disparado sozinho.
                </p>
                <div className="form-row">
                  <label className="field">
                    <span>Sem comprar há pelo menos (dias)</span>
                    <input
                      type="number" min={1} max={3650}
                      value={lapsedDays}
                      onChange={(e) => setLapsedDays(e.target.value)}
                    />
                  </label>
                  <div className="field">
                    <span aria-hidden="true">&nbsp;</span>
                    <button
                      type="button"
                      className="button button-secondary"
                      disabled={busy !== null}
                      onClick={() => void run("lapsed", async () => {
                        const days = Math.max(1,
                          Number.parseInt(lapsedDays, 10) || 30);
                        const result =
                          await listLapsedLoyaltyAccounts(
                            tenantId, days);
                        setLapsed(result.accounts);
                      }, "Lista de sumidos atualizada.")}
                    >
                      {busy === "lapsed"
                        ? "Buscando…" : "Buscar sumidos"}
                    </button>
                  </div>
                </div>
                {lapsed !== null && (
                  lapsed.length === 0 ? (
                    <p className="muted" role="status">
                      Ninguém sumido nesse período. 
                    </p>
                  ) : (
                    <div className="table-wrap">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Cliente</th><th>Saldo</th>
                            <th>Última compra</th>
                            <th aria-label="Ações" />
                          </tr>
                        </thead>
                        <tbody>
                          {lapsed.map((account) => (
                            <ReturnCouponRow
                              key={account.id}
                              tenantId={tenantId}
                              account={account}
                            />
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )
                )}
              </section>
            </>
          )}
        </>
      )}

      {couponForm && manager && (
        <CouponFormModal
          tenantId={tenantId}
          coupon={couponForm === "new" ? null : couponForm}
          onClose={() => setCouponForm(null)}
          onSaved={() => {
            setCouponForm(null);
            void load();
          }}
        />
      )}
      {accountFormOpen && manager && (
        <AccountFormModal
          tenantId={tenantId}
          onClose={() => setAccountFormOpen(false)}
          onSaved={() => void load()}
        />
      )}
      {detailId && manager && (
        <AccountDetailModal
          tenantId={tenantId}
          accountId={detailId}
          config={config}
          onClose={() => setDetailId(null)}
          onChanged={() => void load()}
        />
      )}
      {linkOpen && manager && (
        <BalanceLinkModal
          tenantId={tenantId}
          hasToken={config?.hasPublicToken ?? false}
          onClose={() => setLinkOpen(false)}
          onRotated={() => void load()}
        />
      )}
      {confirming && (
        <ConfirmDialog
          title={confirming.title}
          message={confirming.message}
          confirmLabel={confirming.confirmLabel}
          busy={busy !== null}
          onClose={() => setConfirming(null)}
          onConfirm={() => {
            const action = confirming.run;
            setConfirming(null);
            void action();
          }}
        />
      )}
    </div>
  );
}

function ConfigCard({
  config, busy, onSave,
}: {
  config: LoyaltyConfig;
  busy: boolean;
  onSave: (patch: Partial<LoyaltyConfig>) => Promise<void>;
}) {
  const [enabled, setEnabled] = useState(config.enabled);
  const [pointsPerReal, setPointsPerReal] = useState(
    String(config.pointsPerReal).replace(".", ","));
  const [pointValue, setPointValue] = useState(
    centsToInput(config.pointValueCents));
  const [minRedeem, setMinRedeem] = useState(
    String(config.minRedeemPoints));
  const [expiryDays, setExpiryDays] = useState(
    config.pointsExpiryDays === null
      ? "" : String(config.pointsExpiryDays));
  const [combine, setCombine] = useState(
    config.allowCombineCouponPoints);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    setEnabled(config.enabled);
    setPointsPerReal(String(config.pointsPerReal).replace(".", ","));
    setPointValue(centsToInput(config.pointValueCents));
    setMinRedeem(String(config.minRedeemPoints));
    setExpiryDays(config.pointsExpiryDays === null
      ? "" : String(config.pointsExpiryDays));
    setCombine(config.allowCombineCouponPoints);
  }, [config]);

  function submit(event: FormEvent) {
    event.preventDefault();
    const perReal = parsePercent(pointsPerReal);
    const valueCents = parsePriceToCents(pointValue);
    const min = Number.parseInt(minRedeem, 10);
    const expiry = expiryDays.trim()
      ? Number.parseInt(expiryDays, 10) : null;
    if (!perReal || perReal <= 0)
      return setFormError("Confira os pontos por real.");
    if (!valueCents || valueCents <= 0)
      return setFormError("Confira o valor de cada ponto.");
    if (!Number.isInteger(min) || min < 1)
      return setFormError("Confira o mínimo p/ resgatar.");
    if (expiry !== null && (!Number.isInteger(expiry) || expiry < 1))
      return setFormError("Confira a expiração (vazio = nunca).");
    setFormError(null);
    void onSave({
      enabled, pointsPerReal: perReal, pointValueCents: valueCents,
      minRedeemPoints: min, pointsExpiryDays: expiry,
      allowCombineCouponPoints: combine,
    });
  }

  return (
    <section className="card" aria-label="Configuração do programa">
      <h2>Programa de pontos</h2>
      <p className="muted">
        Cliente identificado por telefone ganha pontos ao fechar a
        comanda (PDV, QR ou delivery) e resgata como desconto.
        Desligar o programa pausa ganho e resgate — cupons continuam
        valendo.
      </p>
      <form className="form" onSubmit={submit}>
        <Switch
          checked={enabled} onChange={setEnabled}
          label="Programa de pontos ligado"
          hint="Desligado: ninguém ganha nem resgata (saldo fica guardado)"
        />
        <div className="form-row form-row-3">
          <label className="field">
            <span>Pontos por R$ 1 gasto</span>
            <input
              value={pointsPerReal}
              onChange={(e) => setPointsPerReal(e.target.value)}
              inputMode="decimal"
            />
            <small>ex.: 1 = 1 ponto por real</small>
          </label>
          <label className="field">
            <span>Valor de 1 ponto no resgate (R$)</span>
            <input
              value={pointValue}
              onChange={(e) => setPointValue(e.target.value)}
              inputMode="decimal"
            />
            <small>ex.: 0,05 = 100 pontos valem R$ 5,00</small>
          </label>
          <label className="field">
            <span>Mínimo de pontos p/ resgatar</span>
            <input
              type="number" min={1} value={minRedeem}
              onChange={(e) => setMinRedeem(e.target.value)}
            />
          </label>
        </div>
        <div className="form-row">
          <label className="field">
            <span>Expiração dos pontos (dias)</span>
            <input
              type="number" min={1} value={expiryDays}
              onChange={(e) => setExpiryDays(e.target.value)}
              placeholder="Vazio = nunca expira"
            />
            <small>vale p/ pontos ganhos a partir da mudança</small>
          </label>
          <Switch
            checked={combine} onChange={setCombine}
            label="Permitir cupom + pontos juntos"
            hint="Desligado: cliente escolhe um ou outro por comanda"
          />
        </div>
        {formError && (
          <div className="alert alert-error" role="alert">
            {formError}
          </div>
        )}
        <div className="modal-actions">
          <button
            type="submit" className="button button-primary"
            disabled={busy}
          >
            {busy ? "Salvando…" : "Salvar programa"}
          </button>
        </div>
      </form>
    </section>
  );
}

function CouponFormModal({
  tenantId, coupon, onClose, onSaved,
}: {
  tenantId: string;
  coupon: Coupon | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [code, setCode] = useState(coupon?.code ?? "");
  const [description, setDescription] = useState(
    coupon?.description ?? "");
  const [discountType, setDiscountType] = useState<
    "percent" | "fixed">(coupon?.discountType ?? "percent");
  const [discountValue, setDiscountValue] = useState(
    coupon
      ? coupon.discountType === "percent"
        ? String(coupon.discountValue).replace(".", ",")
        : centsToInput(coupon.discountValue)
      : "");
  const [minOrder, setMinOrder] = useState(
    coupon && coupon.minOrderCents > 0
      ? centsToInput(coupon.minOrderCents) : "");
  const [startsAt, setStartsAt] = useState(
    coupon?.startsAt
      ? isoToZonedLocalInput(coupon.startsAt, BUSINESS_TIME_ZONE)
      : "");
  const [endsAt, setEndsAt] = useState(
    coupon?.endsAt
      ? isoToZonedLocalInput(coupon.endsAt, BUSINESS_TIME_ZONE)
      : "");
  const [totalLimit, setTotalLimit] = useState(
    coupon?.totalLimit === null || !coupon
      ? "" : String(coupon.totalLimit));
  const [perCustomerLimit, setPerCustomerLimit] = useState(
    coupon?.perCustomerLimit === null || !coupon
      ? "" : String(coupon.perCustomerLimit));
  const [firstPurchaseOnly, setFirstPurchaseOnly] = useState(
    coupon?.firstPurchaseOnly ?? false);
  const [birthdayOnly, setBirthdayOnly] = useState(
    coupon?.birthdayOnly ?? false);
  const [birthdayWindow, setBirthdayWindow] = useState<
    "day" | "month">(coupon?.birthdayWindow ?? "month");
  const [channels, setChannels] = useState<BenefitChannel[]>(
    coupon?.channels ?? [...CHANNELS]);
  const [restrictedPhone, setRestrictedPhone] = useState(
    coupon?.restrictedPhone ?? "");
  const [active, setActive] = useState(coupon?.active ?? true);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  function toggleChannel(channel: BenefitChannel) {
    setChannels((current) => current.includes(channel)
      ? current.filter((c) => c !== channel)
      : [...current, channel]);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const value = discountType === "percent"
      ? parsePercent(discountValue)
      : parsePriceToCents(discountValue);
    if (!code.trim())
      return setFormError("Informe o código do cupom.");
    if (!value || value <= 0)
      return setFormError("Confira o valor do desconto.");
    if (discountType === "percent" && value > 100)
      return setFormError("Cupom percentual vai até 100%.");
    if (channels.length === 0)
      return setFormError("Escolha ao menos um canal.");
    const input: CouponInput = {
      code: code.trim().toUpperCase(),
      description: description.trim(),
      discountType, discountValue: value,
      minOrderCents: minOrder.trim()
        ? parsePriceToCents(minOrder) ?? 0 : 0,
      startsAt: startsAt
        ? zonedLocalInputToIso(startsAt, BUSINESS_TIME_ZONE)
        : null,
      endsAt: endsAt
        ? zonedLocalInputToIso(endsAt, BUSINESS_TIME_ZONE)
        : null,
      totalLimit: totalLimit.trim()
        ? Number.parseInt(totalLimit, 10) : null,
      perCustomerLimit: perCustomerLimit.trim()
        ? Number.parseInt(perCustomerLimit, 10) : null,
      firstPurchaseOnly, birthdayOnly, birthdayWindow, channels,
      restrictedPhone: restrictedPhone.trim() || null,
      active,
    };
    setBusy(true);
    setFormError(null);
    try {
      if (coupon) await updateCoupon(tenantId, coupon.id, input);
      else await createCoupon(tenantId, input);
      toast("success", coupon
        ? "Cupom atualizado." : "Cupom criado.");
      onSaved();
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={coupon ? `Editar cupom ${coupon.code}` : "Novo cupom"}
      onClose={onClose} wide
    >
      <form className="form" onSubmit={submit}>
        <div className="form-row">
          <label className="field">
            <span>Código</span>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="Ex.: BEMVINDO15"
              maxLength={40} required
            />
            <small>letras, números, hífen e underline</small>
          </label>
          <label className="field">
            <span>Descrição (opcional)</span>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ex.: campanha de inauguração"
              maxLength={500}
            />
          </label>
        </div>
        <div className="form-row form-row-3">
          <label className="field">
            <span>Tipo de desconto</span>
            <select
              value={discountType}
              onChange={(e) => setDiscountType(
                e.target.value as "percent" | "fixed")}
            >
              <option value="percent">Percentual (%)</option>
              <option value="fixed">Valor fixo (R$)</option>
            </select>
          </label>
          <label className="field">
            <span>
              {discountType === "percent"
                ? "Desconto %" : "Desconto R$"}
            </span>
            <input
              value={discountValue}
              onChange={(e) => setDiscountValue(e.target.value)}
              inputMode="decimal" required
            />
          </label>
          <label className="field">
            <span>Compra mínima R$ (opcional)</span>
            <input
              value={minOrder}
              onChange={(e) => setMinOrder(e.target.value)}
              inputMode="decimal" placeholder="Sem mínimo"
            />
            <small>sobre os itens, sem taxa de entrega</small>
          </label>
        </div>
        <div className="form-row">
          <label className="field">
            <span>Válido a partir de (opcional)</span>
            <input
              type="datetime-local" value={startsAt}
              onChange={(e) => setStartsAt(e.target.value)}
            />
          </label>
          <label className="field">
            <span>Válido até (opcional)</span>
            <input
              type="datetime-local" value={endsAt}
              onChange={(e) => setEndsAt(e.target.value)}
            />
          </label>
        </div>
        <div className="form-row">
          <label className="field">
            <span>Limite total de usos (opcional)</span>
            <input
              type="number" min={1} value={totalLimit}
              onChange={(e) => setTotalLimit(e.target.value)}
              placeholder="Sem limite"
            />
          </label>
          <label className="field">
            <span>Limite por cliente (opcional)</span>
            <input
              type="number" min={1} value={perCustomerLimit}
              onChange={(e) => setPerCustomerLimit(e.target.value)}
              placeholder="Sem limite"
            />
            <small>exige telefone do cliente p/ contar</small>
          </label>
        </div>
        <div className="field">
          <span>Canais permitidos</span>
          <div className="chip-wrap">
            {CHANNELS.map((channel) => (
              <button
                key={channel} type="button"
                className={`chip${
                  channels.includes(channel) ? " chip-active" : ""}`}
                aria-pressed={channels.includes(channel)}
                onClick={() => toggleChannel(channel)}
              >
                {BENEFIT_CHANNEL_LABELS[channel]}
              </button>
            ))}
          </div>
        </div>
        <Switch
          checked={firstPurchaseOnly}
          onChange={setFirstPurchaseOnly}
          label="Só na primeira compra"
          hint="pelo histórico do telefone (exige telefone)"
        />
        <Switch
          checked={birthdayOnly} onChange={setBirthdayOnly}
          label="Só no aniversário"
          hint="exige aniversário cadastrado do cliente"
        />
        {birthdayOnly && (
          <label className="field">
            <span>Janela do aniversário</span>
            <select
              value={birthdayWindow}
              onChange={(e) => setBirthdayWindow(
                e.target.value as "day" | "month")}
            >
              <option value="month">Mês inteiro</option>
              <option value="day">Só no dia</option>
            </select>
          </label>
        )}
        <label className="field">
          <span>Restrito a um telefone (opcional)</span>
          <input
            value={restrictedPhone}
            onChange={(e) => setRestrictedPhone(e.target.value)}
            inputMode="tel" placeholder="Ex.: 11 99999-9999"
          />
        </label>
        <Switch
          checked={active} onChange={setActive}
          label="Cupom ativo"
        />
        {formError && (
          <div className="alert alert-error" role="alert">
            {formError}
          </div>
        )}
        <div className="modal-actions">
          <button
            type="button" className="button button-ghost"
            onClick={onClose} disabled={busy}
          >
            Cancelar
          </button>
          <button
            type="submit" className="button button-primary"
            disabled={busy}
          >
            {busy ? "Salvando…"
              : coupon ? "Salvar cupom" : "Criar cupom"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function AccountFormModal({
  tenantId, onClose, onSaved,
}: {
  tenantId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [birthday, setBirthday] = useState("");
  const [accessCode, setAccessCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const result = await createLoyaltyAccount(tenantId, {
        phone: phone.trim(),
        name: name.trim() || null,
        birthday: birthday || null,
      });
      setAccessCode(result.accessCode);
      toast("success", "Cliente cadastrado.");
      onSaved();
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Novo cliente de fidelidade" onClose={onClose}>
      {accessCode ? (
        <div className="form">
          <div className="alert alert-info" role="status">
            Entregue o código de acesso ao cliente — ele é a senha
            p/ consultar o saldo e resgatar pontos no QR/delivery.
            Ele não aparece de novo (dá p/ gerar outro depois).
          </div>
          <label className="field">
            <span>Código de acesso</span>
            <input
              readOnly value={accessCode}
              onFocus={(e) => e.target.select()}
            />
          </label>
          <button
            type="button" className="button button-secondary"
            onClick={() => void copyText(accessCode).then((ok) =>
              toast(ok ? "success" : "info",
                ok ? "Código copiado."
                  : "Copie o código manualmente."))}
          >
            <Icon name="copy" size={16} /> Copiar código
          </button>
          <div className="modal-actions">
            <button
              type="button" className="button button-primary"
              onClick={onClose}
            >
              Pronto
            </button>
          </div>
        </div>
      ) : (
        <form className="form" onSubmit={submit}>
          <label className="field">
            <span>Telefone (WhatsApp)</span>
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              inputMode="tel" placeholder="Ex.: 11 99999-9999"
              required
            />
          </label>
          <label className="field">
            <span>Nome (opcional)</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
            />
          </label>
          <label className="field">
            <span>Aniversário (opcional)</span>
            <input
              type="date" value={birthday}
              onChange={(e) => setBirthday(e.target.value)}
            />
            <small>p/ cupons de aniversário</small>
          </label>
          {formError && (
            <div className="alert alert-error" role="alert">
              {formError}
            </div>
          )}
          <div className="modal-actions">
            <button
              type="button" className="button button-ghost"
              onClick={onClose} disabled={busy}
            >
              Cancelar
            </button>
            <button
              type="submit" className="button button-primary"
              disabled={busy}
            >
              {busy ? "Cadastrando…" : "Cadastrar cliente"}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

function AccountDetailModal({
  tenantId, accountId, config, onClose, onChanged,
}: {
  tenantId: string;
  accountId: string;
  config: LoyaltyConfig | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [account, setAccount] = useState<LoyaltyAccount | null>(
    null);
  const [movements, setMovements] = useState<LoyaltyMovement[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [birthday, setBirthday] = useState("");
  const [adjustPoints, setAdjustPoints] = useState("");
  const [adjustReason, setAdjustReason] = useState("");
  const [newCode, setNewCode] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await getLoyaltyAccount(tenantId, accountId);
      setAccount(result.account);
      setMovements(result.movements);
      setName(result.account.name ?? "");
      setBirthday(result.account.birthday ?? "");
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [tenantId, accountId]);

  useEffect(() => { void load(); }, [load]);

  async function run(
    id: string, action: () => Promise<void>, success: string,
  ) {
    setBusy(id);
    try {
      await action();
      toast("success", success);
      await load();
      onChanged();
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal
      title={account
        ? `Cliente · ${account.name ?? formatPhone(account.phone)}`
        : "Cliente"}
      onClose={onClose} wide
    >
      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !account ? (
        <SkeletonList rows={4} label="Carregando cliente…" />
      ) : (
        <div className="form">
          <dl className="totals-list">
            <div>
              <dt>Telefone</dt>
              <dd>{formatPhone(account.phone)}</dd>
            </div>
            <div>
              <dt>Saldo</dt>
              <dd>
                {account.pointsBalance} pontos
                {config
                  ? ` (${formatPrice(account.pointsBalance *
                      config.pointValueCents)})`
                  : ""}
              </dd>
            </div>
            <div>
              <dt>Total gasto · compras</dt>
              <dd>
                {formatPrice(account.totalSpentCents)} ·{" "}
                {account.purchasesCount}
              </dd>
            </div>
            <div>
              <dt>Última compra</dt>
              <dd>
                {account.lastPurchaseAt
                  ? formatDateTime(account.lastPurchaseAt) : "—"}
              </dd>
            </div>
          </dl>

          <div className="form-row">
            <label className="field">
              <span>Nome</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={120}
              />
            </label>
            <label className="field">
              <span>Aniversário</span>
              <input
                type="date" value={birthday}
                onChange={(e) => setBirthday(e.target.value)}
              />
            </label>
          </div>
          <button
            type="button" className="button button-secondary"
            disabled={busy !== null}
            onClick={() => void run("profile", async () => {
              await updateLoyaltyAccount(tenantId, accountId, {
                name: name.trim() || null,
                birthday: birthday || null,
              });
            }, "Cadastro atualizado.")}
          >
            Salvar cadastro
          </button>

          <h3>Ajuste manual de pontos</h3>
          <p className="muted">
            Positivo credita, negativo debita (nunca abaixo de zero).
            O motivo fica no histórico.
          </p>
          <div className="form-row">
            <label className="field">
              <span>Pontos (+/-)</span>
              <input
                type="number" value={adjustPoints}
                onChange={(e) => setAdjustPoints(e.target.value)}
                placeholder="Ex.: 50 ou -50"
              />
            </label>
            <label className="field">
              <span>Motivo</span>
              <input
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                placeholder="Ex.: cortesia aniversário"
                maxLength={500}
              />
            </label>
          </div>
          <button
            type="button" className="button button-secondary"
            disabled={busy !== null}
            onClick={() => void run("adjust", async () => {
              const points = Number.parseInt(adjustPoints, 10);
              if (!points)
                throw new Error("Informe quantos pontos ajustar.");
              await adjustLoyaltyPoints(tenantId, accountId, {
                points, reason: adjustReason.trim(),
              });
              setAdjustPoints("");
              setAdjustReason("");
            }, "Ajuste registrado.")}
          >
            {busy === "adjust" ? "Ajustando…" : "Aplicar ajuste"}
          </button>

          <h3>Código de acesso</h3>
          <p className="muted">
            Senha do cliente p/ consultar saldo e resgatar no
            QR/delivery. Gerar outro invalida o anterior.
          </p>
          {newCode && (
            <label className="field">
              <span>Novo código (entregue ao cliente)</span>
              <input
                readOnly value={newCode}
                onFocus={(e) => e.target.select()}
              />
            </label>
          )}
          <button
            type="button" className="button button-secondary"
            disabled={busy !== null}
            onClick={() => void run("code", async () => {
              const result = await resetLoyaltyAccessCode(
                tenantId, accountId);
              setNewCode(result.accessCode);
            }, "Novo código gerado.")}
          >
            Gerar novo código
          </button>

          <h3>Histórico de pontos</h3>
          {movements.length === 0 ? (
            <p className="muted">Nenhum movimento ainda.</p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Quando</th><th>Tipo</th><th>Pontos</th>
                    <th>Saldo após</th><th>Detalhe</th>
                  </tr>
                </thead>
                <tbody>
                  {movements.map((movement) => (
                    <tr key={movement.id}>
                      <td>{formatDateTime(movement.createdAt)}</td>
                      <td>
                        {LOYALTY_MOVEMENT_LABELS[movement.type]}
                      </td>
                      <td className="num">
                        {movement.points > 0 ? "+" : ""}
                        {movement.points}
                      </td>
                      <td className="num">
                        {movement.balanceAfter}
                      </td>
                      <td>
                        <small>
                          {movement.reason ?? ""}
                          {movement.expiresAt &&
                            (movement.remainingPoints ?? 0) > 0
                            ? ` vence ${formatDate(movement.expiresAt)}`
                            : ""}
                        </small>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="modal-actions">
            <button
              type="button" className="button button-primary"
              onClick={onClose}
            >
              Fechar
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function ReturnCouponRow({
  tenantId, account,
}: {
  tenantId: string;
  account: LoyaltyAccount;
}) {
  const toast = useToast();
  const [discount, setDiscount] = useState("15");
  const [validDays, setValidDays] = useState("30");
  const [result, setResult] = useState<{
    code: string; message: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  async function generate() {
    setBusy(true);
    try {
      const created = await createReturnCoupon(
        tenantId, account.id, {
          discountType: "percent",
          discountValue: parsePercent(discount) ?? 15,
          validDays: Number.parseInt(validDays, 10) || 30,
        });
      setResult({
        code: created.coupon.code, message: created.message,
      });
      toast("success", "Cupom de retorno gerado.");
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <tr>
      <td>
        <strong>{account.name ?? "Sem nome"}</strong>
        <br />
        <small className="muted">{formatPhone(account.phone)}</small>
        {result && (
          <div className="alert alert-info" role="status">
            <strong>{result.code}</strong>
            <p>{result.message}</p>
            <button
              type="button"
              className="button button-small button-secondary"
              onClick={() => void copyText(result.message)
                .then((ok) => toast(ok ? "success" : "info",
                  ok ? "Mensagem copiada."
                    : "Copie a mensagem manualmente."))}
            >
              <Icon name="copy" size={15} /> Copiar mensagem
            </button>
          </div>
        )}
      </td>
      <td className="num">{account.pointsBalance} pts</td>
      <td>
        {account.lastPurchaseAt
          ? formatDate(account.lastPurchaseAt) : "—"}
        {account.daysSinceLastPurchase !== null &&
          account.daysSinceLastPurchase !== undefined
          ? ` (há ${account.daysSinceLastPurchase} dias)` : ""}
      </td>
      <td>
        <div className="form-row">
          <label className="field">
            <span>Desconto %</span>
            <input
              value={discount}
              onChange={(e) => setDiscount(e.target.value)}
              inputMode="decimal"
            />
          </label>
          <label className="field">
            <span>Validade (dias)</span>
            <input
              type="number" min={1} max={365} value={validDays}
              onChange={(e) => setValidDays(e.target.value)}
            />
          </label>
        </div>
        <button
          type="button"
          className="button button-small button-primary"
          disabled={busy}
          onClick={() => void generate()}
        >
          {busy ? "Gerando…" : "Gerar cupom de retorno"}
        </button>
      </td>
    </tr>
  );
}

function BalanceLinkModal({
  tenantId, hasToken, onClose, onRotated,
}: {
  tenantId: string;
  hasToken: boolean;
  onClose: () => void;
  onRotated: () => void;
}) {
  const toast = useToast();
  const [exists, setExists] = useState(hasToken);
  const [url, setUrl] = useState<string | null>(null);
  const [qrImage, setQrImage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!url) { setQrImage(null); return; }
    let cancelled = false;
    import("qrcode")
      .then((mod) => mod.default.toDataURL(url, {
        width: 480, margin: 2,
        color: { dark: "#2e2a24", light: "#ffffff" },
      }))
      .then((dataUrl) => { if (!cancelled) setQrImage(dataUrl); })
      .catch(() => { if (!cancelled) setQrImage(null); });
    return () => { cancelled = true; };
  }, [url]);

  async function rotate() {
    setBusy(true);
    setError(null);
    try {
      const result = await rotateLoyaltyPublicToken(tenantId);
      setUrl(await publicUrl(result.path));
      setExists(true);
      setConfirming(false);
      onRotated();
      toast("success", "Link de saldo gerado.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Link público de saldo" onClose={onClose}>
      <div className="form">
        <p className="muted">
          O cliente abre o link (QR no balcão/mesa) e consulta o
          saldo com <strong>telefone + código de acesso</strong> —
          nunca só com o telefone. Por segurança, o link atual não
          pode ser exibido de novo: gerar outro invalida o anterior
          na hora.
        </p>
        {url ? (
          <>
            {qrImage && (
              <img
                className="public-link-qr" src={qrImage}
                alt="QR Code do link de saldo de fidelidade"
              />
            )}
            <label className="field">
              <span>Link público</span>
              <input
                readOnly value={url}
                onFocus={(e) => e.target.select()}
              />
            </label>
            <button
              type="button" className="button button-secondary"
              onClick={() => void copyText(url).then((ok) =>
                toast(ok ? "success" : "info",
                  ok ? "Link copiado."
                    : "Copie o link manualmente."))}
            >
              <Icon name="copy" size={16} /> Copiar link
            </button>
          </>
        ) : (
          <p className="muted" role="status">
            {exists
              ? "Já existe um link ativo (o QR impresso continua valendo)."
              : "Nenhum link gerado ainda."}
          </p>
        )}
        {error && (
          <div className="alert alert-error" role="alert">{error}</div>
        )}
        <div className="modal-actions">
          <button
            type="button" className="button button-ghost"
            onClick={onClose} disabled={busy}
          >
            Fechar
          </button>
          {exists && !confirming ? (
            <button
              type="button" className="button button-danger"
              onClick={() => setConfirming(true)} disabled={busy}
            >
              Gerar novo link
            </button>
          ) : (
            <button
              type="button" className="button button-primary"
              onClick={() => void rotate()} disabled={busy}
            >
              {busy ? "Gerando…"
                : confirming
                  ? "Confirmar: invalidar o link antigo"
                  : "Gerar link e QR"}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
