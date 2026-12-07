/**
 * Gestor de Persistencia y Almacenamiento Local (Tauri & Web)
 */
import {
  coincideBusqueda,
  coincideEquipoBusqueda,
  normalizarTexto,
  obtenerNombreCanonico,
  parsearCostoMoneda,
  obtenerAntiguedadNumero,
  obtenerAnoFabricacionNumero,
  resolverVidaUtilOficial,
  extraerAreaEquipo,
  normalizarFechaISO
} from "./textUtils.js";
import {
  calcularRebAutomaticoEquipo,
  verificarEstadoDocumentacion
} from "./calculations.js";
import {
  prepararEquiposParaPersistencia,
  hidratarEquipos,
  fotosDelEquipo
} from "./fotoStorage.js";

// initial_data.json no se incluye en el repositorio (datos sensibles).
// En la web se usa localStorage/Firebase; en desktop se carga desde data_storage.json.
const initialData = {};
const STORAGE_KEY_EQUIPOS = "biomed_reb_equipos";
const STORAGE_KEY_EVALS = "biomed_reb_evaluaciones";
const STORAGE_KEY_LOGS = "biomed_reb_logs";
const STORAGE_KEY_ANEXOS = "biomed_reb_anexos";
const STORAGE_KEY_ESCENARIOS_PAGEM = "biomed_reb_escenarios_pagem";
const STORAGE_KEY_TIMESTAMP = "biomed_reb_datos_timestamp";

let isSyncingBackend = false;
let syncChannel = null;
let _equiposMemoryCache = null;
let _storageInitialized = false;
let _fotosHidratadas = false;
let hayCambiosLocalesPendientes = false;
let colaBackend = Promise.resolve();

function marcarCambioLocal() {
  hayCambiosLocalesPendientes = true;
  try {
    localStorage.setItem(STORAGE_KEY_TIMESTAMP, String(Date.now()));
  } catch (_) {}
}

export function invalidarCacheEquipos() {
  _equiposMemoryCache = null;
}

/** Normaliza y repara los campos de fecha de un equipo antes de persistirlo. */
function normalizarFechasEquipo(equipo) {
  if (!equipo) return {};
  const cambios = {};
  ["fecha_adquisicion", "fecha_instalacion", "fecha_recepcion", "fecha_creacion", "fecha_actualizacion"].forEach(campo => {
    const valor = equipo[campo];
    if (valor == null || valor === "") return;
    const iso = normalizarFechaISO(valor, { modoFecha: true });
    if (iso && iso !== valor) cambios[campo] = iso;
  });
  return cambios;
}

try {
  if (typeof BroadcastChannel !== "undefined") {
    syncChannel = new BroadcastChannel("biomed_reb_sync_channel");
  }
} catch (_) {}

/**
 * Notifica a otras pestañas/ventanas del navegador sobre un cambio en la persistencia
 */
export function notificarCambioPersistencia(tipo = "general") {
  if (syncChannel) {
    try {
      syncChannel.postMessage({ tipo, timestamp: Date.now() });
    } catch (_) {}
  }
}

export function obtenerCanalSincronizacion() {
  return syncChannel;
}

function tieneBackendStorageApi() {
  if (typeof window === "undefined" || !window.location) return false;
  if (window.__TAURI_INTERNALS__ || window.__TAURI__) return false;
  const { protocol, hostname } = window.location;
  if (hostname === "tauri.localhost" || protocol === "tauri:" || protocol === "file:") return false;
  // GitHub Pages y otros hostings estáticos no tienen backend /api/storage
  if (hostname.includes("github.io") || hostname.includes("github.com") || hostname.includes("pages.dev") || hostname.includes("vercel.app") || hostname.includes("netlify.app")) return false;
  return protocol === "http:" || protocol === "https:";
}

/**
 * Sincroniza con data_storage.json SIN sobrescribir cambios locales recientes.
 * El criterio es el timestamp del archivo: solo se aplica lo remoto cuando es
 * más nuevo que la última versión local confirmada y no hay escrituras en curso.
 */
export async function sincronizarConBackendServer(_forzarLectura = false) {
  if (!tieneBackendStorageApi()) return { ok: false, cambioLocal: false };
  await colaBackend;
  if (isSyncingBackend) return { ok: false, cambioLocal: false };
  isSyncingBackend = true;

  try {
    const res = await fetch("/api/storage", {
      method: "GET",
      cache: "no-store",
      headers: { "Pragma": "no-cache", "Cache-Control": "no-cache" }
    });
    if (!res.ok) return { ok: false, cambioLocal: false };

    const data = await res.json();
    if (!data || typeof data !== "object") return { ok: false, cambioLocal: false };

    const remoteTs = Number(data.timestamp) || Date.parse(data.ultima_actualizacion) || 0;
    const localTs = Number(localStorage.getItem(STORAGE_KEY_TIMESTAMP)) || 0;
    const localEquiposRaw = localStorage.getItem(STORAGE_KEY_EQUIPOS);

    if (hayCambiosLocalesPendientes) {
      return { ok: true, cambioLocal: false, omitido: "Hay cambios locales pendientes de guardar" };
    }

    const remotosIguales = localEquiposRaw != null &&
      localEquiposRaw === JSON.stringify(Array.isArray(data.equipos) ? data.equipos : []);

    // Versiones anteriores no guardaban timestamp. Si el contenido local difiere
    // del remoto, se presume que son cambios del usuario y no se sobrescriben.
    if (!localTs && localEquiposRaw && !remotosIguales) {
      await enviarEstadoLocalAlBackend();
      return { ok: true, data, cambioLocal: false, preservado: "Cambios locales sin versión" };
    }

    // No hay datos locales o el servidor tiene una versión más reciente.
    if (!localEquiposRaw || remoteTs > localTs || (!localTs && remotosIguales)) {
      if (Array.isArray(data.equipos) && data.equipos.length) {
        localStorage.setItem(STORAGE_KEY_EQUIPOS, JSON.stringify(data.equipos));
        _equiposMemoryCache = null;
      }
      if (Array.isArray(data.usuarios) && data.usuarios.length) {
        localStorage.setItem("biomed_reb_lista_usuarios", JSON.stringify(data.usuarios));
      }
      if (Array.isArray(data.evaluaciones)) {
        localStorage.setItem(STORAGE_KEY_EVALS, JSON.stringify(data.evaluaciones));
      }
      if (data.anexos && typeof data.anexos === "object" && Object.keys(data.anexos).length) {
        localStorage.setItem(STORAGE_KEY_ANEXOS, JSON.stringify(data.anexos));
      }
      if (Array.isArray(data.logs) && data.logs.length) {
        localStorage.setItem(STORAGE_KEY_LOGS, JSON.stringify(data.logs));
      }
      if (Array.isArray(data.escenarios_pagem)) {
        localStorage.setItem(STORAGE_KEY_ESCENARIOS_PAGEM, JSON.stringify(data.escenarios_pagem));
      }

      localStorage.setItem(STORAGE_KEY_TIMESTAMP, String(remoteTs || Date.now()));
      await hidratarFotosEquipos();
      return { ok: true, data, cambioLocal: true };
    }

    // Los datos locales son más nuevos: publicarlos en el archivo compartido.
    if (localTs > remoteTs && localEquiposRaw && !remotosIguales) {
      await enviarEstadoLocalAlBackend();
    }
    return { ok: true, data, cambioLocal: false };
  } catch (err) {
    return { ok: false, error: err.message, cambioLocal: false };
  } finally {
    isSyncingBackend = false;
  }
}

