// Link público de saldo de fidelidade (/fidelidade/:token), sem
// login. Saldo só com telefone + código de acesso (nunca só com o
// telefone): erro genérico e limite de tentativas no servidor. O
// código não é guardado no aparelho.

import { useEffect, useState, type FormEvent } from "react";
import { errorMessage } from "../api";
import { Brand, EmptyState, Loading } from "../components";
import { Icon } from "../icons";
import { formatDate, formatDateTime, formatPrice } from "../lib";
import {
  getPublicLoyaltyBalance, getPublicLoyaltyInfo,
} from "../resources";
import {
  LOYALTY_MOVEMENT_LABELS,
  type PublicLoyaltyBalance, type PublicLoyaltyInfo,
} from "../types";

export function PublicLoyaltyPage({ token }: { token: string }) {
  const [info, setInfo] = useState<PublicLoyaltyInfo | null>(null);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [balance, setBalance] =
    useState<PublicLoyaltyBalance | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getPublicLoyaltyInfo(token)
      .then((loaded) => { if (!cancelled) setInfo(loaded); })
      .catch((err: unknown) => {
        if (!cancelled) setInfoError(errorMessage(err));
      });
    return () => { cancelled = true; };
  }, [token]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      setBalance(await getPublicLoyaltyBalance(
        token, phone.trim(), code.trim()));
    } catch (err) {
      setBalance(null);
      setFormError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const rules = balance?.loyalty ?? info?.loyalty;

  return (
    <main
      className="public-auth-page"
      data-accent={info?.tenant.accentColor ?? "verde"}
    >
      <Brand compact />
      {infoError ? (
        <section className="card public-auth-card">
          <EmptyState
            icon="lock"
            title="Link inválido"
            message="Esse link de saldo não existe mais ou foi trocado pela casa. Peça o link atual no balcão."
          />
        </section>
      ) : !info ? (
        <Loading label="Abrindo seu saldo…" />
      ) : (
        <section className="card public-auth-card">
          <h1>
            <Icon name="sparkle" size={22} /> Fidelidade ·{" "}
            {info.tenant.name}
          </h1>
          {rules && (
            <p className="muted">
              {rules.enabled
                ? `Você ganha ${rules.pointsPerReal} ponto(s) por ` +
                  `R$ 1 gasto. Cada ponto vale ` +
                  `${formatPrice(rules.pointValueCents)} no resgate ` +
                  `(mínimo ${rules.minRedeemPoints} pontos` +
                  `${rules.pointsExpiryDays
                    ? `, validade ${rules.pointsExpiryDays} dias`
                    : ""}).`
                : "O programa de pontos está pausado no momento — " +
                  "seu saldo continua guardado."}
            </p>
          )}
          <form className="form" onSubmit={submit}>
            <label className="field">
              <span>Seu telefone (WhatsApp)</span>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                inputMode="tel" autoComplete="tel"
                placeholder="Ex.: 11 99999-9999" required
              />
            </label>
            <label className="field">
              <span>Código de acesso</span>
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoComplete="off" placeholder="Ex.: K7M2PX9Q"
                required
              />
              <small>
                É a senha que a casa te entregou. Sem ela, ninguém
                vê seu saldo — nem só com o telefone. Esqueceu?
                Peça um novo no caixa.
              </small>
            </label>
            {formError && (
              <div className="alert alert-error" role="alert">
                {formError}
              </div>
            )}
            <button
              type="submit" className="button button-primary button-block"
              disabled={busy}
            >
              {busy ? "Consultando…" : "Consultar meu saldo"}
            </button>
          </form>

          {balance && (
            <div aria-live="polite">
              <dl className="totals-list">
                <div className="totals-strong">
                  <dt>
                    Saldo{balance.account.name
                      ? ` de ${balance.account.name}` : ""}
                  </dt>
                  <dd>
                    {balance.account.pointsBalance} pontos (
                    {formatPrice(
                      balance.account.pointsValueCents)})
                  </dd>
                </div>
                <div>
                  <dt>Compras</dt>
                  <dd>{balance.account.purchasesCount}</dd>
                </div>
                <div>
                  <dt>Última compra</dt>
                  <dd>
                    {balance.account.lastPurchaseAt
                      ? formatDate(balance.account.lastPurchaseAt)
                      : "—"}
                  </dd>
                </div>
                {balance.account.nextExpiryAt && (
                  <div>
                    <dt>Próximo vencimento</dt>
                    <dd>
                      {balance.account.nextExpiryPoints} pontos em{" "}
                      {formatDate(balance.account.nextExpiryAt)}
                    </dd>
                  </div>
                )}
              </dl>
              {balance.movements.length > 0 && (
                <>
                  <h2>Últimos movimentos</h2>
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Quando</th><th>Tipo</th>
                          <th>Pontos</th><th>Saldo após</th>
                        </tr>
                      </thead>
                      <tbody>
                        {balance.movements.map((movement, i) => (
                          <tr key={i}>
                            <td>
                              {formatDateTime(movement.createdAt)}
                            </td>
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
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}
        </section>
      )}
    </main>
  );
}
