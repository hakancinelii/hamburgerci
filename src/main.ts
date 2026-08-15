import {
  createState,
  startGame,
  nextDay,
  tick,
  addIngredient,
  serve,
  trashBuild,
  dismiss,
  buyStock,
  buyUpgrade,
  toggleOpen,
  setActive,
  saveGame,
  loadGame,
  hasSave,
  type GameState,
} from "./state";
import { ShopScene } from "./scene";
import {
  bindUI,
  hideBoot,
  paintAll,
  toast,
  renderDayEnd,
  renderOrderModal,
  renderShopModal,
  renderOfficeModal,
  openModal,
} from "./ui";
import type { IngId } from "./data";
import * as sfx from "./audio";
import { Tutorial } from "./tutorial";

/* ── Juice effects ── */

function floatMoney(amount: number) {
  const el = document.createElement("div");
  el.className = "juice-float";
  el.textContent = `+${amount}₺`;
  el.style.left = `${50 + (Math.random() - 0.5) * 20}%`;
  el.style.top = `${30 + Math.random() * 10}%`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1200);
}

function flyingMoney(amount: number) {
  const moneyEl = document.getElementById("hud-money");
  if (!moneyEl) return;
  const rect = moneyEl.getBoundingClientRect();
  const count = Math.min(Math.max(3, Math.floor(amount / 10)), 8);
  for (let i = 0; i < count; i++) {
    const el = document.createElement("div");
    el.className = "juice-money-fly";
    el.textContent = "₺";
    el.style.left = `${rect.left + rect.width / 2}px`;
    el.style.top = `${rect.top}px`;
    el.style.color = i % 2 === 0 ? "#27a05a" : "#1d7c45";
    el.style.setProperty("--fly-x", `${(Math.random() - 0.5) * 80}px`);
    el.style.setProperty("--fly-y", `${-40 - Math.random() * 60}px`);
    el.style.setProperty("--fly-x2", `${(Math.random() - 0.5) * 120}px`);
    el.style.setProperty("--fly-y2", `${-80 - Math.random() * 80}px`);
    el.style.setProperty("--fly-x3", `${(Math.random() - 0.5) * 100}px`);
    el.style.animationDelay = `${i * 0.08}s`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1800);
  }
}

function animateCounter(elementId: string) {
  const el = document.getElementById(elementId);
  if (!el) return;
  el.classList.add("counter-animate", "bump");
  setTimeout(() => el.classList.remove("bump"), 300);
}

function comboPopup(combo: number) {
  if (combo < 2) return;
  const el = document.createElement("div");
  el.className = "juice-combo";
  el.textContent = `x${combo} KOMBO!`;
  if (combo >= 5) el.classList.add("mega");
  if (combo >= 10) el.classList.add("ultra");
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1400);
}

function screenShake(intensity = 6) {
  const canvas = document.querySelector("#app canvas") as HTMLElement | null;
  if (!canvas) return;
  canvas.style.animation = "none";
  // Force reflow
  void canvas.offsetHeight;
  canvas.style.setProperty("--shake-intensity", `${intensity}px`);
  canvas.style.animation = `shake 0.35s ease-out`;
  setTimeout(() => {
    canvas.style.animation = "none";
  }, 400);
}

function confetti() {
  const colors = ["#f44336", "#ffeb3b", "#4caf50", "#2196f3", "#ff9800", "#e91e63"];
  for (let i = 0; i < 30; i++) {
    const el = document.createElement("div");
    el.className = "juice-confetti";
    el.style.left = `${Math.random() * 100}%`;
    el.style.backgroundColor = colors[Math.floor(Math.random() * colors.length)];
    el.style.animationDuration = `${0.8 + Math.random() * 0.6}s`;
    el.style.animationDelay = `${Math.random() * 0.3}s`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 2000);
  }
}

/* ── Core setup ── */

const app = document.getElementById("app")!;
const state: GameState = createState();
const scene = new ShopScene(app);
const tutorial = new Tutorial();

scene.onCustomerClick = (id) => {
  if (state.phase !== "play") return;
  setActive(state, id);
  paintAll(state, pickCustomer);
  tutorial.signal("customer-selected");
};

function pickCustomer(id: number) {
  setActive(state, id);
  paintAll(state, pickCustomer);
}

function afterAction() {
  paintAll(state, pickCustomer);
}

/* ── Check for saved game & update menu ── */
const saved = hasSave();

