import { INGREDIENTS, UPGRADES, type IngId, stockLimit } from "./data";
import {
  type GameState,
  type Customer,
  formatClock,
  formatMoney,
  getActive,
  moodOf,
  upgradeCost,
} from "./state";

export function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error("missing #" + id);
  return el;
}

export function toast(text: string, kind: "" | "good" | "bad" = "") {
  const box = $("toasts");
  const el = document.createElement("div");
  el.className = "toast" + (kind ? " " + kind : "");
  el.textContent = text;
  box.appendChild(el);
  setTimeout(() => el.remove(), 2200);
}

export function hideBoot() {
  const boot = $("boot");
  boot.classList.add("hide");
  setTimeout(() => boot.remove(), 400);
}

export function openModal(id: string) {
  $(id).classList.add("show");
}

export function closeModal(id: string) {
  $(id).classList.remove("show");
}

export function closeAllModals() {
  document.querySelectorAll(".backdrop.show").forEach((el) => el.classList.remove("show"));
}

function pill(id: IngId): HTMLElement {
  const ing = INGREDIENTS.find((x) => x.id === id)!;
  const el = document.createElement("span");
  el.className = "pill";
  el.innerHTML = `<span class="dot" style="background:${ing.color}"></span>${ing.name}`;
  return el;
}

export function renderHUD(s: GameState) {
  $("hud-day").textContent = String(s.day);
  $("hud-clock").textContent = formatClock(s.hour, s.minute);
  $("hud-money").textContent = formatMoney(s.money);
  $("hud-rep").textContent = s.rep.toFixed(1);
  $("hud-quest").textContent = `${s.servedToday}/${s.questTarget}`;

  const openBtn = $("btn-open") as HTMLButtonElement;
  openBtn.textContent = s.open ? "Açık" : "Kapalı";
  openBtn.classList.toggle("good", s.open);
  openBtn.classList.toggle("danger", !s.open);

  const stock = $("stock-chips");
  const important: IngId[] = ["patty", "cheese", "lettuce", "bacon", "bottom"];
  stock.innerHTML = important
    .map((id) => {
      const ing = INGREDIENTS.find((x) => x.id === id)!;
      const n = s.stock[id];
      const low = n <= 3 ? " low" : "";
      return `<div class="sitem${low}"><b>${n}</b><span>${ing.name.slice(0, 4)}</span></div>`;
    })
    .join("");
}

export function renderService(s: GameState) {
  const panel = $("service-panel");
  if (panel.dataset.hidden === "1") {
    panel.classList.remove("show");
    return;
  }
  const c = getActive(s);

  if (s.phase !== "play" || !c) {
    panel.classList.remove("show");
    return;
  }
  panel.classList.add("show");

  $("svc-title").textContent = `${c.name} · ${c.recipeName}`;
  const ratio = Math.max(0, c.patience / c.maxPatience);
  const bar = $("svc-patience");
  bar.style.width = `${ratio * 100}%`;
  bar.style.background = ratio > 0.55 ? "var(--green)" : ratio > 0.25 ? "var(--orange)" : "var(--red)";

  const mood = moodOf(c);
  $("svc-mood").textContent = mood === "happy" ? "😊" : mood === "ok" ? "😐" : "😠";

  const recipe = $("svc-recipe");
  recipe.innerHTML = "";
  c.recipe.forEach((id) => recipe.appendChild(pill(id)));

  const build = $("svc-build");
  build.innerHTML = "";
  if (s.build.length === 0) {
    build.classList.add("empty");
    build.textContent = "Malzeme seç";
  } else {
    build.classList.remove("empty");
    s.build.forEach((id) => build.appendChild(pill(id)));
  }

  const grid = $("ing-grid");
  grid.innerHTML = "";
  for (const ing of INGREDIENTS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ing-btn" + (s.stock[ing.id] <= 3 ? " low" : "");
    btn.dataset.ing = ing.id;
    btn.disabled = s.stock[ing.id] <= 0 || s.phase !== "play";
    btn.innerHTML = `<span class="swatch" style="background:${ing.color}"></span>${ing.name}<span class="cnt">${s.stock[ing.id]}</span>`;
    grid.appendChild(btn);
  }

  const serveBtn = $("btn-serve") as HTMLButtonElement;
  serveBtn.disabled = s.build.length === 0;
}

