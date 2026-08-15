import {
  type IngId,
  INGREDIENTS,
  dayQuestTarget,
  maxQueue,
  patienceSec,
  pickRecipe,
  spawnInterval,
  stockLimit,
  tipMult,
  CUSTOMER_NAMES,
  SKIN_COLORS,
  SHIRT_COLORS,
  HAIR_COLORS,
} from "./data";

export type Phase = "menu" | "play" | "dayend" | "gameover";

export interface Customer {
  id: number;
  name: string;
  recipe: IngId[];
  recipeName: string;
  price: number;
  patience: number;
  maxPatience: number;
  skin: number;
  shirt: number;
  hair: number;
  slot: number;
  leaving: boolean;
  leaveReason: "served" | "wrong" | "timeout" | "dismiss" | null;
  departed?: boolean;
}

export interface GameState {
  phase: Phase;
  open: boolean;
  day: number;
  hour: number;
  minute: number;
  money: number;
  rep: number;
  score: number;
  servedToday: number;
  questTarget: number;
  wrongToday: number;
  tipsToday: number;
  revenueToday: number;
  combo: number;
  bestCombo: number;
  stock: Record<IngId, number>;
  upgrades: Record<string, number>;
  customers: Customer[];
  activeId: number | null;
  build: IngId[];
  spawnTimer: number;
  nextCustomerId: number;
  clockAcc: number;
  daySeconds: number;
  /* persistent stats */
  totalServed: number;
  totalRevenue: number;
}

function emptyStock(): Record<IngId, number> {
  const s = {} as Record<IngId, number>;
  for (const ing of INGREDIENTS) s[ing.id] = 12;
  s.bottom = 18;
  s.top = 18;
  s.patty = 14;
  return s;
}

function emptyUpgrades(): Record<string, number> {
  return { speed: 0, queue: 0, tip: 0, storage: 0, marketing: 0 };
}

export function createState(): GameState {
  return {
    phase: "menu",
    open: true,
    day: 1,
    hour: 10,
    minute: 0,
    money: 150,
    rep: 3.0,
    score: 0,
    servedToday: 0,
    questTarget: dayQuestTarget(1),
    wrongToday: 0,
    tipsToday: 0,
    revenueToday: 0,
    combo: 0,
    bestCombo: 0,
    stock: emptyStock(),
    upgrades: emptyUpgrades(),
    customers: [],
    activeId: null,
    build: [],
    spawnTimer: 1.2,
    nextCustomerId: 1,
    clockAcc: 0,
    daySeconds: 0,
    totalServed: 0,
    totalRevenue: 0,
  };
}

export function startGame(s: GameState) {
  Object.assign(s, createState());
  s.phase = "play";
  s.open = true;
  spawnCustomer(s);
}

export function nextDay(s: GameState) {
  s.day += 1;
  s.hour = 10;
  s.minute = 0;
  s.servedToday = 0;
  s.wrongToday = 0;
  s.tipsToday = 0;
  s.revenueToday = 0;
  s.questTarget = dayQuestTarget(s.day);
  s.customers = [];
  s.activeId = null;
  s.build = [];
  s.spawnTimer = 1.5;
  s.daySeconds = 0;
  s.combo = 0;
  s.phase = "play";
  s.open = true;
  spawnCustomer(s);
}

function randPick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function spawnCustomer(s: GameState): boolean {
  if (!s.open || s.phase !== "play") return false;
  if (s.servedToday + s.customers.length >= s.questTarget) return false;
  const cap = maxQueue(s.upgrades.queue);
  if (s.customers.filter((c) => !c.leaving).length >= cap) return false;

  const used = new Set(s.customers.map((c) => c.slot));
  let slot = 0;
  while (used.has(slot) && slot < cap) slot++;
  if (slot >= cap) return false;

  const recipe = pickRecipe(s.day);
  const maxP = patienceSec(s.day, s.upgrades.speed) * (0.9 + Math.random() * 0.25);
  const c: Customer = {
    id: s.nextCustomerId++,
    name: randPick(CUSTOMER_NAMES),
    recipe: recipe.items.slice(),
    recipeName: recipe.name,
    price: recipe.price,
    patience: maxP,
    maxPatience: maxP,
    skin: randPick(SKIN_COLORS),
    shirt: randPick(SHIRT_COLORS),
    hair: randPick(HAIR_COLORS),
    slot,
    leaving: false,
    leaveReason: null,
  };
  s.customers.push(c);
  if (s.activeId === null) s.activeId = c.id;
  return true;
}

