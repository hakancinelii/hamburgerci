import { INGREDIENTS, UPGRADES, type IngId, stockLimit } from "./data";
import {
  type GameState,
  type Customer,
  formatClock,
  formatMoney,
  getActive,
  moodOf,
  upgradeCost,
  type FuelType,
  FUEL_PRICES,
  FUEL_NAMES,
  FUEL_COLORS,
  startFillingPump,
  completeFillingPump,
  moodOfGasCar,
} from "./state";
import type { UserAccount } from "./auth";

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

export function renderHUD(s: GameState, currentUser?: UserAccount | null) {
  $("hud-day").textContent = String(s.day);
  $("hud-clock").textContent = formatClock(s.hour, s.minute);
  $("hud-money").textContent = formatMoney(s.money);
  $("hud-rep").textContent = s.rep.toFixed(1);
  $("hud-quest").textContent = `${s.servedToday}/${s.questTarget}`;

  // Update user badge in HUD
  const userEl = document.getElementById("hud-user-name");
  if (userEl) {
    userEl.textContent = currentUser ? currentUser.displayName : "@misafir";
  }

  // Update admin button
  const adminBtn = document.getElementById("btn-admin");
  if (adminBtn) {
    adminBtn.style.display = currentUser?.role === "admin" ? "inline-block" : "none";
  }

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
  if (s.activeBusinessId !== "hamburger" || panel.dataset.hidden === "1") {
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
  if (s.activeBusinessId !== "hamburger") return;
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
    </div>
    <div class="ofsec">Yükseltmeler</div>
    ${UPGRADES.map((u) => {
      const lvl = s.upgrades[u.id] ?? 0;
      return `<div class="stat-row"><span>${u.icon} ${u.name}</span><span class="num">Sv ${lvl}</span></div>`;
    }).join("")}
  `;
}

export function renderProfileModal(s: GameState, user: UserAccount | null) {
  const body = $("profile-body");
  if (!body) return;
  const username = user?.displayName || "@misafir";
  const role = user?.role === "admin" ? "👑 Süper Yönetici" : "🍔 İşletmeci";
  const date = user?.createdAt || "Bugün";

  const ownedBiz = s.businesses.filter((b) => b.owned);
  const totalPassive = ownedBiz
    .filter((b) => b.id !== s.activeBusinessId)
    .reduce((acc, b) => acc + b.passiveIncomeRate, 0);

  body.innerHTML = `
    <div class="profile-card-top">
      <div class="profile-avatar">${username.replace("@", "").slice(0, 2).toUpperCase() || "𝕏"}</div>
      <div>
        <div class="profile-handle">${username}</div>
        <span class="profile-role-badge">${role}</span>
        <div style="font-size:11px;color:#888;margin-top:2px;">Kayıt: ${date}</div>
      </div>
    </div>

    <div class="profile-stats-grid">
      <div class="profile-stat-box">
        <div class="profile-stat-val">${formatMoney(s.money)} ₺</div>
        <div class="profile-stat-lbl">Kasadaki Bakiye</div>
      </div>
      <div class="profile-stat-box">
        <div class="profile-stat-val">⭐ ${s.rep.toFixed(1)} / 5</div>
        <div class="profile-stat-lbl">İtibar Puanı</div>
      </div>
      <div class="profile-stat-box">
        <div class="profile-stat-val">${formatMoney(s.totalRevenue)} ₺</div>
        <div class="profile-stat-lbl">Toplam Hasılat</div>
      </div>
      <div class="profile-stat-box">
        <div class="profile-stat-val" style="color:#29b6f6;">+${totalPassive} ₺/sn</div>
        <div class="profile-stat-lbl">Pasif Gelir Akışı</div>
      </div>
    </div>

    <div class="ofsec">Sahip Olunan İşletmeler (${ownedBiz.length})</div>
    <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:14px;">
      ${ownedBiz
        .map((b) => {
          const isActive = b.id === s.activeBusinessId;
          return `
            <div style="display:flex;justify-content:space-between;align-items:center;background:rgba(255,255,255,0.04);padding:8px 10px;border-radius:8px;font-size:12px;">
              <span>${b.name} <strong style="color:#ffb74d;">(Sv ${b.level})</strong></span>
              <span style="font-size:10px;padding:2px 6px;border-radius:6px;background:${isActive ? "#2e7d32" : "#0288d1"};color:#fff;font-weight:700;">
                ${isActive ? "🟢 Aktif" : `⚡ +${b.passiveIncomeRate}₺/sn`}
              </span>
            </div>
          `;
        })
        .join("")}
    </div>

    <div class="mfoot" style="padding:0;margin-top:10px;">
      <button class="btn bad flex-btn" id="btn-profile-logout" type="button">🚪 Çıkış Yap</button>
    </div>
  `;
}

export function renderAdminModal(_s: GameState, users: UserAccount[]) {
  const body = $("admin-body");
  if (!body) return;

  const totalUsers = users.length;
  const bannedCount = users.filter((u) => u.banned).length;

  body.innerHTML = `
    <div style="display:flex;gap:10px;margin-bottom:12px;">
      <div class="profile-stat-box" style="flex:1;">
        <div class="profile-stat-val">${totalUsers}</div>
        <div class="profile-stat-lbl">Toplam Oyuncu</div>
      </div>
      <div class="profile-stat-box" style="flex:1;">
        <div class="profile-stat-val" style="color:#e53935;">${bannedCount}</div>
        <div class="profile-stat-lbl">Banlı Oyuncu</div>
      </div>
    </div>

    <div class="admin-table-wrap">
      <table class="admin-table">
        <thead>
          <tr>
            <th>Kullanıcı Adı</th>
            <th>Rol</th>
            <th>Durum</th>
            <th>Kayıt</th>
            <th style="text-align:right;">Aksiyonlar</th>
          </tr>
        </thead>
        <tbody>
          ${users
            .map((u) => {
              const isGodoman = u.username === "godoman";
              return `
                <tr>
                  <td><strong>${u.displayName}</strong></td>
                  <td>${u.role === "admin" ? "👑 Admin" : "Oyuncu"}</td>
                  <td>
                    <span class="admin-status-pill ${u.banned ? "status-banned" : "status-active"}">
                      ${u.banned ? "🚫 Banlı" : "✅ Aktif"}
                    </span>
                  </td>
                  <td>${u.createdAt}</td>
                  <td style="text-align:right;">
                    ${
                      isGodoman
                        ? `<span style="font-size:11px;color:#888;">Süper Admin</span>`
                        : `
                          <button class="btn ${u.banned ? "good" : "danger"} btn-admin-ban" data-user="${u.username}" style="padding:4px 8px;font-size:11px;" type="button">
                            ${u.banned ? "Banı Kaldır" : "Banla"}
                          </button>
                          <button class="btn primary btn-admin-grant" data-user="${u.username}" style="padding:4px 8px;font-size:11px;" type="button" title="Kullanıcıya +10.000 ₺ ver">
                            +10k ₺
                          </button>
                        `
                    }
                  </td>
                </tr>
              `;
            })
            .join("")}
        </tbody>
      </table>
    </div>
  `;
}

export function renderDayEnd(s: GameState) {
  $("dayend-title").textContent = s.phase === "gameover" ? "İflas!" : `Gün ${s.day} Tamamlandı! 🎉`;
  const body = $("dayend-body");
  if (s.phase === "gameover") {
    body.innerHTML = `
      <div class="day-big">😢</div>
      <div class="day-line" style="font-weight:800;color:var(--red);">İtibar sıfırlandı, dükkân kapandı!</div>
      <div class="dayend-stats">
        <div class="dayend-stat">
          <div class="stat-icon">📅</div>
          <div class="stat-value">${s.day}</div>
          <div class="stat-label">Ulaşılan Gün</div>
        </div>
        <div class="dayend-stat">
          <div class="stat-icon">🏆</div>
          <div class="stat-value">${formatMoney(s.score)}</div>
          <div class="stat-label">Toplam Skor</div>
        </div>
      </div>
    `;
    $("btn-nextday").textContent = "Yeniden Başla";
  } else {
    // Calculate performance grade
    const accuracy = s.servedToday / Math.max(1, s.servedToday + s.wrongToday);
    let grade = "B";
    let gradeTitle = "İyi İş Çıkardın!";
    if (accuracy >= 0.95 && s.servedToday >= s.questTarget) {
      grade = "S";
      gradeTitle = "Mükemmel Şef!";
    } else if (accuracy >= 0.8) {
      grade = "A";
      gradeTitle = "Harika Performans!";
    } else if (accuracy >= 0.6) {
      grade = "B";
      gradeTitle = "İyi İdare Ettin!";
    } else {
      grade = "C";
      gradeTitle = "Daha İyisini Yapabilirsin!";
    }

    body.innerHTML = `
      <div class="dayend-grade">
        <div class="grade-letter">${grade}</div>
        <div class="grade-text">
          <strong style="color:var(--ink);display:block;font-size:16px;">${gradeTitle}</strong>
          <span>Hedef: ${s.servedToday}/${s.questTarget} servis</span>
        </div>
      </div>
      <div class="dayend-stats">
        <div class="dayend-stat highlight">
          <div class="stat-icon">💰</div>
          <div class="stat-value">+${formatMoney(s.revenueToday + s.tipsToday)} ₺</div>
          <div class="stat-label">Günlük Kazanç</div>
        </div>
        <div class="dayend-stat">
          <div class="stat-icon">🍔</div>
          <div class="stat-value">${s.servedToday}</div>
          <div class="stat-label">Servis Edilen</div>
        </div>
        <div class="dayend-stat">
          <div class="stat-icon">⭐</div>
          <div class="stat-value">${s.rep.toFixed(1)} / 5.0</div>
          <div class="stat-label">Müşteri Memnuniyeti</div>
        </div>
        <div class="dayend-stat">
          <div class="stat-icon">🔥</div>
          <div class="stat-value">x${s.bestCombo || s.combo}</div>
          <div class="stat-label">En Yüksek Kombo</div>
        </div>
      </div>
      <button class="dayend-share" id="btn-dayend-share" type="button">📋 Skoru Paylaş</button>
    `;
    $("btn-nextday").textContent = "Sonraki Güne Geç →";

    // Bind share button
    setTimeout(() => {
      document.getElementById("btn-dayend-share")?.addEventListener("click", () => {
        const text = `🍔 Hamburgerci'de Gün ${s.day}'i [Derece ${grade}] ile tamamladım! Ciro: ${formatMoney(s.revenueToday + s.tipsToday)}₺, Skor: ${formatMoney(s.score)}. Sen de oyna: https://hamburgerci-six.vercel.app`;
        navigator.clipboard?.writeText(text).then(() => {
          toast("Skor panoya kopyalandı! 📋", "good");
        }).catch(() => {
          toast("Skor kopyalanamadı", "bad");
        });
      });
    }, 50);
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
  onBuyBiz?: (id: string) => void;
  onUpgradeBiz?: (id: string) => void;
  onActivateBiz?: (id: string) => void;
  onLogin?: (u: string, p: string) => void;
  onRegister?: (u: string, p: string) => void;
  onLogout?: () => void;
  onAdminBan?: (username: string) => void;
  onAdminGrant?: (username: string, amount: number) => void;
};