bindUI({
  onStart: () => {
    startGame(state);
    sfx.playClick();
    toast("Dükkan açıldı! İlk müşteriler geliyor.", "good");
    afterAction();
    // Start tutorial on first play
    setTimeout(() => tutorial.start(), 1200);
  },
  onIng: (id: IngId) => {
    const err = addIngredient(state, id);
    if (err) {
      toast(err, "bad");
      sfx.playError();
    } else {
      sfx.playAdd();
      tutorial.signal("ingredient-added");
    }
    afterAction();
  },
  onServe: () => {
    const r = serve(state);
    if (!r.ok) {
      toast(r.reason, "bad");
      sfx.playError();
      screenShake(4);
    } else {
      sfx.playServe();
      sfx.playMoney();
      floatMoney(r.total);
      flyingMoney(r.total);
      animateCounter("hud-money");
      toast(
        `+${r.total}₺  (${r.pay}+${r.tip} bahşiş)` +
          (state.combo > 1 ? `  x${state.combo}` : ""),
        "good",
      );
      if (state.combo > 1) {
        sfx.playCombo(state.combo);
        comboPopup(state.combo);
      }
      if (state.combo >= 5) confetti();
      tutorial.signal("served");
      if (
        state.servedToday >= state.questTarget &&
        state.customers.every((c) => c.leaving)
      ) {
        // day end handled in tick soon
      }
    }
    afterAction();
  },
  onTrash: () => {
    if (state.build.length) {
      trashBuild(state);
      sfx.playTrash();
      toast("Çöpe atıldı");
      afterAction();
    }
  },
  onDismiss: () => {
    dismiss(state);
    sfx.playTimeout();
    toast("Müşteri gönderildi", "bad");
    afterAction();
  },
  onToggleOpen: () => {
    toggleOpen(state);
    sfx.playClick();
    toast(state.open ? "İstasyon açık" : "İstasyon kapalı");
    afterAction();
  },
  onBuyStock: (id) => {
    const err = buyStock(state, id, 5);
    if (err) {
      toast(err, "bad");
      sfx.playError();
    } else {
      sfx.playStock();
      toast("Stok yenilendi", "good");
      renderOrderModal(state);
      afterAction();
    }
  },
  onBuyUpgrade: (id) => {
    const err = buyUpgrade(state, id);
    if (err) {
      toast(err, "bad");
      sfx.playError();
    } else {
      sfx.playUpgrade();
      confetti();
      toast("Yükseltme alındı!", "good");
      renderShopModal(state);
      afterAction();
    }
  },
  onNextDay: () => {
    if (state.phase === "gameover") {
      startGame(state);
      sfx.playClick();
      toast("Yeni bir şans!", "good");
    } else {
      nextDay(state);
      sfx.playClick();
      toast(`Gün ${state.day} başladı`, "good");
    }
    afterAction();
  },
  onPickCustomer: pickCustomer,
});

document
  .getElementById("btn-order")!
  .addEventListener("click", () => renderOrderModal(state));
document
  .getElementById("btn-shop")!
  .addEventListener("click", () => renderShopModal(state));
document
  .getElementById("btn-office")!
  .addEventListener("click", () => renderOfficeModal(state));

window.addEventListener("keydown", (e) => {
  if (state.phase !== "play") return;
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    const r = serve(state);
    if (!r.ok) {
      toast(r.reason, "bad");
      sfx.playError();
    } else {
      sfx.playServe();
      sfx.playMoney();
      floatMoney(r.total);
      toast(`+${r.total}₺`, "good");
      if (state.combo > 1) {
        sfx.playCombo(state.combo);
        comboPopup(state.combo);
      }
      tutorial.signal("served");
    }
    afterAction();
  } else if (e.key === "Backspace" || e.key === "x" || e.key === "X") {
    trashBuild(state);
    sfx.playTrash();
    afterAction();
  } else {
    const n = parseInt(e.key, 10);
    if (n >= 1 && n <= 9) {
      const ing = (
        [
          "bottom",
          "patty",
          "cheese",
          "lettuce",
          "tomato",
          "onion",
          "pickle",
          "bacon",
          "top",
        ] as IngId[]
      )[n - 1];
      if (ing) {
        const err = addIngredient(state, ing);
        if (err) {
          toast(err, "bad");
          sfx.playError();
        } else {
          sfx.playAdd();
          tutorial.signal("ingredient-added");
        }
        afterAction();
      }
    }
  }
});

