// Configuración de Firebase desde variables de entorno (Vite)
const DEFAULT_FIREBASE_CONFIG = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "",
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "",
  databaseURL: import.meta.env.VITE_FIREBASE_DATABASE_URL || "",
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "",
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "",
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "",
  appId: import.meta.env.VITE_FIREBASE_APP_ID || "",
};

/**
 * Sincronizacion en tiempo real: LAN (peer-to-peer simple) + Firebase (nube).
 * Mantiene localStorage como cache local.
 *
 * Modos:
 *  - "offline": solo localStorage, sin red.
 *  - "lan": sincroniza con la primera maquina que actua como servidor local.
 *  - "cloud": sincroniza con Firebase (tiempo real).
 *  - "hybrid": LAN + cloud (Firebase como respaldo).
 */
import { guardarEnBackendServer, sincronizarConBackendServer } from "./storage.js";

const SYNC_KEY_MODE = "audimed_sync_mode";
const SYNC_KEY_HOSPITAL = "audimed_sync_hospital";
const SYNC_KEY_HOSPITALES = "audimed_sync_hospitales";
const SYNC_KEY_HOSPITAL_PASS = "audimed_sync_hospital_pass_hash";
const SYNC_KEY_FIREBASE = "audimed_sync_firebase_config";
const SYNC_KEY_LEADER = "audimed_sync_leader_id";

let firebaseApp = null;
let firebaseDb = null;
let firebaseReady = false;
let syncMode = "offline";
let hospitalId = null;
let leaderId = null;
let peers = [];
let heartbeatTimer = null;
let syncListeners = [];

export function onSyncChange(cb) { syncListeners.push(cb); }
function notifySync(state) { syncListeners.forEach(cb => { try { cb(state); } catch (_) {} }); }

// ---------- Hash simple para contraseña de hospital ----------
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

// ---------- Configuración ----------
export function getSyncConfig() {
  return {
    mode: localStorage.getItem(SYNC_KEY_MODE) || "hybrid",
    hospitalId: localStorage.getItem(SYNC_KEY_HOSPITAL) || "",
    firebaseConfig: JSON.parse(localStorage.getItem(SYNC_KEY_FIREBASE) || JSON.stringify(DEFAULT_FIREBASE_CONFIG)),
  };
}

export async function setSyncConfig({ mode, hospitalId: hid, password, firebaseConfig }) {
  if (mode) {
    syncMode = mode;
    localStorage.setItem(SYNC_KEY_MODE, mode);
  }
  if (password) {
    const h = await hashPassword(password);
    localStorage.setItem(SYNC_KEY_HOSPITAL_PASS, h);
    // Derivar hospitalId de la contraseña si no se proporcionó uno explícito
    if (!hid) {
      hid = "hospital-" + h.slice(0, 12);
    }
  }
  if (hid) {
    hospitalId = hid;
    localStorage.setItem(SYNC_KEY_HOSPITAL, hid);
  }
  if (firebaseConfig) {
    localStorage.setItem(SYNC_KEY_FIREBASE, JSON.stringify(firebaseConfig));
  }
  notifySync({ mode: syncMode, hospitalId, firebaseReady });
  return { ok: true };
}

// ---------- Firebase ----------
export async function initFirebase(config) {
  const cfg = config || DEFAULT_FIREBASE_CONFIG;
  if (!cfg || !cfg.apiKey || !cfg.databaseURL) {
    firebaseReady = false;
    return { ok: false, error: "Configuración de Firebase incompleta." };
  }
  try {
    // Cargar SDK de Firebase dinámicamente (solo si está disponible)
    if (typeof window !== "undefined" && !window.firebase) {
      // Intentar cargar desde CDN
      await new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = "https://www.gstatic.com/firebasejs/10.12.0/firebase-app-compat.js";
        s.onload = resolve;
        s.onerror = reject;
        document.head.appendChild(s);
      });
      await new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = "https://www.gstatic.com/firebasejs/10.12.0/firebase-database-compat.js";
        s.onload = resolve;
        s.onerror = reject;
        document.head.appendChild(s);
      });
      // Auth SDK (para autenticación anónima)
      if (!window.firebase?.auth) {
        await new Promise((resolve, reject) => {
          const s = document.createElement("script");
          s.src = "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth-compat.js";
          s.onload = resolve;
          s.onerror = reject;
          document.head.appendChild(s);
        });
      }
    }
    if (window.firebase && !window.firebase.apps?.length) {
      firebaseApp = window.firebase.initializeApp(config);
    } else if (window.firebase?.apps?.length) {
      firebaseApp = window.firebase.app();
    }
    firebaseDb = window.firebase.database();
    // Autenticación anónima (permite que las reglas auth != null funcionen)
    try {
      if (window.firebase.auth) {
        const auth = window.firebase.auth();
        if (!auth.currentUser) {
          await auth.signInAnonymously();
        }
      }
    } catch (authErr) {
      console.warn("Anonymous auth failed:", authErr?.message);
    }
    firebaseReady = true;
    notifySync({ mode: syncMode, hospitalId, firebaseReady: true });
    return { ok: true };
  } catch (err) {
    firebaseReady = false;
    console.error("Firebase init error:", err);
    return { ok: false, error: err?.message || "Error al inicializar Firebase." };
  }
}

