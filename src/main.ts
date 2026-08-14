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

const app = document.getElementById("app")!;
const state: GameState = createState();
const scene = new ShopScene(app);

scene.onCustomerClick = (id) => {
  if (state.phase !== "play") return;
  setActive(state, id);
  paintAll(state, pickCustomer);
};

function pickCustomer(id: number) {
  setActive(state, id);
  paintAll(state, pickCustomer);
}

function afterAction() {
  paintAll(state, pickCustomer);
}

bindUI({
  onStart: () => {
    startGame(state);
    toast("Dükkan açıldı! İlk müşteriler geliyor.", "good");
    afterAction();
  },
  onIng: (id: IngId) => {
    const err = addIngredient(state, id);
    if (err) toast(err, "bad");
    afterAction();
  },
  onServe: () => {
    const r = serve(state);
    if (!r.ok) toast(r.reason, "bad");
    else {
      toast(`+${r.total}₺  (${r.pay}+${r.tip} bahşiş)` + (state.combo > 1 ? `  x${state.combo}` : ""), "good");
      if (state.servedToday >= state.questTarget && state.customers.every((c) => c.leaving)) {
        // day end handled in tick soon
      }
    }
    afterAction();
  },
  onTrash: () => {
    if (state.build.length) {
      trashBuild(state);
      toast("Çöpe atıldı");
      afterAction();
    }
  },
  onDismiss: () => {
    dismiss(state);
    toast("Müşteri gönderildi", "bad");
    afterAction();
  },
  onToggleOpen: () => {
    toggleOpen(state);
    toast(state.open ? "İstasyon açık" : "İstasyon kapalı");
    afterAction();
  },
  onBuyStock: (id) => {
    const err = buyStock(state, id, 5);
    if (err) toast(err, "bad");
    else {
      toast("Stok yenilendi", "good");
      renderOrderModal(state);
      afterAction();
    }
  },
  onBuyUpgrade: (id) => {
    const err = buyUpgrade(state, id);
    if (err) toast(err, "bad");
    else {
      toast("Yükseltme alındı!", "good");
      renderShopModal(state);
      afterAction();
    }
  },
  onNextDay: () => {
    if (state.phase === "gameover") {
      startGame(state);
      toast("Yeni bir şans!", "good");
    } else {
      nextDay(state);
      toast(`Gün ${state.day} başladı`, "good");
    }
    afterAction();
  },
  onPickCustomer: pickCustomer,
});

document.getElementById("btn-order")!.addEventListener("click", () => renderOrderModal(state));
document.getElementById("btn-shop")!.addEventListener("click", () => renderShopModal(state));
document.getElementById("btn-office")!.addEventListener("click", () => renderOfficeModal(state));

window.addEventListener("keydown", (e) => {
  if (state.phase !== "play") return;
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    const r = serve(state);
    if (!r.ok) toast(r.reason, "bad");
    else toast(`+${r.total}₺`, "good");
    afterAction();
  } else if (e.key === "Backspace" || e.key === "x" || e.key === "X") {
    trashBuild(state);
    afterAction();
  } else {
    const n = parseInt(e.key, 10);
    if (n >= 1 && n <= 9) {
      const ing = (["bottom", "patty", "cheese", "lettuce", "tomato", "onion", "pickle", "bacon", "top"] as IngId[])[
        n - 1
      ];
      if (ing) {
        const err = addIngredient(state, ing);
        if (err) toast(err, "bad");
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
        renderDayEnd(state);
        afterAction();
      } else if (ev === "gameover") {
        renderDayEnd(state);
        afterAction();
      } else if (ev.startsWith("timeout:")) {
        toast(ev.slice(8) + " kızdı ve gitti!", "bad");
        afterAction();
      } else if (ev === "spawn") {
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

hideBoot();
openModal("modal-menu");
paintAll(state, pickCustomer);
requestAnimationFrame(frame);