let uiAcc = 0;
function frame() {
  const dt = Math.min(0.05, scene.clock.getDelta());

  if (state.phase === "play") {
    const { events } = tick(state, dt);
    for (const ev of events) {
      if (ev === "dayend") {
        sfx.playDayEnd();
        saveGame(state);
        renderDayEnd(state);
        afterAction();
      } else if (ev === "gameover") {
        sfx.playGameOver();
        screenShake(10);
        renderDayEnd(state);
        afterAction();
      } else if (ev.startsWith("timeout:")) {
        sfx.playTimeout();
        toast(ev.slice(8) + " kızdı ve gitti!", "bad");
        afterAction();
      } else if (ev === "spawn") {
        sfx.playSpawn();
        afterAction();
      }
    }

    state.customers = state.customers.filter((c) => {
      if (!c.leaving) return true;
      const mesh = scene.customers.get(c.id);
      if (!mesh) return false;
      const d = mesh.root.position.distanceTo(mesh.target);
      return d > 0.4;
    });
  }

  scene.update(state, dt);
  scene.render();

  uiAcc += dt;
  if (uiAcc > 0.2 && state.phase === "play") {
    uiAcc = 0;
    paintAll(state, pickCustomer);
  }

  requestAnimationFrame(frame);
}

/* ── Setup "Continue" button if save exists ── */
if (saved) {
  const startBtn = document.getElementById("btn-start")!;
  const continueBtn = document.createElement("button");
  continueBtn.className = "btn good big";
  continueBtn.id = "btn-continue";
  continueBtn.type = "button";
  continueBtn.textContent = "DEVAM ET";
  continueBtn.style.marginBottom = "8px";
  startBtn.parentElement!.insertBefore(continueBtn, startBtn);
  startBtn.textContent = "YENİ OYUN";
  startBtn.classList.remove("big");
  startBtn.style.fontSize = "14px";
  startBtn.style.padding = "10px 20px";

  continueBtn.addEventListener("click", () => {
    const s = createState();
    Object.assign(state, s);
    loadGame(state);
    state.phase = "play";
    state.open = true;
    state.servedToday = 0;
    state.wrongToday = 0;
    state.tipsToday = 0;
    state.revenueToday = 0;
    state.questTarget = (state as any).questTarget || 8;
    state.customers = [];
    state.activeId = null;
    state.build = [];
    state.spawnTimer = 1.5;
    state.daySeconds = 0;
    state.combo = 0;
    state.hour = 10;
    state.minute = 0;
    state.clockAcc = 0;
    import("./state").then(({ spawnCustomer }) => spawnCustomer(state));
    document.getElementById("modal-menu")!.classList.remove("show");
    sfx.playClick();
    toast(`Gün ${state.day} — Devam ediliyor!`, "good");
    afterAction();
  });
}

/* ── Sound toggle button ── */
const soundBtn = document.getElementById("btn-sound");
if (soundBtn) {
  soundBtn.addEventListener("click", () => {
    const m = sfx.toggleMute();
    soundBtn.textContent = m ? "🔇" : "🔊";
  });
}

/* ── Bottom Navigation (Mobile) ── */
function setActiveNav(id: string) {
  document.querySelectorAll("#bottom-nav .bnav-item").forEach((b) => b.classList.remove("active"));
  document.getElementById(id)?.classList.add("active");
}

document.getElementById("bnav-shop")?.addEventListener("click", () => {
  if (scene.driveMode) scene.exitDrive?.();
  if (scene.footballMode) scene.toggleFootballPublic?.();
  setActiveNav("bnav-shop");
  sfx.playClick();
});

document.getElementById("bnav-city")?.addEventListener("click", () => {
  if (scene.driveMode) scene.exitDrive?.();
  if (scene.footballMode) scene.toggleFootballPublic?.();
  // Zoom out camera to explore
  scene.camDist0 = 80;
  setActiveNav("bnav-city");
  sfx.playClick();
  toast("Kasabayı keşfet! 🏙️");
});

document.getElementById("bnav-drive")?.addEventListener("click", () => {
  if (!scene.driveMode) scene.toggleDrivePublic?.();
  setActiveNav("bnav-drive");
  sfx.playClick();
});

document.getElementById("bnav-football")?.addEventListener("click", () => {
  if (!scene.footballMode) scene.toggleFootballPublic?.();
  setActiveNav("bnav-football");
  sfx.playClick();
});

/* ── City & Building Editor Handlers ── */

const editorStatus = document.getElementById("editor-status");
const editorActions = document.getElementById("editor-actions");

function updateEditorUI(bldg: any | null) {
  if (bldg) {
    if (editorStatus) {
      editorStatus.innerHTML = `🏢 <strong>Seçili Bina:</strong> ${bldg.id}<br><span style="font-size:10px;color:var(--ink);">Konum: (${Math.round(bldg.x)}, ${Math.round(bldg.z)}) · Boyut: ${Math.round(bldg.w)}x${Math.round(bldg.d)}</span>`;
    }
    if (editorActions) {
      editorActions.style.opacity = "1";
      editorActions.style.pointerEvents = "auto";
    }
  } else {
    if (editorStatus) {
      editorStatus.textContent = "👆 Düzenlemek istediğiniz binaya tıklayın";
    }
    if (editorActions) {
      editorActions.style.opacity = "0.4";
      editorActions.style.pointerEvents = "none";
    }
  }
}

