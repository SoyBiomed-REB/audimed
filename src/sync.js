/**
 * Sincronizacion en tiempo real con Supabase.
 * localStorage sigue como cache local; los datos compartidos viven en Supabase.
 * Cada registro se guarda en una fila { id, datos }, donde datos es el registro completo.
 */
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = "https://isvyrbhfdfeonxfsqrvn.supabase.co";
const SUPABASE_KEY = "sb_publishable_94dZIiPWVqTfyhxaOKzp3A_cUAfPWb6";
const LOTE = 200;
const PAGINA = 1000;

const TABLAS = {
  equipos: { clave: "biomed_reb_equipos", esLista: true },
  evaluaciones: { clave: "biomed_reb_evaluaciones", esLista: true },
  anexos: { clave: "biomed_reb_anexos", esLista: false },
  usuarios: { clave: "biomed_reb_lista_usuarios", esLista: true },
};

let supabase = null;
let ready = false;
let suscrito = false;

export async function initSupabase() {
  if (supabase) return { ok: true };
  try {
    supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      realtime: { params: { eventsPerSecond: 10 } }
    });
    ready = true;
    return { ok: true };
  } catch (err) {
    ready = false;
    console.error("Supabase init error:", err);
    return { ok: false, error: err?.message };
  }
}

function aFilas(collection, data) {
  if (collection === "anexos") {
    if (!data || typeof data !== "object") return [];
    return Object.entries(data).map(([tipo, valor]) => ({ id: tipo, datos: valor }));
  }
  const lista = Array.isArray(data) ? data : [data];
  return lista
    .filter(r => r)
    .map((r, i) => ({ id: String(r.id ?? `${r.equipo_id ?? "x"}-${i}`), datos: r }));
}

function desdeFilas(collection, filas) {
  if (collection === "anexos") {
    const obj = {};
    filas.forEach(f => { obj[f.id] = f.datos; });
    return obj;
  }
  return filas.map(f => f.datos);
}

export async function pushToCloud(collection, data) {
  if (!ready || !supabase) return { ok: false, error: "No conectado" };
  try {
    const filas = aFilas(collection, data);
    for (let i = 0; i < filas.length; i += LOTE) {
      const { error } = await supabase.from(collection).upsert(filas.slice(i, i + LOTE), { onConflict: "id" });
      if (error) throw error;
    }
    return { ok: true };
  } catch (err) {
    console.error("pushToCloud error:", err);
    return { ok: false, error: err?.message };
  }
}

export async function deleteFromCloud(collection, ids) {
  if (!ready || !supabase) return { ok: false, error: "No conectado" };
  const lista = (ids || []).map(String);
  try {
    for (let i = 0; i < lista.length; i += LOTE) {
      const { error } = await supabase.from(collection).delete().in("id", lista.slice(i, i + LOTE));
      if (error) throw error;
    }
    return { ok: true };
  } catch (err) {
    console.error("deleteFromCloud error:", err);
    return { ok: false, error: err?.message };
  }
}

export async function pullFromCloud(collection) {
  if (!ready || !supabase) return { ok: false, error: "No conectado", data: null };
  try {
    const filas = [];
    for (let desde = 0; ; desde += PAGINA) {
      const { data, error } = await supabase
        .from(collection)
        .select("id, datos")
        .order("id")
        .range(desde, desde + PAGINA - 1);
      if (error) throw error;
      filas.push(...(data || []));
      if (!data || data.length < PAGINA) break;
    }
    return { ok: true, data: desdeFilas(collection, filas) };
  } catch (err) {
    console.error("pullFromCloud error:", err);
    return { ok: false, error: err?.message, data: null };
  }
}

export function listenCloud(collection, callback) {
  if (!ready || !supabase) return () => {};
  const channel = supabase.channel(`${collection}_rt_${Date.now()}`);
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

function leerLocal(collection) {
  const { clave, esLista } = TABLAS[collection];
  try {
    return JSON.parse(localStorage.getItem(clave) || (esLista ? "[]" : "{}"));
  } catch (_) {
    return esLista ? [] : {};
  }
}

function estaVacio(valor) {
  return Array.isArray(valor) ? valor.length === 0 : !valor || Object.keys(valor).length === 0;
}

function guardarLocal(collection, valor) {
  localStorage.setItem(TABLAS[collection].clave, JSON.stringify(valor));
  if (collection === "equipos" && typeof window !== "undefined") {
    try { window.invalidarCacheEquipos?.(); } catch (_) {}
    try { window.cargarInventario?.({ soloTabla: true }); } catch (_) {}
  }
}

async function sincronizarColeccion(collection) {
  const res = await pullFromCloud(collection);
  if (!res.ok) throw new Error(res.error || `No se pudo leer ${collection}`);
  if (estaVacio(res.data)) {
    const local = leerLocal(collection);
    if (!estaVacio(local)) {
      const subida = await pushToCloud(collection, local);
      if (!subida.ok) throw new Error(subida.error);
    }
    return;
  }
  guardarLocal(collection, res.data);
}

export async function sincronizarTodo() {
  if (!ready) await initSupabase();
  if (!ready) return { ok: false, error: "No conectado a Supabase" };
  try {
    for (const collection of Object.keys(TABLAS)) {
      await sincronizarColeccion(collection);
    }
    if (!suscrito) {
      suscrito = true;
      for (const collection of Object.keys(TABLAS)) {
        listenCloud(collection, data => guardarLocal(collection, data));
      }
    }
    return { ok: true };
  } catch (err) {
    console.error("sincronizarTodo error:", err);
    return { ok: false, error: err?.message };
  }
}

export async function initSync() {
  await initSupabase();
  if (ready) await sincronizarTodo();
  return { ok: ready, ready };
}

export function getSyncStatus() {
  return { ready, connected: ready };
}