export function renderPortfolioModal(s: GameState) {
  const body = $("portfolio-body");
  if (!body) return;
  body.innerHTML = "";

  const grid = document.createElement("div");
  grid.className = "portfolio-grid";

  for (const b of s.businesses) {
    const isActive = s.activeBusinessId === b.id;
    const card = document.createElement("div");
    card.className = `portfolio-card ${isActive ? "active-biz" : ""} ${!b.owned ? "locked" : ""}`;

    const statusBadge = !b.owned
      ? `<span class="portfolio-badge badge-locked">Satılık</span>`
      : isActive
      ? `<span class="portfolio-badge badge-active">🟢 Aktif (Manuel)</span>`
      : `<span class="portfolio-badge badge-passive">⚡ Pasif (Otomatik)</span>`;

    card.innerHTML = `
      <div class="portfolio-card-head">
        <div class="portfolio-title">${b.name}</div>
        ${statusBadge}
      </div>
      <div class="portfolio-info">
        <span>Seviye: <strong>${b.level}</strong></span>
        <span>Pasif Gelir: <strong>+${b.passiveIncomeRate} ₺/sn</strong></span>
      </div>
      <div class="portfolio-actions">
        ${
          !b.owned
            ? `<button class="btn good flex-btn btn-buy-biz" data-biz="${b.id}" ${s.money < b.cost ? "disabled" : ""}>
                Satın Al (${formatMoney(b.cost)} ₺)
               </button>`
            : `
              <button class="btn ${isActive ? "good" : "primary"} flex-btn btn-activate-biz" data-biz="${b.id}" ${isActive ? "disabled" : ""}>
                ${isActive ? "✓ Yönetiliyor" : "🎮 Aktif Yönet"}
              </button>
              <button class="btn warn flex-btn btn-upgrade-biz" data-biz="${b.id}" ${s.money < b.upgradeCost ? "disabled" : ""}>
                ⬆ Yükselt (${formatMoney(b.upgradeCost)} ₺)
              </button>
            `
        }
      </div>
    `;
    grid.appendChild(card);
  }
  body.appendChild(grid);
}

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

