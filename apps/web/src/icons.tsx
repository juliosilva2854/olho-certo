// Ícones SVG próprios do Olho Certo (traço arredondado, grade 24).
// Nenhum emoji/glyph como ícone: toda a navegação e ações usam este
// conjunto para manter peso e estilo consistentes nos dois temas.

import type { ReactNode } from "react";

export type IconName =
  | "home"
  | "pdv"
  | "kds"
  | "cash"
  | "catalog"
  | "salon"
  | "team"
  | "integrations"
  | "settings"
  | "admin"
  | "search"
  | "sun"
  | "moon"
  | "monitor"
  | "chevron-down"
  | "chevron-left"
  | "chevron-right"
  | "x"
  | "check"
  | "plus"
  | "minus"
  | "bell"
  | "receipt"
  | "qr"
  | "copy"
  | "edit"
  | "trash"
  | "refresh"
  | "logout"
  | "arrow-right"
  | "arrow-up"
  | "arrow-down"
  | "clock"
  | "lock"
  | "eye"
  | "palette"
  | "store"
  | "sliders"
  | "user"
  | "keyboard"
  | "collapse"
  | "expand"
  | "alert"
  | "info"
  | "printer"
  | "pix"
  | "card"
  | "sparkle"
  | "menu"
  | "camera"
  | "camera-off"
  | "users"
  | "bell-off"
  | "polygon"
  | "flask"
  | "cpu"
  | "delivery"
  | "box"
  | "wallet"
  | "pin"
  | "phone"
  | "download"
  | "trend"
  | "calendar";

