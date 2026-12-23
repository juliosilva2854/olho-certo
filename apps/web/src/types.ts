// Tipos do contrato da API (fases 1 e 2). Ver docs/arquitetura.md.

export type Role = "owner" | "manager" | "cashier" | "waiter" | "kitchen";

export interface User {
  id: string;
  name: string;
  email: string;
}

export interface Tenant {
  id: string;
  name: string;
  slug: string;
  role: Role;
}

export interface Member {
  user: User;
  role: Role;
  joinedAt?: string;
}

export interface Category {
  id: string;
  name: string;
  sortOrder: number;
  active: boolean;
  productCount: number;
}

export type Station = "kitchen" | "bar" | "counter" | "none";

export interface Product {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  priceCents: number;
  station: Station;
  active: boolean;
}

export interface Area {
  id: string;
  name: string;
  sortOrder: number;
}

export type TableShape = "square" | "round" | "rectangle" | "counter";

export type TableStatus =
  | "free"
  | "occupied"
  | "waiting_service"
  | "waiting_order"
  | "bill_requested"
  | "reserved"
  | "cleaning";

export interface DiningTable {
  id: string;
  areaId: string;
  label: string;
  seats: number;
  shape: TableShape;
  /** Posição no mapa do salão, percentual 0–100. */
  posX: number;
  posY: number;
  status: TableStatus;
  active: boolean;
}

export const ROLE_LABELS: Record<Role, string> = {
  owner: "Dono",
  manager: "Gerente",
  cashier: "Caixa",
  waiter: "Garçom",
  kitchen: "Cozinha",
};

export const STATION_LABELS: Record<Station, string> = {
  kitchen: "Cozinha",
  bar: "Bar",
  counter: "Balcão",
  none: "Nenhuma",
};

export const SHAPE_LABELS: Record<TableShape, string> = {
  square: "Quadrada",
  round: "Redonda",
  rectangle: "Retangular",
  counter: "Balcão",
};

export const STATUS_LABELS: Record<TableStatus, string> = {
  free: "Livre",
  occupied: "Ocupada",
  waiting_service: "Esperando atendimento",
  waiting_order: "Esperando pedido",
  bill_requested: "Conta pedida",
  reserved: "Reservada",
  cleaning: "Limpeza",
};

/** Ordem de exibição na legenda do mapa. */
export const STATUS_ORDER: TableStatus[] = [
  "free",
  "occupied",
  "waiting_service",
  "waiting_order",
  "bill_requested",
  "reserved",
  "cleaning",
];

/** Só dono/gerente escreve; os demais papéis veem em modo leitura. */
export function canWrite(role: Role | undefined): boolean {
  return role === "owner" || role === "manager";
}