// ---------- Rutas por hospital ----------
function dbPath(collection) {
  const hid = hospitalId || "default";
  return `hospitals/${hid}/${collection}`;
}

// ---------- Push / Pull de datos ----------
export async function pushToCloud(collection, data) {
  if (!firebaseReady || !firebaseDb) return { ok: false, error: "Firebase no inicializado." };
  try {
    await firebaseDb.ref(dbPath(collection)).set(data);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message };
  }
}

export async function pullFromCloud(collection) {
  if (!firebaseReady || !firebaseDb) return { ok: false, error: "Firebase no inicializado.", data: null };
  try {
    const snap = await firebaseDb.ref(dbPath(collection)).get();
    return { ok: true, data: snap.val() };
  } catch (err) {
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

// ---------- Sincronización LAN simple (vía BroadcastChannel + servidor local) ----------
// Nota: para sincronización real entre máquinas distintas en LAN se requiere
// un servidor HTTP/WebSocket (Rust/Tauri) o WebRTC. Aquí se implementa el
// descubrimiento y heartbeat básico; la sincronización efectiva entre máquinas
// se realiza vía Firebase cuando está habilitado.

let lanLeader = null;
let lanHeartbeat = null;

export function startLanDiscovery() {
  if (typeof BroadcastChannel === "undefined") return;
  const ch = new BroadcastChannel("audimed_lan_discovery");
  ch.onmessage = (ev) => {
    const msg = ev.data || {};
    if (msg.type === "heartbeat" && msg.leaderId) {
      lanLeader = msg.leaderId;
      if (msg.hospitalId) window.__audimed_lan_hospital = msg.hospitalId;
    }
    if (msg.type === "whoisleader") {
      if (leaderId) {
        ch.postMessage({ type: "heartbeat", leaderId, hospitalId });
      }
    }
  };
  // Heartbeat si somos líder
  if (leaderId) {
    lanHeartbeat = setInterval(() => {
      ch.postMessage({ type: "heartbeat", leaderId, hospitalId });
    }, 5000);
    ch.postMessage({ type: "heartbeat", leaderId, hospitalId });
  }
  // Consultar líder
  ch.postMessage({ type: "whoisleader" });
  return ch;
}

export function claimLeadership() {
  leaderId = "machine-" + Math.random().toString(36).slice(2, 10);
  localStorage.setItem(SYNC_KEY_LEADER, leaderId);
  startLanDiscovery();
  notifySync({ mode: syncMode, hospitalId, leaderId, isLeader: true });
  return leaderId;
}

export function releaseLeadership() {
  leaderId = null;
  localStorage.removeItem(SYNC_KEY_LEADER);
  if (lanHeartbeat) { clearInterval(lanHeartbeat); lanHeartbeat = null; }
  notifySync({ mode: syncMode, hospitalId, leaderId: null, isLeader: false });
}

// ---------- Auto-conexión de peers ----------
export async function autoConnectPeer() {
  // 1. Intentar descubrir hospitalId vía LAN (sin contraseña)
  const ch = startLanDiscovery();
  await new Promise(r => setTimeout(r, 3000));
  if (lanLeader && !hospitalId) {
    // Buscar hospitalId en heartbeats recibidos (almacenado en lanLeaderHospital)
    if (window.__audimed_lan_hospital) {
      hospitalId = window.__audimed_lan_hospital;
      localStorage.setItem(SYNC_KEY_HOSPITAL, hospitalId);
    }
  }
  // 2. Si Firebase está habilitado, sincronizar desde la nube
  const cfg = getSyncConfig();
  if (cfg.mode === "cloud" || cfg.mode === "hybrid") {
    if (cfg.firebaseConfig) {
      await initFirebase(cfg.firebaseConfig);
    }
    if (firebaseReady) {
      // Si hay hospitalId de LAN, usarlo; si no, usar el de config
      if (!hospitalId && cfg.hospitalId) hospitalId = cfg.hospitalId;
      if (hospitalId) {
        localStorage.setItem(SYNC_KEY_HOSPITAL, hospitalId);
        notifySync({ mode: syncMode, hospitalId, firebaseReady: true });
      }
    }
  }
  return { ok: true, hospitalId, firebaseReady };
}

// ---------- Sincronización completa ----------
export async function sincronizarTodo() {
  const cfg = getSyncConfig();
  syncMode = cfg.mode;
  hospitalId = cfg.hospitalId;

  if (firebaseReady && (syncMode === "cloud" || syncMode === "hybrid")) {
    // Pull de datos desde Firebase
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
    notifySync({ mode: syncMode, hospitalId, firebaseReady: true, synced: true });

    // Tiempo real: escuchar cambios remotos
    if (!window.__audimed_listeners) window.__audimed_listeners = [];
    const unsubEquipos = listenCloud("equipos", (data) => {
      if (Array.isArray(data)) {
        localStorage.setItem("biomed_reb_equipos", JSON.stringify(data));
        if (typeof window !== "undefined" && typeof window.cargarInventario === "function") {
          try { window.cargarInventario({ soloTabla: true }); } catch (_) {}
        }
        notifySync({ mode: syncMode, hospitalId, firebaseReady: true, remoteUpdate: true });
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
    window.__audimed_listeners.push(unsubEquipos, unsubEvals, unsubAnexos);
  }
  return { ok: true };
}

// ---------- Inicialización ----------

// ---------- Gestión de hospitales ----------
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
  const cfg = getSyncConfig();
  if (cfg.firebaseConfig) {
    await initFirebase(cfg.firebaseConfig);
  }
  await sincronizarTodo();
  notifySync({ mode: syncMode, hospitalId, firebaseReady, isLeader: !!leaderId });
  return { ok: true, hospitalId: id };
}

function hashPasswordSync(pass) {
  // Synchronous simple hash (for sync use). Real hashing is async via hashPassword.
  let h = 0;
  for (let i = 0; i < pass.length; i++) {
    h = ((h << 5) - h + pass.charCodeAt(i)) | 0;
  }
  return Math.abs(h).toString(16).padStart(12, "0").slice(0, 12);
}

// Asegurar hospital por defecto
if (getHospitales().length === 0) {
  agregarHospital("Hospital del Niño LP", "hospitalLP2026").catch(() => {});
  localStorage.setItem(SYNC_KEY_HOSPITAL, "hospital-" + "hospitalLP2026".split("").reduce((a,c)=>((a<<5)-a+c.charCodeAt(0))|0,0).toString(16).padStart(12,"0").slice(0,12));
}

export async function initSync() {
  const cfg = getSyncConfig();
  syncMode = cfg.mode;
  hospitalId = cfg.hospitalId;
  if (cfg.firebaseConfig) {
    await initFirebase(cfg.firebaseConfig);
  }
  if (syncMode === "lan" || syncMode === "hybrid") {
    startLanDiscovery();
  }
  if (syncMode === "cloud" || syncMode === "hybrid") {
    await autoConnectPeer();
  }
  await sincronizarTodo();
  notifySync({ mode: syncMode, hospitalId, firebaseReady, leaderId, isLeader: !!leaderId });
  // Auto-activar Firebase si hay config y modo cloud/hybrid
  if ((syncMode === "cloud" || syncMode === "hybrid") && !firebaseReady) {
    const cfg = getSyncConfig();
    if (cfg.firebaseConfig) {
      const res = await initFirebase(cfg.firebaseConfig);
      if (res.ok) await sincronizarTodo();
    }
  }
  return { ok: true, mode: syncMode, hospitalId, firebaseReady };
}

export function getSyncStatus() {
  return { mode: syncMode, hospitalId, firebaseReady, leaderId, isLeader: !!leaderId, peers };
}