export function getActive(s: GameState): Customer | null {
  if (s.activeId === null) return null;
  return s.customers.find((c) => c.id === s.activeId && !c.leaving) ?? null;
}

export function setActive(s: GameState, id: number) {
  const c = s.customers.find((x) => x.id === id && !x.leaving);
  if (c) {
    s.activeId = id;
    s.build = [];
  }
}

export function addIngredient(s: GameState, id: IngId): string | null {
  const active = getActive(s);
  if (!active) return "Müşteri yok";
  if (s.build.length >= 12) return "Burger çok yüksek";
  if (s.build.length === 0 && id !== "bottom") return "Önce alt ekmek";
  if (s.build.includes("top")) return "Üst ekmek zaten var";
  if (s.stock[id] <= 0) return "Stok yok: " + id;
  s.stock[id] -= 1;
  s.build.push(id);
  return null;
}

export function trashBuild(s: GameState) {
  s.build = [];
}

function arraysEq(a: IngId[], b: IngId[]) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export type ServeResult =
  | { ok: true; pay: number; tip: number; total: number }
  | { ok: false; reason: string };

export function serve(s: GameState): ServeResult {
  const c = getActive(s);
  if (!c) return { ok: false, reason: "Müşteri yok" };
  if (s.build.length === 0) return { ok: false, reason: "Burger boş" };

  if (!arraysEq(s.build, c.recipe)) {
    s.combo = 0;
    s.wrongToday += 1;
    s.rep = Math.max(0.5, +(s.rep - 0.15).toFixed(2));
    c.leaving = true;
    c.leaveReason = "wrong";
    s.build = [];
    pickNextActive(s);
    return { ok: false, reason: "Yanlış sipariş!" };
  }

  const speed = c.patience / c.maxPatience;
  const tipBase = Math.floor(c.price * 0.25 * speed * tipMult(s.upgrades.tip));
  const comboBonus = s.combo * 3;
  const tip = tipBase + comboBonus;
  const total = c.price + tip;

  s.money += total;
  s.score += total + Math.floor(speed * 20);
  s.revenueToday += c.price;
  s.tipsToday += tip;
  s.servedToday += 1;
  s.totalServed += 1;
  s.totalRevenue += total;
  s.combo += 1;
  s.bestCombo = Math.max(s.bestCombo, s.combo);
  s.rep = Math.min(5, +(s.rep + 0.05 + speed * 0.05).toFixed(2));

  c.leaving = true;
  c.leaveReason = "served";
  s.build = [];
  pickNextActive(s);
  return { ok: true, pay: c.price, tip, total };
}

export function dismiss(s: GameState) {
  const c = getActive(s);
  if (!c) return;
  s.combo = 0;
  s.rep = Math.max(0.5, +(s.rep - 0.1).toFixed(2));
  c.leaving = true;
  c.leaveReason = "dismiss";
  s.build = [];
  pickNextActive(s);
}

function pickNextActive(s: GameState) {
  const next = s.customers.find((c) => !c.leaving);
  s.activeId = next ? next.id : null;
}

export function buyStock(s: GameState, id: IngId, amount: number): string | null {
  const ing = INGREDIENTS.find((x) => x.id === id)!;
  const limit = stockLimit(s.upgrades.storage);
  const can = Math.min(amount, limit - s.stock[id]);
  if (can <= 0) return "Depo dolu";
  const cost = ing.buyPrice * can;
  if (s.money < cost) return "Yetersiz bakiye";
  s.money -= cost;
  s.stock[id] += can;
  return null;
}

export function buyUpgrade(s: GameState, id: string): string | null {
  const bases: Record<string, { cost: number; max: number }> = {
    speed: { cost: 200, max: 5 },
    queue: { cost: 350, max: 3 },
    tip: { cost: 250, max: 5 },
    storage: { cost: 180, max: 4 },
    marketing: { cost: 300, max: 4 },
  };
  const def = bases[id];
  if (!def) return "Yok";
  const lvl = s.upgrades[id] ?? 0;
  if (lvl >= def.max) return "Maks seviye";
  const cost = Math.floor(def.cost * Math.pow(1.55, lvl));
  if (s.money < cost) return "Yetersiz bakiye";
  s.money -= cost;
  s.upgrades[id] = lvl + 1;
  return null;
}

export function upgradeCost(id: string, lvl: number): number {
  const base: Record<string, number> = {
    speed: 200,
    queue: 350,
    tip: 250,
    storage: 180,
    marketing: 300,
  };
  return Math.floor((base[id] ?? 200) * Math.pow(1.55, lvl));
}

