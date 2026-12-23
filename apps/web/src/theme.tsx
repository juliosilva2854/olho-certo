// Aparência (fase 6): tema, densidade e cor de acento.
//
// Precedência do tema: preferência do usuário > padrão do tenant >
// automático (prefers-color-scheme). "Automático" na preferência do
// usuário significa "seguir o padrão do estabelecimento"; se o tenant
// também estiver em automático, vale o sistema operacional.
// Densidade: preferência pessoal (quando definida) > tenant > confortável.
// A cor de acento é sempre a do tenant (tinge interface e cardápio QR).
//
// O resultado resolvido é aplicado em <html data-theme data-accent
// data-density> e cacheado em localStorage: o script inline do
// index.html relê o cache antes do primeiro paint (sem flash).
// Falha ao buscar settings/preferences (ex.: API antiga) não quebra a
// interface: cai nos padrões (verde, automático, confortável, taxa 10%).

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useAuth } from "./auth";
import {
  getMyPreferences,
  getTenantSettings,
  updateMyPreferences,
  updateTenantSettings,
} from "./resources";
import type {
  AccentColor,
  Density,
  TenantSettings,
  TenantSettingsPatch,
  ThemeMode,
  UserPreferences,
  UserPreferencesPatch,
} from "./types";

export const APPEARANCE_CACHE_KEY = "olho-certo.appearance";

export type ResolvedTheme = "light" | "dark";

interface AppearanceState {
  /** Settings do tenant ativo (null enquanto carrega ou se falhar). */
  settings: TenantSettings | null;
  settingsError: string | null;
  reloadSettings: () => Promise<void>;
  /** Preferências pessoais (null enquanto carrega ou se falhar). */
  preferences: UserPreferences | null;
  preferencesError: string | null;
  reloadPreferences: () => Promise<void>;
  resolvedTheme: ResolvedTheme;
  accent: AccentColor;
  density: Density;
  sidebarCollapsed: boolean;
  /** PUT parcial nas settings + aplica na hora. Lança em erro. */
  saveSettings: (patch: TenantSettingsPatch) => Promise<TenantSettings>;
  /** PUT parcial nas preferências + aplica na hora. Lança em erro. */
  savePreferences: (
    patch: UserPreferencesPatch,
  ) => Promise<UserPreferences>;
  setSidebarCollapsed: (collapsed: boolean) => void;
}

const AppearanceContext = createContext<AppearanceState | null>(null);