/** Envía el estado completo de localStorage al backend compartido. */
async function enviarEstadoLocalAlBackend() {
  const payload = {};
  const claves = [
    [STORAGE_KEY_EQUIPOS, "equipos"],
    ["biomed_reb_lista_usuarios", "usuarios"],
    [STORAGE_KEY_EVALS, "evaluaciones"],
    [STORAGE_KEY_ANEXOS, "anexos"],
    [STORAGE_KEY_LOGS, "logs"],
    [STORAGE_KEY_ESCENARIOS_PAGEM, "escenarios_pagem"]
  ];
  for (const [claveLocal, clavePayload] of claves) {
    const raw = localStorage.getItem(claveLocal);
    if (raw == null) continue;
    try {
      payload[clavePayload] = JSON.parse(raw);
    } catch (_) {}
  }
  if (Object.keys(payload).length) await guardarEnBackendServer(payload);
}

/**
 * Envía cambios al servidor local de Vite para escribirlos en data_storage.json.
 * Las escrituras se encolan para que nunca gane una respuesta más antigua.
 */
export function guardarEnBackendServer(payload) {
  if (!payload || typeof payload !== "object") return Promise.resolve(false);
  const clave = Object.keys(payload)[0] || "actualizacion";
  marcarCambioLocal();

  if (!tieneBackendStorageApi()) {
    notificarCambioPersistencia(clave);
    hayCambiosLocalesPendientes = false;
    return Promise.resolve(false);
  }

  let cuerpo;
  try {
    cuerpo = JSON.stringify(payload);
  } catch (err) {
    console.warn("No se pudo serializar el cambio para /api/storage:", err);
    return Promise.resolve(false);
  }

  colaBackend = colaBackend.then(async () => {
    try {
      const res = await fetch("/api/storage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: cuerpo
      });
      if (!res.ok) return false;
      const out = await res.json().catch(() => ({}));
      localStorage.setItem(STORAGE_KEY_TIMESTAMP, String(Number(out.timestamp) || Date.now()));
      hayCambiosLocalesPendientes = false;
      notificarCambioPersistencia(clave);
      return true;
    } catch (err) {
      console.warn("Aviso de sincronización /api/storage:", err.message);
      // Se permite reintentar en la siguiente sincronización: el timestamp local
      // ya es más reciente, por lo que no se perderán los cambios.
      hayCambiosLocalesPendientes = false;
      return false;
    }
  });
  return colaBackend;
}

/** Hidrata las fotos desde IndexedDB y deja el catálogo listo para usarse. */
export async function hidratarFotosEquipos() {
  if (!_storageInitialized) initStorage();
  const lista = getEquipos();
  await hidratarEquipos(lista);
  const { restaurarFotosX02 } = await import("./x02.js");
  for (const eq of lista) {
    if (fotosDelEquipo(eq).length === 0 && eq.fotosX02 && Object.keys(eq.fotosX02).length) {
      try { await restaurarFotosX02(eq); } catch (_) {}
    }
  }
  _equiposMemoryCache = lista;
  _fotosHidratadas = true;
  subirFotosX02Pendientes();
  try {
    localStorage.setItem(STORAGE_KEY_EQUIPOS, JSON.stringify(await prepararEquiposParaPersistencia(lista)));
  } catch (err) {
    console.warn("No se pudo compactar el catálogo tras hidratar fotos:", err);
  }
  return lista;
}