function bindGasPanelDrag() {
  const panel = $("gas-panel");
  const handle = $("gas-drag");
  if (!panel || !handle) return;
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
  bindGasPanelDrag();

  // Auth Tabs
  let authMode: "register" | "login" = "register";
  const tabReg = $("tab-btn-register");
  const tabLog = $("tab-btn-login");
  const submitBtn = $("btn-auth-submit");

  tabReg?.addEventListener("click", () => {
    authMode = "register";
    tabReg.classList.add("active");
    tabLog?.classList.remove("active");
    if (submitBtn) submitBtn.textContent = "𝕏 Kayıt Ol & Başla";
    const errEl = $("auth-error");
    if (errEl) errEl.style.display = "none";
  });

  tabLog?.addEventListener("click", () => {
    authMode = "login";
    tabLog.classList.add("active");
    tabReg?.classList.remove("active");
    if (submitBtn) submitBtn.textContent = "𝕏 Giriş Yap & Oyna";
    const errEl = $("auth-error");
    if (errEl) errEl.style.display = "none";
  });

  $("auth-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const uInput = $("auth-username") as HTMLInputElement;
    const pInput = $("auth-password") as HTMLInputElement;
    const u = uInput.value.trim();
    const p = pInput.value;
    if (authMode === "register" && h.onRegister) {
      h.onRegister(u, p);
    } else if (authMode === "login" && h.onLogin) {
      h.onLogin(u, p);
    }
  });

  $("btn-guest-play")?.addEventListener("click", () => {
    closeModal("modal-menu");
    h.onStart();
  });

  $("hud-profile-chip")?.addEventListener("click", () => openModal("modal-profile"));
  $("btn-admin")?.addEventListener("click", () => openModal("modal-admin"));

  $("btn-serve").addEventListener("click", () => h.onServe());
  $("btn-trash").addEventListener("click", () => h.onTrash());
  $("btn-dismiss").addEventListener("click", () => h.onDismiss());
  $("btn-open").addEventListener("click", () => h.onToggleOpen());

  $("btn-order").addEventListener("click", () => openModal("modal-order"));
  $("btn-shop").addEventListener("click", () => openModal("modal-shop"));
  $("btn-office").addEventListener("click", () => openModal("modal-office"));
  $("btn-portfolio")?.addEventListener("click", () => openModal("modal-portfolio"));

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

  $("portfolio-body")?.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const buyBtn = target.closest(".btn-buy-biz") as HTMLElement | null;
    if (buyBtn?.dataset.biz && h.onBuyBiz) {
      h.onBuyBiz(buyBtn.dataset.biz);
      return;
    }
    const upgradeBtn = target.closest(".btn-upgrade-biz") as HTMLElement | null;
    if (upgradeBtn?.dataset.biz && h.onUpgradeBiz) {
      h.onUpgradeBiz(upgradeBtn.dataset.biz);
      return;
    }
    const actBtn = target.closest(".btn-activate-biz") as HTMLElement | null;
    if (actBtn?.dataset.biz && h.onActivateBiz) {
      h.onActivateBiz(actBtn.dataset.biz);
      return;
    }
  });

  $("profile-body")?.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const logoutBtn = target.closest("#btn-profile-logout");
    if (logoutBtn && h.onLogout) {
      h.onLogout();
    }
  });

  $("admin-body")?.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const banBtn = target.closest(".btn-admin-ban") as HTMLElement | null;
    if (banBtn?.dataset.user && h.onAdminBan) {
      h.onAdminBan(banBtn.dataset.user);
      return;
    }
    const grantBtn = target.closest(".btn-admin-grant") as HTMLElement | null;
    if (grantBtn?.dataset.user && h.onAdminGrant) {
      h.onAdminGrant(grantBtn.dataset.user, 10000);
      return;
    }
  });
}

