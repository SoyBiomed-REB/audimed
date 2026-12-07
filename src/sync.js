/**
 * Sincronizacion con Supabase.
 * localStorage sigue como cache local; los datos compartidos viven en Supabase.
 * Cada registro se guarda en una fila { id, datos, actualizado }, donde datos es el registro completo.
 */
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = "https://isvyrbhfdfeonxfsqrvn.supabase.co";
const SUPABASE_KEY = "sb_publishable_94dZIiPWVqTfyhxaOKzp3A_cUAfPWb6";
const LOTE = 200;
const PAGINA = 1000;
const INTERVALO_SONDEO = 15000;
const ESPERA_REFRESCO = 1500;
const EVENTO_REMOTO = "audimed:datos-remotos";

const TABLAS = {
  equipos: { clave: "biomed_reb_equipos", esLista: true },
  evaluaciones: { clave: "biomed_reb_evaluaciones", esLista: true },
  anexos: { clave: "biomed_reb_anexos", esLista: false },
  usuarios: { clave: "biomed_reb_lista_usuarios", esLista: true },
};

let supabase = null;
let ready = false;
let suscrito = false;
let huellas = {};
let enviados = {};
let esperas = {};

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
  const actualizado = new Date().toISOString();
  if (collection === "anexos") {
    if (!data || typeof data !== "object") return [];
    return Object.entries(data).map(([tipo, valor]) => ({ id: tipo, datos: valor, actualizado }));
  }
  const lista = Array.isArray(data) ? data : [data];
  return lista
    .filter(r => r)
    .map((r, i) => ({ id: String(r.id ?? `${r.equipo_id ?? "x"}-${i}`), datos: r, actualizado }));
}

function desdeFilas(collection, filas) {
  if (collection === "anexos") {
    const obj = {};
    filas.forEach(f => { obj[f.id] = f.datos; });
    return obj;
  }
  return filas.map(f => f.datos);
}

function canonico(v) {
  if (Array.isArray(v)) return "[" + v.map(canonico).join(",") + "]";
  if (v && typeof v === "object") {
    return "{" + Object.keys(v).filter(k => v[k] !== undefined).sort()
      .map(k => JSON.stringify(k) + ":" + canonico(v[k])).join(",") + "}";
  }
  return JSON.stringify(v) ?? "null";
}

function registroEnviados(collection) {
  if (!enviados[collection]) enviados[collection] = new Map();
  return enviados[collection];
}

export async function pushToCloud(collection, data) {
  if (!ready || !supabase) return { ok: false, error: "No conectado" };
  try {
    const mapa = registroEnviados(collection);
    const cambiadas = aFilas(collection, data).filter(f => mapa.get(f.id) !== canonico(f.datos));
    for (let i = 0; i < cambiadas.length; i += LOTE) {
      const lote = cambiadas.slice(i, i + LOTE);
      const { error } = await supabase.from(collection).upsert(lote, { onConflict: "id" });
      if (error) throw error;
      lote.forEach(f => mapa.set(f.id, canonico(f.datos)));
    }
    return { ok: true, enviadas: cambiadas.length };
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
    lista.forEach(id => registroEnviados(collection).delete(id));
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
    let ultimo = null;
    while (true) {
      let consulta = supabase.from(collection).select("id, datos").order("id").limit(PAGINA);
      if (ultimo !== null) consulta = consulta.gt("id", ultimo);
      const { data, error } = await consulta;
      if (error) throw error;
      if (!data || data.length === 0) break;
      filas.push(...data);
      ultimo = data[data.length - 1].id;
      if (data.length < PAGINA) break;
    }
    const mapa = new Map();
    filas.forEach(f => mapa.set(f.id, canonico(f.datos)));
    enviados[collection] = mapa;
    return { ok: true, data: desdeFilas(collection, filas) };
  } catch (err) {
    console.error("pullFromCloud error:", err);
    return { ok: false, error: err?.message, data: null };
  }
}