export function initStorage() {
  _storageInitialized = true;
  let modified = false;
  let list = null;
  const stored = localStorage.getItem(STORAGE_KEY_EQUIPOS);

  if (stored === null) {
    const seedEquipos = (initialData.equipos && initialData.equipos.length > 0) ? initialData.equipos : [
      {
        id: 1,
        codigo_patrimonial: "25217",
        codigo_biomedico: "BIO-MQ-001",
        nombre: "Mesa Quirúrgica",
        categoria: "Médico",
        fabricante: "AMSCO",
        modelo: "Quantum 3080 SP",
        serie: "AMS-99214",
        servicio_clinico: "Cirugía",
        ubicacion: "Quirófano Central 1",
        fecha_adquisicion: "2010-03-15",
        fecha_instalacion: "2010-04-01",
        costo_adquisicion: 28000,
        estado_operativo: "A: Operativo",
        estado_uso: "1: Operativo en uso",
        vida_util_estimada: 15,
        ano_fabricacion: 2010,
        antiguedad_er: Math.max(0, new Date().getFullYear() - 2010),
        reb_resultado: 0.9954,
        grupo_prioridad: "G2",
        prioridad_nombre: "Grupo 2",
        prioridad_accion: "Reemplazo en el próximo año a partir de la evaluación, someter a prueba"
      },
      {
        id: 2,
        codigo_patrimonial: "EQ-1002",
        codigo_biomedico: "BIO-MON-002",
        nombre: "Monitor de Signos Vitales",
        categoria: "Médico",
        fabricante: "Philips",
        modelo: "IntelliVue MP70",
        serie: "PH-88412",
        servicio_clinico: "Cuidados Intensivos",
        ubicacion: "UCI Cama 3",
        fecha_adquisicion: "2012-08-20",
        fecha_instalacion: "2012-09-01",
        costo_adquisicion: 14500,
        estado_operativo: "A: Operativo",
        estado_uso: "1: Operativo en uso",
        vida_util_estimada: 10,
        ano_fabricacion: 2012,
        antiguedad_er: Math.max(0, new Date().getFullYear() - 2012),
        reb_resultado: 1.1520,
        grupo_prioridad: "G1",
        prioridad_nombre: "Grupo 1",
        prioridad_accion: "Reemplazo urgente, inmediato"
      }
    ];
    list = seedEquipos;
    modified = true;
  } else {
    try {
      list = JSON.parse(stored);
    } catch (err) {
      console.warn("Error leyendo STORAGE_KEY_EQUIPOS de localStorage:", err);
      list = [];
    }
    if (!Array.isArray(list)) list = [];
  }

  // 1. Depurar registros espurios o de leyenda de Excel (ej. "A: Operativo", "1: Operativo en uso")
  const descartes = [
    "a: operativo", "b: no operativo", "c: no operativo",
    "1: operativo en uso", "2: operativo en desuso",
    "estados de funcionamiento", "estados de uso",
    "necesita mantenimiento correctivo", "requiere baja"
  ];

  const initialCount = list.length;
  list = list.filter(eq => {
    if (!eq || !eq.nombre) return false;
    const n = normalizarTexto(eq.nombre);
    if (descartes.some(d => n === d || n.startsWith(d))) return false;
    return true;
  });
  if (list.length !== initialCount) modified = true;

  // 2. Garantizar que cada equipo tenga un ID numérico válido y único
  let currentMaxId = 0;
  list.forEach(eq => {
    const n = Number(eq.id);
    if (!isNaN(n) && n > currentMaxId) currentMaxId = n;
  });

  list = list.map(eq => {
    let eqId = eq.id;
    if (eqId == null || eqId === "" || isNaN(Number(eqId))) {
      currentMaxId++;
      eqId = currentMaxId;
      modified = true;
    }
    const costo = parsearCostoMoneda(eq.costo_adquisicion);
    const ano = obtenerAnoFabricacionNumero(eq);
    const ant = obtenerAntiguedadNumero(eq);
    const fechas = normalizarFechasEquipo(eq);
    if (
      eq.id !== Number(eqId) || eq.costo_adquisicion !== costo ||
      eq.ano_fabricacion !== ano || eq.antiguedad_er !== ant ||
      Object.keys(fechas).length > 0
    ) {
      modified = true;
      return {
        ...eq,
        ...fechas,
        id: Number(eqId),
        costo_adquisicion: costo,
        ano_fabricacion: ano,
        antiguedad_er: ant
      };
    }
    return eq;
  });

  if (modified) {
    localStorage.setItem(STORAGE_KEY_EQUIPOS, JSON.stringify(list));
  }
  _equiposMemoryCache = list;

  if (!localStorage.getItem(STORAGE_KEY_EVALS)) {
    const seedEvals = initialData.evaluaciones || [];
    localStorage.setItem(STORAGE_KEY_EVALS, JSON.stringify(seedEvals));
  }
}

export function getEquipos(filter = {}) {
  if (!_storageInitialized) {
    try {
      initStorage();
    } catch (err) {
      console.error("Error al inicializar almacenamiento:", err);
    }
  }

  let list = _equiposMemoryCache;
  if (!list) {
    try {
      list = JSON.parse(localStorage.getItem(STORAGE_KEY_EQUIPOS) || "[]");
    } catch (err) {
      list = [];
    }
    if (!Array.isArray(list)) list = [];

    // Asegurar que cada equipo del catálogo tenga su índice REB y grupo calculados automáticamente
    let modificado = false;
    list.forEach(eq => {
      if (eq.es_modificado_manual) {
        // Si el equipo fue modificado manualmente por el evaluador, respetar su cálculo personalizado
        return;
      }
      const auto = calcularRebAutomaticoEquipo(eq);
      if (auto) {
        if (
          eq.reb_resultado !== auto.reb_resultado ||
          eq.grupo_prioridad !== auto.grupo_prioridad ||
          eq.es_estimado !== auto.es_estimado
        ) {
          eq.reb_resultado = auto.reb_resultado;
          eq.grupo_prioridad = auto.grupo_prioridad;
          eq.prioridad_nombre = auto.prioridad_nombre;
          eq.prioridad_accion = auto.prioridad_accion;
          eq.es_estimado = auto.es_estimado;
          eq.es_estimado_auto = true;
          modificado = true;
        }
      }
    });

    // Los valores recalculados quedan disponibles en memoria. No se escriben
    // aquí para evitar escrituras implícitas durante simples renderizados.
    _equiposMemoryCache = list;
  }

  let result = list;
  if (filter.grupo) {
    result = result.filter(e => e.grupo_prioridad === filter.grupo);
  }
  if (filter.servicio) {
    result = result.filter(e => e.servicio_clinico === filter.servicio);
  }
  if (filter.area) {
    const targetAreaKey = normalizarTexto(filter.area).toLowerCase();
    result = result.filter(e => {
      const eqAreaKey = normalizarTexto(extraerAreaEquipo(e)).toLowerCase();
      return eqAreaKey === targetAreaKey;
    });
  }
  if (filter.q) {
    const q = filter.q;
    const qNorm = normalizarTexto(q);
    const qTokens = qNorm.split(" ").filter(Boolean);
    const qAlpha = qNorm.replace(/[^a-z0-9]/g, "");
    result = result.filter(e => coincideEquipoBusqueda(e, q, qNorm, qTokens, qAlpha));
  }
  return result;
}

