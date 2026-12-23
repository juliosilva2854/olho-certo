// Configurações (fase 6): aparência e operação do estabelecimento
// (settings do tenant — só owner/manager edita, os demais veem em
// leitura) + preferências pessoais (tema/densidade de quem está logado).
// A cor de acento aplica na hora (prévia ao vivo) e salva em seguida.

import { useEffect, useRef, useState, type FormEvent } from "react";
import { errorMessage } from "../api";
import { useAuth } from "../auth";
import {
  ErrorState,
  SkeletonList,
  Switch,
  TenantAvatar,
  useToast,
} from "../components";
import { Icon, type IconName } from "../icons";
import { parsePercent } from "../lib";
import { useAppearance } from "../theme";
import {
  ACCENT_COLORS,
  ACCENT_LABELS,
  DENSITY_LABELS,
  THEME_LABELS,
  canWrite,
  type AccentColor,
  type Density,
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
  const [operationError, setOperationError] = useState<string | null>(null);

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
    setOperationError(null);
    await saveTenant(
      "operation",
      { serviceFeePercent: fee, suggestedTipPercent: tip },
      "Operação atualizada. A taxa padrão já vale no próximo fechamento.",
    );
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
              <div className="settings-preview-row">
                <button type="button" className="button button-primary button-small">
                  Fechar a conta
                </button>
                <button type="button" className="button button-secondary button-small">
                  Chamar garçom
                </button>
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
