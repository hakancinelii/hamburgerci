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

/* ── Gas Station Types ── */
export type FuelType = "benzin95" | "benzin97" | "dizel" | "lpg";

export const FUEL_PRICES: Record<FuelType, number> = {
  benzin95: 42, benzin97: 45, dizel: 38, lpg: 18,
};
export const FUEL_NAMES: Record<FuelType, string> = {
  benzin95: "Benzin 95", benzin97: "Benzin 97", dizel: "Dizel", lpg: "LPG",
};
export const FUEL_COLORS: Record<FuelType, string> = {
  benzin95: "#4caf50", benzin97: "#2196f3", dizel: "#ffc107", lpg: "#f44336",
};

export interface GasCar {
  id: number;
  color: number;
  kind: number;
  wantedLitres: number;
  wantedFuel: FuelType;
  patience: number;
  maxPatience: number;
}

export interface GasPump {
  id: number;
  car: GasCar | null;
  filling: boolean;
  filledLitres: number;
  fuelType: FuelType | null;
  carState: "empty" | "parking" | "waiting" | "filling" | "done" | "leaving";
  parkProgress: number;
  leaveProgress: number;
}

export interface GasStationState {
  open: boolean;
  pumps: GasPump[];
  servedToday: number;
  revenueToday: number;
  spawnTimer: number;
  spawnInterval: number;
  totalServed: number;
  totalRevenue: number;
  nextCarId: number;
  activePumpId: number | null;
}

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
  /* gas station */
  gasStation: GasStationState;
  /* businesses management */
  businesses: Business[];
  activeBusinessId: string;
}

export interface Business {
  id: string;
  name: string;
  type: "hamburger" | "gas_station" | "coffee" | "pizza" | "breakfast" | "ice_cream";
  owned: boolean;
  cost: number;
  level: number;
  upgradeCost: number;
  passiveIncomeRate: number; // money generated per second when passive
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
    gasStation: createGasStationState(),
    businesses: [
      { id: "hamburger", name: "🍔 Hamburger Dükkanı", type: "hamburger", owned: true, cost: 0, level: 1, upgradeCost: 350, passiveIncomeRate: 4 },
      { id: "coffee", name: "☕ Kahve Dükkanı", type: "coffee", owned: false, cost: 1500, level: 1, upgradeCost: 650, passiveIncomeRate: 10 },
      { id: "ice_cream", name: "🍦 Dondurmacı", type: "ice_cream", owned: false, cost: 4200, level: 1, upgradeCost: 1500, passiveIncomeRate: 24 },
      { id: "pizza", name: "🍕 Pizza Dükkanı", type: "pizza", owned: false, cost: 9800, level: 1, upgradeCost: 3200, passiveIncomeRate: 50 },
      { id: "breakfast", name: "🥞 Köy Kahvaltısı", type: "breakfast", owned: false, cost: 22000, level: 1, upgradeCost: 7500, passiveIncomeRate: 110 },
      { id: "gas_station", name: "⛽ Benzin İstasyonu", type: "gas_station", owned: false, cost: 0, level: 1, upgradeCost: 15000, passiveIncomeRate: 230 } // GEÇİCİ: sahip olma bedava
    ],
    activeBusinessId: "hamburger",
  };
}

