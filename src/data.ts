export type IngId =
  | "bottom"
  | "patty"
  | "cheese"
  | "lettuce"
  | "tomato"
  | "onion"
  | "pickle"
  | "bacon"
  | "top";

export interface Ingredient {
  id: IngId;
  name: string;
  color: string;
  buyPrice: number;
  stackH: number;
}

export const INGREDIENTS: Ingredient[] = [
  { id: "bottom", name: "Alt Ekmek", color: "#d4a574", buyPrice: 2, stackH: 0.12 },
  { id: "patty", name: "Köfte", color: "#5c3a21", buyPrice: 8, stackH: 0.1 },
  { id: "cheese", name: "Peynir", color: "#f4c430", buyPrice: 4, stackH: 0.04 },
  { id: "lettuce", name: "Marul", color: "#4caf50", buyPrice: 3, stackH: 0.06 },
  { id: "tomato", name: "Domates", color: "#e53935", buyPrice: 3, stackH: 0.05 },
  { id: "onion", name: "Soğan", color: "#e8d5bc", buyPrice: 2, stackH: 0.04 },
  { id: "pickle", name: "Turşu", color: "#8bc34a", buyPrice: 3, stackH: 0.04 },
  { id: "bacon", name: "Pastırma", color: "#a0522d", buyPrice: 7, stackH: 0.05 },
  { id: "top", name: "Üst Ekmek", color: "#e8b86d", buyPrice: 2, stackH: 0.14 },
];

export const ING_MAP = Object.fromEntries(INGREDIENTS.map((i) => [i.id, i])) as Record<
  IngId,
  Ingredient
>;

export const RECIPES: { name: string; items: IngId[]; price: number; minDay: number }[] = [
  { name: "Sade", items: ["bottom", "patty", "top"], price: 35, minDay: 1 },
  { name: "Cheeseburger", items: ["bottom", "patty", "cheese", "top"], price: 45, minDay: 1 },
  { name: "Marullu", items: ["bottom", "patty", "lettuce", "top"], price: 42, minDay: 1 },
  { name: "Domatesli", items: ["bottom", "patty", "tomato", "top"], price: 42, minDay: 1 },
  {
    name: "Klasik",
    items: ["bottom", "patty", "cheese", "lettuce", "top"],
    price: 55,
    minDay: 1,
  },
  {
    name: "Çift Peynir",
    items: ["bottom", "patty", "cheese", "tomato", "top"],
    price: 58,
    minDay: 2,
  },
  {
    name: "Garden",
    items: ["bottom", "patty", "lettuce", "tomato", "top"],
    price: 56,
    minDay: 2,
  },
  {
    name: "Soğanlı",
    items: ["bottom", "patty", "onion", "top"],
    price: 44,
    minDay: 2,
  },
  {
    name: "Turşulu",
    items: ["bottom", "patty", "pickle", "cheese", "top"],
    price: 52,
    minDay: 3,
  },
  {
    name: "Bacon",
    items: ["bottom", "patty", "bacon", "cheese", "top"],
    price: 70,
    minDay: 3,
  },
  {
    name: "Full House",
    items: ["bottom", "patty", "cheese", "lettuce", "tomato", "top"],
    price: 75,
    minDay: 3,
  },
  {
    name: "Şef Özel",
    items: ["bottom", "patty", "bacon", "cheese", "onion", "lettuce", "top"],
    price: 95,
    minDay: 4,
  },
  {
    name: "Çift Köfte",
    items: ["bottom", "patty", "cheese", "patty", "lettuce", "top"],
    price: 90,
    minDay: 5,
  },
  {
    name: "Mega",
    items: ["bottom", "patty", "bacon", "cheese", "pickle", "onion", "tomato", "lettuce", "top"],
    price: 120,
    minDay: 6,
  },
];

export interface Upgrade {
  id: string;
  name: string;
  desc: string;
  cost: number;
  max: number;
  icon: string;
}

export const UPGRADES: Upgrade[] = [
  {
    id: "speed",
    name: "Hızlı Eller",
    desc: "Müşteri sabrı +%12 / seviye",
    cost: 200,
    max: 5,
    icon: "⚡",
  },
  {
    id: "queue",
    name: "Bekleme Alanı",
    desc: "Aynı anda +1 müşteri",
    cost: 350,
    max: 3,
    icon: "🪑",
  },
  {
    id: "tip",
    name: "Servis Kalitesi",
    desc: "Bahşiş +%15 / seviye",
    cost: 250,
    max: 5,
    icon: "⭐",
  },
  {
    id: "storage",
    name: "Depo Rafı",
    desc: "Malzeme stok limiti +15",
    cost: 180,
    max: 4,
    icon: "📦",
  },
  {
    id: "marketing",
    name: "Tabela",
    desc: "Müşteri geliş sıklığı artar",
    cost: 300,
    max: 4,
    icon: "📣",
  },
];

export const CUSTOMER_NAMES = [
  "Ayşe",
  "Mehmet",
  "Zeynep",
  "Can",
  "Elif",
  "Burak",
  "Deniz",
  "Ece",
  "Emre",
  "Selin",
  "Kaan",
  "İrem",
  "Mert",
  "Ceren",
  "Oğuz",
  "Naz",
];

export const SKIN_COLORS = [0xf5c6a0, 0xe0a878, 0xc68642, 0x8d5524, 0xffdbac];
export const SHIRT_COLORS = [0xe74c3c, 0x3498db, 0x9b59b6, 0x1abc9c, 0xe67e22, 0x2ecc71, 0x34495e];
export const HAIR_COLORS = [0x2c1810, 0x5c3317, 0xd4a017, 0x1a1a1a, 0x8b4513, 0xc0c0c0];

export function stockLimit(storageLevel: number): number {
  return 25 + storageLevel * 15;
}

export function maxQueue(queueLevel: number): number {
  return 2 + queueLevel;
}

export function patienceSec(day: number, speedLevel: number): number {
  const base = Math.max(14, 26 - day * 1.1);
  return base * (1 + speedLevel * 0.12);
}

export function spawnInterval(day: number, marketingLevel: number): number {
  const base = Math.max(2.2, 5.5 - day * 0.25);
  return base * (1 - marketingLevel * 0.08);
}

export function tipMult(tipLevel: number): number {
  return 1 + tipLevel * 0.15;
}

export function pickRecipe(day: number) {
  const pool = RECIPES.filter((r) => r.minDay <= day);
  return pool[Math.floor(Math.random() * pool.length)];
}

export function dayQuestTarget(day: number): number {
  return 6 + Math.floor(day * 1.5);
}