export function getEquipoById(id) {
  const list = getEquipos();
  const idStr = String(id).trim();
  return list.find(e => String(e.id).trim() === idStr || (e.codigo_patrimonial && String(e.codigo_patrimonial).trim() === idStr)) || null;
}

let x02Trabajando = false;
let x02Repetir = false;

function subirFotosX02Pendientes() {
  if (x02Trabajando) {
    x02Repetir = true;
    return;
  }
  x02Trabajando = true;
  (async () => {
    try {
      const { sincronizarFotosX02 } = await import("./x02.js");
      do {
        x02Repetir = false;
        const lista = getEquipos();
        let cambio = false;
        for (const eq of lista) {
          try {
            if (await sincronizarFotosX02(eq)) cambio = true;
          } catch (_) {}
        }
        if (cambio) await safeGuardarEquiposEnLocalStorage(lista);
      } while (x02Repetir);
    } catch (err) {
      console.warn("Error al subir fotos a X02:", err);
    } finally {
      x02Trabajando = false;
    }
  })();
}

export async function safeGuardarEquiposEnLocalStorage(list) {
  _equiposMemoryCache = list;

  // Las fotos salen a IndexedDB; en localStorage/backend solo queda fotoRef.
  const serializados = await prepararEquiposParaPersistencia(list);
  let guardadoLocal = false;
  let persistidos = serializados;

  try {
    localStorage.setItem(STORAGE_KEY_EQUIPOS, JSON.stringify(serializados));
    guardadoLocal = true;
  } catch (err) {
    console.warn("Fallo al guardar equipos en localStorage, optimizando documentos:", err);
    try {
      const podados = serializados.map(eq => {
        if (!eq || !eq.documentos_vinculados) return eq;
        const d = { ...eq.documentos_vinculados };
        if (d.ficha_tecnica) {
          const { tablaRaw, fotos, ...resto } = d.ficha_tecnica;
          d.ficha_tecnica = resto;
        }
        if (Array.isArray(d.fichas_tecnicas)) {
          d.fichas_tecnicas = d.fichas_tecnicas.map(f => {
            if (!f) return f;
            const { tablaRaw, fotos, ...resto } = f;
            return resto;
          });
        }
        return { ...eq, documentos_vinculados: d };
      });
      localStorage.setItem(STORAGE_KEY_EQUIPOS, JSON.stringify(podados));
      guardadoLocal = true;
      persistidos = podados;
    } catch (err2) {
      console.error("No se pudo guardar el catálogo en localStorage:", err2);
    }
  }

  if (!guardadoLocal) {
    notificarCambioPersistencia("error-guardado");
    return false;
  }

  marcarCambioLocal();
  await guardarEnBackendServer({ equipos: persistidos });
  try {
    const sync = await import("./sync.js");
    await sync.pushToCloud("equipos", persistidos);
  } catch (_) {}
  notificarCambioPersistencia("equipos");
  subirFotosX02Pendientes();
  return true;
}


export async function saveEquipo(equipo) {
  const list = getEquipos();
  const now = new Date().toISOString().split("T")[0];
  let savedId = equipo.id;

  const sanitized = {
    ...equipo,
    ...normalizarFechasEquipo(equipo),
    costo_adquisicion: parsearCostoMoneda(equipo.costo_adquisicion),
    ano_fabricacion: obtenerAnoFabricacionNumero(equipo),
    antiguedad_er: obtenerAntiguedadNumero(equipo),
    vida_util_estimada: Number(equipo.vida_util_estimada) || resolverVidaUtilOficial(equipo.nombre) || 10
  };

  let targetItem;
  if (sanitized.id) {
    const idx = list.findIndex(e => String(e.id) === String(sanitized.id));
    if (idx !== -1) {
      targetItem = { ...list[idx], ...sanitized, fecha_actualizacion: now };
      list[idx] = targetItem;
    } else {
      targetItem = { ...sanitized, fecha_actualizacion: now };
      list.push(targetItem);
    }
  } else {
    let maxId = 0;
    list.forEach(e => {
      const n = Number(e.id);
      if (!isNaN(n) && n > maxId) maxId = n;
    });
    savedId = maxId + 1;
    targetItem = {
      ...sanitized,
      id: savedId,
      fecha_creacion: now,
      fecha_actualizacion: now
    };
    list.push(targetItem);
  }

  // Recalcular automáticamente índice REB y grupo de prioridad para reflejar los cambios
  if (!targetItem.es_modificado_manual) {
    const auto = calcularRebAutomaticoEquipo(targetItem);
    if (auto) {
      targetItem.reb_resultado = auto.reb_resultado;
      targetItem.grupo_prioridad = auto.grupo_prioridad;
      targetItem.prioridad_nombre = auto.prioridad_nombre;
      targetItem.prioridad_accion = auto.prioridad_accion;
      targetItem.es_estimado = auto.es_estimado;
    }
  }

  const guardado = await safeGuardarEquiposEnLocalStorage(list);
  try {
    addAuditLog("Inventario", equipo.id ? "Actualización" : "Creación", { id: savedId, nombre: sanitized.nombre });
  } catch (_) {}
  return guardado ? savedId : null;
}

async function borrarEquiposEnNube(ids) {
  if (!ids.length) return;
  try {
    const sync = await import("./sync.js");
    await sync.deleteFromCloud("equipos", ids);
  } catch (_) {}
}

