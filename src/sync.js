/**
 * Sincronizacion en tiempo real con Supabase.
 * Mantiene localStorage como cache local.
 */
import { createClient } from "@supabase/supabase-js";

const SYNC_KEY_HOSPITAL = "audimed_sync_hospital";
const SYNC_KEY_HOSPITALES = "audimed_sync_hospitales";
const SYNC_KEY_SUPABASE = "audimed_sync_supabase_config";

const DEFAULT_SUPABASE_CONFIG = {
  url: "https://isvyrbhfdfeonxfsqrvn.supabase.co",
  anonKey: "sb_publishable_94dZIiPWVqTfyhxaOKzp3A_cUAfPWb6",
};

let supabase = null;
let supabaseReady = false;
let hospitalId = null;
let realtimeChannels = [];
let syncListeners = [];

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
    hospitalId: localStorage.getItem(SYNC_KEY_HOSPITAL) || "",
    supabaseConfig: JSON.parse(localStorage.getItem(SYNC_KEY_SUPABASE) || JSON.stringify(DEFAULT_SUPABASE_CONFIG)),
  };
}

export async function setSyncConfig({ hospitalId: hid, password, supabaseConfig }) {
  if (password) {
    const h = await hashPassword(password);
    localStorage.setItem(SYNC_KEY_HOSPITAL_PASS, h);
    if (!hid) hid = "hospital-" + h.slice(0, 12);
  }
  if (hid) {
    hospitalId = hid;
    localStorage.setItem(SYNC_KEY_HOSPITAL, hid);
  }
  if (supabaseConfig) {
    localStorage.setItem(SYNC_KEY_SUPABASE, JSON.stringify(supabaseConfig));
  }
  notifySync({ hospitalId, supabaseReady });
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
  if (supabaseReady) await sincronizarTodo();
  notifySync({ hospitalId, supabaseReady });
  return { ok: true, hospitalId: id };
}

// ---------- Supabase ----------
export async function initSupabase(config) {
  const cfg = config || DEFAULT_SUPABASE_CONFIG;
  if (!cfg || !cfg.url || !cfg.anonKey) {
    supabaseReady = false;
    return { ok: false, error: "Configuración de Supabase incompleta." };
  }
  try {
    supabase = createClient(cfg.url, cfg.anonKey, {
      auth: { persistSession: true, autoRefreshToken: true },
      realtime: { params: { eventsPerSecond: 10 } }
    });
    // Auth anónima
    const { data, error } = await supabase.auth.signInAnonymously();
    if (error) console.warn("Anonymous auth error:", error.message);
    supabaseReady = true;
    notifySync({ hospitalId, supabaseReady: true });
    return { ok: true };
  } catch (err) {
    supabaseReady = false;
    console.error("Supabase init error:", err);
    return { ok: false, error: err?.message || "Error al inicializar Supabase." };
  }
}

// ---------- Rutas por hospital ----------
function tableName(collection) {
  // Mapear colecciones a tablas
  const map = { equipos: "equipos", evaluaciones: "evaluaciones", anexos: "anexos" };
  return map[collection] || collection;
}

// ---------- Push / Pull ----------
export async function pushToCloud(collection, data) {
  if (!supabaseReady || !supabase) return { ok: false, error: "Supabase no inicializado." };
  const hid = hospitalId || localStorage.getItem(SYNC_KEY_HOSPITAL);
  if (!hid) return { ok: false, error: "No hay hospital seleccionado." };
  try {
    const table = tableName(collection);
    // Upsert: borrar datos anteriores del hospital y insertar nuevos
    // Para simplificar, usamos delete + insert
    await supabase.from(table).delete().eq("hospital_id", hid);
    if (Array.isArray(data) && data.length > 0) {
      const rows = data.map(item => ({ ...item, hospital_id: hid }));
      const { error } = await supabase.from(table).insert(rows);
      if (error) throw error;
    } else if (data && typeof data === "object" && !Array.isArray(data)) {
      const { error } = await supabase.from(table).insert({ ...data, hospital_id: hid });
      if (error) throw error;
    }
    return { ok: true };
  } catch (err) {
    console.error("pushToCloud error:", err);
    return { ok: false, error: err?.message };
  }
}

export async function pullFromCloud(collection) {
  if (!supabaseReady || !supabase) return { ok: false, error: "Supabase no inicializado.", data: null };
  const hid = hospitalId || localStorage.getItem(SYNC_KEY_HOSPITAL);
  if (!hid) return { ok: false, error: "No hay hospital seleccionado.", data: null };
  try {
    const table = tableName(collection);
    const { data, error } = await supabase.from(table).select("*").eq("hospital_id", hid);
    if (error) throw error;
    return { ok: true, data: data || [] };
  } catch (err) {
    console.error("pullFromCloud error:", err);
    return { ok: false, error: err?.message, data: null };
  }
}

