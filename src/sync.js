/**
 * Sincronizacion en tiempo real con Supabase.
 * Mantiene localStorage como cache local.
 */
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = "https://isvyrbhfdfeonxfsqrvn.supabase.co";
const SUPABASE_KEY = "sb_publishable_94dZIiPWVqTfyhxaOKzp3A_cUAfPWb6";

let supabase = null;
let ready = false;
let listeners = [];

export function onSyncChange(cb) { listeners.push(cb); }
function notify(state) { listeners.forEach(cb => { try { cb(state); } catch (_) {} }); }

// ---------- Inicializar Supabase ----------
export async function initSupabase() {
  if (supabase) return { ok: true };
  try {
    supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      realtime: { params: { eventsPerSecond: 10 } }
    });
    ready = true;
    notify({ ready: true });
    return { ok: true };
  } catch (err) {
    ready = false;
    console.error("Supabase init error:", err);
    return { ok: false, error: err?.message };
  }
}

// ---------- Push (guardar) ----------
export async function pushToCloud(collection, data) {
  if (!ready || !supabase) return { ok: false, error: "No conectado" };
  try {
    const rows = Array.isArray(data) ? data : [data];
    if (rows.length === 0) return { ok: true };
    const { error } = await supabase.from(collection).upsert(rows, { onConflict: "id" });
    if (error) throw error;
    return { ok: true };
  } catch (err) {
    console.error("pushToCloud error:", err);
    return { ok: false, error: err?.message };
  }
}

// ---------- Pull (cargar) ----------
export async function pullFromCloud(collection) {
  if (!ready || !supabase) return { ok: false, error: "No conectado", data: null };
  try {
    const { data, error } = await supabase.from(collection).select("*");
    if (error) throw error;
    return { ok: true, data: data || [] };
  } catch (err) {
    console.error("pullFromCloud error:", err);
    return { ok: false, error: err?.message, data: null };
  }
}

// ---------- Escuchar cambios en tiempo real ----------
export function listenCloud(collection, callback) {
  if (!ready || !supabase) return () => {};
  const channelName = collection + "_rt_" + Date.now();
  const channel = supabase.channel(channelName);
  channel.on("postgres_changes", { event: "*", schema: "public", table: collection }, () => {
    pullFromCloud(collection).then(res => {
      if (res.ok) callback(res.data);
    });
  });
  channel.subscribe();
  return () => {
    try { supabase.removeChannel(channel); } catch (_) {}
  };
}

// ---------- Sincronización completa ----------
export async function sincronizarTodo() {
  if (!ready) await initSupabase();
  if (!ready) return { ok: false, error: "No conectado a Supabase" };

  try {
    // Cargar equipos
    const equiposRes = await pullFromCloud("equipos");
    if (equiposRes.ok && equiposRes.data.length === 0) {
      await subirInventarioLocal();
    }
    if (equiposRes.ok && Array.isArray(equiposRes.data) && equiposRes.data.length > 0) {
      localStorage.setItem("biomed_reb_equipos", JSON.stringify(equiposRes.data));
      if (typeof window !== "undefined" && typeof window.invalidarCacheEquipos === "function") {
        try { window.invalidarCacheEquipos(); } catch (_) {}
      }
      if (typeof window !== "undefined" && typeof window.cargarInventario === "function") {
        try { window.cargarInventario({ soloTabla: true }); } catch (_) {}
      }
    }

    // Cargar evaluaciones
    const evalsRes = await pullFromCloud("evaluaciones");
    if (evalsRes.ok && Array.isArray(evalsRes.data) && evalsRes.data.length > 0) {
      localStorage.setItem("biomed_reb_evaluaciones", JSON.stringify(evalsRes.data));
    }

    // Cargar anexos
    const anexosRes = await pullFromCloud("anexos");
    if (anexosRes.ok && Array.isArray(anexosRes.data) && anexosRes.data.length > 0) {
      const anexosObj = {};
      anexosRes.data.forEach(a => { if (a.tipo_anexo) anexosObj[a.tipo_anexo] = a; });
      if (Object.keys(anexosObj).length) localStorage.setItem("biomed_reb_anexos", JSON.stringify(anexosObj));
    }

    // Escuchar cambios en tiempo real
    const unsubEquipos = listenCloud("equipos", (data) => {
      if (Array.isArray(data) && data.length > 0) {
        localStorage.setItem("biomed_reb_equipos", JSON.stringify(data));
        if (typeof window !== "undefined" && typeof window.cargarInventario === "function") {
          try { window.cargarInventario({ soloTabla: true }); } catch (_) {}
        }
        notify({ ready: true, remoteUpdate: true });
      }
    });

    notify({ ready: true, synced: true });
    return { ok: true };
  } catch (err) {
    console.error("sincronizarTodo error:", err);
    return { ok: false, error: err?.message };
  }
}

// ---------- Inicialización ----------
export async function initSync() {
  await initSupabase();
  if (ready) {
    await sincronizarTodo();
  }
  notify({ ready });
  return { ok: true, ready };
}

export function getSyncStatus() {
  return { ready, connected: ready };
}

export async function subirInventarioLocal() {
  if (!ready) return { ok: false, error: "No conectado" };
  let equipos = [];
  try { equipos = JSON.parse(localStorage.getItem("biomed_reb_equipos") || "[]"); } catch (_) {}
  if (!Array.isArray(equipos) || equipos.length === 0) return { ok: true, count: 0 };
  const lote = 200;
  for (let i = 0; i < equipos.length; i += lote) {
    const res = await pushToCloud("equipos", equipos.slice(i, i + lote));
    if (!res.ok) return res;
  }
  return { ok: true, count: equipos.length };
}

// ---------- Stubs para compatibilidad ----------
export function getHospitales() { return []; }
export async function agregarHospital() { return { ok: false, error: "No disponible." }; }
export async function seleccionarHospital() { return { ok: false, error: "No disponible." }; }
export function getSyncConfig() { return { supabaseConfig: { url: SUPABASE_URL, anonKey: SUPABASE_KEY } }; }
export async function setSyncConfig() { return { ok: true }; }
export async function autoConnectPeer() { await initSync(); return { ok: true, ready }; }