export async function deleteEquipo(id) {
  const original = getEquipos();
  let list = [...original];
  const targetStr = String(id).trim();
  const initialLen = list.length;
  const eq = list.find(e => String(e.id).trim() === targetStr || (e.codigo_patrimonial && String(e.codigo_patrimonial).trim() === targetStr));

  list = list.filter(e => {
    if (String(e.id).trim() === targetStr) return false;
    if (e.codigo_patrimonial && String(e.codigo_patrimonial).trim() === targetStr) return false;
    return true;
  });

  const guardado = await safeGuardarEquiposEnLocalStorage(list);
  if (guardado) {
    const restantes = new Set(list.map(e => String(e.id)));
    await borrarEquiposEnNube(original.filter(e => !restantes.has(String(e.id))).map(e => String(e.id)));
  }
  try {
    addAuditLog("Inventario", "Eliminación", { id, nombre: eq?.nombre });
  } catch (_) {}
  return guardado && list.length < initialLen;
}

/**
 * Baja múltiple: elimina solo los identificadores seleccionados y guarda una
 * sola vez. Devuelve cuántos se eliminaron y qué claves no existían.
 */
export async function deleteEquiposLote(ids) {
  const solicitados = (Array.isArray(ids) ? ids : []).map(x => String(x)).filter(Boolean);
  if (!solicitados.length) return { eliminados: 0, noEncontrados: [] };

  const lista = getEquipos();
  const conjunto = new Set(solicitados);
  const eliminados = lista.filter(e => {
    const id = String(e.id);
    const codigo = e.codigo_patrimonial ? String(e.codigo_patrimonial) : "";
    return conjunto.has(id) || (codigo && conjunto.has(codigo));
  });

  if (!eliminados.length) return { eliminados: 0, noEncontrados: solicitados };

  const restantes = lista.filter(e => !eliminados.includes(e));
  const guardado = await safeGuardarEquiposEnLocalStorage(restantes);
  if (!guardado) return { eliminados: 0, noEncontrados: [], error: "No se pudo guardar la baja en el almacenamiento" };
  await borrarEquiposEnNube(eliminados.map(e => String(e.id)));

  const clavesEncontradas = new Set(
    eliminados.flatMap(e => [String(e.id), e.codigo_patrimonial ? String(e.codigo_patrimonial) : ""])
  );
  const noEncontrados = solicitados.filter(clave => !clavesEncontradas.has(clave));

  try {
    addAuditLog("Inventario", "Eliminación múltiple", {
      cantidad: eliminados.length,
      ids: eliminados.map(e => String(e.id)),
      nombres: eliminados.map(e => e.nombre || "S/N"),
      codigos: eliminados.map(e => e.codigo_institucional || e.codigo_patrimonial || e.codigo || "S/C")
    });
  } catch (_) {}

  return { eliminados: eliminados.length, noEncontrados };
}

export async function importarLoteEquipos(equiposImportados) {
  const list = getEquipos();
  const now = new Date().toISOString().split("T")[0];
  let maxId = 0;
  list.forEach(e => {
    const n = Number(e.id);
    if (!isNaN(n) && n > maxId) maxId = n;
  });
  let agregados = 0;
  let actualizados = 0;

  // Un mismo código institucional repetido en todas las filas (exportaciones
  // de some sistemas, o columnas de "N°" mal mapeadas) NO debe fusionar todos
  // los equipos en uno solo. Solo se usa el código como clave cuando es único
  // dentro del lote; si se repite, se discrimina por serie/nombre/modelo/fecha.
  const conteoCodigos = new Map();
  equiposImportados.forEach(item => {
    const cod = String(item?.codigo_institucional || item?.codigo_patrimonial || "").trim().toLowerCase();
    if (cod && cod !== "s/c") conteoCodigos.set(cod, (conteoCodigos.get(cod) || 0) + 1);
  });

  const claveDetalle = (item) => {
    const nom = String(item?.nombre || "").trim().toLowerCase();
    const ser = String(item?.serie || "").trim().toLowerCase();
    const mod = String(item?.modelo || "").trim().toLowerCase();
    const fecha = normalizarFechaISO(item?.fecha_recepcion || item?.fecha_adquisicion, { modoFecha: true });
    return [ser, nom, mod, fecha].filter(Boolean).join("|");
  };

  equiposImportados.forEach(item => {
    const rawCod = (item.codigo_institucional || item.codigo_patrimonial || "").trim();
    const codPat = rawCod.toLowerCase();
    const nom = (item.nombre || "").trim().toLowerCase();
    const ser = (item.serie || "").trim().toLowerCase();
    const codigoUnico = codPat && codPat !== "s/c" && (conteoCodigos.get(codPat) || 0) === 1;

    const costoParsed = parsearCostoMoneda(item.costo_adquisicion);

    const sanitizedItem = {
      ...item,
      codigo_patrimonial: rawCod || "S/C",
      codigo_institucional: rawCod || "S/C",
      costo_adquisicion: costoParsed,
      ano_fabricacion: obtenerAnoFabricacionNumero(item),
      antiguedad_er: obtenerAntiguedadNumero(item),
      vida_util_estimada: Number(item.vida_util_estimada) || resolverVidaUtilOficial(item.nombre) || 10
    };

    // Buscar si ya existe por código institucional / patrimonial (solo cuando
    // el código es único en el lote), o por la combinación serie+nombre+modelo+fecha.
    let idx = -1;
    if (codigoUnico) {
      idx = list.findIndex(e =>
        (e.codigo_patrimonial || "").trim().toLowerCase() === codPat ||
        (e.codigo_institucional || "").trim().toLowerCase() === codPat
      );
    }
    const detalle = claveDetalle(item);
    if (idx === -1 && detalle) {
      const detalleExistente = (e) => {
        const eCod = (e.codigo_institucional || e.codigo_patrimonial || "").trim().toLowerCase();
        if (eCod && eCod !== "s/c" && codPat && codPat !== "s/c" && eCod !== codPat) return false;
        return claveDetalle(e) === detalle;
      };
      idx = list.findIndex(detalleExistente);
    }
    if (idx === -1 && !codigoUnico && nom && ser && !["s/s", "n/d", "s/n", "-", "—"].includes(ser)) {
      idx = list.findIndex(e => {
        const eCod = (e.codigo_institucional || e.codigo_patrimonial || "").trim().toLowerCase();
        if (eCod && eCod !== "s/c" && eCod !== codPat) return false;
        return (e.nombre || "").trim().toLowerCase() === nom &&
          (e.serie || "").trim().toLowerCase() === ser;
      });
    }

    if (idx !== -1) {
      // Actualizar conservando evaluaciones previas y protegiendo costo y serie existentes
      const costoFinal = costoParsed > 0 ? costoParsed : (list[idx].costo_adquisicion || 0);
      const serieFinal = (sanitizedItem.serie && sanitizedItem.serie !== "S/S" && sanitizedItem.serie !== "N/D")
        ? sanitizedItem.serie
        : (list[idx].serie || "S/S");

      // Una reimportación no debe borrar fotos ni ubicaciones ajustadas manualmente.
      const preservados = {};
      ["foto", "fotoRef", "fotos", "area", "ubicacion", "servicio_clinico", "documentos_vinculados"].forEach(campo => {
        const valor = list[idx][campo];
        if (valor != null && valor !== "" && !(Array.isArray(valor) && !valor.length)) {
          preservados[campo] = valor;
        }
      });

      list[idx] = {
        ...list[idx],
        ...sanitizedItem,
        ...preservados,
        costo_adquisicion: costoFinal,
        serie: serieFinal,
        id: list[idx].id || (maxId + 1),
        reb_resultado: sanitizedItem.reb_resultado != null ? sanitizedItem.reb_resultado : list[idx].reb_resultado,
        grupo_prioridad: sanitizedItem.grupo_prioridad || list[idx].grupo_prioridad,
        prioridad_nombre: sanitizedItem.prioridad_nombre || list[idx].prioridad_nombre,
        prioridad_accion: sanitizedItem.prioridad_accion || list[idx].prioridad_accion,
        fecha_actualizacion: now
      };
      actualizados++;
    } else {
      maxId++;
      list.push({
        ...sanitizedItem,
        id: maxId,
        fecha_creacion: now,
        fecha_actualizacion: now
      });
      agregados++;
    }
  });

  const guardado = await safeGuardarEquiposEnLocalStorage(list);
  try {
    addAuditLog("Inventario", "Importación Excel", { agregados, actualizados, total: list.length });
  } catch (_) {}
  return { agregados, actualizados, total: list.length, ok: guardado };
}

