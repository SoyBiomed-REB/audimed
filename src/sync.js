/**
 * Sincronizacion en tiempo real con Supabase.
 * Mantiene localStorage como cache local.
 */
import { createClient } from "@supabase/supabase-js";

const SYNC_KEY_SUPABASE = "audimed_sync_supabase_config";

const DEFAULT_SUPABASE_CONFIG = {
  url: "https://isvyrbhfdfeonxfsqrvn.supabase.co",
  anonKey: "sb_publishable_94dZIiPWVqTfyhxaOKzp3A_cUAfPWb6",
};

let supabase = null;
let supabaseReady = false;
let syncListeners = [];
let realtimeUnsubs = [];

export function onSyncChange(cb) { syncListeners.push(cb); }
function notifySync(state) { syncListeners.forEach(cb => { try { cb(state); } catch (_) {} }); }

// ---------- Config ----------
export function getSyncConfig() {
  return {
    supabaseConfig: JSON.parse(localStorage.getItem(SYNC_KEY_SUPABASE) || JSON.stringify(DEFAULT_SUPABASE_CONFIG)),
  };
}

export async function setSyncConfig({ supabaseConfig }) {
  if (supabaseConfig) {
    localStorage.setItem(SYNC_KEY_SUPABASE, JSON.stringify(supabaseConfig));
  }
  notifySync({ supabaseReady });
  return { ok: true };
}

// ---------- Supabase (singleton) ----------
export async function initSupabase(config) {
  if (supabase) return { ok: true };
  const cfg = config || DEFAULT_SUPABASE_CONFIG;
  if (!cfg || !cfg.url || !cfg.anonKey) {
    supabaseReady = false;
    return { ok: false, error: "Configuracion de Supabase incompleta." };
  }
  try {
    supabase = createClient(cfg.url, cfg.anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      realtime: { params: { eventsPerSecond: 10 } }
    });
    supabaseReady = true;
    notifySync({ supabaseReady: true });
    return { ok: true };
  } catch (err) {
    supabaseReady = false;
    console.error("Supabase init error:", err);
    return { ok: false, error: err?.message || "Error al inicializar Supabase." };
  }
}

// ---------- Tablas ----------
function tableName(collection) {
  const map = { equipos: "equipos", evaluaciones: "evaluaciones", anexos: "anexos" };
  return map[collection] || collection;
}

// ---------- Push / Pull ----------
export async function pushToCloud(collection, data) {
  if (!supabaseReady || !supabase) return { ok: false, error: "Supabase no inicializado." };
  try {
    const table = tableName(collection);
    await supabase.from(table).delete().neq("id", 0);
    if (Array.isArray(data) && data.length > 0) {
      const { error } = await supabase.from(table).insert(data);
      if (error) throw error;
    } else if (data && typeof data === "object" && !Array.isArray(data)) {
      const { error } = await supabase.from(table).insert(data);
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
  try {
    const table = tableName(collection);
    const { data, error } = await supabase.from(table).select("*");
    if (error) throw error;
    return { ok: true, data: data || [] };
  } catch (err) {
    console.error("pullFromCloud error:", err);
    return { ok: false, error: err?.message, data: null };
  }
}

export function listenCloud(collection, callback) {
  if (!supabaseReady || !supabase) return () => {};
  const table = tableName(collection);
  const channel = supabase
    .channel(`${table}_changes`)
    .on("postgres_changes", { event: "*", schema: "public", table }, () => {
      pullFromCloud(collection).then(res => {
        if (res.ok) callback(res.data);
      });
    })
    .subscribe();
  return () => {
    try { supabase.removeChannel(channel); } catch (_) {}
  };
}

// ---------- Sincronización completa ----------
export async function sincronizarTodo() {
  if (!supabaseReady) {
    const cfg = getSyncConfig();
    await initSupabase(cfg.supabaseConfig);
  }
  if (!supabaseReady) return { ok: false, error: "Supabase no inicializado." };

  try {
    const equiposRes = await pullFromCloud("equipos");
    if (equiposRes.ok && Array.isArray(equiposRes.data) && equiposRes.data.length > 0) {
      localStorage.setItem("biomed_reb_equipos", JSON.stringify(equiposRes.data));
      if (typeof window !== "undefined" && typeof window.invalidarCacheEquipos === "function") {
        try { window.invalidarCacheEquipos(); } catch (_) {}
      }
    }
    const evalsRes = await pullFromCloud("evaluaciones");
    if (evalsRes.ok && Array.isArray(evalsRes.data) && evalsRes.data.length > 0) {
      localStorage.setItem("biomed_reb_evaluaciones", JSON.stringify(evalsRes.data));
    }
    const anexosRes = await pullFromCloud("anexos");
    if (anexosRes.ok && Array.isArray(anexosRes.data) && anexosRes.data.length > 0) {
      const anexosObj = {};
      anexosRes.data.forEach(a => { if (a.tipo_anexo) anexosObj[a.tipo_anexo] = a; });
      if (Object.keys(anexosObj).length) localStorage.setItem("biomed_reb_anexos", JSON.stringify(anexosObj));
    }

    // Tiempo real
    realtimeUnsubs.forEach(u => { try { u(); } catch (_) {} });
    realtimeUnsubs = [];
    const unsubEquipos = listenCloud("equipos", (data) => {
      if (Array.isArray(data) && data.length > 0) {
        localStorage.setItem("biomed_reb_equipos", JSON.stringify(data));
        if (typeof window !== "undefined" && typeof window.cargarInventario === "function") {
          try { window.cargarInventario({ soloTabla: true }); } catch (_) {}
        }
        notifySync({ supabaseReady: true, remoteUpdate: true });
      }
    });
    const unsubEvals = listenCloud("evaluaciones", (data) => {
      if (Array.isArray(data) && data.length > 0) {
        localStorage.setItem("biomed_reb_evaluaciones", JSON.stringify(data));
      }
    });
    const unsubAnexos = listenCloud("anexos", (data) => {
      if (Array.isArray(data) && data.length > 0) {
        const anexosObj = {};
        data.forEach(a => { if (a.tipo_anexo) anexosObj[a.tipo_anexo] = a; });
        if (Object.keys(anexosObj).length) localStorage.setItem("biomed_reb_anexos", JSON.stringify(anexosObj));
      }
    });
    realtimeUnsubs.push(unsubEquipos, unsubEvals, unsubAnexos);

    notifySync({ supabaseReady: true, synced: true });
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
  if (supabaseReady) {
    await sincronizarTodo();
  }
  return { ok: true, supabaseReady };
}

// ---------- Inicialización ----------
export async function initSync() {
  const cfg = getSyncConfig();
  if (cfg.supabaseConfig) {
    await initSupabase(cfg.supabaseConfig);
  }
  if (supabaseReady) {
    await sincronizarTodo();
  }
  notifySync({ supabaseReady });
  return { ok: true, supabaseReady };
}

export function getSyncStatus() {
  return { mode: "cloud", supabaseReady, peers: [] };
}

// ---------- Stubs para compatibilidad ----------
export function getHospitales() { return []; }
export async function agregarHospital() { return { ok: false, error: "No disponible." }; }
export async function seleccionarHospital() { return { ok: false, error: "No disponible." }; }
