// Configurações (fase 6): aparência e operação do estabelecimento
// (settings do tenant — só owner/manager edita, os demais veem em
// leitura) + preferências pessoais (tema/densidade de quem está logado).
// A cor de acento aplica na hora (prévia ao vivo) e salva em seguida.

import { useEffect, useRef, useState, type FormEvent } from "react";
import { errorMessage } from "../api";
import { publicUrl } from "../public-url";
import { useAuth } from "../auth";
import {
  ErrorState,
  SkeletonList,
  Switch,
  TenantAvatar,
  useToast,
} from "../components";
import { Icon, type IconName } from "../icons";
import {
  centsToInput, parsePercent, parsePriceToCents, plural,
} from "../lib";
import { printTableQrs } from "../resources";
import { useAppearance } from "../theme";
import {
  ACCENT_COLORS,
  ACCENT_LABELS,
  DENSITY_LABELS,
  MENU_MODE_LABELS,
  PIZZA_PRICING_LABELS,
  THEME_LABELS,
  canWrite,
  type AccentColor,
  type Density,
  type MenuMode,
  type PizzaPricingMode,
  type QrPrintResult,
  type ThemeMode,
} from "../types";

const THEME_OPTIONS: { value: ThemeMode; icon: IconName }[] = [
  { value: "light", icon: "sun" },
  { value: "dark", icon: "moon" },
  { value: "auto", icon: "monitor" },
];

function formatPercentInput(value: number): string {
  return String(value).replace(".", ",");
}

