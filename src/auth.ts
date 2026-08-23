/* ── X.com Authentication & Global Cloud DB ── */

export interface UserAccount {
  username: string; // clean lowercase handle without @ or 'godoman'
  displayName: string; // formatted with @
  password: string;
  role: "admin" | "player";
  banned: boolean;
  banReason?: string;
  createdAt: string;
  lastLoginAt: string;
  savedGame?: any;
}

const USERS_STORAGE_KEY = "HAMBURGERCI_USERS_V2";
const SESSION_STORAGE_KEY = "HAMBURGERCI_SESSION_USER_V2";
const CLOUD_DB_URL = "https://api.restful-api.dev/objects/ff8081819ff5b11001a02ba9afdc7c96";

function initUserDb(): Record<string, UserAccount> {
  let db: Record<string, UserAccount> = {};
  try {
    const raw = localStorage.getItem(USERS_STORAGE_KEY);
    if (raw) {
      db = JSON.parse(raw);
    }
  } catch {
    db = {};
  }

  // Pre-seed godoman Super Admin
  if (!db["godoman"]) {
    db["godoman"] = {
      username: "godoman",
      displayName: "👑 godoman (Admin)",
      password: "godoman2026!",
      role: "admin",
      banned: false,
      createdAt: new Date().toLocaleDateString("tr-TR"),
      lastLoginAt: new Date().toLocaleDateString("tr-TR"),
      savedGame: null,
    };
    saveLocalDb(db);
  }

  return db;
}

function saveLocalDb(db: Record<string, UserAccount>) {
  try {
    localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(db));
  } catch (err) {
    console.error("Failed to save local user database:", err);
  }
}

function pushToCloudDb(db: Record<string, UserAccount>) {
  fetch(CLOUD_DB_URL, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "hamburgerci_db", data: db }),
  }).catch((e) => console.warn("Background cloud sync warning:", e));
}

function saveDb(db: Record<string, UserAccount>) {
  saveLocalDb(db);
  pushToCloudDb(db);
}

// Asynchronously sync local DB with cloud DB (cross-device support)
export async function syncCloudDb(): Promise<Record<string, UserAccount>> {
  const localDb = initUserDb();
  try {
    const res = await fetch(CLOUD_DB_URL);
    if (res.ok) {
      const payload = await res.json();
      const cloudDb: Record<string, UserAccount> = payload?.data || {};
      let updated = false;
      for (const [k, v] of Object.entries(cloudDb)) {
        if (!localDb[k] || JSON.stringify(localDb[k]) !== JSON.stringify(v)) {
          localDb[k] = v;
          updated = true;
        }
      }
      if (updated) {
        saveLocalDb(localDb);
      }
      // Check if any local users are missing in cloud and push them
      let cloudNeedsUpdate = false;
      for (const [k, v] of Object.entries(localDb)) {
        if (!cloudDb[k]) {
          cloudDb[k] = v;
          cloudNeedsUpdate = true;
        }
      }
      if (cloudNeedsUpdate) {
        pushToCloudDb(localDb);
      }
    }
  } catch (err) {
    console.warn("Cloud DB fetch offline/warning:", err);
  }
  return localDb;
}

// Fire cloud sync immediately on module load
syncCloudDb();

export function detectXHandleFromUrl(): string {
  try {
    const params = new URLSearchParams(window.location.search);
    const handle =
      params.get("x_user") ||
      params.get("u") ||
      params.get("handle") ||
      params.get("user") ||
      params.get("ref") ||
      "";
    return handle.replace(/^@/, "").trim();
  } catch {
    return "";
  }
}

export function getCurrentUser(): UserAccount | null {
  try {
    const username = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!username) return null;
    const db = initUserDb();
    const user = db[username];
    if (!user || user.banned) {
      if (user?.banned) logoutUser();
      return null;
    }
    return user;
  } catch {
    return null;
  }
}

export function registerUser(rawUsername: string, password: string): { user: UserAccount | null; error: string | null } {
  const clean = rawUsername.replace(/^@/, "").trim().toLowerCase();
  if (!clean || clean.length < 2) {
    return { user: null, error: "Lütfen geçerli bir X kullanıcı adı girin (en az 2 karakter)!" };
  }
  if (!password || password.length < 3) {
    return { user: null, error: "Şifre en az 3 karakter olmalıdır!" };
  }

  const db = initUserDb();
  if (db[clean]) {
    return { user: null, error: "Bu kullanıcı adı zaten kayıtlı! Lütfen 'Giriş Yap' sekmesini kullanın." };
  }

  const isGodoman = clean === "godoman";
  const newUser: UserAccount = {
    username: clean,
    displayName: isGodoman ? "👑 godoman (Admin)" : `@${clean}`,
    password,
    role: isGodoman ? "admin" : "player",
    banned: false,
    createdAt: new Date().toLocaleDateString("tr-TR"),
    lastLoginAt: new Date().toLocaleDateString("tr-TR"),
  };

  db[clean] = newUser;
  saveDb(db);
  localStorage.setItem(SESSION_STORAGE_KEY, clean);
  return { user: newUser, error: null };
}

export function loginUser(rawUsername: string, password: string): { user: UserAccount | null; error: string | null } {
  const clean = rawUsername.replace(/^@/, "").trim().toLowerCase();
  if (!clean) return { user: null, error: "Kullanıcı adı boş bırakılamaz!" };

  const db = initUserDb();
  const user = db[clean];
  if (!user) {
    return { user: null, error: "Kullanıcı bulunamadı! Lütfen önce kayıt olun." };
  }

  if (user.banned) {
    return { user: null, error: `🚨 Bu hesap engellenmiştir! Sebep: ${user.banReason || "Kural ihlali."}` };
  }

  if (user.password !== password) {
    return { user: null, error: "Hatalı şifre girdiniz! Şifrenizi kontrol edin." };
  }

  user.lastLoginAt = new Date().toLocaleDateString("tr-TR");
  saveDb(db);
  localStorage.setItem(SESSION_STORAGE_KEY, clean);
  return { user, error: null };
}

export function logoutUser(): void {
  try {
    localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch (err) {
    console.error("Logout error:", err);
  }
}

export function getAllUsers(): UserAccount[] {
  const db = initUserDb();
  return Object.values(db);
}

export function toggleBanUser(username: string, reason = "Yönetici kararı"): { success: boolean; error: string | null } {
  const clean = username.replace(/^@/, "").trim().toLowerCase();
  if (clean === "godoman") {
    return { success: false, error: "Süper yönetici (godoman) engellenemez!" };
  }

  const db = initUserDb();
  const user = db[clean];
  if (!user) return { success: false, error: "Kullanıcı bulunamadı!" };

  user.banned = !user.banned;
  user.banReason = user.banned ? reason : undefined;
  saveDb(db);
  return { success: true, error: null };
}

export function grantMoneyToUser(username: string, amount: number): { success: boolean; error: string | null } {
  const clean = username.replace(/^@/, "").trim().toLowerCase();
  const db = initUserDb();
  const user = db[clean];
  if (!user) return { success: false, error: "Kullanıcı bulunamadı!" };

  if (!user.savedGame) {
    user.savedGame = { money: 150 };
  }
  user.savedGame.money = (user.savedGame.money || 0) + amount;
  saveDb(db);
  return { success: true, error: null };
}

export function saveUserGameData(username: string, gameState: any): void {
  const clean = username.replace(/^@/, "").trim().toLowerCase();
  const db = initUserDb();
  if (db[clean]) {
    db[clean].savedGame = gameState;
    saveDb(db);
  }
}