export async function guardarLoteEquipos(listaActualizada) {
  if (!Array.isArray(listaActualizada)) return { agregados: 0, actualizados: 0, total: 0, ok: false };
  const existingList = getEquipos();
  const now = new Date().toISOString().split("T")[0];

  const map = new Map();
  existingList.forEach(e => {
    if (e.id != null) map.set(String(e.id), e);
  });

  const idsProcesados = new Set(
    listaActualizada.filter(i => i && i.id != null).map(i => String(i.id))
  );

  const processed = listaActualizada.map(item => {
    const rawCod = ((item.codigo_institucional || item.codigo_patrimonial || "") || "").trim();
    const costoParsed = parsearCostoMoneda(item.costo_adquisicion);
    const existing = item.id ? map.get(String(item.id)) : null;

    const baseItem = existing ? { ...existing, ...item } : { ...item };
    const preservados = {};
    ["foto", "fotoRef", "fotos", "area", "ubicacion", "servicio_clinico"].forEach(campo => {
      const valor = existing && existing[campo];
      if (valor != null && valor !== "") preservados[campo] = valor;
    });

    return {
      ...baseItem,
      ...preservados,
      codigo_patrimonial: rawCod || baseItem.codigo_patrimonial || "S/C",
      codigo_institucional: rawCod || baseItem.codigo_institucional || "S/C",
      costo_adquisicion: costoParsed > 0 ? costoParsed : (baseItem.costo_adquisicion || 0),
      ano_fabricacion: obtenerAnoFabricacionNumero(baseItem),
      antiguedad_er: obtenerAntiguedadNumero(baseItem),
      vida_util_estimada: Number(baseItem.vida_util_estimada) || resolverVidaUtilOficial(baseItem.nombre) || 10,
      fecha_actualizacion: now
    };
  });

  // Nunca se pierden equipos que no vinieron en el lote.
  const noIncluidos = existingList.filter(e => e && e.id != null && !idsProcesados.has(String(e.id)));
  const final = [...processed, ...noIncluidos];

  const guardado = await safeGuardarEquiposEnLocalStorage(final);
  try {
    addAuditLog("Inventario", "Sincronización Masiva", { total: final.length });
  } catch (_) {}
  return { agregados: processed.length, actualizados: 0, total: final.length, ok: guardado };
}

