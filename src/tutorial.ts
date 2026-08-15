/**
 * Tutorial / Onboarding system for Hamburgerci
 * Step-by-step interactive guide for new players.
 */

export interface TutorialStep {
  id: string;
  text: string;
  highlight?: string; // CSS selector to highlight
  action?: string; // event to wait for before proceeding
  position?: "top" | "bottom" | "center";
  emoji?: string;
}

const STEPS: TutorialStep[] = [
  {
    id: "welcome",
    text: "Hamburgerci'ye hoş geldin! 🍔\nDükkânını aç ve ilk müşterine hazırlan.",
    position: "center",
    emoji: "👋",
  },
  {
    id: "customer",
    text: "Sol tarafta müşteri sırası görünecek.\nBir müşteriyi tıklayarak seç.",
    highlight: ".queue",
    position: "bottom",
    emoji: "👤",
    action: "customer-selected",
  },
  {
    id: "recipe",
    text: "Siparişi gör: malzemeleri SIRAYLA ekle.\nÖnce alt ekmek, sonra köfte, peynir…",
    highlight: "#svc-recipe",
    position: "top",
    emoji: "📋",
  },
  {
    id: "build",
    text: "Malzeme butonlarına tıklayarak burger'ı oluştur.\nSıra önemli — siparişle aynı olmalı!",
    highlight: "#ing-grid",
    position: "top",
    emoji: "🔨",
    action: "ingredient-added",
  },
  {
    id: "serve",
    text: "Tüm malzemeler hazır olunca SERVİS ET'e bas!\nNe kadar hızlısan o kadar bahşiş.",
    highlight: "#btn-serve",
    position: "top",
    emoji: "🛎️",
    action: "served",
  },
];

const STORAGE_KEY = "hamburgerci_tutorial_done";

export class Tutorial {
  private overlay: HTMLElement;
  private stepIdx = 0;
  private active = false;
  private resolveWait: (() => void) | null = null;
  private highlightEl: HTMLElement | null = null;
  onComplete: (() => void) | null = null;

  constructor() {
    this.overlay = document.createElement("div");
    this.overlay.id = "tutorial-overlay";
    this.overlay.innerHTML = `
      <div class="tut-backdrop"></div>
      <div class="tut-card">
        <div class="tut-emoji"></div>
        <div class="tut-text"></div>
        <div class="tut-footer">
          <span class="tut-progress"></span>
          <button class="tut-skip">Atla</button>
          <button class="tut-next">Devam →</button>
        </div>
      </div>
      <div class="tut-highlight-ring"></div>
    `;
    document.body.appendChild(this.overlay);

    this.overlay.querySelector(".tut-skip")!.addEventListener("click", () => this.finish());
    this.overlay.querySelector(".tut-next")!.addEventListener("click", () => this.next());
    this.overlay.style.display = "none";
  }

  isDone(): boolean {
    return localStorage.getItem(STORAGE_KEY) === "1";
  }

  start() {
    if (this.isDone()) return;
    this.stepIdx = 0;
    this.active = true;
    this.overlay.style.display = "block";
    this.showStep();
  }

  signal(event: string) {
    if (!this.active) return;
    const step = STEPS[this.stepIdx];
    if (step?.action === event && this.resolveWait) {
      this.resolveWait();
      this.resolveWait = null;
    }
  }

  private showStep() {
    const step = STEPS[this.stepIdx];
    if (!step) {
      this.finish();
      return;
    }

    const card = this.overlay.querySelector(".tut-card") as HTMLElement;
    const emoji = this.overlay.querySelector(".tut-emoji") as HTMLElement;
    const text = this.overlay.querySelector(".tut-text") as HTMLElement;
    const progress = this.overlay.querySelector(".tut-progress") as HTMLElement;
    const ring = this.overlay.querySelector(".tut-highlight-ring") as HTMLElement;
    const nextBtn = this.overlay.querySelector(".tut-next") as HTMLButtonElement;

    emoji.textContent = step.emoji || "💡";
    text.textContent = step.text;
    progress.textContent = `${this.stepIdx + 1} / ${STEPS.length}`;

    // Highlight target element
    if (this.highlightEl) {
      this.highlightEl.style.removeProperty("position");
      this.highlightEl.style.removeProperty("z-index");
      this.highlightEl.style.removeProperty("box-shadow");
    }

    if (step.highlight) {
      const el = document.querySelector(step.highlight) as HTMLElement | null;
      if (el) {
        this.highlightEl = el;
        const rect = el.getBoundingClientRect();
        ring.style.display = "block";
        ring.style.left = `${rect.left - 6}px`;
        ring.style.top = `${rect.top - 6}px`;
        ring.style.width = `${rect.width + 12}px`;
        ring.style.height = `${rect.height + 12}px`;

        // Position card relative to highlighted element
        if (step.position === "top") {
          card.style.top = `${Math.max(10, rect.top - 160)}px`;
          card.style.bottom = "auto";
        } else if (step.position === "bottom") {
          card.style.top = `${rect.bottom + 16}px`;
          card.style.bottom = "auto";
        }
        card.style.left = "50%";
        card.style.transform = "translateX(-50%)";
      } else {
        ring.style.display = "none";
      }
    } else {
      ring.style.display = "none";
      // Center the card
      card.style.top = "50%";
      card.style.left = "50%";
      card.style.transform = "translate(-50%, -50%)";
    }

    // If step has an action, disable the next button until the action happens
    if (step.action) {
      nextBtn.textContent = "Bekleniyor…";
      nextBtn.disabled = true;
      // But also auto-advance if signal fires
      const waitPromise = new Promise<void>((resolve) => {
        this.resolveWait = resolve;
      });
      waitPromise.then(() => {
        nextBtn.textContent = "Devam →";
        nextBtn.disabled = false;
        // Auto-advance after a brief delay
        setTimeout(() => {
          if (this.active && this.stepIdx < STEPS.length) this.next();
        }, 800);
      });
    } else {
      nextBtn.textContent = "Devam →";
      nextBtn.disabled = false;
    }
  }

  private next() {
    this.stepIdx++;
    if (this.stepIdx >= STEPS.length) {
      this.finish();
    } else {
      this.showStep();
    }
  }

  private finish() {
    this.active = false;
    this.overlay.style.display = "none";
    localStorage.setItem(STORAGE_KEY, "1");
    if (this.highlightEl) {
      this.highlightEl.style.removeProperty("position");
      this.highlightEl.style.removeProperty("z-index");
      this.highlightEl.style.removeProperty("box-shadow");
      this.highlightEl = null;
    }
    if (this.onComplete) this.onComplete();
  }

  isActive(): boolean {
    return this.active;
  }

  reset() {
    localStorage.removeItem(STORAGE_KEY);
  }
}