export function refreshModals(s: GameState, currentUser?: UserAccount | null, allUsers?: UserAccount[]) {
  if ($("modal-order").classList.contains("show")) renderOrderModal(s);
  if ($("modal-shop").classList.contains("show")) renderShopModal(s);
  if ($("modal-office").classList.contains("show")) renderOfficeModal(s);
  if ($("modal-portfolio")?.classList.contains("show")) renderPortfolioModal(s);
  if ($("modal-profile")?.classList.contains("show")) renderProfileModal(s, currentUser ?? null);
  if ($("modal-admin")?.classList.contains("show") && allUsers) renderAdminModal(s, allUsers);
}

export function paintAll(s: GameState, onPick: (id: number) => void, currentUser?: UserAccount | null, allUsers?: UserAccount[]) {
  renderHUD(s, currentUser);
  renderService(s);
  renderQueue(s, onPick);
  renderGasPanel(s);
  refreshModals(s, currentUser, allUsers);
}

let selectedFuelType: FuelType | null = null;

export function renderGasPanel(s: GameState) {
  const gs = s.gasStation;
  const panel = $("gas-panel");
  if (s.activeBusinessId !== "gas_station" || gs.activePumpId === null) {
    panel.style.display = "none";
    return;
  }
  panel.style.display = "block";
  const pump = gs.pumps[gs.activePumpId];
  $("gas-title").textContent = `POMPA #${pump.id + 1}`;

  const demandFuel = $("gas-demand-fuel");
  const demandLitres = $("gas-demand-litres");
  const patienceBar = $("gas-patience");
  const moodIcon = $("gas-mood");
  const startBtn = $("btn-gas-start") as HTMLButtonElement;

  if (pump.car) {
    demandFuel.textContent = FUEL_NAMES[pump.car.wantedFuel];
    demandLitres.textContent = `${pump.car.wantedLitres} L`;
    patienceBar.style.width = `${(pump.car.patience / pump.car.maxPatience) * 100}%`;
    moodIcon.textContent = moodOfGasCar(pump.car) === "happy" ? "😊" : moodOfGasCar(pump.car) === "ok" ? "😐" : "😡";

    // Set prices and litres on the UI counter
    $("pump-litres").textContent = pump.filledLitres.toFixed(2);
    const fuelType = pump.fuelType || selectedFuelType;
    if (fuelType) {
      const pricePerL = FUEL_PRICES[fuelType];
      $("pump-rate").textContent = pricePerL.toFixed(2);
      $("pump-price").textContent = (pump.filledLitres * pricePerL).toFixed(2);
    } else {
      $("pump-rate").textContent = "0.00";
      $("pump-price").textContent = "0.00";
    }

    // Highlight selected fuel button in fuel grid
    const buttons = document.querySelectorAll("#gas-fuel-grid [data-fuel]");
    buttons.forEach((btn) => {
      const fuel = (btn as HTMLElement).dataset.fuel as FuelType;
      const isActive = fuelType === fuel;
      (btn as HTMLElement).style.background = isActive ? FUEL_COLORS[fuel] : "";
      (btn as HTMLElement).style.color = isActive ? "#fff" : "";
    });

    if (pump.carState === "waiting") {
      startBtn.disabled = !selectedFuelType;
      startBtn.textContent = "DOLDURMAYA BAŞLA";
      startBtn.className = "btn good";
      // Allow choosing fuel
      (document.getElementById("gas-fuel-grid") as HTMLElement).style.pointerEvents = "auto";
    } else if (pump.carState === "filling") {
      startBtn.disabled = true;
      startBtn.textContent = "DOLDURULUYOR...";
      startBtn.className = "btn warn";
      (document.getElementById("gas-fuel-grid") as HTMLElement).style.pointerEvents = "none";
    } else if (pump.carState === "done") {
      startBtn.disabled = false;
      startBtn.textContent = "ÖDEME AL";
      startBtn.className = "btn good big";
      (document.getElementById("gas-fuel-grid") as HTMLElement).style.pointerEvents = "none";
    } else {
      startBtn.disabled = true;
      startBtn.textContent = "...";
      startBtn.className = "btn";
      (document.getElementById("gas-fuel-grid") as HTMLElement).style.pointerEvents = "none";
    }
  } else {
    demandFuel.textContent = "—";
    demandLitres.textContent = "—";
    patienceBar.style.width = "0%";
    moodIcon.textContent = "—";
    $("pump-litres").textContent = "00.00";
    $("pump-rate").textContent = "0.00";
    $("pump-price").textContent = "0.00";
    startBtn.disabled = true;
    startBtn.textContent = "Araç Bekleniyor...";
  }
}