export async function saveEvaluacionReb(evaluacion) {
  const evals = JSON.parse(localStorage.getItem(STORAGE_KEY_EVALS) || "[]");
  const evalId = evals.length ? Math.max(...evals.map(e => Number(e.id) || 0)) + 1 : 1;
  const newEval = {
    ...evaluacion,
    id: evalId,
    fecha_evaluacion: evaluacion.fecha_evaluacion || new Date().toISOString().split("T")[0]
  };
  evals.push(newEval);
  localStorage.setItem(STORAGE_KEY_EVALS, JSON.stringify(evals));
  await guardarEnBackendServer({ evaluaciones: evals });
  try {
    const sync = await import("./sync.js");
    await sync.pushToCloud("evaluaciones", evals);
  } catch (_) {}

  if (evaluacion.equipo_id) {
    const eq = getEquipoById(evaluacion.equipo_id);
    if (eq) {
      eq.reb_resultado = evaluacion.reb_resultado;
      eq.grupo_prioridad = evaluacion.grupo_prioridad;
      eq.prioridad_nombre = evaluacion.prioridad_nombre;
      eq.prioridad_accion = evaluacion.prioridad_accion;
      if (evaluacion.es_modificado_manual) {
        eq.es_modificado_manual = true;
        eq.origen_calculo = "Modificación Manual";
        eq.fecha_modificacion_manual = new Date().toISOString().split("T")[0];
        eq.justificacion_manual = evaluacion.justificacion_manual || "";
      } else {
        eq.es_modificado_manual = false;
        eq.origen_calculo = "Cálculo Oficial Automatizado";
        eq.justificacion_manual = "";
      }
      if (Number(evaluacion.ca) > 0) eq.costo_adquisicion = Number(evaluacion.ca);
      if (Number(evaluacion.ev) > 0) eq.vida_util_estimada = Number(evaluacion.ev);
      if (Number(evaluacion.er) >= 0) {
        eq.antiguedad_er = Number(evaluacion.er);
        eq.ano_fabricacion = new Date().getFullYear() - Number(evaluacion.er);
      }
      const guardadoEquipo = await saveEquipo(eq);
      if (!guardadoEquipo) return null;
    }
  }
  addAuditLog("Calculadora REB", evaluacion.es_modificado_manual ? "Evaluación Manual Guardada" : "Evaluación Oficial Guardada", {
    eval_id: evalId,
    equipo_id: evaluacion.equipo_id,
    reb: evaluacion.reb_resultado,
    grupo: evaluacion.grupo_prioridad,
    ...(evaluacion.justificacion_manual ? { justificacion: evaluacion.justificacion_manual } : {})
  });
  return newEval;
}

export function getEvaluaciones(equipoId = null) {
  const evals = JSON.parse(localStorage.getItem(STORAGE_KEY_EVALS) || "[]");
  if (equipoId) {
    return evals.filter(e => String(e.equipo_id) === String(equipoId));
  }
  return evals;
}

/**
 * Registra el dictamen patrimonial de un equipo: baja conforme a la Tabla 13
 * y/o alternativa técnica del numeral 3.1.3. Es un hecho técnico documentado,
 * no una aprobación de baja ni de compra.
 */
export async function guardarDictamenPatrimonialEquipo(dictamen = {}) {
  const idEquipo = dictamen.equipo_id ?? dictamen.equipoId ?? dictamen.id_equipo;
  if (!idEquipo) return null;
  const eq = getEquipoById(idEquipo);
  if (!eq) return null;

  const ahora = new Date();
  const registro = {
    id: dictamen.id || `DP-${eq.id}-${ahora.toISOString().slice(0, 10)}-${Date.now()}`,
    equipo_id: eq.id,
    fecha: dictamen.fecha || ahora.toISOString().slice(0, 10),
    fechaHoraISO: ahora.toISOString(),
    evaluador: String(dictamen.evaluador || "Unidad de Ingeniería Biomédica").trim(),
    criterioBajaTabla13: String(dictamen.criterioBajaTabla13 || "No documentado").trim() || "No documentado",
    alternativa: String(dictamen.alternativa || "Sin evaluar").trim() || "Sin evaluar",
    informeTecnico: !!dictamen.informeTecnico,
    justificacion: String(dictamen.justificacion || "").trim(),
    referenciaNormativa: "R.M. N° 0129/2026 §3.2.10 / Tabla 13; §3.1.3",
    estado: "Registrado; requiere validación institucional"
  };

  const historial = Array.isArray(eq.historial_dictamenes) ? [...eq.historial_dictamenes] : [];
  historial.push(registro);
  const guardado = await saveEquipo({
    ...eq,
    dictamen_patrimonial: registro,
    historial_dictamenes: historial
  });
  if (!guardado) return null;

  try {
    addAuditLog("Analizador de equipos", "Dictamen patrimonial registrado", {
      equipo_id: eq.id,
      dictamen_id: registro.id,
      criterio: registro.criterioBajaTabla13,
      alternativa: registro.alternativa,
      informe_tecnico: registro.informeTecnico
    });
  } catch (_) {}
  return registro;
}