export function listenCloud(collection, callback) {
  if (!supabaseReady || !supabase) return () => {};
  const hid = hospitalId || localStorage.getItem(SYNC_KEY_HOSPITAL);
  if (!hid) return () => {};
  const table = tableName(collection);
  const channel = supabase
    .channel(`${table}_${hid}`)
    .on("postgres_changes", { event: "*", schema: "public", table }, (payload) => {
      // Solo procesar cambios del mismo hospital
      const row = payload.new || payload.old;
      if (row && row.hospital_id === hid) {
        // Re-pull all data for simplicity
        pullFromCloud(collection).then(res => {
          if (res.ok) callback(res.data);
        });
      }
    })
    .subscribe();
  realtimeChannels.push(channel);
  return () => {
    try { supabase.removeChannel(channel); } catch (_) {}
  };
}

// ---------- Sincronización completa ----------
export async function sincronizarTodo() {
  const hid = hospitalId || localStorage.getItem(SYNC_KEY_HOSPITAL);
  if (!hid) return { ok: false, error: "No hay hospital seleccionado." };
  hospitalId = hid;

  if (!supabaseReady) {
    const cfg = getSyncConfig();
    await initSupabase(cfg.supabaseConfig);
  }
  if (!supabaseReady) return { ok: false, error: "Supabase no inicializado." };

  try {
    const equiposRes = await pullFromCloud("equipos");
    if (equiposRes.ok && Array.isArray(equiposRes.data)) {
      // Strip hospital_id before storing locally
      const equipos = equiposRes.data.map(({ hospital_id, ...rest }) => rest);
      localStorage.setItem("biomed_reb_equipos", JSON.stringify(equipos));
      if (typeof window !== "undefined" && typeof window.invalidarCacheEquipos === "function") {
        try { window.invalidarCacheEquipos(); } catch (_) {}
      }
    }
    const evalsRes = await pullFromCloud("evaluaciones");
    if (evalsRes.ok && Array.isArray(evalsRes.data)) {
      const evals = evalsRes.data.map(({ hospital_id, ...rest }) => rest);
      localStorage.setItem("biomed_reb_evaluaciones", JSON.stringify(evals));
    }
    const anexosRes = await pullFromCloud("anexos");
    if (anexosRes.ok && Array.isArray(anexosRes.data)) {
      const anexos = anexosRes.data.map(({ hospital_id, ...rest }) => rest);
      // Reconstruct anexos object
      const anexosObj = {};
      anexos.forEach(a => { if (a.tipo_anexo) anexosObj[a.tipo_anexo] = a; });
      if (Object.keys(anexosObj).length) localStorage.setItem("biomed_reb_anexos", JSON.stringify(anexosObj));
    }

    // Tiempo real: escuchar cambios remotos
    realtimeChannels.forEach(ch => { try { supabase.removeChannel(ch); } catch (_) {} });
    realtimeChannels = [];
    const unsubEquipos = listenCloud("equipos", (data) => {
      if (Array.isArray(data)) {
        const equipos = data.map(({ hospital_id, ...rest }) => rest);
        localStorage.setItem("biomed_reb_equipos", JSON.stringify(equipos));
        if (typeof window !== "undefined" && typeof window.cargarInventario === "function") {
          try { window.cargarInventario({ soloTabla: true }); } catch (_) {}
        }
        notifySync({ hospitalId, supabaseReady: true, remoteUpdate: true });
      }
    });
    const unsubEvals = listenCloud("evaluaciones", (data) => {
      if (Array.isArray(data)) {
        const evals = data.map(({ hospital_id, ...rest }) => rest);
        localStorage.setItem("biomed_reb_evaluaciones", JSON.stringify(evals));
      }
    });
    realtimeChannels.push(unsubEquipos, unsubEvals);

    notifySync({ hospitalId, supabaseReady: true, synced: true });
    return { ok: true };
  } catch (err) {
    console.error("sincronizarTodo error:", err);
    return { ok: false, error: err?.message };
  }
}

// ---------- Auto-conexión ----------
export async function autoConnectPeer() {
  const cfg = getSyncConfig();
  if (cfg.supabaseConfig) {
    await initSupabase(cfg.supabaseConfig);
  }
  if (supabaseReady && cfg.hospitalId) {
    hospitalId = cfg.hospitalId;
    await sincronizarTodo();
  }
  return { ok: true, hospitalId, supabaseReady };
}

// ---------- Inicialización ----------
export async function initSync() {
  const cfg = getSyncConfig();
  hospitalId = cfg.hospitalId;
  if (cfg.supabaseConfig) {
    await initSupabase(cfg.supabaseConfig);
  }
  if (hospitalId && supabaseReady) {
    await sincronizarTodo();
  }
  notifySync({ hospitalId, supabaseReady });
  return { ok: true, hospitalId, supabaseReady };
}

export function getSyncStatus() {
  return { mode: "cloud", hospitalId, supabaseReady, isLeader: false, peers: [] };
}