scene.onBuildingSelect = (bldg) => {
  updateEditorUI(bldg);
};

// Initial state
updateEditorUI(null);

document.getElementById("btn-editor")?.addEventListener("click", () => {
  scene.toggleEditor();
  toast(scene.editorMode ? "Şehir İmar Modu Açıldı! 🏗️" : "İmar Modu Kapatıldı");
});

document.getElementById("bnav-editor")?.addEventListener("click", () => {
  if (scene.driveMode) scene.exitDrive?.();
  if (scene.footballMode) scene.toggleFootballPublic?.();
  setActiveNav("bnav-editor");
  scene.toggleEditor(true);
  toast("Şehir İmar Modu Açıldı! 🏗️");
});

document.getElementById("btn-close-editor")?.addEventListener("click", () => {
  scene.toggleEditor(false);
  setActiveNav("bnav-shop");
});

// D-pad movement buttons
document.getElementById("btn-bldg-up")?.addEventListener("click", () => {
  scene.moveSelectedBuilding(0, -2);
});
document.getElementById("btn-bldg-down")?.addEventListener("click", () => {
  scene.moveSelectedBuilding(0, 2);
});
document.getElementById("btn-bldg-left")?.addEventListener("click", () => {
  scene.moveSelectedBuilding(-2, 0);
});
document.getElementById("btn-bldg-right")?.addEventListener("click", () => {
  scene.moveSelectedBuilding(2, 0);
});
document.getElementById("btn-bldg-rot")?.addEventListener("click", () => {
  scene.rotateSelectedBuilding();
});

// Demolish / remove building
document.getElementById("btn-bldg-delete")?.addEventListener("click", () => {
  scene.demolishSelectedBuilding();
  toast("Bina başarıyla yıkıldı ve kaldırıldı! 💥", "good");
});

// Add new building
document.getElementById("btn-bldg-add")?.addEventListener("click", () => {
  scene.addingBuildingMode = true;
  scene.addingParkingMode = false;
  scene.clearBuildingSelection();
  if (editorStatus) {
    editorStatus.innerHTML = `➕ <strong style="color:var(--green-dark);">Yeni Bina Ekle:</strong><br>Haritada boş bir noktaya tıklayın!`;
  }
  toast("Yeni binayı koymak istediğin yere tıkla! 🏗️");
});

// Parking lot capacity slider
const parkingSlider = document.getElementById("parking-capacity") as HTMLInputElement | null;
const parkingCapLabel = document.getElementById("parking-cap-label");
if (parkingSlider) {
  parkingSlider.addEventListener("input", () => {
    const val = parseInt(parkingSlider.value, 10);
    scene.parkingCapacity = val;
    if (parkingCapLabel) parkingCapLabel.textContent = val + " araç";
  });
}

// Add parking lot
document.getElementById("btn-parking-add")?.addEventListener("click", () => {
  scene.addingParkingMode = true;
  scene.addingBuildingMode = false;
  scene.clearBuildingSelection();
  const cap = scene.parkingCapacity;
  if (editorStatus) {
    editorStatus.innerHTML = `🅿️ <strong style="color:#1976d2;">${cap} Araçlık Otopark Ekle:</strong><br>Haritada konumu tıklayarak seçin!`;
  }
  toast(`${cap} araçlık otopark yerleştirmek için haritaya tıkla! 🅿️`);
});

// Reset city layout
document.getElementById("btn-city-reset")?.addEventListener("click", () => {
  scene.resetCityLayout();
  toast("Şehir planı orijinal haline getirildi! 🔄", "good");
});

hideBoot();
openModal("modal-menu");
paintAll(state, pickCustomer);

let lastRender = 0;
const targetFPS = 30;
function loop(time: number) {
  const delta = time - lastRender;
  if (delta >= 1000 / targetFPS) {
    frame();
    lastRender = time;
  }
requestAnimationFrame(loop);

/* ── PWA: masaüstü/kısayol kurulumu için service worker + install düğmesi ── */
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}

let deferredPrompt: any = null;
const installBtn = document.getElementById("btn-install") as HTMLButtonElement | null;
window.addEventListener("beforeinstallprompt", (e: any) => {
  e.preventDefault();
  deferredPrompt = e;
  if (installBtn) installBtn.style.display = "block";
});
window.addEventListener("appinstalled", () => {
  deferredPrompt = null;
  if (installBtn) installBtn.style.display = "none";
});
installBtn?.addEventListener("click", async () => {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  await deferredPrompt.userChoice;
  deferredPrompt = null;
  if (installBtn) installBtn.style.display = "none";
});
}
requestAnimationFrame(loop);
