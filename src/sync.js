/**
 * Sincronizacion en tiempo real con Firebase.
 * Mantiene localStorage como cache local.
 */
const SYNC_KEY_MODE = "audimed_sync_mode";
const SYNC_KEY_HOSPITAL = "audimed_sync_hospital";
const SYNC_KEY_HOSPITALES = "audimed_sync_hospitales";
const SYNC_KEY_FIREBASE = "audimed_sync_firebase_config";

const DEFAULT_FIREBASE_CONFIG = {
  apiKey: "AIzaSyBJQPCvWPOjJG9CB_V3tAPynK0s7T_jDVk",
  authDomain: "hospital-ni.firebaseapp.com",
  databaseURL: "https://hospital-ni-default-rtdb.firebaseio.com",
  projectId: "hospital-ni",
  storageBucket: "hospital-ni.firebasestorage.app",
  messagingSenderId: "835537354357",
  appId: "1:835537354357:web:0640b44f8e0374516c423c",
};

let firebaseApp = null;
let firebaseDb = null;
let firebaseAuth = null;
let firebaseReady = false;
let hospitalId = null;
let syncListeners = [];
let realtimeUnsubs = [];

export function onSyncChange(cb) { syncListeners.push(cb); }
function notifySync(state) { syncListeners.forEach(cb => { try { cb(state); } catch (_) {} }); }

// ---------- Hash ----------
async function hashPassword(pass) {
  if (!pass) return "";
  try {
    const buf = new TextEncoder().encode(pass);
    const hash = await crypto.subtle.digest("SHA-256", buf);
    return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, "0")).join("");
  } catch (_) {
    return pass;
  }
}

// ---------- Config ----------
export function getSyncConfig() {
  return {
    mode: "cloud",
    hospitalId: localStorage.getItem(SYNC_KEY_HOSPITAL) || "",
    firebaseConfig: JSON.parse(localStorage.getItem(SYNC_KEY_FIREBASE) || JSON.stringify(DEFAULT_FIREBASE_CONFIG)),
  };
}

export async function setSyncConfig({ hospitalId: hid, password, firebaseConfig }) {
  if (password) {
    const h = await hashPassword(password);
    localStorage.setItem(SYNC_KEY_HOSPITAL_PASS, h);
    if (!hid) hid = "hospital-" + h.slice(0, 12);
  }
  if (hid) {
    hospitalId = hid;
    localStorage.setItem(SYNC_KEY_HOSPITAL, hid);
  }
  if (firebaseConfig) {
    localStorage.setItem(SYNC_KEY_FIREBASE, JSON.stringify(firebaseConfig));
  }
  notifySync({ mode: "cloud", hospitalId, firebaseReady });
  return { ok: true };
}

// ---------- Hospitales ----------
export function getHospitales() {
  try { return JSON.parse(localStorage.getItem(SYNC_KEY_HOSPITALES) || "[]"); } catch (_) { return []; }
}

export async function agregarHospital(nombre, password) {
  const hospitales = getHospitales();
  const h = await hashPassword(password || "");
  const id = "hospital-" + h.slice(0, 12);
  if (hospitales.find(x => x.id === id)) {
    return { ok: false, error: "El hospital ya existe." };
  }
  hospitales.push({ id, nombre: nombre || id, passwordHash: h, creado: new Date().toISOString() });
  localStorage.setItem(SYNC_KEY_HOSPITALES, JSON.stringify(hospitales));
  return { ok: true, id };
}

export async function seleccionarHospital(id, password) {
  const hospitales = getHospitales();
  const h = hospitales.find(x => x.id === id);
  if (!h) return { ok: false, error: "Hospital no encontrado." };
  if (password) {
    const hash = await hashPassword(password);
    if (hash !== h.passwordHash) return { ok: false, error: "Contraseña incorrecta." };
  }
  hospitalId = id;
  localStorage.setItem(SYNC_KEY_HOSPITAL, id);
  if (firebaseReady) await sincronizarTodo();
  notifySync({ mode: "cloud", hospitalId, firebaseReady });
  return { ok: true, hospitalId: id };
}

// ---------- Firebase ----------
export async function initFirebase(config) {
  const cfg = config || DEFAULT_FIREBASE_CONFIG;
  if (!cfg || !cfg.apiKey || !cfg.databaseURL) {
    firebaseReady = false;
    return { ok: false, error: "Configuración de Firebase incompleta." };
  }
  try {
    if (typeof window !== "undefined" && !window.firebase) {
      await new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = "https://www.gstatic.com/firebasejs/10.12.0/firebase-app-compat.js";
        s.onload = resolve; s.onerror = reject;
        document.head.appendChild(s);
      });
      await new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = "https://www.gstatic.com/firebasejs/10.12.0/firebase-database-compat.js";
        s.onload = resolve; s.onerror = reject;
        document.head.appendChild(s);
      });
      await new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth-compat.js";
        s.onload = resolve; s.onerror = reject;
        document.head.appendChild(s);
      });
    }
    if (window.firebase && !window.firebase.apps?.length) {
      firebaseApp = window.firebase.initializeApp(cfg);
    } else if (window.firebase?.apps?.length) {
      firebaseApp = window.firebase.app();
    }
    firebaseDb = window.firebase.database();
    // Auth anónima
    try {
      const auth = window.firebase.auth();
      if (!auth.currentUser) await auth.signInAnonymously();
    } catch (authErr) {
      console.warn("Anonymous auth failed:", authErr?.message);
    }
    firebaseReady = true;
    notifySync({ mode: "cloud", hospitalId, firebaseReady: true });
    return { ok: true };
  } catch (err) {
    firebaseReady = false;
    console.error("Firebase init error:", err);
    return { ok: false, error: err?.message || "Error al inicializar Firebase." };
  }
}