function systemPrefersDark(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

interface CachedAppearance {
  theme: ResolvedTheme;
  accent: AccentColor;
  density: Density;
}

function readCache(): CachedAppearance | null {
  try {
    const raw = localStorage.getItem(APPEARANCE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedAppearance>;
    if (parsed.theme !== "light" && parsed.theme !== "dark") return null;
    return {
      theme: parsed.theme,
      accent: (parsed.accent as AccentColor) ?? "verde",
      density: parsed.density === "compact" ? "compact" : "comfortable",
    };
  } catch {
    return null;
  }
}

function applyToDocument(appearance: CachedAppearance) {
  const root = document.documentElement;
  root.dataset.theme = appearance.theme;
  root.dataset.accent = appearance.accent;
  root.dataset.density = appearance.density;
  root.style.colorScheme = appearance.theme;
  try {
    localStorage.setItem(APPEARANCE_CACHE_KEY, JSON.stringify(appearance));
  } catch {
    // Cache é só anti-flash; sem ele a interface continua igual.
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute(
      "content",
      appearance.theme === "dark" ? "#171310" : "#faf6ef",
    );
  }
}

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const { status, activeTenant } = useAuth();
  const tenantId = activeTenant?.id ?? null;

  const [settings, setSettings] = useState<TenantSettings | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [preferences, setPreferences] = useState<UserPreferences | null>(
    null,
  );
  const [preferencesError, setPreferencesError] = useState<string | null>(
    null,
  );
  const [systemDark, setSystemDark] = useState(systemPrefersDark);
  // Acento em prévia (Configurações): aplica antes do PUT confirmar.
  const [accentPreview, setAccentPreview] = useState<AccentColor | null>(
    null,
  );

  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  // Preferências pessoais: busca ao autenticar, limpa ao sair.
  const reloadPreferences = useCallback(async () => {
    try {
      setPreferences(await getMyPreferences());
      setPreferencesError(null);
    } catch (err) {
      setPreferencesError(
        err instanceof Error ? err.message : "Não deu para carregar.",
      );
    }
  }, []);

  useEffect(() => {
    if (status === "authenticated") {
      void reloadPreferences();
    } else if (status === "anonymous") {
      setPreferences(null);
      setPreferencesError(null);
    }
  }, [status, reloadPreferences]);

  // Settings do tenant ativo. Ao trocar de tenant, mantém o acento
  // anterior até o novo chegar (evita piscar verde no meio da troca).
  const settingsTenantRef = useRef<string | null>(null);
  const reloadSettings = useCallback(async () => {
    if (!tenantId) return;
    try {
      const loaded = await getTenantSettings(tenantId);
      if (settingsTenantRef.current !== tenantId) return;
      setSettings(loaded);
      setSettingsError(null);
    } catch (err) {
      if (settingsTenantRef.current !== tenantId) return;
      setSettings(null);
      setSettingsError(
        err instanceof Error ? err.message : "Não deu para carregar.",
      );
    }
  }, [tenantId]);

  useEffect(() => {
    settingsTenantRef.current = tenantId;
    setAccentPreview(null);
    if (!tenantId) {
      setSettings(null);
      setSettingsError(null);
      return;
    }
    void reloadSettings();
  }, [tenantId, reloadSettings]);

  const themeMode: ThemeMode =
    preferences && preferences.theme !== "auto"
      ? preferences.theme
      : settings && settings.defaultTheme !== "auto"
        ? settings.defaultTheme
        : "auto";
  const resolvedTheme: ResolvedTheme =
    themeMode === "auto" ? (systemDark ? "dark" : "light") : themeMode;
  const accent: AccentColor =
    accentPreview ?? settings?.accentColor ?? readCache()?.accent ?? "verde";
  const density: Density =
    preferences?.density ?? settings?.density ?? "comfortable";

  // Sem tenant/settings ainda (auth, escolha de tenant): mantém o que o
  // cache anti-flash aplicou em vez de resetar para verde/claro.
  const hasContext = settings !== null || preferences !== null;
  useEffect(() => {
    if (!hasContext && status !== "anonymous") return;
    applyToDocument({
      theme: resolvedTheme,
      accent: settings || accentPreview ? accent : (readCache()?.accent ?? accent),
      density,
    });
  }, [resolvedTheme, accent, density, hasContext, status, settings, accentPreview]);

  const saveSettings = useCallback(
    async (patch: TenantSettingsPatch) => {
      if (!tenantId) throw new Error("Nenhum estabelecimento ativo.");
      if (patch.accentColor) setAccentPreview(patch.accentColor);
      try {
        const saved = await updateTenantSettings(tenantId, patch);
        if (settingsTenantRef.current === tenantId) {
          setSettings(saved);
          setSettingsError(null);
        }
        return saved;
      } finally {
        setAccentPreview(null);
      }
    },
    [tenantId],
  );

  const savePreferences = useCallback(
    async (patch: UserPreferencesPatch) => {
      // Otimista: tema/densidade/menu respondem na hora do clique.
      // Se o PUT falhar, o estado local fica (vale nesta sessão) e o
      // erro sobe para quem chamou avisar.
      setPreferences((current) => ({
        theme: "auto",
        density: null,
        sidebarCollapsed: false,
        ...current,
        ...patch,
      }));
      const saved = await updateMyPreferences(patch);
      setPreferences(saved);
      setPreferencesError(null);
      return saved;
    },
    [],
  );

  const setSidebarCollapsed = useCallback(
    (collapsed: boolean) => {
      void savePreferences({ sidebarCollapsed: collapsed }).catch(() => {
        // Recolher o menu nunca pode travar a operação: se o PUT
        // falhar, o estado local já refletiu a escolha nesta sessão.
      });
    },
    [savePreferences],
  );

  // Settings só são expostas se forem do tenant ativo: na troca de
  // estabelecimento, nome/logo/taxa do anterior não vazam para o novo
  // (o acento, esse sim, mantém continuidade até o novo carregar).
  const currentSettings =
    settings && settings.tenantId === tenantId ? settings : null;

  const value = useMemo<AppearanceState>(
    () => ({
      settings: currentSettings,
      settingsError,
      reloadSettings,
      preferences,
      preferencesError,
      reloadPreferences,
      resolvedTheme,
      accent,
      density,
      sidebarCollapsed: preferences?.sidebarCollapsed ?? false,
      saveSettings,
      savePreferences,
      setSidebarCollapsed,
    }),
    [
      currentSettings,
      settingsError,
      reloadSettings,
      preferences,
      preferencesError,
      reloadPreferences,
      resolvedTheme,
      accent,
      density,
      saveSettings,
      savePreferences,
      setSidebarCollapsed,
    ],
  );

  return (
    <AppearanceContext.Provider value={value}>
      {children}
    </AppearanceContext.Provider>
  );
}

export function useAppearance(): AppearanceState {
  const ctx = useContext(AppearanceContext);
  if (!ctx) throw new Error("useAppearance fora do AppearanceProvider");
  return ctx;
}