export function bindGasUI(s: GameState, onAction: () => void) {
  // Fuel selection buttons click
  $("gas-fuel-grid").addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest("[data-fuel]") as HTMLElement | null;
    if (btn && btn.dataset.fuel) {
      selectedFuelType = btn.dataset.fuel as FuelType;
      onAction();
    }
  });

  // Start / Complete Fill button click
  $("btn-gas-start").addEventListener("click", () => {
    const gs = s.gasStation;
    if (gs.activePumpId === null) return;
    const pump = gs.pumps[gs.activePumpId];
    if (pump.carState === "waiting") {
      if (!selectedFuelType) {
        toast("Lütfen doldurulacak yakıtı seçin!", "bad");
        return;
      }
      const err = startFillingPump(s, gs.activePumpId, selectedFuelType);
      if (err) {
        toast(err, "bad");
      } else {
        toast("Dolum başlatıldı...", "good");
        selectedFuelType = null;
        onAction();
      }
    } else if (pump.carState === "done") {
      const res = completeFillingPump(s, gs.activePumpId);
      if (res) {
        if (res.isCorrect) {
          toast(`Dolum tamamlandı! +${res.pay} ₺`, "good");
        } else {
          toast(`Yanlış yakıt dolduruldu! Müşteri kızgın! +${res.pay} ₺`, "bad");
        }
        onAction();
      }
    }
  });

  // Cancel / Close button click
  $("btn-gas-cancel").addEventListener("click", () => {
    s.gasStation.activePumpId = null;
    selectedFuelType = null;
    onAction();
  });
}

export type { Customer };