export function SettingsPage() {
  const { activeTenant } = useAuth();
  const toast = useToast();
  const {
    settings,
    settingsError,
    reloadSettings,
    preferences,
    preferencesError,
    reloadPreferences,
    saveSettings,
    savePreferences,
    sidebarCollapsed,
    setSidebarCollapsed,
  } = useAppearance();
  const writable = canWrite(activeTenant?.role);
  const [savingKey, setSavingKey] = useState<string | null>(null);

  // Formulário do estabelecimento (nome/logo/mensagem).
  const [displayName, setDisplayName] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [qrMessage, setQrMessage] = useState("");
  const [identityError, setIdentityError] = useState<string | null>(null);

  // Formulário de operação (taxa/gorjeta).
  const [serviceFee, setServiceFee] = useState("10");
  const [suggestedTip, setSuggestedTip] = useState("0");
  const [pinAutoLock, setPinAutoLock] = useState("5");
  const [discountThresholdPercent, setDiscountThresholdPercent] =
    useState("10");
  const [discountThresholdValue, setDiscountThresholdValue] =
    useState("");
  const [operationError, setOperationError] = useState<string | null>(null);

  // Folha de QRs das mesas p/ imprimir (0011).
  const [qrPrint, setQrPrint] = useState<QrPrintResult | null>(null);
  const [qrImages, setQrImages] = useState<Record<string, string>>({});
  const [qrBusy, setQrBusy] = useState(false);

  // Sincroniza o formulário só na primeira carga/troca de tenant:
  // salvar a cor (PUT devolve tudo) não pode apagar o que está digitado.
  const syncedTenantRef = useRef<string | null>(null);
  useEffect(() => {
    if (!settings || syncedTenantRef.current === settings.tenantId) return;
    syncedTenantRef.current = settings.tenantId;
    setDisplayName(settings.displayName ?? "");
    setLogoUrl(settings.logoUrl ?? "");
    setQrMessage(settings.qrMessage ?? "");
    setServiceFee(formatPercentInput(settings.serviceFeePercent));
    setSuggestedTip(formatPercentInput(settings.suggestedTipPercent));
    setPinAutoLock(String(settings.pinAutoLockMinutes ?? 5));
    setDiscountThresholdPercent(formatPercentInput(
      settings.discountReasonThresholdPercent ?? 10));
    setDiscountThresholdValue(
      settings.discountReasonThresholdCents != null
        ? centsToInput(settings.discountReasonThresholdCents) : "");
  }, [settings]);

  if (!activeTenant) return null;

  async function saveTenant(
    key: string,
    patch: Parameters<typeof saveSettings>[0],
    success: string,
  ) {
    setSavingKey(key);
    try {
      await saveSettings(patch);
      toast("success", success);
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setSavingKey(null);
    }
  }

  async function savePersonal(
    patch: Parameters<typeof savePreferences>[0],
    success: string,
  ) {
    try {
      await savePreferences(patch);
      toast("success", success);
    } catch (err) {
      toast("error", `Não deu para salvar sua preferência: ${errorMessage(err)}`);
    }
  }

  function handleAccent(accentColor: AccentColor) {
    if (!writable || accentColor === settings?.accentColor) return;
    void saveTenant(
      "accent",
      { accentColor },
      `Cor ${ACCENT_LABELS[accentColor].toLowerCase()} aplicada na interface e no cardápio QR.`,
    );
  }

  async function handleIdentitySubmit(e: FormEvent) {
    e.preventDefault();
    const logo = logoUrl.trim();
    if (logo && !/^https?:\/\/.+/i.test(logo)) {
      return setIdentityError(
        "A logo precisa ser um endereço http(s) de imagem — ou deixe vazio para usar as iniciais.",
      );
    }
    setIdentityError(null);
    await saveTenant(
      "identity",
      {
        displayName: displayName.trim() || null,
        logoUrl: logo || null,
        qrMessage: qrMessage.trim() || null,
      },
      "Estabelecimento atualizado.",
    );
  }

  async function handleOperationSubmit(e: FormEvent) {
    e.preventDefault();
    const fee = parsePercent(serviceFee);
    const tip = parsePercent(suggestedTip);
    if (fee === null || fee > 100) {
      return setOperationError("Taxa de serviço inválida — use de 0 a 100%.");
    }
    if (tip === null || tip > 100) {
      return setOperationError("Gorjeta sugerida inválida — use de 0 a 100%.");
    }
    const thresholdPercent = parsePercent(discountThresholdPercent);
    if (thresholdPercent === null || thresholdPercent > 100) {
      return setOperationError(
        "Limite do desconto inválido — use de 0 a 100% " +
        "(100 desliga a exigência pelo percentual).");
    }
    const thresholdCents = discountThresholdValue.trim()
      ? parsePriceToCents(discountThresholdValue)
      : null;
    if (discountThresholdValue.trim() && thresholdCents === null) {
      return setOperationError(
        "Limite do desconto em R$ inválido — ex.: 50,00, " +
        "ou deixe vazio para não usar limite em valor.");
    }
    const lockMinutes = Number(pinAutoLock);
    if (!Number.isInteger(lockMinutes) || lockMinutes < 0 || lockMinutes > 60) {
      return setOperationError(
        "Bloqueio do PIN inválido — use de 0 (nunca) a 60 minutos.");
    }
    setOperationError(null);
    await saveTenant(
      "operation",
      {
        serviceFeePercent: fee,
        suggestedTipPercent: tip,
        pinAutoLockMinutes: lockMinutes,
        discountReasonThresholdPercent: thresholdPercent,
        discountReasonThresholdCents: thresholdCents,
      },
      "Operação atualizada. A taxa padrão já vale no próximo fechamento.",
    );
  }

  async function handleQrPrint(rotateExisting: boolean) {
    if (!activeTenant) return;
    setQrBusy(true);
    try {
      const result = await printTableQrs(activeTenant.id, rotateExisting);
      setQrPrint(result);
      const mod = await import("qrcode");
      const images: Record<string, string> = {};
      for (const entry of result.tables) {
        if (!entry.path) continue;
        images[entry.tableId] = await mod.default.toDataURL(
          await publicUrl(entry.path),
          { width: 480, margin: 2,
            color: { dark: "#2e2a24", light: "#ffffff" } });
      }
      setQrImages(images);
      toast("success", rotateExisting
        ? "Novos QRs gerados para todas as mesas — troque os impressos antigos."
        : "Folha de QRs pronta para imprimir.");
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setQrBusy(false);
    }
  }

  const previewName = displayName.trim() || activeTenant.name;

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>Configurações</h1>
          <p className="page-subtitle">
            A cara e o jeito de {activeTenant.name} — e as suas preferências.
          </p>
        </div>
      </header>

      {!writable && (
        <div className="alert alert-info">
          <Icon name="lock" size={16} />
          <span>
            As configurações do estabelecimento são só leitura para o seu
            papel (dono e gerente editam). Suas preferências pessoais, no fim
            da página, são suas.
          </span>
        </div>
      )}

      {settingsError && !settings ? (
        <ErrorState
          message={`Não deu para carregar as configurações do estabelecimento: ${settingsError}`}
          onRetry={() => void reloadSettings()}
        />
      ) : !settings ? (
        <SkeletonList rows={3} label="Carregando as configurações…" />
      ) : (
        <div className="settings-grid">
          {/* Aparência */}
          <section className="card settings-card settings-card-wide" aria-label="Aparência">
            <h2>
              <Icon name="palette" size={21} /> Aparência
            </h2>
            <p className="muted">
              A cor de acento tinge botões e destaques da interface e do
              cardápio QR da mesa. Toque numa cor para ver na hora.
            </p>
            <div className="accent-swatches" role="group" aria-label="Cor de acento">
              {ACCENT_COLORS.map((accent) => (
                <button
                  key={accent}
                  type="button"
                  className={`accent-swatch${settings.accentColor === accent ? " accent-swatch-active" : ""}`}
                  aria-pressed={settings.accentColor === accent}
                  disabled={!writable || savingKey === "accent"}
                  onClick={() => handleAccent(accent)}
                >
                  <span className={`accent-swatch-dot accent-swatch-${accent}`} aria-hidden="true">
                    {settings.accentColor === accent && <Icon name="check" size={17} />}
                  </span>
                  {ACCENT_LABELS[accent]}
                </button>
              ))}
            </div>

            <div className="form-row">
              <div className="field">
                <span>Tema padrão do estabelecimento</span>
                <div className="segmented" role="group" aria-label="Tema padrão do estabelecimento">
                  {THEME_OPTIONS.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      className={settings.defaultTheme === option.value ? "segmented-active" : ""}
                      aria-pressed={settings.defaultTheme === option.value}
                      disabled={!writable || savingKey !== null}
                      onClick={() =>
                        void saveTenant(
                          "theme",
                          { defaultTheme: option.value },
                          `Tema padrão: ${THEME_LABELS[option.value].toLowerCase()}.`,
                        )
                      }
                    >
                      <Icon name={option.icon} size={16} /> {THEME_LABELS[option.value]}
                    </button>
                  ))}
                </div>
                <small>Vale para quem não escolheu um tema pessoal.</small>
              </div>
              <div className="field">
                <span>Densidade padrão</span>
                <div className="segmented" role="group" aria-label="Densidade padrão">
                  {(Object.keys(DENSITY_LABELS) as Density[]).map((density) => (
                    <button
                      key={density}
                      type="button"
                      className={settings.density === density ? "segmented-active" : ""}
                      aria-pressed={settings.density === density}
                      disabled={!writable || savingKey !== null}
                      onClick={() =>
                        void saveTenant(
                          "density",
                          { density },
                          `Densidade ${DENSITY_LABELS[density].toLowerCase()} aplicada.`,
                        )
                      }
                    >
                      {DENSITY_LABELS[density]}
                    </button>
                  ))}
                </div>
                <small>Compacta cabe mais na tela; confortável respira.</small>
              </div>
            </div>

            <div className="settings-preview" aria-label="Prévia da aparência">
              <div className="settings-preview-head">
                <TenantAvatar name={previewName} logoUrl={logoUrl.trim() || null} size={44} />
                <div>
                  <strong>{previewName}</strong>
                  <span>Prévia — assim o cliente e a equipe veem</span>
                </div>
                <span className="badge badge-plan" style={{ marginLeft: "auto" }}>
                  {ACCENT_LABELS[settings.accentColor]}
                </span>
              </div>
              {/* Prévia visual: spans, não botões — nada aqui é clicável. */}
              <div className="settings-preview-row" aria-hidden="true">
                <span className="button button-primary button-small">
                  Fechar a conta
                </span>
                <span className="button button-secondary button-small">
                  Chamar garçom
                </span>
                <span className="badge badge-on">Mesa livre</span>
                <span className="badge badge-bill">Conta pedida</span>
              </div>
              {qrMessage.trim() && (
                <p className="public-qr-message">
                  <Icon name="sparkle" size={17} />
                  <span>{qrMessage.trim()}</span>
                </p>
              )}
            </div>
          </section>

          {/* Estabelecimento */}
          <section className="card settings-card" aria-label="Estabelecimento">
            <h2>
              <Icon name="store" size={21} /> Estabelecimento
            </h2>
            <form onSubmit={handleIdentitySubmit} className="form">
              <fieldset disabled={!writable} className="form">
                <label className="field">
                  <span>Nome de exibição</span>
                  <input
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder={activeTenant.name}
                    maxLength={80}
                  />
                  <small>
                    Aparece no menu e no cardápio QR. Vazio usa “{activeTenant.name}”.
                  </small>
                </label>
                <label className="field">
                  <span>Logo (endereço da imagem, opcional)</span>
                  <span className="logo-preview-row">
                    <TenantAvatar
                      name={previewName}
                      logoUrl={logoUrl.trim() || null}
                      size={44}
                    />
                    <input
                      value={logoUrl}
                      onChange={(e) => setLogoUrl(e.target.value)}
                      placeholder="https://…/logo.png"
                      inputMode="url"
                      style={{ flex: 1 }}
                    />
                  </span>
                  <small>Sem logo, usamos as iniciais na cor do estabelecimento.</small>
                </label>
                <label className="field">
                  <span>Mensagem do cardápio QR</span>
                  <textarea
                    value={qrMessage}
                    onChange={(e) => setQrMessage(e.target.value)}
                    rows={2}
                    maxLength={240}
                    placeholder="Ex.: Bem-vindo! Peça pelo celular que a gente leva até você."
                  />
                  <small>Um recado acolhedor no topo do cardápio da mesa.</small>
                </label>
              </fieldset>
              {identityError && (
                <div className="alert alert-error" role="alert">
                  {identityError}
                </div>
              )}
              {writable && (
                <div className="modal-actions">
                  <button
                    type="submit"
                    className="button button-primary"
                    disabled={savingKey !== null}
                  >
                    {savingKey === "identity" ? "Salvando…" : "Salvar estabelecimento"}
                  </button>
                </div>
              )}
            </form>
          </section>

          {/* Operação */}
          <section className="card settings-card" aria-label="Operação">
            <h2>
              <Icon name="sliders" size={21} /> Operação
            </h2>
            <form onSubmit={handleOperationSubmit} className="form">
              <fieldset disabled={!writable} className="form">
                <div className="form-row">
                  <label className="field">
                    <span>Taxa de serviço padrão (%)</span>
                    <input
                      value={serviceFee}
                      onChange={(e) => setServiceFee(e.target.value)}
                      inputMode="decimal"
                      placeholder="10"
                    />
                    <small>Já vem preenchida no fechamento da comanda.</small>
                  </label>
                  <label className="field">
                    <span>Gorjeta sugerida (%)</span>
                    <input
                      value={suggestedTip}
                      onChange={(e) => setSuggestedTip(e.target.value)}
                      inputMode="decimal"
                      placeholder="0"
                    />
                    <small>Mostrada ao cliente no cardápio QR. 0 = não sugerir.</small>
                  </label>
                </div>
                <div className="form-row">
                  <label className="field">
                    <span>Desconto que exige motivo: acima de (%)</span>
                    <input
                      value={discountThresholdPercent}
                      onChange={(e) =>
                        setDiscountThresholdPercent(e.target.value)}
                      inputMode="decimal"
                      placeholder="10"
                    />
                    <small>
                      Desconto manual acima deste % do subtotal pede
                      motivo no fechamento (fica registrado com autor).
                      100 desliga a exigência pelo percentual.
                    </small>
                  </label>
                  <label className="field">
                    <span>…ou acima de (R$)</span>
                    <input
                      value={discountThresholdValue}
                      onChange={(e) =>
                        setDiscountThresholdValue(e.target.value)}
                      inputMode="decimal"
                      placeholder="Vazio = sem limite em valor"
                    />
                    <small>
                      Vale o que passar primeiro: percentual ou valor.
                      Cancelamento de item/comanda sempre pede motivo.
                    </small>
                  </label>
                </div>
                <label className="field">
                  <span>Bloqueio automático do PIN (minutos)</span>
                  <input
                    value={pinAutoLock}
                    onChange={(e) =>
                      setPinAutoLock(e.target.value.replace(/\D/g, ""))}
                    inputMode="numeric"
                    placeholder="5"
                  />
                  <small>
                    No terminal da equipe, a sessão de PIN bloqueia
                    sozinha após esse tempo sem uso. 0 = nunca.
                  </small>
                </label>
                <Switch
                  label="Mostrar a taxa de serviço"
                  hint="Exibe a taxa no cardápio QR e já a inclui no fechamento."
                  checked={settings.showServiceFee}
                  disabled={!writable || savingKey !== null}
                  onChange={(showServiceFee) =>
                    void saveTenant(
                      "show-fee",
                      { showServiceFee },
                      showServiceFee
                        ? "Taxa de serviço visível."
                        : "Taxa de serviço oculta (o fechamento começa sem taxa).",
                    )
                  }
                />
              </fieldset>
              {operationError && (
                <div className="alert alert-error" role="alert">
                  {operationError}
                </div>
              )}
              {writable && (
                <div className="modal-actions">
                  <button
                    type="submit"
                    className="button button-primary"
                    disabled={savingKey !== null}
                  >
                    {savingKey === "operation" ? "Salvando…" : "Salvar operação"}
                  </button>
                </div>
              )}
            </form>
          </section>
          {/* Cardápio digital (0011) */}
          <section className="card settings-card settings-card-wide" aria-label="Cardápio digital">
            <h2>
              <Icon name="qr" size={21} /> Cardápio digital da mesa
            </h2>
            <p className="muted">
              Como o cliente pede pelo QR da mesa. Vale para todas as mesas
              (uma mesa específica pode ter modo próprio no Salão) e muda
              na hora para quem escanear o QR.
            </p>
            <div className="menu-mode-choices" role="radiogroup"
              aria-label="Modo do cardápio digital">
              {([
                {
                  value: "collective" as MenuMode, icon: "users" as IconName,
                  title: "Coletivo (mesa)",
                  text: "Um QR por mesa e uma comanda compartilhada: todo mundo vê os pedidos e o total ao vivo, com quem pediu cada item. Pedir a conta fecha a mesa toda, com divisão igualitária opcional.",
                },
                {
                  value: "individual" as MenuMode, icon: "user" as IconName,
                  title: "Individual (pessoa)",
                  text: "Cada cliente entra com nome/apelido e tem sua comanda vinculada à mesa: pede, acompanha, pede a conta e paga separado (inclusive Pix pelo celular). No PDV as comandas aparecem agrupadas por mesa.",
                },
                {
                  value: "both" as MenuMode, icon: "sparkle" as IconName,
                  title: "Ambos (cliente escolhe)",
                  text: "Ao escanear o QR, cada pessoa escolhe entre a comanda da mesa toda ou a sua individual. Os dois jeitos coexistem na mesma mesa.",
                },
              ]).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={settings.menuMode === option.value}
                  className={settings.menuMode === option.value
                    ? "menu-mode-card menu-mode-card-active"
                    : "menu-mode-card"}
                  disabled={!writable || savingKey !== null}
                  onClick={() => {
                    if (settings.menuMode !== option.value)
                      void saveTenant(
                        "menu-mode",
                        { menuMode: option.value },
                        `Cardápio digital: ${MENU_MODE_LABELS[option.value].toLowerCase()}.`,
                      );
                  }}
                >
                  <strong>
                    <Icon name={option.icon} size={18} /> {option.title}
                    {settings.menuMode === option.value &&
                      <Icon name="check" size={16} />}
                  </strong>
                  <span>{option.text}</span>
                </button>
              ))}
            </div>

            <label className="field">
              <span>Pizza meio a meio: regra de preço da casa</span>
              <select
                value={settings.pizzaPricingMode ?? "highest"}
                disabled={!writable || savingKey !== null}
                onChange={(e) => {
                  const mode = e.target.value as PizzaPricingMode;
                  if (mode !== (settings.pizzaPricingMode ?? "highest"))
                    void saveTenant(
                      "pizza-pricing",
                      { pizzaPricingMode: mode },
                      `Pizza meio a meio: ${PIZZA_PRICING_LABELS[mode].toLowerCase()}.`,
                    );
                }}
              >
                {(Object.keys(PIZZA_PRICING_LABELS) as PizzaPricingMode[])
                  .map((mode) => (
                    <option key={mode} value={mode}>
                      {PIZZA_PRICING_LABELS[mode]}
                    </option>
                  ))}
              </select>
              <small>
                Vale para todos os sabores; um sabor pode ter regra
                própria no Catálogo.
              </small>
            </label>

            <div className="settings-preview" aria-label="Prévia do cardápio">
              <div className="settings-preview-head">
                <TenantAvatar name={previewName} logoUrl={logoUrl.trim() || null} size={44} />
                <div>
                  <strong>{previewName} · Mesa 7</strong>
                  <span>
                    {settings.menuMode === "individual"
                      ? "Prévia — “Minha conta · Ana”, só os itens dela"
                      : settings.menuMode === "both"
                        ? "Prévia — o cliente escolhe coletiva ou individual ao entrar"
                        : "Prévia — “Comanda da mesa”, itens de todos com autor"}
                  </span>
                </div>
                <span className="badge badge-plan" style={{ marginLeft: "auto" }}>
                  {MENU_MODE_LABELS[settings.menuMode]}
                </span>
              </div>
              <div className="settings-preview-row">
                <span className="badge badge-on">
                  {settings.menuMode === "individual"
                    ? "1× Burger · Ana · Preparando"
                    : "1× Burger · pedido por Ana · Preparando"}
                </span>
                <span className="badge badge-bill">
                  {settings.menuMode === "individual"
                    ? "Pedir minha conta · Pix"
                    : "Pedir conta · dividir por 2"}
                </span>
              </div>
            </div>

            <div className="order-actions-row">
              <button
                type="button"
                className="button button-secondary"
                disabled={!writable || qrBusy}
                onClick={() => void handleQrPrint(false)}
              >
                <Icon name="printer" size={17} />
                {qrBusy ? "Gerando…" : "Gerar folha de QRs das mesas"}
              </button>
              {qrPrint && qrPrint.tables.some((t) => t.token) && (
                <button
                  type="button"
                  className="button button-primary"
                  onClick={() => window.print()}
                >
                  <Icon name="printer" size={17} /> Imprimir QRs
                </button>
              )}
            </div>
            {qrPrint && qrPrint.tables.some((t) => !t.token) && (
              <div className="alert alert-warning">
                <span>
                  {plural(
                    qrPrint.tables.filter((t) => !t.token).length,
                    "mesa já tem", "mesas já têm",
                  )}{" "}
                  QR ativo e, por segurança, o link atual não pode ser
                  exibido de novo. Para imprimir todas de uma vez, gere QRs
                  novos para todas — os impressos antigos param de funcionar.
                </span>
                <button
                  type="button"
                  className="button button-secondary button-small"
                  disabled={!writable || qrBusy}
                  onClick={() => void handleQrPrint(true)}
                >
                  Gerar novos QRs para todas as mesas
                </button>
              </div>
            )}
            {qrPrint && (
              <div className="qr-print-grid" aria-label="QRs das mesas">
                {qrPrint.tables.map((entry) => (
                  <div key={entry.tableId} className="qr-print-card">
                    <strong>{qrPrint.settings.displayName}</strong>
                    <h3>{entry.label}</h3>
                    {entry.token && qrImages[entry.tableId] ? (
                      <img
                        src={qrImages[entry.tableId]}
                        alt={`QR do cardápio da ${entry.label}`}
                        loading="lazy"
                        decoding="async"
                        width={190}
                        height={190}
                      />
                    ) : entry.token ? (
                      <p>Gerando imagem…</p>
                    ) : (
                      <p className="qr-print-missing">
                        Já tem QR ativo (não exibível). Gere um novo para
                        imprimir.
                      </p>
                    )}
                    <p>
                      Aponte a câmera e peça pelo celular
                      {entry.menuMode
                        ? ` · modo ${MENU_MODE_LABELS[entry.menuMode].toLowerCase()} nesta mesa`
                        : ""}
                    </p>
                  </div>
                ))}
              </div>
            )}
            {/* Folha que vai para a impressora (CSS @media print). */}
            {qrPrint && (
              <div className="qr-print-sheet" aria-hidden="true">
                <div className="qr-print-grid">
                  {qrPrint.tables.filter((t) => t.token).map((entry) => (
                    <div key={entry.tableId} className="qr-print-card">
                      <strong>{qrPrint.settings.displayName}</strong>
                      <h3>{entry.label}</h3>
                      {qrImages[entry.tableId] && (
                        <img src={qrImages[entry.tableId]} alt="" />
                      )}
                      <p>Aponte a câmera e peça pelo celular</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Minha conta */}
      <section className="card settings-card" aria-label="Minha conta">
        <h2>
          <Icon name="user" size={21} /> Minha conta
        </h2>
        <p className="muted">
          Só para você, em qualquer estabelecimento: seu tema ganha do padrão
          da casa.
        </p>
        {preferencesError && !preferences ? (
          <ErrorState
            message={`Não deu para carregar suas preferências: ${preferencesError}`}
            onRetry={() => void reloadPreferences()}
          />
        ) : !preferences ? (
          <SkeletonList rows={2} label="Carregando suas preferências…" />
        ) : (
          <div className="form">
            <div className="form-row">
              <div className="field">
                <span>Meu tema</span>
                <div className="segmented" role="group" aria-label="Meu tema">
                  {THEME_OPTIONS.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      className={preferences.theme === option.value ? "segmented-active" : ""}
                      aria-pressed={preferences.theme === option.value}
                      onClick={() =>
                        void savePersonal(
                          { theme: option.value },
                          option.value === "auto"
                            ? "Tema automático: segue o padrão do estabelecimento/sistema."
                            : `Tema ${THEME_LABELS[option.value].toLowerCase()} aplicado.`,
                        )
                      }
                    >
                      <Icon name={option.icon} size={16} /> {THEME_LABELS[option.value]}
                    </button>
                  ))}
                </div>
                <small>Automático segue o padrão do estabelecimento e do sistema.</small>
              </div>
              <div className="field">
                <span>Minha densidade</span>
                <div className="segmented" role="group" aria-label="Minha densidade">
                  <button
                    type="button"
                    className={preferences.density === null ? "segmented-active" : ""}
                    aria-pressed={preferences.density === null}
                    onClick={() =>
                      void savePersonal(
                        { density: null },
                        "Densidade do estabelecimento aplicada.",
                      )
                    }
                  >
                    Da casa
                  </button>
                  {(Object.keys(DENSITY_LABELS) as Density[]).map((density) => (
                    <button
                      key={density}
                      type="button"
                      className={preferences.density === density ? "segmented-active" : ""}
                      aria-pressed={preferences.density === density}
                      onClick={() =>
                        void savePersonal(
                          { density },
                          `Densidade ${DENSITY_LABELS[density].toLowerCase()} aplicada.`,
                        )
                      }
                    >
                      {DENSITY_LABELS[density]}
                    </button>
                  ))}
                </div>
                <small>“Da casa” acompanha a densidade do estabelecimento.</small>
              </div>
            </div>
            <Switch
              label="Menu lateral recolhido"
              hint="Deixa só os ícones na lateral (computador). Ctrl+K continua buscando tudo."
              checked={sidebarCollapsed}
              onChange={setSidebarCollapsed}
            />
            <p className="muted small-note">
              Atalho: <kbd className="kbd">Ctrl</kbd> + <kbd className="kbd">K</kbd>{" "}
              busca telas e ações de qualquer lugar.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