export function renderQueue(s: GameState, onPick: (id: number) => void) {
  const q = $("queue");
  q.innerHTML = "";
  const list = s.customers.filter((c) => !c.leaving);
  for (const c of list) {
    const card = document.createElement("div");
    card.className = "qcard" + (s.activeId === c.id ? " active" : "");
    const ratio = Math.max(0, c.patience / c.maxPatience);
    const color = ratio > 0.55 ? "var(--green)" : ratio > 0.25 ? "var(--orange)" : "var(--red)";
    card.innerHTML = `
      <div class="qn">${c.name}</div>
      <div class="qr">${c.recipeName} · ${c.price}₺</div>
      <div class="qb"><div style="width:${ratio * 100}%;background:${color}"></div></div>
    `;
    card.addEventListener("click", () => onPick(c.id));
    q.appendChild(card);
  }
}

export function renderOrderModal(s: GameState) {
  const body = $("order-body");
  const limit = stockLimit(s.upgrades.storage);
  body.innerHTML = `<div class="sd" style="margin-bottom:10px">Depo limiti: <b>${limit}</b> / malzeme. Tıkla → +5 stok.</div>`;
  for (const ing of INGREDIENTS) {
    const amount = 5;
    const cost = ing.buyPrice * amount;
    const row = document.createElement("div");
    row.className = "shoprow";
    row.innerHTML = `
      <div class="sicon" style="background:${ing.color}33"></div>
      <div class="sinfo">
        <div class="st">${ing.name}</div>
        <div class="sd">Stok: ${s.stock[ing.id]}/${limit} · birim ${ing.buyPrice}₺</div>
      </div>
      <button class="btn sbuy good" data-buy="${ing.id}" type="button">+${amount} · ${cost}₺</button>
    `;
    body.appendChild(row);
  }
}

export function renderShopModal(s: GameState) {
  const body = $("shop-body");
  body.innerHTML = "";
  for (const u of UPGRADES) {
    const lvl = s.upgrades[u.id] ?? 0;
    const maxed = lvl >= u.max;
    const cost = upgradeCost(u.id, lvl);
    const row = document.createElement("div");
    row.className = "shoprow";
    row.innerHTML = `
      <div class="sicon">${u.icon}</div>
      <div class="sinfo">
        <div class="st">${u.name} <span class="sd">Sv ${lvl}/${u.max}</span></div>
        <div class="sd">${u.desc}</div>
      </div>
      <button class="btn sbuy primary" data-up="${u.id}" type="button" ${maxed ? "disabled" : ""}>
        ${maxed ? "MAX" : cost + "₺"}
      </button>
    `;
    body.appendChild(row);
  }
}

export function renderOfficeModal(s: GameState) {
  const body = $("office-body");
  body.innerHTML = `
    <div class="ofsec">Finans</div>
    <div class="stat-row"><span>Kasa</span><span class="num">${formatMoney(s.money)} ₺</span></div>
    <div class="stat-row"><span>Skor</span><span class="num">${formatMoney(s.score)}</span></div>
    <div class="stat-row"><span>Bugünkü ciro</span><span class="num">${formatMoney(s.revenueToday)} ₺</span></div>
    <div class="stat-row"><span>Bahşiş</span><span class="num">${formatMoney(s.tipsToday)} ₺</span></div>
    <div class="ofsec">Performans</div>
    <div class="stat-row"><span>İtibar</span><span class="num">${s.rep.toFixed(1)} / 5</span></div>
    <div class="stat-row"><span>Servis</span><span class="num">${s.servedToday}/${s.questTarget}</span></div>
    <div class="stat-row"><span>Hata / kaçan</span><span class="num">${s.wrongToday}</span></div>
    <div class="stat-row"><span>Kombo</span><span class="num">x${s.combo} (en iyi x${s.bestCombo})</span></div>
    <div class="ofsec">Yükseltmeler</div>
    ${UPGRADES.map((u) => {
      const lvl = s.upgrades[u.id] ?? 0;
      return `<div class="stat-row"><span>${u.icon} ${u.name}</span><span class="num">Sv ${lvl}</span></div>`;
    }).join("")}
  `;
}

export function renderDayEnd(s: GameState) {
  $("dayend-title").textContent = s.phase === "gameover" ? "İflas!" : `Gün ${s.day} Bitti`;
  const body = $("dayend-body");
  if (s.phase === "gameover") {
    body.innerHTML = `
      <div class="day-big">😢</div>
      <div class="day-line">İtibar çok düştü.</div>
      <div class="day-sub">Skor: ${formatMoney(s.score)} · Gün ${s.day}</div>
    `;
    $("btn-nextday").textContent = "Yeniden Başla";
  } else {
    body.innerHTML = `
      <div class="day-big">${s.day}</div>
      <div class="day-line">Servis: ${s.servedToday}/${s.questTarget}</div>
      <div class="day-line">Ciro: ${formatMoney(s.revenueToday)} ₺ · Bahşiş: ${formatMoney(s.tipsToday)} ₺</div>
      <div class="day-line">İtibar: ${s.rep.toFixed(1)}</div>
      <div class="day-sub">Kasa: ${formatMoney(s.money)} ₺ · Skor: ${formatMoney(s.score)}</div>
    `;
    $("btn-nextday").textContent = "Sonraki Gün";
  }
  openModal("modal-dayend");
}