function createGasStationState(): GasStationState {
  const pumps: GasPump[] = [];
  for (let i = 0; i < 6; i++) {
    pumps.push({
      id: i, car: null, filling: false, filledLitres: 0,
      fuelType: null, carState: "empty", parkProgress: 0, leaveProgress: 0,
    });
  }
  return {
    open: true, pumps, servedToday: 0, revenueToday: 0,
    spawnTimer: 3, spawnInterval: 8, totalServed: 0,
    totalRevenue: 0, nextCarId: 1, activePumpId: null,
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
  s.gasStation = createGasStationState();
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

  // ── Passive Income for owned non-active businesses ──
  if (s.open) {
    for (const b of s.businesses) {
      if (b.owned && b.id !== s.activeBusinessId) {
        const income = b.passiveIncomeRate * dt;
        s.money += income;
        s.totalRevenue += income;
      }
    }
  }

  // Update Gas Station State Machine
  updateGasStationState(s, dt, events);

  // ── Hamburger Shop Auto-Service when passive ──
  if (s.activeBusinessId !== "hamburger") {
    for (const c of s.customers) {
      if (!c.leaving) {
        // Automatically serve customer after waiting 6 seconds
        if (c.patience < c.maxPatience - 6) {
          c.leaving = true;
          c.leaveReason = "served";
          const earn = c.price;
          s.money += earn;
          s.servedToday += 1;
          s.totalServed += 1;
          s.revenueToday += earn;
          s.totalRevenue += earn;
          events.push("serve_passive:" + c.id);
          if (s.activeId === c.id) {
            s.activeId = null;
          }
        }
      }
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

export function moodOfGasCar(c: GasCar): "happy" | "ok" | "mad" {
  const r = c.patience / c.maxPatience;
  if (r > 0.55) return "happy";
  if (r > 0.25) return "ok";
  return "mad";
}

export function moodOf(c: Customer): "happy" | "ok" | "mad" {
  const r = c.patience / c.maxPatience;
  if (r > 0.55) return "happy";
  if (r > 0.25) return "ok";
  return "mad";
}

/* ── Gas Station Business Logic ── */
function isCarBlocked(gs: GasStationState, pumpId: number): boolean {
  const pump = gs.pumps[pumpId];
  if (!pump || !pump.car) return false;
  const isLeft = pumpId < 3;
  
  const localZ = -4.5 + (pumpId % 3) * 4.5;
  const myZ = pump.carState === "parking"
    ? localZ + 18 - 18 * pump.parkProgress
    : (pump.carState === "leaving" ? localZ - 20 * pump.leaveProgress : localZ);

  // Check all other pumps on the same side
  const islandStartIndex = isLeft ? 0 : 3;
  for (let idx = islandStartIndex; idx < islandStartIndex + 3; idx++) {
    if (idx === pumpId) continue;
    const other = gs.pumps[idx];
    if (!other.car || other.carState === "empty") continue;
    
    const otherLocalZ = -4.5 + (idx % 3) * 4.5;
    const otherZ = other.carState === "parking"
      ? otherLocalZ + 18 - 18 * other.parkProgress
      : (other.carState === "leaving" ? otherLocalZ - 20 * other.leaveProgress : otherLocalZ);

    // Traffic flows from +Z to -Z (South to North).
    // The car in front has a SMALLER Z than us.
    const diffZ = myZ - otherZ;
    if (diffZ > 0 && diffZ < 4.2) {
      // If the other car is also moving (parking or leaving), we queue behind it.
      // If the other car is parked, we don't block because we can swerve (overtake) it.
      if (other.carState === "parking" || other.carState === "leaving") {
        return true;
      }
    }
  }
  return false;
}

export function updateGasStationState(s: GameState, dt: number, events: string[]) {
  const gs = s.gasStation;
  if (!gs.open || s.phase !== "play") return;

  // 1. Spawning Cars at Pumps
  gs.spawnTimer -= dt;
  if (gs.spawnTimer <= 0) {
    const emptyPumps = gs.pumps.filter((p) => p.carState === "empty");
    if (emptyPumps.length > 0) {
      // Pick a random empty pump
      const pump = emptyPumps[Math.floor(Math.random() * emptyPumps.length)];
      const maxP = (45 + Math.random() * 25) * (0.9 + Math.random() * 0.2); // patience
      const fuelTypes: FuelType[] = ["benzin95", "benzin97", "dizel", "lpg"];
      pump.car = {
        id: gs.nextCarId++,
        color: Math.floor(Math.random() * 16777215), // Random Hex color
        kind: Math.floor(Math.random() * 9), // Random car model kind
        wantedLitres: 15 + Math.floor(Math.random() * 41), // 15 to 55 Litres
        wantedFuel: fuelTypes[Math.floor(Math.random() * fuelTypes.length)],
        patience: maxP,
        maxPatience: maxP,
      };
      pump.carState = "parking";
      pump.parkProgress = 0;
      pump.leaveProgress = 0;
      pump.filledLitres = 0;
      pump.fuelType = null;
      pump.filling = false;

      events.push("gas_car_spawn:" + pump.car.id);
    }
    // Spawn interval depends on player's speed/reputation: higher rep = faster spawn
    const interval = Math.max(3.0, 11.0 - s.rep * 1.5);
    gs.spawnTimer = interval * (0.75 + Math.random() * 0.5);
  }

  // 2. Updating Pumps and Parked Cars
  for (const pump of gs.pumps) {
    if (pump.carState === "empty" || !pump.car) continue;

    if (pump.carState === "parking") {
      if (!isCarBlocked(gs, pump.id)) {
        pump.parkProgress += dt * 0.5; // Takes 2 seconds to park
      }
      if (pump.parkProgress >= 1) {
        pump.parkProgress = 1;
        pump.carState = "waiting";
      }
    } else if (pump.carState === "waiting") {
      if (s.activeBusinessId !== "gas_station") {
        // Passive automation: automatically start refuelling after waiting 4s
        if (pump.car.patience < pump.car.maxPatience - 4) {
          pump.fuelType = pump.car.wantedFuel;
          pump.carState = "filling";
          pump.filling = true;
          pump.filledLitres = 0;
        }
      }
      pump.car.patience -= dt;
      if (pump.car.patience <= 0) {
        pump.car.patience = 0;
        pump.carState = "leaving";
        pump.leaveProgress = 0;
        s.combo = 0;
        s.wrongToday += 1;
        s.rep = Math.max(0.5, +(s.rep - 0.2).toFixed(2));
        events.push("gas_car_timeout:" + pump.car.id);
        if (gs.activePumpId === pump.id) {
          gs.activePumpId = null;
        }
      }
    } else if (pump.carState === "filling" && pump.filling) {
      // Fill rate: 16 Litres per second
      pump.filledLitres += dt * 16;
      if (pump.filledLitres >= pump.car.wantedLitres) {
        pump.filledLitres = pump.car.wantedLitres;
        pump.carState = "done";
        pump.filling = false;
        events.push("gas_car_filled:" + pump.car.id);
      }
    } else if (pump.carState === "done") {
      if (s.activeBusinessId !== "gas_station") {
        // Passive automation: automatically pay and exit
        const pricePerLitre = FUEL_PRICES[pump.fuelType ?? "benzin95"];
        const earn = Math.round(pump.filledLitres * pricePerLitre);
        s.money += earn;
        s.revenueToday += earn;
        s.totalRevenue += earn;
        
        pump.carState = "leaving";
        pump.leaveProgress = 0;
        events.push("gas_car_checkout_passive:" + pump.car.id);
      }
    } else if (pump.carState === "leaving") {
      if (!isCarBlocked(gs, pump.id)) {
        pump.leaveProgress += dt * 0.5; // Takes 2 seconds to exit
      }
      if (pump.leaveProgress >= 1) {
        pump.carState = "empty";
        pump.car = null;
      }
    }
  }
}

export function startFillingPump(s: GameState, pumpId: number, fuel: FuelType): string | null {
  const gs = s.gasStation;
  const pump = gs.pumps[pumpId];
  if (!pump || !pump.car || pump.carState !== "waiting") {
    return "Pompa doldurmaya uygun değil";
  }
  pump.fuelType = fuel;
  pump.carState = "filling";
  pump.filling = true;
  pump.filledLitres = 0;
  return null;
}

export function completeFillingPump(s: GameState, pumpId: number): { pay: number; isCorrect: boolean } | null {
  const gs = s.gasStation;
  const pump = gs.pumps[pumpId];
  if (!pump || !pump.car || pump.carState !== "done") {
    return null;
  }
  const isCorrect = pump.fuelType === pump.car.wantedFuel;
  const pricePerLitre = FUEL_PRICES[pump.fuelType ?? "benzin95"];
  const basePay = pump.filledLitres * pricePerLitre;

  let totalPay = 0;
  if (isCorrect) {
    const patienceRatio = pump.car.patience / pump.car.maxPatience;
    const tip = Math.floor(basePay * 0.15 * patienceRatio);
    totalPay = Math.floor(basePay + tip);
    s.rep = Math.min(5, +(s.rep + 0.05 + patienceRatio * 0.05).toFixed(2));
    s.combo += 1;
    s.bestCombo = Math.max(s.bestCombo, s.combo);
  } else {
    // Wrong fuel: pays only 30% of base, no tip, rep penalty
    totalPay = Math.floor(basePay * 0.3);
    s.rep = Math.max(0.5, +(s.rep - 0.25).toFixed(2));
    s.combo = 0;
  }

  s.money += totalPay;
  gs.servedToday += 1;
  gs.totalServed += 1;
  gs.revenueToday += totalPay;
  gs.totalRevenue += totalPay;

  pump.carState = "leaving";
  pump.leaveProgress = 0;

  if (gs.activePumpId === pumpId) {
    gs.activePumpId = null;
  }

  return { pay: totalPay, isCorrect };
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

export function buyBusiness(s: GameState, bId: string): string | null {
  const b = s.businesses.find((x) => x.id === bId);
  if (!b) return "İşletme bulunamadı";
  if (b.owned) return "Bu işletmeye zaten sahipsiniz";
  if (s.money < b.cost) return "Yetersiz bakiye!";
  
  s.money -= b.cost;
  b.owned = true;
  return null;
}

export function upgradeBusiness(s: GameState, bId: string): string | null {
  const b = s.businesses.find((x) => x.id === bId);
  if (!b) return "İşletme bulunamadı";
  if (!b.owned) return "Önce bu işletmeyi satın almalısınız";
  if (s.money < b.upgradeCost) return "Yetersiz bakiye!";
  
  s.money -= b.upgradeCost;
  b.level += 1;
  b.passiveIncomeRate = Math.round(b.passiveIncomeRate * 1.5);
  b.upgradeCost = Math.round(b.upgradeCost * 1.8);
  return null;
}