export function getAuditLogs() {
  const raw = localStorage.getItem(STORAGE_KEY_LOGS);
  if (!raw) {
    const seed = [
      {
        id: 1,
        timestamp: new Date(Date.now() - 1000 * 60 * 12).toLocaleString("es-BO", { dateStyle: "short", timeStyle: "medium" }),
        usuario: "Ing. Biomédico Administrador (Administrador)",
        modulo: "Seguridad / Acceso",
        accion: "Inicio de sesión",
        detalles: "Ingreso autorizado con permisos de edición completa"
      },
      {
        id: 2,
        timestamp: new Date(Date.now() - 1000 * 60 * 45).toLocaleString("es-BO", { dateStyle: "short", timeStyle: "medium" }),
        usuario: "Personal biomédico (Uso diario)",
        modulo: "Analizador de equipos",
        accion: "Evaluación de prioridad",
        detalles: "Equipo: Mesa Quirúrgica Quantum 3080 SP | Índice = 0.9954 (reposición en 1 año)"
      },
      {
        id: 3,
        timestamp: new Date(Date.now() - 1000 * 60 * 95).toLocaleString("es-BO", { dateStyle: "short", timeStyle: "medium" }),
        usuario: "Ing. Biomédico Administrador (Administrador)",
        modulo: "Formularios",
        accion: "Vinculación de documentos",
        detalles: "Ficha técnica, hoja de vida, contratos y repuestos asociados a 15 equipos"
      },
      {
        id: 4,
        timestamp: new Date(Date.now() - 1000 * 60 * 180).toLocaleString("es-BO", { dateStyle: "short", timeStyle: "medium" }),
        usuario: "Ing. Biomédico Administrador (Administrador)",
        modulo: "Inventario",
        accion: "Importación del catálogo base",
        detalles: "Lectura del archivo de formularios oficiales (15 equipos)"
      },
      {
        id: 5,
        timestamp: new Date(Date.now() - 1000 * 60 * 320).toLocaleString("es-BO", { dateStyle: "short", timeStyle: "medium" }),
        usuario: "Ing. Biomédico Administrador (Administrador)",
        modulo: "Seguridad / Acceso",
        accion: "Cambio de permisos",
        detalles: "Usuario @personal configurado con permisos de uso diario"
      }
    ];
    localStorage.setItem(STORAGE_KEY_LOGS, JSON.stringify(seed));
    return seed;
  }
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

export function addAuditLog(modulo, accion, detalles = {}, usuarioCustom = null) {
  let userNombre = usuarioCustom;
  if (!userNombre) {
    try {
      const s = sessionStorage.getItem("biomed_reb_auth_session") || localStorage.getItem("biomed_reb_auth_session");
      if (s) {
        const u = JSON.parse(s);
        userNombre = `${u.nombre} (${u.etiquetaRol || u.rol})`;
      }
    } catch (_) {}
  }
  if (!userNombre) userNombre = "Ing. Biomédico Administrador (Administrador)";

  const logs = getAuditLogs();
  const detTexto = typeof detalles === "string" ? detalles : (detalles ? JSON.stringify(detalles) : "");

  logs.unshift({
    id: (logs[0]?.id || 0) + 1,
    timestamp: new Date().toLocaleString("es-BO", { dateStyle: "short", timeStyle: "medium" }),
    usuario: userNombre,
    modulo: modulo || "Sistema",
    accion: accion || "Acción registrada",
    detalles: detTexto
  });

  if (logs.length > 300) logs.pop();
  localStorage.setItem(STORAGE_KEY_LOGS, JSON.stringify(logs));
  guardarEnBackendServer({ logs });
}

export function clearAuditLogs() {
  localStorage.setItem(STORAGE_KEY_LOGS, JSON.stringify([]));
  guardarEnBackendServer({ logs: [] });
}

export function getAnexos() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_ANEXOS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && Object.keys(parsed).length > 0) {
        return parsed;
      }
    }
  } catch (e) {
    console.error("Error al leer STORAGE_KEY_ANEXOS:", e);
  }
  return initialData.anexos || {};
}

export async function saveAnexos(anexos) {
  if (!anexos || typeof anexos !== "object") return;
  try {
    localStorage.setItem(STORAGE_KEY_ANEXOS, JSON.stringify(anexos));
  } catch (e) {
    console.error("Error al guardar STORAGE_KEY_ANEXOS en localStorage:", e);
  }
  guardarEnBackendServer({ anexos });
  try {
    const sync = await import("./sync.js");
    await sync.pushToCloud("anexos", anexos);
  } catch (_) {}
}

export function getInitialAnexos() {
  return getAnexos();
}

/** Escenarios PAGEM congelados para auditoría, ordenados del más reciente al más antiguo. */
export function getEscenariosPagem() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_ESCENARIOS_PAGEM);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    console.error("Error al leer escenarios PAGEM:", e);
    return [];
  }
}

export function guardarEscenarioPagem(registro) {
  if (!registro || !registro.id) return false;
  const registros = getEscenariosPagem();
  const indice = registros.findIndex(r => r.id === registro.id);
  if (indice >= 0) registros[indice] = registro;
  else registros.unshift(registro);

  // Se conserva un número acotado de escenarios para no inflar el almacenamiento.
  const recortados = registros.slice(0, 20);
  try {
    localStorage.setItem(STORAGE_KEY_ESCENARIOS_PAGEM, JSON.stringify(recortados));
  } catch (e) {
    console.error("Error al guardar escenarios PAGEM:", e);
    return false;
  }
  guardarEnBackendServer({ escenarios_pagem: recortados });
  notificarCambioPersistencia("escenarios_pagem");
  return true;
}

export async function guardarVinculacionEquipo(equipoId, documentos, parametrosSugeridos = null) {
  const eq = getEquipoById(equipoId);
  if (!eq) return false;

  const fotosPrevias = fotosDelEquipo(eq);
  const datos = { ...(documentos || {}) };
  const fotosNuevas = [];

  const añadirFoto = valor => {
    if (typeof valor === "string" && valor.startsWith("data:image/") && !fotosNuevas.includes(valor)) {
      fotosNuevas.push(valor);
    }
  };

  const ft = datos.ficha_tecnica && typeof datos.ficha_tecnica === "object" ? { ...datos.ficha_tecnica } : null;
  if (ft) {
    añadirFoto(ft.foto);
    if (Array.isArray(ft.fotos)) ft.fotos.forEach(añadirFoto);
    ft.foto = null;
    delete ft.fotoRef;
    delete ft.fotos;
    datos.ficha_tecnica = ft;
  }
  añadirFoto(datos.foto);
  if (Array.isArray(datos.fotos)) datos.fotos.forEach(añadirFoto);
  delete datos.foto;
  delete datos.fotoRef;
  delete datos.fotos;

  eq.documentos_vinculados = {
    ...(eq.documentos_vinculados || {}),
    ...datos
  };

  const fotosFinales = [];
  [...fotosPrevias, ...fotosNuevas].forEach(foto => {
    if (foto && !fotosFinales.includes(foto)) fotosFinales.push(foto);
  });
  eq.fotos = fotosFinales;
  eq.foto = fotosFinales[0] || null;
  delete eq.fotoRef;

  if (parametrosSugeridos) {
    eq.parametros_reb_sugeridos = {
      ...(eq.parametros_reb_sugeridos || {}),
      ...parametrosSugeridos
    };
  }
  const guardado = await saveEquipo(eq);
  addAuditLog("Documentación", "Vinculación Documental", { id: eq.id, nombre: eq.nombre });
  return !!guardado;
}