export function toggleOpen(s: GameState) {
  s.open = !s.open;
}

export function removeLeftCustomers(s: GameState) {
  s.customers = s.customers.filter((c) => !c.leaving || c.leaveReason === null || !c.departed);
}

export function tick(s: GameState, dt: number): { events: string[] } {
  const events: string[] = [];
  if (s.phase !== "play") return { events };

  s.clockAcc += dt;
  s.daySeconds += dt;
  while (s.clockAcc >= 0.55) {
    s.clockAcc -= 0.55;
    s.minute += 1;
    if (s.minute >= 60) {
      s.minute = 0;
      s.hour += 1;
    }
  }

  if (s.hour >= 22 || (s.servedToday >= s.questTarget && s.customers.every((c) => c.leaving))) {
    endDay(s);
    events.push("dayend");
    return { events };
  }

  if (s.open) {
    s.spawnTimer -= dt;
    if (s.spawnTimer <= 0) {
      if (spawnCustomer(s)) events.push("spawn");
      s.spawnTimer = spawnInterval(s.day, s.upgrades.marketing) * (0.75 + Math.random() * 0.5);
    }
  }

  for (const c of s.customers) {
    if (c.leaving) continue;
    c.patience -= dt;
    if (c.patience <= 0) {
      c.patience = 0;
      c.leaving = true;
      c.leaveReason = "timeout";
      s.combo = 0;
      s.wrongToday += 1;
      s.rep = Math.max(0.5, +(s.rep - 0.25).toFixed(2));
      if (s.activeId === c.id) {
        s.build = [];
        pickNextActive(s);
      }
      events.push("timeout:" + c.name);
    }
  }

  if (s.rep < 1.0 && s.wrongToday >= 5) {
    s.phase = "gameover";
    events.push("gameover");
  }

  return { events };
}

function endDay(s: GameState) {
  const bonus = s.servedToday * 8 + Math.floor(s.rep * 20) + s.combo * 5;
  s.money += bonus;
  s.score += bonus;
  s.customers = [];
  s.activeId = null;
  s.build = [];
  s.phase = "dayend";
  s.open = false;
}

export function formatMoney(n: number): string {
  return Math.floor(n).toLocaleString("tr-TR");
}

export function formatClock(h: number, m: number): string {
  return String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0");
}

export function moodOf(c: Customer): "happy" | "ok" | "mad" {
  const r = c.patience / c.maxPatience;
  if (r > 0.55) return "happy";
  if (r > 0.25) return "ok";
  return "mad";
}

/* ── Save / Load ── */

const SAVE_KEY = "hamburgerci_save";

interface SaveData {
  day: number;
  money: number;
  rep: number;
  score: number;
  bestCombo: number;
  stock: Record<IngId, number>;
  upgrades: Record<string, number>;
  totalServed: number;
  totalRevenue: number;
  savedAt: number;
}

export function saveGame(s: GameState): void {
  const data: SaveData = {
    day: s.day,
    money: s.money,
    rep: s.rep,
    score: s.score,
    bestCombo: s.bestCombo,
    stock: { ...s.stock },
    upgrades: { ...s.upgrades },
    totalServed: s.totalServed,
    totalRevenue: s.totalRevenue,
    savedAt: Date.now(),
  };
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(data));
  } catch {
    /* storage full or unavailable */
  }
}

export function loadGame(s: GameState): boolean {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return false;
    const d: SaveData = JSON.parse(raw);
    if (!d || typeof d.day !== "number") return false;
    s.day = d.day;
    s.money = d.money;
    s.rep = d.rep ?? 3;
    s.score = d.score ?? 0;
    s.bestCombo = d.bestCombo ?? 0;
    if (d.stock) {
      for (const k of Object.keys(d.stock) as IngId[]) {
        if (k in s.stock) s.stock[k] = d.stock[k];
      }
    }
    if (d.upgrades) {
      for (const k of Object.keys(d.upgrades)) {
        s.upgrades[k] = d.upgrades[k];
      }
    }
    s.totalServed = d.totalServed ?? 0;
    s.totalRevenue = d.totalRevenue ?? 0;
    s.questTarget = dayQuestTarget(s.day);
    return true;
  } catch {
    return false;
  }
}

export function hasSave(): boolean {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return false;
    const d = JSON.parse(raw);
    return d && typeof d.day === "number";
  } catch {
    return false;
  }
}

export function deleteSave(): void {
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch { /* */ }
}
