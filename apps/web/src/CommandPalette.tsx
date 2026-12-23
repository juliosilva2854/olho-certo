// Command palette (Ctrl/Cmd+K): buscar telas e ações comuns e navegar
// só pelo teclado (setas + Enter, Esc fecha). As ações são montadas no
// App (que conhece navegação, tenants e tema); aqui só busca/teclado.

import { useEffect, useMemo, useRef, useState } from "react";
import { useDialogFocus } from "./components";
import { Icon, type IconName } from "./icons";

export interface PaletteAction {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: IconName;
  keywords?: string;
  run: () => void;
}

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

export function CommandPalette({
  actions,
  onClose,
}: {
  actions: PaletteAction[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const dialogRef = useDialogFocus<HTMLDivElement>(onClose, {
    initialFocusSelector: "input",
  });
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  const filtered = useMemo(() => {
    const term = normalize(query.trim());
    if (!term) return actions;
    return actions.filter((action) =>
      normalize(`${action.label} ${action.hint ?? ""} ${action.keywords ?? ""}`).includes(
        term,
      ),
    );
  }, [actions, query]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-palette-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  function runAction(action: PaletteAction | undefined) {
    if (!action) return;
    onClose();
    action.run();
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => Math.min(filtered.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      runAction(filtered[activeIndex]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  }

  let lastGroup = "";

  return (
    <div
      className="palette-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Buscar telas e ações"
      >
        <div className="palette-search">
          <Icon name="search" size={21} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Buscar tela ou ação… (ex.: caixa, tema, nova mesa)"
            aria-label="Buscar tela ou ação"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={
              filtered[activeIndex]
                ? `palette-item-${filtered[activeIndex].id}`
                : undefined
            }
          />
          <kbd className="kbd">Esc</kbd>
        </div>

        {filtered.length === 0 ? (
          <p className="palette-empty">
            Nada encontrado para “{query}”. Tente “PDV”, “caixa” ou “tema”.
          </p>
        ) : (
          <ul className="palette-list" id="palette-list" role="listbox" ref={listRef}>
            {filtered.map((action, index) => {
              const showGroup = action.group !== lastGroup;
              lastGroup = action.group;
              return (
                <li key={action.id}>
                  {showGroup && (
                    <div className="palette-group-label" aria-hidden="true">
                      {action.group}
                    </div>
                  )}
                  <button
                    type="button"
                    id={`palette-item-${action.id}`}
                    data-palette-index={index}
                    role="option"
                    aria-selected={index === activeIndex}
                    className={`palette-item${index === activeIndex ? " palette-item-active" : ""}`}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => runAction(action)}
                  >
                    <Icon name={action.icon} size={20} />
                    <span className="palette-item-text">
                      {action.label}
                      {action.hint && <small>{action.hint}</small>}
                    </span>
                    {index === activeIndex && (
                      <Icon name="arrow-right" size={17} />
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        <div className="palette-footer" aria-hidden="true">
          <span>
            <kbd className="kbd">↑</kbd>
            <kbd className="kbd">↓</kbd> navegar
          </span>
          <span>
            <kbd className="kbd">Enter</kbd> abrir
          </span>
          <span>
            <kbd className="kbd">Ctrl</kbd>+<kbd className="kbd">K</kbd> buscar
          </span>
        </div>
      </div>
    </div>
  );
}

/** Diálogo com os atalhos documentados na interface. */
export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const dialogRef = useDialogFocus<HTMLDivElement>(onClose);
  const rows: { label: string; keys: string[] }[] = [
    { label: "Buscar telas e ações", keys: ["Ctrl", "K"] },
    { label: "Navegar nos resultados da busca", keys: ["↑", "↓"] },
    { label: "Abrir o item selecionado", keys: ["Enter"] },
    { label: "Fechar janela, menu ou busca", keys: ["Esc"] },
  ];
  return (
    <div
      className="palette-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Atalhos de teclado"
        style={{ width: "min(460px, 100%)", padding: 24 }}
      >
        <h2 style={{ marginBottom: 8 }}>Atalhos de teclado</h2>
        <p className="muted" style={{ marginBottom: 10 }}>
          Poucos e sem conflito com a operação: o resto é toque e clique.
        </p>
        <div className="shortcuts-list">
          {rows.map((row) => (
            <div key={row.label} className="shortcuts-row">
              <span>{row.label}</span>
              <span className="shortcuts-keys">
                {row.keys.map((key, i) => (
                  <span key={key}>
                    {i > 0 && "+ "}
                    <kbd className="kbd">{key}</kbd>
                  </span>
                ))}
              </span>
            </div>
          ))}
        </div>
        <div className="modal-actions" style={{ marginTop: 18 }}>
          <button type="button" className="button button-primary" onClick={onClose} autoFocus>
            Entendi
          </button>
        </div>
      </div>
    </div>
  );
}