export function bindModalClosers() {
  document.querySelectorAll("[data-close]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = (btn as HTMLElement).dataset.close!;
      closeModal(id);
    });
  });
  document.querySelectorAll(".backdrop").forEach((bd) => {
    bd.addEventListener("click", (e) => {
      if (e.target === bd && bd.id !== "modal-menu" && bd.id !== "modal-dayend") {
        bd.classList.remove("show");
      }
    });
  });
}

export type UIHandlers = {
  onStart: () => void;
  onIng: (id: IngId) => void;
  onServe: () => void;
  onTrash: () => void;
  onDismiss: () => void;
  onToggleOpen: () => void;
  onBuyStock: (id: IngId) => void;
  onBuyUpgrade: (id: string) => void;
  onNextDay: () => void;
  onPickCustomer: (id: number) => void;
};

function bindServicePanelDrag() {
  const panel = $("service-panel");
  const handle = $("svc-drag");
  let dragging = false;
  let ox = 0;
  let oy = 0;

  const onDown = (e: PointerEvent) => {
    if ((e.target as HTMLElement).closest("button")) return;
    dragging = true;
    panel.classList.add("dragging");
    handle.setPointerCapture(e.pointerId);
    const rect = panel.getBoundingClientRect();
    if (!panel.classList.contains("dragged")) {
      panel.classList.add("dragged");
      panel.style.left = `${rect.left}px`;
      panel.style.top = `${rect.top}px`;
    }
    ox = e.clientX - rect.left;
    oy = e.clientY - rect.top;
  };

  const onMove = (e: PointerEvent) => {
    if (!dragging) return;
    const w = panel.offsetWidth;
    const h = panel.offsetHeight;
    let x = e.clientX - ox;
    let y = e.clientY - oy;
    x = Math.max(8, Math.min(window.innerWidth - w - 8, x));
    y = Math.max(8, Math.min(window.innerHeight - h - 8, y));
    panel.style.left = `${x}px`;
    panel.style.top = `${y}px`;
  };

  const onUp = (e: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    panel.classList.remove("dragging");
    try {
      handle.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  handle.addEventListener("pointerdown", onDown);
  handle.addEventListener("pointermove", onMove);
  handle.addEventListener("pointerup", onUp);
  handle.addEventListener("pointercancel", onUp);
}

export function bindUI(h: UIHandlers) {
  bindModalClosers();
  bindServicePanelDrag();

  $("btn-start").addEventListener("click", () => {
    closeModal("modal-menu");
    h.onStart();
  });

  $("btn-serve").addEventListener("click", () => h.onServe());
  $("btn-trash").addEventListener("click", () => h.onTrash());
  $("btn-dismiss").addEventListener("click", () => h.onDismiss());
  $("btn-open").addEventListener("click", () => h.onToggleOpen());

  $("btn-order").addEventListener("click", () => openModal("modal-order"));
  $("btn-shop").addEventListener("click", () => openModal("modal-shop"));
  $("btn-office").addEventListener("click", () => openModal("modal-office"));
  $("btn-nextday").addEventListener("click", () => {
    closeModal("modal-dayend");
    h.onNextDay();
  });

  $("ing-grid").addEventListener("click", (e) => {
    const t = (e.target as HTMLElement).closest("[data-ing]") as HTMLElement | null;
    if (t?.dataset.ing) h.onIng(t.dataset.ing as IngId);
  });

  $("order-body").addEventListener("click", (e) => {
    const t = (e.target as HTMLElement).closest("[data-buy]") as HTMLElement | null;
    if (t?.dataset.buy) h.onBuyStock(t.dataset.buy as IngId);
  });

  $("shop-body").addEventListener("click", (e) => {
    const t = (e.target as HTMLElement).closest("[data-up]") as HTMLElement | null;
    if (t?.dataset.up) h.onBuyUpgrade(t.dataset.up);
  });
}

export function refreshModals(s: GameState) {
  if ($("modal-order").classList.contains("show")) renderOrderModal(s);
  if ($("modal-shop").classList.contains("show")) renderShopModal(s);
  if ($("modal-office").classList.contains("show")) renderOfficeModal(s);
}

export function paintAll(s: GameState, onPick: (id: number) => void) {
  renderHUD(s);
  renderService(s);
  renderQueue(s, onPick);
  refreshModals(s);
}

export type { Customer };
