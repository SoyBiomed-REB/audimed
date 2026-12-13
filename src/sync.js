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
  sesiones: { clave: "biomed_reb_sesiones", esLista: true },
};

let supabase = null;
let ready = false;
let suscrito = false;
let huellas = {};
let enviados = {};
let esperas = {};
let estadoSesiones = { disponible: null, error: null, verificadoEn: 0, avisoEmitido: false };

function clasificarErrorDeSesiones(error) {
  const mensaje = String(error?.message || error?.details || error || "");
  return /permission denied|42501|401|403|row-level security|jwt/i.test(mensaje);
}

function marcarSesionesDisponibles() {
  estadoSesiones = { disponible: true, error: null, verificadoEn: Date.now(), avisoEmitido: false };
}

function marcarSesionesConError(error) {
  const mensaje = String(error?.message || error || "Error de conexión");
  const permisoDenegado = clasificarErrorDeSesiones(error);
  const primerAviso = !estadoSesiones.avisoEmitido || estadoSesiones.disponible !== (permisoDenegado ? false : estadoSesiones.disponible);
  estadoSesiones = {
    disponible: permisoDenegado ? false : estadoSesiones.disponible,
    error: mensaje,
    verificadoEn: Date.now(),
    avisoEmitido: true
  };
  if (permisoDenegado) {
    if (primerAviso) {
      console.warn("Control de sesiones no disponible: la tabla 'sesiones' no tiene permisos para el rol anon. Ejecute el script SQL de configuración.");
    }
  } else {
    console.warn("No se pudo consultar el control de sesiones:", mensaje);
  }
}

export function getEstadoSesionesRemotas() {
  return { ...estadoSesiones };
}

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