const PATHS: Record<IconName, ReactNode> = {
  home: (
    <>
      <path d="M4 11.5 12 4l8 7.5" />
      <path d="M6.5 9.5V20h11V9.5" />
      <path d="M10 20v-5h4v5" />
    </>
  ),
  pdv: (
    <>
      <rect x="4" y="3.5" width="16" height="17" rx="2.5" />
      <path d="M8 8h8M8 12h.01M12 12h.01M16 12h.01M8 16h.01M12 16h.01M16 16h.01" />
    </>
  ),
  kds: (
    <>
      <path d="M12 3.5c.8 2.6-.6 4.2-1.9 5.7C8.7 10.8 8 12.3 8 14a4.5 4.5 0 0 0 9 0c0-1.2-.5-2.3-1.2-3.4-.4 1-1 1.7-2 2.1.6-3-.2-6.4-1.8-9.2Z" />
      <path d="M5 20.5h14" />
    </>
  ),
  cash: (
    <>
      <rect x="3.5" y="6" width="17" height="12" rx="2.5" />
      <path d="M3.5 10h17" />
      <path d="M7 15h4" />
    </>
  ),
  catalog: (
    <>
      <path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.7A1.7 1.7 0 0 0 5 19.7Z" />
      <path d="M5 19.5A1.5 1.5 0 0 1 6.5 18H19v3H6.5A1.5 1.5 0 0 1 5 19.5Z" />
      <path d="M9 7.5h6" />
    </>
  ),
  salon: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" rx="2" />
      <circle cx="17" cy="7" r="3.5" />
      <circle cx="7" cy="17" r="3.5" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="2" />
    </>
  ),
  team: (
    <>
      <circle cx="9" cy="8.5" r="3.5" />
      <path d="M3.5 20c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5" />
      <path d="M16 5.6a3.5 3.5 0 0 1 0 5.8M17.8 15.4c1.5.7 2.4 2.2 2.7 4.6" />
    </>
  ),
  integrations: (
    <>
      <path d="M9 3.5v4M15 3.5v4" />
      <path d="M6.5 7.5h11V12a5.5 5.5 0 0 1-11 0Z" />
      <path d="M12 17.5V21" />
    </>
  ),
  settings: (
    <>
      <path d="M5 7h9M18 7h1M5 12h3M12 12h7M5 17h11M20 17h-1" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="12" r="2" />
      <circle cx="18" cy="17" r="2" />
    </>
  ),
  admin: (
    <>
      <path d="M12 3.5 5 6v5c0 4.6 3 7.9 7 9.5 4-1.6 7-4.9 7-9.5V6Z" />
      <path d="m9 11.8 2.2 2.2L15.5 9.7" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.5 4.5" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4" />
    </>
  ),
  moon: <path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5Z" />,
  monitor: (
    <>
      <rect x="3.5" y="4.5" width="17" height="12" rx="2" />
      <path d="M9.5 20.5h5M12 16.5v4" />
    </>
  ),
  "chevron-down": <path d="m6 9.5 6 6 6-6" />,
  "chevron-left": <path d="m14.5 6-6 6 6 6" />,
  "chevron-right": <path d="m9.5 6 6 6-6 6" />,
  x: <path d="m6 6 12 12M18 6 6 18" />,
  check: <path d="m4.5 12.5 5 5 10-11" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  bell: (
    <>
      <path d="M6 16.5v-5a6 6 0 0 1 12 0v5l1.5 3h-15Z" />
      <path d="M10 21a2.2 2.2 0 0 0 4 0" />
    </>
  ),
  receipt: (
    <>
      <path d="M6 3.5h12V21l-2-1.6-2 1.6-2-1.6-2 1.6-2-1.6L6 21Z" />
      <path d="M9.5 8h5M9.5 12h5" />
    </>
  ),
  qr: (
    <>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
      <path d="M13.5 13.5h3v3h-3zM20 17v3h-3.5" />
    </>
  ),
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5" />
    </>
  ),
  edit: (
    <>
      <path d="M16.8 4.2a2.3 2.3 0 0 1 3.2 3.2L8.5 19 4 20.5 5.5 16Z" />
      <path d="m14.5 6.5 3 3" />
    </>
  ),
  trash: (
    <>
      <path d="M4.5 6.5h15M9.5 6V4a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2" />
      <path d="M6.5 6.5 7.4 20a1.5 1.5 0 0 0 1.5 1.4h6.2A1.5 1.5 0 0 0 16.6 20l.9-13.5" />
      <path d="M10 11v6M14 11v6" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 12a8 8 0 1 1-2.3-5.6" />
      <path d="M20.5 3.5v4h-4" />
    </>
  ),
  logout: (
    <>
      <path d="M14 4h3.5A1.5 1.5 0 0 1 19 5.5v13a1.5 1.5 0 0 1-1.5 1.5H14" />
      <path d="M10.5 8 6.5 12l4 4M6.5 12H15" />
    </>
  ),
  "arrow-right": <path d="M4.5 12h15M14 6l6 6-6 6" />,
  "arrow-up": <path d="M12 19.5v-15M6 10l6-6 6 6" />,
  "arrow-down": <path d="M12 4.5v15M6 14l6 6 6-6" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
      <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
      <path d="M12 14.5v2" />
    </>
  ),
  eye: (
    <>
      <path d="M3 12c2.5-4.8 5.5-7 9-7s6.5 2.2 9 7c-2.5 4.8-5.5 7-9 7s-6.5-2.2-9-7Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  palette: (
    <>
      <path d="M12 4a8 8 0 1 0 0 16c1.2 0 1.8-.9 1.8-1.8 0-.8-.5-1.3-.5-2 0-.9.7-1.5 1.7-1.5h1.6A3.9 3.9 0 0 0 20.5 10C20.2 6.7 16.5 4 12 4Z" />
      <path d="M7.5 10h.01M11 7.5h.01M15.5 9h.01" />
    </>
  ),
  store: (
    <>
      <path d="M4.5 9.5 6 4h12l1.5 5.5a3.2 3.2 0 0 1-6.3 1.2 3.4 3.4 0 0 1-2.4 0 3.2 3.2 0 0 1-6.3-1.2Z" />
      <path d="M5.5 13v7h13v-7M9.5 20v-4.5h5V20" />
    </>
  ),
  sliders: (
    <>
      <path d="M5 6.5h14M5 12h14M5 17.5h14" />
      <circle cx="9" cy="6.5" r="2" />
      <circle cx="15" cy="12" r="2" />
      <circle cx="8" cy="17.5" r="2" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="3.8" />
      <path d="M5 20.5c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" />
    </>
  ),
  keyboard: (
    <>
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <path d="M6.5 9.5h.01M10 9.5h.01M13.5 9.5h.01M17 9.5h.01M6.5 13h.01M17.5 13h.01M9.5 15.5h5" />
    </>
  ),
  collapse: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M9.5 4.5v15M16.5 9.5 14 12l2.5 2.5" />
    </>
  ),
  expand: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M9.5 4.5v15M13.5 9.5 16 12l-2.5 2.5" />
    </>
  ),
  alert: (
    <>
      <path d="M12 4 2.8 20h18.4Z" />
      <path d="M12 10v4.5M12 17.5h.01" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5M12 7.8h.01" />
    </>
  ),
  printer: (
    <>
      <path d="M7 8V3.5h10V8" />
      <rect x="4" y="8" width="16" height="8" rx="2" />
      <path d="M7 13.5h10v7H7z" />
    </>
  ),
  pix: (
    <>
      <rect x="7" y="7" width="10" height="10" rx="2.5" transform="rotate(45 12 12)" />
      <path d="M12 9.5v5M9.5 12h5" />
    </>
  ),
  card: (
    <>
      <rect x="3" y="5.5" width="18" height="13" rx="2.5" />
      <path d="M3 10h18M6.5 15h4" />
    </>
  ),
  sparkle: (
    <path d="M12 3.5 13.8 9l5.7 1.8-5.7 1.8L12 18l-1.8-5.4L4.5 10.8 10.2 9Z" />
  ),
  menu: <path d="M4.5 7h15M4.5 12h15M4.5 17h15" />,
  camera: (
    <>
      <rect x="3" y="7" width="12.5" height="10" rx="2.5" />
      <path d="m15.5 10.8 5-2.8v8l-5-2.8" />
      <circle cx="9.2" cy="12" r="2.4" />
    </>
  ),
  "camera-off": (
    <>
      <rect x="3" y="7" width="12.5" height="10" rx="2.5" />
      <path d="m15.5 10.8 5-2.8v8l-5-2.8" />
      <path d="m4 4 16 16" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8.5" r="3.5" />
      <path d="M3.5 20c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5" />
      <circle cx="17.5" cy="9.5" r="2.8" />
      <path d="M16.5 15.2c2 .3 3.5 1.9 4 4.3" />
    </>
  ),
  "bell-off": (
    <>
      <path d="M6 16.5v-5a6 6 0 0 1 9.3-5" />
      <path d="M18 13.5v3l1.5 3h-15l1.5-3" />
      <path d="M10 21a2.2 2.2 0 0 0 4 0" />
      <path d="m4 4 16 16" />
    </>
  ),
  polygon: (
    <>
      <path d="M8.5 4.5h7l4 6.5-4.5 8H9L4.5 11Z" />
      <path d="M8.5 4.5h.01M15.5 4.5h.01M19.5 11h.01M15 19h.01M9 19h.01M4.5 11h.01" />
    </>
  ),
  flask: (
    <>
      <path d="M10 3.5h4M10.8 3.5v5.2L5.4 18a2 2 0 0 0 1.8 3h9.6a2 2 0 0 0 1.8-3L13.2 8.7V3.5" />
      <path d="M7.8 14.5h8.4" />
    </>
  ),
  cpu: (
    <>
      <rect x="7" y="7" width="10" height="10" rx="2" />
      <rect x="10.2" y="10.2" width="3.6" height="3.6" rx="1" />
      <path d="M9.5 7V4M14.5 7V4M9.5 20v-3M14.5 20v-3M7 9.5H4M7 14.5H4M20 9.5h-3M20 14.5h-3" />
    </>
  ),
  delivery: (
    <>
      <rect x="2.8" y="3.5" width="6.7" height="6.7" rx="1.6" />
      <path d="M6.1 6.2v1.6M4.8 7h2.6" />
      <path d="M9.5 12.8h3.8l1.9 4.7h.4" />
      <path d="M16.8 4.8h2.1l1.1 7.4" />
      <path d="M6.4 17.5H4.2" />
      <circle cx="6.4" cy="17.8" r="2.7" />
      <circle cx="17.8" cy="17.8" r="2.7" />
    </>
  ),
  box: (
    <>
      <path d="M12 3.2 20 7v10l-8 3.8L4 17V7Z" />
      <path d="M4 7l8 3.8L20 7M12 10.8V20.8" />
      <path d="M8 5.1l8 3.8" />
    </>
  ),
  wallet: (
    <>
      <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5h11A1.5 1.5 0 0 1 19 6.5v2" />
      <rect x="3.5" y="7.5" width="17" height="11.5" rx="2.5" />
      <path d="M15.5 13.2h5v3h-5a1.5 1.5 0 0 1 0-3Z" />
      <path d="M17.2 14.7h.01" />
    </>
  ),
  pin: (
    <>
      <path d="M12 21s-6.5-5.4-6.5-10.3A6.5 6.5 0 0 1 12 4a6.5 6.5 0 0 1 6.5 6.7C18.5 15.6 12 21 12 21Z" />
      <circle cx="12" cy="10.6" r="2.3" />
    </>
  ),
  phone: (
    <path d="M6.6 3.8 9 3.5l1.4 4-1.8 1.6a12.5 12.5 0 0 0 6.3 6.3l1.6-1.8 4 1.4-.3 2.4a2 2 0 0 1-2.1 1.8C10.6 18.5 5.5 13.4 4.8 5.9a2 2 0 0 1 1.8-2.1Z" />
  ),
  download: (
    <>
      <path d="M12 4v11M7 10.5l5 5 5-5" />
      <path d="M4.5 19.5h15" />
    </>
  ),
  trend: (
    <>
      <path d="M4 19.5h16.5" />
      <path d="m4.5 15 5-5.5 3.5 3L18.5 6" />
      <path d="M14.5 5.8h4.2V10" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
      <path d="M3.5 9.8h17M8 3v4M16 3v4" />
      <path d="M7.5 13.5h.01M12 13.5h.01M16.5 13.5h.01M7.5 17h.01M12 17h.01" />
    </>
  ),
};

export function Icon({
  name,
  size = 20,
  className,
}: {
  name: IconName;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className ? `icon ${className}` : "icon"}
    >
      {PATHS[name]}
    </svg>
  );
}