export async function leerFotosX02Remotas(id) {
  if (!ready || !supabase) return {};
  try {
    const { data } = await supabase.from("equipos").select("datos").eq("id", String(id)).maybeSingle();
    const mapa = data?.datos?.fotosX02;
    return mapa && typeof mapa === "object" && !Array.isArray(mapa) ? mapa : {};
  } catch (_) {
    return {};
  }
}

async function huella(collection) {
  const { count } = await supabase.from(collection).select("id", { count: "exact", head: true });
  const { data } = await supabase
    .from(collection)
    .select("actualizado")
    .order("actualizado", { ascending: false })
    .limit(1);
  return `${count}|${data?.[0]?.actualizado ?? ""}`;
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
  const { clave } = TABLAS[collection];
  const actual = localStorage.getItem(clave);
  if (actual !== null) {
    try {
      if (canonico(JSON.parse(actual)) === canonico(valor)) return false;
    } catch (_) {}
  }
  localStorage.setItem(clave, JSON.stringify(valor));
  if (collection === "equipos") {
    import("./storage.js").then(s => s.invalidarCacheEquipos?.()).catch(() => {});
  }
  return true;
}

function avisarCambios(colecciones) {
  if (colecciones.length && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(EVENTO_REMOTO, { detail: { colecciones } }));
  }
}

async function sincronizarInicial(collection) {
  const res = await pullFromCloud(collection);
  if (!res.ok) throw new Error(res.error || `No se pudo leer ${collection}`);
  if (estaVacio(res.data)) {
    const local = leerLocal(collection);
    if (!estaVacio(local)) {
      const subida = await pushToCloud(collection, local);
      if (!subida.ok) throw new Error(subida.error);
    }
    return false;
  }
  return guardarLocal(collection, res.data);
}

async function refrescarColeccion(collection) {
  const res = await pullFromCloud(collection);
  if (!res.ok) throw new Error(res.error || `No se pudo leer ${collection}`);
  return guardarLocal(collection, res.data);
}

function refrescarEspaciado(collection) {
  clearTimeout(esperas[collection]);
  esperas[collection] = setTimeout(async () => {
    try {
      if (await refrescarColeccion(collection)) avisarCambios([collection]);
    } catch (_) {}
  }, ESPERA_REFRESCO);
}

function suscribirCambios() {
  for (const collection of Object.keys(TABLAS)) {
    const channel = supabase.channel(`${collection}_rt_${Date.now()}`);
    channel.on("postgres_changes", { event: "*", schema: "public", table: collection }, () => {
      refrescarEspaciado(collection);
    });
    channel.subscribe(estado => {
      if (estado === "CHANNEL_ERROR" || estado === "TIMED_OUT") {
        console.warn(`Tiempo real no disponible en ${collection}; se usara sondeo.`);
      }
    });
  }
}

async function sondear() {
  if (!ready) return;
  const cambiados = [];
  for (const collection of Object.keys(TABLAS)) {
    try {
      const h = await huella(collection);
      if (h !== huellas[collection]) {
        if (await refrescarColeccion(collection)) cambiados.push(collection);
        huellas[collection] = h;
      }
    } catch (_) {}
  }
  avisarCambios(cambiados);
}

export async function sincronizarTodo() {
  if (!ready) await initSupabase();
  if (!ready) return { ok: false, error: "No conectado a Supabase" };
  try {
    const cambiados = [];
    for (const collection of Object.keys(TABLAS)) {
      if (await sincronizarInicial(collection)) cambiados.push(collection);
    }
    for (const collection of Object.keys(TABLAS)) {
      huellas[collection] = await huella(collection);
    }
    if (!suscrito) {
      suscrito = true;
      suscribirCambios();
      setInterval(sondear, INTERVALO_SONDEO);
    }
    avisarCambios(cambiados.length ? cambiados : Object.keys(TABLAS));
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