// ---------- Rutas por hospital ----------
function dbPath(collection) {
  const hid = hospitalId || localStorage.getItem(SYNC_KEY_HOSPITAL) || "default";
  return `hospitals/${hid}/${collection}`;
}

// ---------- Push / Pull ----------
export async function pushToCloud(collection, data) {
  if (!firebaseReady || !firebaseDb) return { ok: false, error: "Firebase no inicializado." };
  try {
    await firebaseDb.ref(dbPath(collection)).set(data);
    return { ok: true };
  } catch (err) {
    console.error("pushToCloud error:", err);
    return { ok: false, error: err?.message };
  }
}

export async function pullFromCloud(collection) {
  if (!firebaseReady || !firebaseDb) return { ok: false, error: "Firebase no inicializado.", data: null };
  try {
    const snap = await firebaseDb.ref(dbPath(collection)).get();
    return { ok: true, data: snap.val() };
  } catch (err) {
    console.error("pullFromCloud error:", err);
    return { ok: false, error: err?.message, data: null };
  }
}

export function listenCloud(collection, callback) {
  if (!firebaseReady || !firebaseDb) return () => {};
  const ref = firebaseDb.ref(dbPath(collection));
  const handler = (snap) => callback(snap.val());
  ref.on("value", handler);
  return () => ref.off("value", handler);
}

// ---------- Sincronización completa ----------
export async function sincronizarTodo() {
  if (!firebaseReady || !firebaseDb) return { ok: false, error: "Firebase no inicializado." };
  const hid = hospitalId || localStorage.getItem(SYNC_KEY_HOSPITAL);
  if (!hid) return { ok: false, error: "No hay hospital seleccionado." };
  hospitalId = hid;

  try {
    const equiposRes = await pullFromCloud("equipos");
    if (equiposRes.ok && Array.isArray(equiposRes.data)) {
      localStorage.setItem("biomed_reb_equipos", JSON.stringify(equiposRes.data));
      if (typeof window !== "undefined" && typeof window.invalidarCacheEquipos === "function") {
        try { window.invalidarCacheEquipos(); } catch (_) {}
      }
    }
    const evalsRes = await pullFromCloud("evaluaciones");
    if (evalsRes.ok && Array.isArray(evalsRes.data)) {
      localStorage.setItem("biomed_reb_evaluaciones", JSON.stringify(evalsRes.data));
    }
    const anexosRes = await pullFromCloud("anexos");
    if (anexosRes.ok && anexosRes.data) {
      localStorage.setItem("biomed_reb_anexos", JSON.stringify(anexosRes.data));
    }

    // Tiempo real: escuchar cambios remotos
    realtimeUnsubs.forEach(u => { try { u(); } catch (_) {} });
    realtimeUnsubs = [];
    const unsubEquipos = listenCloud("equipos", (data) => {
      if (Array.isArray(data)) {
        localStorage.setItem("biomed_reb_equipos", JSON.stringify(data));
        if (typeof window !== "undefined" && typeof window.cargarInventario === "function") {
          try { window.cargarInventario({ soloTabla: true }); } catch (_) {}
        }
        notifySync({ mode: "cloud", hospitalId, firebaseReady: true, remoteUpdate: true });
      }
    });
    const unsubEvals = listenCloud("evaluaciones", (data) => {
      if (Array.isArray(data)) {
        localStorage.setItem("biomed_reb_evaluaciones", JSON.stringify(data));
      }
    });
    const unsubAnexos = listenCloud("anexos", (data) => {
      if (data && typeof data === "object") {
        localStorage.setItem("biomed_reb_anexos", JSON.stringify(data));
      }
    });
    realtimeUnsubs.push(unsubEquipos, unsubEvals, unsubAnexos);

    notifySync({ mode: "cloud", hospitalId, firebaseReady: true, synced: true });
    return { ok: true };
  } catch (err) {
    console.error("sincronizarTodo error:", err);
    return { ok: false, error: err?.message };
  }
}

// ---------- Auto-conexión ----------
export async function autoConnectPeer() {
  const cfg = getSyncConfig();
  if (cfg.firebaseConfig) {
    await initFirebase(cfg.firebaseConfig);
  }
  if (firebaseReady && cfg.hospitalId) {
    hospitalId = cfg.hospitalId;
    await sincronizarTodo();
  }
  return { ok: true, hospitalId, firebaseReady };
}

// ---------- Inicialización ----------
export async function initSync() {
  const cfg = getSyncConfig();
  hospitalId = cfg.hospitalId;
  if (cfg.firebaseConfig) {
    await initFirebase(cfg.firebaseConfig);
  }
  if (hospitalId && firebaseReady) {
    await sincronizarTodo();
  }
  notifySync({ mode: "cloud", hospitalId, firebaseReady, isLeader: false });
  return { ok: true, mode: "cloud", hospitalId, firebaseReady };
}

export function getSyncStatus() {
  return { mode: "cloud", hospitalId, firebaseReady, isLeader: false, peers: [] };
}