export async function replaceCollectionInCloud(collection, data) {
  if (!ready) await initSupabase();
  if (!ready || !supabase) return { ok: false, error: "No conectado" };
  try {
    const filas = aFilas(collection, data);
    const idsNuevos = new Set(filas.map(f => String(f.id)));

    const existentes = [];
    let ultimo = null;
    while (true) {
      let consulta = supabase.from(collection).select("id").order("id").limit(PAGINA);
      if (ultimo !== null) consulta = consulta.gt("id", ultimo);
      const { data: paginas, error } = await consulta;
      if (error) throw error;
      if (!paginas || paginas.length === 0) break;
      paginas.forEach(f => existentes.push(String(f.id)));
      ultimo = paginas[paginas.length - 1].id;
      if (paginas.length < PAGINA) break;
    }

    const borrar = existentes.filter(id => !idsNuevos.has(id));
    for (let i = 0; i < borrar.length; i += LOTE) {
      const { error } = await supabase.from(collection).delete().in("id", borrar.slice(i, i + LOTE));
      if (error) throw error;
    }

    for (let i = 0; i < filas.length; i += LOTE) {
      const lote = filas.slice(i, i + LOTE);
      const { error } = await supabase.from(collection).upsert(lote, { onConflict: "id" });
      if (error) throw error;
    }

    const mapa = new Map();
    filas.forEach(f => mapa.set(String(f.id), canonico(f.datos)));
    enviados[collection] = mapa;
    return { ok: true, enviadas: filas.length, borrados: borrar.length };
  } catch (err) {
    console.error(`replaceCollectionInCloud(${collection}) error:`, err);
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

export async function leerSesionRemota(sessionId) {
  if (!ready || !supabase || !sessionId) return { ok: false, data: null };
  try {
    const { data, error } = await supabase.from("sesiones").select("id, datos, actualizado").eq("id", String(sessionId)).maybeSingle();
    if (error) throw error;
    marcarSesionesDisponibles();
    return { ok: true, data: data?.datos || null };
  } catch (err) {
    marcarSesionesConError(err);
    return { ok: false, error: err?.message, data: null, permisoDenegado: clasificarErrorDeSesiones(err) };
  }
}

export async function guardarSesionRemota(session) {
  if (!ready || !supabase || !session?.id) return { ok: false, error: "No conectado" };
  try {
    const fila = { id: String(session.id), datos: session, actualizado: new Date().toISOString() };
    const { error } = await supabase.from("sesiones").upsert([fila], { onConflict: "id" });
    if (error) throw error;
    registroEnviados("sesiones").set(String(session.id), canonico(session));
    marcarSesionesDisponibles();
    return { ok: true };
  } catch (err) {
    marcarSesionesConError(err);
    return { ok: false, error: err?.message, permisoDenegado: clasificarErrorDeSesiones(err) };
  }
}

export async function listarSesionesRemotas() {
  if (!ready) await initSupabase();
  if (!ready || !supabase) return { ok: false, data: [] };
  try {
    const filas = [];
    let ultimo = null;
    while (true) {
      let consulta = supabase.from("sesiones").select("id, datos, actualizado").order("id").limit(PAGINA);
      if (ultimo !== null) consulta = consulta.gt("id", ultimo);
      const { data, error } = await consulta;
      if (error) throw error;
      if (!data || data.length === 0) break;
      filas.push(...data);
      ultimo = data[data.length - 1].id;
      if (data.length < PAGINA) break;
    }
    const sesiones = filas.map(f => ({ ...(f.datos || {}), id: f.id, _actualizado: f.actualizado })).filter(Boolean);
    guardarLocal("sesiones", sesiones);
    marcarSesionesDisponibles();
    return { ok: true, data: sesiones };
  } catch (err) {
    marcarSesionesConError(err);
    return { ok: false, error: err?.message, data: [], permisoDenegado: clasificarErrorDeSesiones(err) };
  }
}

export async function revocarSesionesRemotas({ usuarioId = null, usuario = null, exceptoSessionId = null, motivo = "revocada", revocadaPor = "" } = {}) {
  if (!ready) await initSupabase();
  if (!ready || !supabase) return { ok: false, error: "No conectado" };
  const listado = await listarSesionesRemotas();
  if (!listado.ok && !(Array.isArray(listado.data) && listado.data.length)) {
    return { ok: false, error: listado.error || "No se pudo leer el control de sesiones", permisoDenegado: listado.permisoDenegado };
  }
  const sesiones = Array.isArray(listado.data) ? listado.data : [];
  const ahora = new Date().toISOString();
  const objetivoUsuario = String(usuario || "").toLowerCase();
  const objetivoId = usuarioId ? String(usuarioId) : "";
  const afectadas = sesiones.filter(s => {
    if (!s || s.activa === false) return false;
    if (exceptoSessionId && String(s.id) === String(exceptoSessionId)) return false;
    const coincideId = objetivoId && String(s.usuario_id || s.usuarioId || "") === objetivoId;
    const coincideUsuario = objetivoUsuario && String(s.usuario || "").toLowerCase() === objetivoUsuario;
    return coincideId || coincideUsuario;
  }).map(s => ({
    ...s,
    activa: false,
    revocada_at: ahora,
    revocada_por: revocadaPor,
    motivo_cierre: motivo,
    ultimo_visto_at: s.ultimo_visto_at || ahora
  }));

  if (!afectadas.length) return { ok: true, afectadas: 0 };

  for (let i = 0; i < afectadas.length; i += LOTE) {
    const lote = afectadas.slice(i, i + LOTE).map(s => ({ id: String(s.id), datos: s, actualizado: ahora }));
    const { error } = await supabase.from("sesiones").upsert(lote, { onConflict: "id" });
    if (error) return { ok: false, error: error.message };
    lote.forEach(f => registroEnviados("sesiones").set(f.id, canonico(f.datos)));
  }
  const mapa = new Map(sesiones.map(s => [String(s.id), s]));
  afectadas.forEach(s => mapa.set(String(s.id), s));
  guardarLocal("sesiones", Array.from(mapa.values()));
  return { ok: true, afectadas: afectadas.length };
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

function coleccionBloqueada(collection) {
  return collection === "sesiones" && estadoSesiones.disponible === false;
}

async function sincronizarInicial(collection) {
  if (coleccionBloqueada(collection)) return false;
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
  if (coleccionBloqueada(collection)) return false;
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
    if (coleccionBloqueada(collection)) continue;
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
    if (coleccionBloqueada(collection)) continue;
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
  const errores = [];
  try {
    const cambiados = [];
    for (const collection of Object.keys(TABLAS)) {
      if (coleccionBloqueada(collection)) continue;
      try {
        if (await sincronizarInicial(collection)) cambiados.push(collection);
      } catch (err) {
        console.warn(`sync inicial omitido para ${collection}:`, err?.message || err);
        errores.push({ collection, error: err?.message || String(err) });
      }
    }
    for (const collection of Object.keys(TABLAS)) {
      if (coleccionBloqueada(collection)) continue;
      try {
        huellas[collection] = await huella(collection);
      } catch (_) {}
    }
    if (!suscrito) {
      suscrito = true;
      suscribirCambios();
      setInterval(sondear, INTERVALO_SONDEO);
    }
    avisarCambios(cambiados.length ? cambiados : Object.keys(TABLAS).filter(c => !errores.some(e => e.collection === c)));
    return { ok: errores.length === 0, errores };
  } catch (err) {
    console.error("sincronizarTodo error:", err);
    return { ok: false, error: err?.message, errores };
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
