import { useCallback, useEffect, useState } from "react";
import { errorMessage } from "../api";
import { useAuth } from "../auth";
import { ErrorState, Loading } from "../components";
import {
  listAreas,
  listCategories,
  listProducts,
  listTables,
} from "../resources";
import { ROLE_LABELS, STATUS_LABELS, STATUS_ORDER, type TableStatus } from "../types";
import type { Page } from "../App";

interface Summary {
  categories: number;
  products: number;
  activeProducts: number;
  areas: number;
  tables: number;
  byStatus: Partial<Record<TableStatus, number>>;
}

export function HomePage({ onNavigate }: { onNavigate: (page: Page) => void }) {
  const { user, activeTenant } = useAuth();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeTenant) return;
    setError(null);
    try {
      const [categories, products, areas, tables] = await Promise.all([
        listCategories(activeTenant.id),
        listProducts(activeTenant.id),
        listAreas(activeTenant.id),
        listTables(activeTenant.id),
      ]);
      const byStatus: Summary["byStatus"] = {};
      for (const table of tables) {
        byStatus[table.status] = (byStatus[table.status] ?? 0) + 1;
      }
      setSummary({
        categories: categories.length,
        products: products.length,
        activeProducts: products.filter((p) => p.active).length,
        areas: areas.length,
        tables: tables.length,
        byStatus,
      });
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [activeTenant]);

  useEffect(() => {
    setSummary(null);
    void load();
  }, [load]);

  if (!activeTenant) return null;

  const firstName = user?.name.split(/\s+/)[0] ?? "";

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>Olá, {firstName}</h1>
          <p className="page-subtitle">
            {activeTenant.name} · você é {ROLE_LABELS[activeTenant.role].toLowerCase()} aqui
          </p>
        </div>
      </header>

      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !summary ? (
        <Loading label="Carregando o resumo do estabelecimento…" />
      ) : (
        <>
          <div className="summary-grid">
            <button type="button" className="summary-card" onClick={() => onNavigate("catalog")}>
              <span className="summary-number">{summary.categories}</span>
              <span className="summary-label">Categorias</span>
            </button>
            <button type="button" className="summary-card" onClick={() => onNavigate("catalog")}>
              <span className="summary-number">{summary.products}</span>
              <span className="summary-label">
                Produtos ({summary.activeProducts} ativos)
              </span>
            </button>
            <button type="button" className="summary-card" onClick={() => onNavigate("salon")}>
              <span className="summary-number">{summary.areas}</span>
              <span className="summary-label">Áreas do salão</span>
            </button>
            <button type="button" className="summary-card" onClick={() => onNavigate("salon")}>
              <span className="summary-number">{summary.tables}</span>
              <span className="summary-label">Mesas</span>
            </button>
          </div>

          <section className="card">
            <h2>Mesas agora</h2>
            {summary.tables === 0 ? (
              <p className="muted">
                Nenhuma mesa cadastrada ainda. Monte o mapa do salão para ver o
                status de cada mesa aqui.
              </p>
            ) : (
              <ul className="status-summary">
                {STATUS_ORDER.filter((s) => (summary.byStatus[s] ?? 0) > 0).map(
                  (status) => (
                    <li key={status}>
                      <span className={`status-dot status-${status}`} aria-hidden="true" />
                      {STATUS_LABELS[status]}
                      <strong>{summary.byStatus[status]}</strong>
                    </li>
                  ),
                )}
              </ul>
            )}
          </section>

          {(summary.categories === 0 || summary.areas === 0) && (
            <section className="card next-steps">
              <h2>Primeiros passos</h2>
              <ol>
                <li className={summary.categories > 0 ? "done" : undefined}>
                  Crie as categorias e produtos do cardápio em <strong>Catálogo</strong>.
                </li>
                <li className={summary.areas > 0 ? "done" : undefined}>
                  Desenhe as áreas e mesas em <strong>Salão</strong> (arraste para posicionar).
                </li>
                <li>
                  Convide a equipe em <strong>Equipe</strong> pelo e-mail de quem já tem conta.
                </li>
              </ol>
            </section>
          )}
        </>
      )}
    </div>
  );
}
