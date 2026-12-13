/**
 * CONTROLADOR PRINCIPAL DE LA APLICACIÓN TAURI
 * Gestión de interfaz, reactividad en cálculos, inventario, anexos y reportes.
 */

import "./style.css";
import "./mobile.css";

import {
  CATALOGO_FUNCION,
  CATALOGO_RIESGO_CLINICO,
  CATALOGO_MANTENIMIENTO,
  TABLA_PRIORIDAD,
  evaluarEquipoCompleto,
  calcularRebAutomaticoEquipo,
  verificarEstadoDocumentacion,
  determinarPuntajesClinicosPorEquipo
} from "./calculations.js";

import {
  initStorage,
  getEquipos,
  getEquipoById,
  saveEquipo,
  deleteEquipo,
  deleteEquiposLote,
  importarLoteEquipos,
  guardarLoteEquipos,
  saveEvaluacionReb,
  getEvaluaciones,
  guardarDictamenPatrimonialEquipo,
  getInitialAnexos,
  getAnexos,
  saveAnexos,
  getAuditLogs,
  clearAuditLogs,
  addAuditLog,
  sincronizarConBackendServer,
  guardarEnBackendServer,
  notificarCambioPersistencia,
  obtenerCanalSincronizacion,
  hidratarFotosEquipos,
  invalidarCacheEquipos,
  getEscenariosPagem,
  guardarEscenarioPagem
} from "./storage.js";
import { comprimirImagen, fotosDelEquipo, quitarFotosFuera } from "./fotoStorage.js";
import { borrarFotosQuitadasX02, subirArchivoAX02 } from "./x02.js";
import { calcularValorDepreciadoEquipo } from "./depreciacion.js";
import { initSync as initSyncSupabase, getSyncStatus, getEstadoSesionesRemotas, guardarSesionRemota, leerSesionRemota, listarSesionesRemotas, revocarSesionesRemotas, replaceCollectionInCloud } from "./sync.js";
import {
  abrirPdfRef,
  detectarFormatoOrdenPdf,
  esPdf,
  extraerCamposOrdenDeTexto,
  extraerCodigoEquipoDeTexto,
  guardarPdf,
  leerTextoBasicoPdf
} from "./pdfStorage.js";

import {
  exportarMatrizConsolidadaExcel,
  exportarResumenDepreciacionExcel,
  exportarAnexo3Excel,
  exportarHojaActivaExcel,
  exportarAnexoNormativoExcel,
  fotoDelEquipo,
  exportarLibroCompletoAnexosExcel,
  htmlPrevisualizacionAnexo,
  MAPA_HOJAS_OFICIALES,
  leerArchivoExcel,
  importarInventarioDesdeExcel,
  analizarLibroCompletoAnexos,
  extraerDocumentoDesdeArchivoEspecifico,
  validarYAnalizarArchivoSegmento,
  vincularDocumentosConEquipos,
  generarMuestraDemostrativaAnexos,
  buscarMejorCoincidenciaEquipo
} from "./excel.js";

import { generarInformeIndividualPDF, generarOrdenDeTrabajoPDF, generarInformeEjecutivoPresupuestoPDF } from "./reports.js";
import {
  obtenerSesionActiva,
  iniciarSesion,
  cerrarSesion,
  esUsuarioMaestro,
  puedeEliminarEquipos,
  puedeEliminacionMasiva,
  validarClaveEliminacionMasiva,
  validarClaveMaestro,
  validarClaveSeguridad,
  obtenerListaUsuarios,
  migrarClavesUsuarios,
  guardarListaUsuarios,
  actualizarNivelAccesoUsuario,
  cambiarEstadoUsuario,
  crearUsuarioNuevo,
  eliminarUsuario,
  revocarSesionesUsuario,
  validarSesionActivaContraUsuarios,
  refrescarSesionActivaDesdeUsuarios,
  NIVELES_ACCESO
} from "./auth.js";
import {
  normalizarTexto,
  coincideBusqueda,
  coincideBuscadorEquipos,
  obtenerNombreCanonico,
  ALIASES_EQUIPOS,
  obtenerAntiguedadNumero,
  obtenerAnoFabricacionNumero,
  parsearCostoMoneda,
  resolverVidaUtilOficial,
  extraerAreaEquipo,
  obtenerResumenAreas,
  normalizarFechaISO
} from "./textUtils.js";
import { inicializarVerificador } from "./verificador.js";
import {
  CAPTURA_ANEXOS,
  renderizarFormularioCaptura,
  leerFormularioCaptura,
  guardarRegistroAnexo,
  crearIdRegistroAnexo,
  obtenerHistorialCaptura,
  renderizarHistorialCaptura,
  fechaCaptura
} from "./anexosCaptura.js";
import {
  calcularEscenarioPagem,
  crearRegistroEscenario,
  generarIdEscenario,
  ETIQUETAS_ADVERTENCIA,
  areaCorresponde
} from "./pagemPresupuesto.js";

/* ==========================================================================
   ORDEN DE TRABAJO EN AMBOS FORMATOS

   Una sola orden se guarda y se emite siempre en los dos formatos oficiales:
   1) Talonario del Hospital del Niño (PDF).
   2) Anexo 6 de la R.M. N° 0129/2026 (Excel oficial prellenado).

   No importa por dónde se inicie: modal de OT, descarga rápida, captura del
   Anexo 6, botón Excel del Anexo 6 o registro manual de un evento en la hoja
   de vida (Anexo 7). Todos convergen aquí. El ID determinista y el upsert en
   `guardarRegistroAnexo` evitan duplicados; cuando la orden nace desde el
   Anexo 7 se suprime el evento derivado para no duplicarlo.
   ========================================================================== */

let _sincronizandoOrdenTrabajo = false;

function listaOrdenesServicio(equipo) {
  const raw = equipo?.documentos_vinculados?.ordenes_servicio;
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === "object") return [raw];
  return [];
}

function fechaParaTalonario(valor) {
  const iso = fechaCaptura(valor);
  const [anio, mes, dia] = iso.split("-");
  return `${dia}/${mes}/${anio}`;
}

function normalizarDatosOrdenTrabajo(datos = {}, equipo = null) {
  const fechaISO = fechaCaptura(datos.fecha);
  const tipo = String(datos.tipo_mantenimiento || datos.requerimiento || datos.tipo || "Revisión");
  const solicitante = datos.solicitante || datos.unidad_solicitante ||
    extraerAreaEquipo(equipo) || equipo?.servicio_clinico || "";
  const tecnico = datos.tecnico || datos.generador || "ELECTROMEDICINA";
  const problemas = datos.descripcion_problema || datos.reporte_problema || datos.problema || "";
  const diagnostico = datos.diagnostico || datos.reporte_diagnostico || "";
  const trabajo = datos.trabajo_realizado || datos.reporte_trabajo || "";
  const repuestos = datos.repuestos_utilizados || datos.reporte_repuestos || datos.repuestos || "NINGUNO";
  const pruebas = datos.pruebas || datos.reporte_pruebas || "";
  const observaciones = datos.observaciones ?? "";
  const servicios = Array.isArray(datos.servicios)
    ? datos.servicios
    : String(datos.servicios || "").split(",").map(s => s.trim()).filter(Boolean);

  return {
    ...datos,
    numero_orden: datos.numero_orden || datos.numero || datos.orden || `OT-${new Date().getFullYear()}-0001`,
    fecha: fechaISO,
    fechaMostrar: fechaParaTalonario(datos.fecha || fechaISO),
    tipo_mantenimiento: tipo,
    requerimiento: tipo,
    solicitante,
    unidad_solicitante: solicitante,
    ubicacion: datos.ubicacion || equipo?.ubicacion || "",
    servicios,
    descripcion_problema: problemas,
    reporte_problema: problemas,
    diagnostico,
    reporte_diagnostico: diagnostico,
    trabajo_realizado: trabajo,
    reporte_trabajo: trabajo,
    repuestos_utilizados: repuestos,
    reporte_repuestos: repuestos,
    pruebas,
    reporte_pruebas: pruebas,
    observaciones,
    tecnico,
    generador: tecnico,
    estado: datos.estado || "Conforme / Resuelto"
  };
}

function idDeterministaOrden(equipoId, datos) {
  const base = `ot-${equipoId}-${datos.numero_orden || "sin-numero"}-${datos.fecha || "sin-fecha"}`;
  return base.replace(/[^a-zA-Z0-9_-]/g, "_");
}

/** Convierte el tipo de evento de la hoja de vida en tipo de mantenimiento. */
function tipoMantenimientoDesdeEvento(evento = "") {
  const texto = String(evento).toLowerCase();
  if (/correctivo|falla|adverso|repar/i.test(texto)) return "Correctivo";
  if (/preventivo/i.test(texto)) return "Preventivo";
  if (/calibr/i.test(texto)) return "Calibración";
  if (/instal/i.test(texto)) return "Instalación";
  if (/ubicaci/i.test(texto)) return "Revisión";
  return "Revisión";
}

/** Número de orden estable para un evento del Anexo 7. */
function numeroOrdenDesdeRegistro(registroId, fechaISO) {
  const anio = Number(String(fechaISO).slice(0, 4)) || new Date().getFullYear();
  const sufijo = String(registroId || "").replace(/[^a-zA-Z0-9]/g, "").slice(-6).toUpperCase() || "A7";
  return `OT-${anio}-A7-${sufijo}`;
}

/** Convierte un evento registrado en el Anexo 7 en datos de orden de trabajo. */
function datosOrdenDesdeHojaVida(registro, datos, equipo) {
  const fecha = registro?.fecha || fechaCaptura(datos?.fecha);
  const numero = datos?.orden_servicio || numeroOrdenDesdeRegistro(registro?.id, fecha);
  const descripcion = datos?.descripcion || datos?.evento || "Registro de la hoja de vida del equipo";
  return normalizarDatosOrdenTrabajo({
    numero_orden: numero,
    fecha,
    tipo_mantenimiento: tipoMantenimientoDesdeEvento(datos?.evento),
    solicitante: extraerAreaEquipo(equipo) || equipo?.servicio_clinico || "",
    descripcion_problema: descripcion,
    diagnostico: descripcion,
    trabajo_realizado: descripcion,
    repuestos_utilizados: "NINGUNO",
    pruebas: "Según registro de la hoja de vida",
    tecnico: datos?.responsable || obtenerSesionActiva()?.nombre || "ELECTROMEDICINA",
    estado: datos?.observaciones || "Conforme / Resuelto",
    observaciones: datos?.observaciones || ""
  }, equipo);
}

/**
 * Guarda una orden y emite ambos formatos. `origen` solo se usa para auditoría.
 */
async function sincronizarOrdenTrabajo(equipoId, opciones = {}) {
  if (_sincronizandoOrdenTrabajo) return null;
  _sincronizandoOrdenTrabajo = true;

  try {
    const {
      datos = null,
      ordenId = null,
      registroYaGuardado = null,
      guardar = true,
      generarPdfHospital = true,
      generarExcelAnexo = true,
      origen = "manual"
    } = opciones;

    let equipo = getEquipoById(equipoId);
    if (!equipo) throw new Error("No se encontró el equipo seleccionado.");

    const ordenes = listaOrdenesServicio(equipo);
    const ordenRef = ordenId
      ? ordenes.find(o => String(o.id || o._registroId || o.numero_orden || o.numero) === String(ordenId))
      : null;

    let datosFinal = datos ? normalizarDatosOrdenTrabajo(datos, equipo) : null;
    if (!datosFinal && registroYaGuardado?.datos) {
      datosFinal = normalizarDatosOrdenTrabajo(registroYaGuardado.datos, equipo);
    }
    if (!datosFinal && ordenRef) datosFinal = normalizarDatosOrdenTrabajo(ordenRef, equipo);
    if (!datosFinal && ordenes.length) {
      datosFinal = normalizarDatosOrdenTrabajo(ordenes[ordenes.length - 1], equipo);
    }
    if (!datosFinal) {
      throw new Error("Registre primero una orden de trabajo para generar ambos formatos.");
    }

    let registro = registroYaGuardado;
    const registroId = registro?.id || (ordenId && ordenRef
      ? String(ordenRef.id || ordenRef._registroId || ordenId)
      : idDeterministaOrden(equipo.id, datosFinal));

    if (guardar && !registro) {
      registro = await guardarRegistroAnexo(equipo.id, "anexo_6", datosFinal, {
        id: registroId,
        titulo: `Orden de servicio — ${equipo.nombre || "Equipo"}`,
        sinHojaVida: !!opciones.sinHojaVida
      });
      if (!registro) throw new Error("No se pudo guardar la orden de trabajo.");
      equipo = getEquipoById(equipo.id) || equipo;
    }

    const idFinal = registro?.id || registroId;

    const pdf = generarPdfHospital
      ? generarOrdenDeTrabajoPDF(equipo, {
          ordenId: idFinal,
          fecha: datosFinal.fechaMostrar,
          unidad_solicitante: datosFinal.solicitante,
          requerimiento: datosFinal.tipo_mantenimiento,
          ubicacion: datosFinal.ubicacion,
          servicios: datosFinal.servicios,
          reporte_problema: datosFinal.descripcion_problema,
          reporte_diagnostico: datosFinal.diagnostico,
          reporte_trabajo: datosFinal.trabajo_realizado,
          reporte_repuestos: datosFinal.repuestos_utilizados,
          reporte_pruebas: datosFinal.pruebas,
          observaciones: datosFinal.observaciones,
          generador: datosFinal.tecnico,
          guardar: true
        })
      : null;

    if (generarExcelAnexo) {
      exportarAnexoNormativoExcel("anexo_6", equipo, { ordenId: idFinal });
    }

    try {
      renderizarHistorialInformes();
      renderizarHistorialCapturaUI();
    } catch (_) {}

    addAuditLog("Documentación", "Orden de trabajo guardada en ambos formatos", {
      id: equipo.id,
      nombre: equipo.nombre,
      orden: datosFinal.numero_orden,
      origen,
      pdf: pdf?.fileName || null
    });

    return { registro, pdf, datos: datosFinal, ordenId: idFinal };
  } finally {
    _sincronizandoOrdenTrabajo = false;
  }
}

window.sincronizarOrdenTrabajo = sincronizarOrdenTrabajo;

// Estado global de la aplicación
let currentCalcResult = null;
let currentOfficialCalcBaseline = null;
let calcEquiposFiltrados = [];
let currentAnexos = {};
let activeAnexoClave = null;
let equipoAEliminarId = null;
let modoEliminacionMasiva = false;
let seleccionEliminacion = new Set();
let inventarioFiltradoActual = [];
let filtroInventarioActualKey = "";
let calculadoraModoEdicionManual = false;
let equipoPendienteEliminarPersonal = null;
let detalleEquipoIdActual = null;

/** Copia texto al portapapeles con respaldo para contextos sin API segura. */
async function copiarTextoPortapapeles(texto) {
  const valor = String(texto || "").trim();
  if (!valor) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(valor);
      return true;
    }
  } catch (_) {}
  try {
    const temporal = document.createElement("textarea");
    temporal.value = valor;
    temporal.setAttribute("readonly", "");
    temporal.style.cssText = "position:fixed;top:-9999px;left:-9999px;opacity:0;";
    document.body.appendChild(temporal);
    temporal.select();
    const ok = document.execCommand("copy");
    temporal.remove();
    return ok;
  } catch (_) {
    return false;
  }
}

window.copiarCodigoEquipo = async (elemento) => {
  const codigo = elemento?.textContent?.trim() || "";
  if (!codigo || codigo === "S/C" || codigo === "No registrado") {
    mostrarToast("Este equipo no tiene código institucional para copiar.", "warning");
    return;
  }
  const ok = await copiarTextoPortapapeles(codigo);
  mostrarToast(ok ? `Código ${codigo} copiado al portapapeles.` : "No se pudo copiar el código. Selecciónelo manualmente.", ok ? "success" : "error");
};

document.addEventListener("DOMContentLoaded", async () => {
  // 1. Preparar almacenamiento. La sincronización ya no sobrescribe cambios locales.
  try { initStorage(); } catch (e) { console.error("Error en initStorage:", e); }

  try {
    await sincronizarConBackendServer(false);
  } catch (e) {
    console.warn("Sincronización inicial con /api/storage:", e);
  }

  try { await migrarClavesUsuarios(); } catch (e) { console.warn("Migración de claves:", e); }

  try { await hidratarFotosEquipos(); } catch (e) { console.error("Error al hidratar fotos:", e); }
  try { inicializarTooltipsGlobales(); } catch (e) { console.error("Error en inicializarTooltipsGlobales:", e); }
  try { inicializarGlosarioYModo(); } catch (e) { console.error("Error en inicializarGlosarioYModo:", e); }
  try { inicializarAutenticacion(); } catch (e) { console.error("Error en inicializarAutenticacion:", e); }
  try { inicializarUI(); } catch (e) { console.error("Error en inicializarUI:", e); }
  try { cargarInventario(); } catch (e) { console.error("Error en cargarInventario:", e); }
  try { inicializarCalculadora(); } catch (e) { console.error("Error en inicializarCalculadora:", e); }
  try { cargarAnexosIniciales(); } catch (e) { console.error("Error en cargarAnexosIniciales:", e); }
  try { inicializarCapturaAnexos(); } catch (e) { console.error("Error en inicializarCapturaAnexos:", e); }
  try { actualizarSimulacionPresupuesto(); } catch (e) { console.error("Error en actualizarSimulacionPresupuesto:", e); }
  try { renderizarEscenariosPagemGuardados(); } catch (e) { console.error("Error en renderizarEscenariosPagemGuardados:", e); }
  try { inicializarVerificador(); } catch (e) { console.error("Error en inicializarVerificador:", e); }

  // 2. Activar sincronización en vivo multi-navegador (Chrome <-> Edge <-> Firefox)
  iniciarSincronizacionMultiNavegador();
});

/**
 * Escucha eventos de almacenamiento, cambios de ventana y canal de difusión
 * para mantener las bases de datos sincronizadas al instante entre varios navegadores
 */
function iniciarSincronizacionMultiNavegador() {
  let debounceSync = null;

  function hayFormularioActivo() {
    const visibles = document.querySelectorAll(".modal-backdrop, .modal-dialog");
    for (const el of visibles) {
      if (el.style.display && el.style.display !== "none") return true;
    }
    const activo = document.activeElement;
    return !!(activo && ["INPUT", "TEXTAREA", "SELECT"].includes(activo.tagName));
  }

  async function ejecutarSincronizacion(forzar = false) {
    if (hayFormularioActivo()) return;
    const res = await sincronizarConBackendServer(forzar);
    if (res && res.cambioLocal) {
      await hidratarFotosEquipos();
      refrescarVistasActuales();
    }
  }

  function programarSincronizacion() {
    if (debounceSync) clearTimeout(debounceSync);
    debounceSync = setTimeout(() => {
      ejecutarSincronizacion(false);
    }, 250);
  }

  // A. Canal BroadcastChannel para pestañas del mismo navegador
  const canal = obtenerCanalSincronizacion();
  if (canal) {
    canal.onmessage = () => {
      programarSincronizacion();
    };
  }

  // B. Evento storage para localStorage nativo
  window.addEventListener("storage", () => {
    programarSincronizacion();
  });

  // C. Evento focus al cambiar entre ventanas de navegadores (Chrome y Edge)
  window.addEventListener("focus", () => {
    ejecutarSincronizacion(false);
  });

  // C2. Cambios llegados desde Supabase (tiempo real o sondeo)
  let reintentoRemoto = null;
  async function aplicarCambiosRemotos(event) {
    const colecciones = Array.isArray(event?.detail?.colecciones) ? event.detail.colecciones : [];
    const tocaUsuarios = colecciones.length === 0 || colecciones.includes("usuarios");
    const tocaSesiones = colecciones.length === 0 || colecciones.includes("sesiones");
    if (tocaUsuarios) {
      try { await migrarClavesUsuarios(); } catch (_) {}
      const estado = sincronizarSesionActivaUI({ mostrarAviso: true });
      if (!estado.activa) {
        clearTimeout(reintentoRemoto);
        try { await hidratarFotosEquipos(); } catch (_) {}
        refrescarVistasActuales();
        return;
      }
    }
    if (tocaSesiones) {
      try { await validarSesionRemotaActual({ silencioso: true }); } catch (_) {}
      if (!obtenerSesionActiva()) {
        clearTimeout(reintentoRemoto);
        try { await hidratarFotosEquipos(); } catch (_) {}
        refrescarVistasActuales();
        return;
      }
      try { renderizarSesionesActivasUI(false); } catch (_) {}
    }
    if (hayFormularioActivo()) {
      clearTimeout(reintentoRemoto);
      reintentoRemoto = setTimeout(() => aplicarCambiosRemotos(event), 3000);
      return;
    }
    try { await hidratarFotosEquipos(); } catch (_) {}
    refrescarVistasActuales();
  }
  window.addEventListener("audimed:datos-remotos", aplicarCambiosRemotos);

  // D. Verificación periódica (cada 10s). Solo aplica versiones realmente más nuevas.
  setInterval(() => {
    ejecutarSincronizacion(false);
  }, 10000);
}

function refrescarVistasActuales() {
  try { cargarInventario(); } catch (_) {}
  try { actualizarSimulacionPresupuesto(); } catch (_) {}
  try {
    const pestanaActiva = document.querySelector(".tab-content.active")?.id;
    if (pestanaActiva === "tab-control-maestro") {
      renderizarPanelControlMaestro();
    } else if (pestanaActiva === "tab-anexos") {
      cargarAnexosIniciales();
    }
  } catch (_) {}
}

/**
 * Inicializa el sistema global de tooltips flotantes (#global-app-tooltip)
 * para cabeceras de tablas, indicadores REB y etiquetas informativas.
 */
function inicializarTooltipsGlobales() {
  let tooltipEl = document.getElementById("global-app-tooltip");
  if (!tooltipEl) {
    tooltipEl = document.createElement("div");
    tooltipEl.id = "global-app-tooltip";
    tooltipEl.setAttribute("role", "tooltip");
    tooltipEl.innerHTML = `<span class="app-tooltip-title"></span><span class="app-tooltip-body"></span>`;
    document.body.appendChild(tooltipEl);
  }

  const titleEl = tooltipEl.querySelector(".app-tooltip-title");
  const bodyEl = tooltipEl.querySelector(".app-tooltip-body");
  let activeTarget = null;
  let showTimer = null;

  function ocultarTooltip() {
    clearTimeout(showTimer);
    activeTarget = null;
    tooltipEl.classList.remove("visible", "pos-top", "pos-bottom");
  }

  function posicionarYMostrar(target) {
    const texto = target.getAttribute("data-tooltip");
    if (!texto) return;

    const titulo = target.getAttribute("data-tooltip-title") || "";
    if (titleEl) {
      titleEl.textContent = titulo;
      titleEl.style.display = titulo ? "block" : "none";
    }
    if (bodyEl) {
      bodyEl.textContent = texto;
    }

    tooltipEl.classList.remove("pos-top", "pos-bottom");
    const rect = target.getBoundingClientRect();
    const tipRect = tooltipEl.getBoundingClientRect();
    const gap = 7;

    let top = rect.top - tipRect.height - gap;
    let isBottom = false;
    if (top < 8) {
      top = rect.bottom + gap;
      isBottom = true;
    }

    const centerX = rect.left + rect.width / 2;
    let left = centerX - tipRect.width / 2;
    const maxLeft = Math.max(10, window.innerWidth - tipRect.width - 10);
    if (left < 10) left = 10;
    if (left > maxLeft) left = maxLeft;

    const arrowOffset = Math.max(14, Math.min(tipRect.width - 14, centerX - left));
    tooltipEl.style.setProperty("--arrow-left", `${arrowOffset}px`);
    tooltipEl.style.left = `${left}px`;
    tooltipEl.style.top = `${top}px`;
    tooltipEl.classList.add(isBottom ? "pos-bottom" : "pos-top", "visible");
  }

  document.addEventListener("mouseover", (e) => {
    const target = e.target?.closest?.("[data-tooltip]");
    if (!target) return;
    if (target === activeTarget) return;

    clearTimeout(showTimer);
    activeTarget = target;
    showTimer = setTimeout(() => {
      if (activeTarget === target) posicionarYMostrar(target);
    }, 260);
  });

  document.addEventListener("mouseout", (e) => {
    if (!activeTarget) return;
    const next = e.relatedTarget?.closest?.("[data-tooltip]");
    if (next !== activeTarget) ocultarTooltip();
  });

  document.addEventListener("mousedown", ocultarTooltip, true);
  window.addEventListener("scroll", ocultarTooltip, true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") ocultarTooltip();
  });
}

/* ==========================================================================
   GLOSARIO Y MODO DE LECTURA (BÁSICO / EXPERTO)

   Fuente única de verdad para traducir la jerga normativa a lenguaje claro.
   Regla de oro de la interfaz: nombre comprensible primero, código entre
   paréntesis después. El botón "Glosario" está siempre en la barra superior.
   ========================================================================== */

const GLOSARIO_0586 = [
  { cat: "Formularios", term: "Inventario técnico de equipos", codigo: "Anexo 3", desc: "Lista base de todos los equipos: identificación, ubicación, compra y estado." },
  { cat: "Formularios", term: "Repuestos y accesorios", codigo: "Anexo 4", desc: "Piezas, consumibles y accesorios con su costo y disponibilidad." },
  { cat: "Formularios", term: "Ficha técnica del equipo", codigo: "Anexo 5", desc: "Datos de fábrica, alimentación eléctrica, accesorios y fotografía del equipo." },
  { cat: "Formularios", term: "Orden de servicio técnico", codigo: "Anexo 6", desc: "Solicitud, diagnóstico, trabajo realizado y conformidad. Se emite en Excel oficial y PDF del Hospital del Niño; admite la importación de ambos PDF." },
  { cat: "Formularios", term: "Hoja de vida del equipo", codigo: "Anexo 7", desc: "Historial cronológico de mantenimientos, calibraciones, fallas y cambios." },
  { cat: "Formularios", term: "Indicadores de gestión", codigo: "Anexo 8", desc: "Disponibilidad, prioridades, trazabilidad documental e inversión." },
  { cat: "Formularios", term: "Contratos de mantenimiento", codigo: "Anexo 9", desc: "Contratos preventivos/correctivos, vigencia y montos ejecutados." },
  { cat: "Formularios", term: "Mantenimiento preventivo", codigo: "Anexo 10", desc: "Verificación programada: seguridad eléctrica, calibración y pruebas funcionales." },
  { cat: "Formularios", term: "Cuidado diario", codigo: "Anexo 11", desc: "Rutina de revisión antes del uso clínico, a cargo del personal operador." },
  { cat: "Formularios", term: "Registro de uso del equipo", codigo: "Anexo 15", desc: "Bitácora por turno, horas de operación e incidentes." },
  { cat: "Prioridades", term: "Índice de prioridad de reposición", codigo: "REB", desc: "Puntaje de 0 a 1 que indica qué tan urgente es reemplazar un equipo. Combina soporte, costos, vida útil y riesgo clínico." },
  { cat: "Prioridades", term: "Reposición inmediata", codigo: "G1", desc: "Índice mayor a 1,0. El equipo debe reemplazarse de forma urgente." },
  { cat: "Prioridades", term: "Reposición en 1 año", codigo: "G2", desc: "Índice entre 0,75 y 1,0. Incluir en la planificación del próximo año." },
  { cat: "Prioridades", term: "Revisión en 2 años", codigo: "G3", desc: "Índice entre 0,50 y 0,75. Programar en el mediano plazo." },
  { cat: "Prioridades", term: "Revisión en 4 años", codigo: "G4", desc: "Índice menor a 0,50. Seguimiento rutinario." },
  { cat: "Cálculo", term: "Soporte técnico", codigo: "SM", desc: "Mide repuestos, tiempo de respuesta y tiempo de reparación." },
  { cat: "Cálculo", term: "Costos de mantenimiento", codigo: "C / CT", desc: "Gastos acumulados en reparaciones, repuestos y contratos." },
  { cat: "Cálculo", term: "Vida útil", codigo: "VU / EV", desc: "Años de vida esperada del equipo según las tablas oficiales." },
  { cat: "Cálculo", term: "Antigüedad real", codigo: "ER", desc: "Años transcurridos desde la fabricación o recepción del equipo." },
  { cat: "Cálculo", term: "Riesgo clínico", codigo: "R", desc: "Criticidad del equipo para el paciente y el procedimiento." },
  { cat: "Cálculo", term: "Costo de adquisición", codigo: "CA", desc: "Valor de compra registrado en el inventario técnico (Anexo 3)." },
  { cat: "Cálculo", term: "Disponibilidad de repuestos", codigo: "NDR", desc: "0 = hay repuestos en plaza; 1 = repuestos descontinuados o sin soporte." },
  { cat: "Cálculo", term: "Tiempo de respuesta", codigo: "TRh", desc: "Horas que tarda el proveedor en atender un fallo reportado." },
  { cat: "Cálculo", term: "Tiempo de reparación", codigo: "Trh", desc: "Horas necesarias para dejar el equipo operativo." },
  { cat: "Cálculo", term: "Eventos adversos", codigo: "EA", desc: "Incidentes con riesgo para el paciente o el personal." },
  { cat: "Cálculo", term: "Frecuencia de uso clínico", codigo: "FE", desc: "Qué tan seguido se usa el equipo en la atención." },
  { cat: "Referencias", term: "Resolución Ministerial N° 0129/2026", codigo: "R.M. N° 0129/2026", desc: "Norma nacional de gestión de equipos médicos en la que se basa el sistema." },
  { cat: "Referencias", term: "Unidad de Gestión de Equipamiento Médico", codigo: "UGEM", desc: "Área responsable de inventariar, evaluar y planificar la reposición de equipos." },
  { cat: "Referencias", term: "Reglas de contrataciones públicas", codigo: "NB-SABS", desc: "Norma que respalda la baja económica cuando el gasto supera el 50 % del valor de compra." },
  { cat: "Referencias", term: "Criterios de baja médica", codigo: "Tabla 13", desc: "Lista oficial de condiciones que justifican dar de baja un equipo por seguridad o obsolescencia." },
  { cat: "Referencias", term: "Datos del inventario técnico", codigo: "Tabla 12", desc: "Campos obligatorios del registro patrimonial y técnico (Anexo 3)." },
  { cat: "Permisos", term: "Edición completa", codigo: "Editable / Control Total", desc: "Puede crear, editar, dar de baja y ajustar cálculos. También administra cuentas." },
  { cat: "Permisos", term: "Uso diario", codigo: "Edición Operativa", desc: "Evalúa equipos, registra formularios y genera informes. Las bajas requieren clave." },
  { cat: "Permisos", term: "Solo consulta", codigo: "Solo Lectura", desc: "Puede ver el inventario y exportar reportes, sin modificar datos." },
  { cat: "Permisos", term: "Administrador", codigo: "Administrador Maestro", desc: "Cuenta principal con acceso al panel de cuentas y permisos y a la baja múltiple." }
];

function escaparGlosario(valor) {
  return String(valor ?? "").replace(/[&<>"]/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"
  })[ch]);
}

function renderizarGlosario(filtro = "") {
  const cont = document.getElementById("glosario-contenido");
  if (!cont) return;
  const q = normalizarTexto(filtro || "");
  const items = GLOSARIO_0586.filter(g =>
    !q || normalizarTexto(`${g.term} ${g.codigo} ${g.desc} ${g.cat}`).includes(q)
  );
  const conteo = document.getElementById("glosario-conteo");
  if (conteo) conteo.textContent = `${items.length} ${items.length === 1 ? "definición" : "definiciones"}`;

  if (!items.length) {
    cont.innerHTML = `<div class="glosario-empty">No encontramos ese término. Pruebe con “ficha técnica”, “OT”, “UGEM” o “urgente”.</div>`;
    return;
  }

  const categorias = [...new Set(items.map(g => g.cat))];
  cont.innerHTML = categorias.map(cat => `
    <section class="glosario-grupo">
      <h4>${escaparGlosario(cat)}</h4>
      <div class="glosario-grid">
        ${items.filter(g => g.cat === cat).map(g => `
          <article class="glosario-item">
            <div class="glosario-item-head">
              <strong>${escaparGlosario(g.term)}</strong>
              <span class="glosario-codigo">${escaparGlosario(g.codigo)}</span>
            </div>
            <p>${escaparGlosario(g.desc)}</p>
          </article>
        `).join("")}
      </div>
    </section>
  `).join("");
}

function abrirGlosario(termino = "") {
  const modal = document.getElementById("modal-glosario");
  if (!modal) return;
  modal.style.display = "flex";
  const input = document.getElementById("glosario-buscar");
  if (input) {
    input.value = termino || "";
    renderizarGlosario(input.value);
    requestAnimationFrame(() => input.focus());
  }
}

function cerrarGlosario() {
  const modal = document.getElementById("modal-glosario");
  if (modal) modal.style.display = "none";
}

window.abrirGlosario = abrirGlosario;
window.cerrarGlosario = cerrarGlosario;

/** Modo básico oculta códigos y fórmulas; experto muestra toda la jerga técnica. */
function aplicarModoLectura(modo) {
  const esBasico = modo === "basico";
  document.body.classList.toggle("modo-basico", esBasico);
  document.body.classList.toggle("modo-experto", !esBasico);
  const btn = document.getElementById("btn-modo-lectura");
  if (btn) {
    btn.setAttribute("aria-pressed", String(esBasico));
    btn.querySelector(".modo-lectura-texto")?.replaceChildren(
      document.createTextNode(esBasico ? "Modo básico" : "Modo experto")
    );
    btn.title = esBasico
      ? "Vista simplificada: nombres claros, sin códigos ni fórmulas. Clic para ver detalles técnicos."
      : "Vista técnica: códigos, fórmulas y umbrales de la norma. Clic para simplificar.";
  }
  try { localStorage.setItem("biomed_modo_lectura", esBasico ? "basico" : "experto"); } catch (_) {}
}

function inicializarGlosarioYModo() {
  document.getElementById("btn-abrir-glosario")?.addEventListener("click", () => abrirGlosario());
  document.getElementById("btn-cerrar-glosario")?.addEventListener("click", cerrarGlosario);
  document.getElementById("btn-cerrar-glosario-footer")?.addEventListener("click", cerrarGlosario);
  document.getElementById("modal-glosario")?.addEventListener("click", (e) => {
    if (e.target.id === "modal-glosario") cerrarGlosario();
  });
  document.getElementById("glosario-buscar")?.addEventListener("input", (e) => renderizarGlosario(e.target.value));
  document.querySelectorAll("[data-glosario-termino]").forEach(el => {
    el.addEventListener("click", (e) => {
      e.preventDefault();
      abrirGlosario(el.getAttribute("data-glosario-termino") || "");
    });
  });

  document.getElementById("btn-modo-lectura")?.addEventListener("click", () => {
    aplicarModoLectura(document.body.classList.contains("modo-basico") ? "experto" : "basico");
  });

  document.addEventListener("keydown", (e) => {
    const modal = document.getElementById("modal-glosario");
    if (e.key === "Escape" && modal && modal.style.display === "flex") cerrarGlosario();
  });

  let modoGuardado = "experto";
  try { modoGuardado = localStorage.getItem("biomed_modo_lectura") || "experto"; } catch (_) {}
  aplicarModoLectura(modoGuardado);
  renderizarGlosario();
}

window.cambiarModoLectura = aplicarModoLectura;

const EXCEL_HEADER_TOOLTIPS = [
  { re: /\breb\b|indice.*baja|calificaci[oó]n.*reb/i, titulo: "Índice REB", desc: "Indicador oficial de Evaluación para Baja y Reemplazo (REB = SM + C + VU + R). A mayor valor, mayor urgencia de sustitución." },
  { re: /\bsm\b|soporte.*manten/i, titulo: "Soporte Mantenimiento (SM)", desc: "Evalúa disponibilidad de repuestos (NDR), tiempo de respuesta (TR) y tiempo de reparación (TI)." },
  { re: /\bvu\b|vida.*[uú]til/i, titulo: "Vida Útil (VU / EV)", desc: "Esperanza de vida útil normativa del equipo (años) o relación de desgaste cronológico ER / EV." },
  { re: /\bca\b|costo.*adquisici[oó]n|costo.*compra|valor.*reposici[oó]n/i, titulo: "Costo de Adquisición (CA)", desc: "Valor de compra original o de reposición en Bolivianos, base para evaluar la relación de gasto (umbral 50%)." },
  { re: /\bct\b|costo.*total.*manten|costo.*contrato/i, titulo: "Costo de Mantenimiento (CT)", desc: "Sumatoria histórica de gastos en mantenimientos, contratos y repuestos." },
  { re: /\bcs\b/i, titulo: "Relación Costo/Servicio (CS)", desc: "Proporción CT / CA entre el costo acumulado de mantenimiento y el valor original del equipo." },
  { re: /\bndr\b|disponibilidad.*repuesto/i, titulo: "NDR: Repuestos", desc: "0 = Repuestos disponibles en mercado; 1 = Repuestos descontinuados o sin soporte." },
  { re: /\btrh\b|tiempo.*respuesta/i, titulo: "Tiempo de Respuesta (TRh)", desc: "Horas promedio que tarda el soporte técnico en atender un fallo reportado." },
  { re: /\bfh\b|fuera.*servicio/i, titulo: "Fuera de Servicio (Fh)", desc: "Total de horas al año en que el equipo permaneció inactivo por fallas." },
  { re: /\bea\b|evento.*adverso/i, titulo: "Eventos Adversos (EA)", desc: "Registro de incidentes clínicos o fallas con riesgo para el paciente (Anexos 11 y 15)." },
  { re: /\bfe\b|fennigkoh/i, titulo: "Factor de Evaluación (FE)", desc: "Puntaje normalizado de criticidad clínica según función, riesgo y mantenimiento requerido." },
  { re: /c[oó]d.*(institucional|patrimonial|biomedico)/i, titulo: "Código de Inventario", desc: "Identificador oficial único de Activos Fijos e Ingeniería Biomédica." },
  { re: /\bserie\b|n[°º]?\s*serie/i, titulo: "Número de Serie", desc: "Identificador único de fábrica para trazabilidad técnica individual." },
  { re: /\bgrupo\b|prioridad/i, titulo: "Grupo de Prioridad", desc: "G1 (>1.0) Urgente; G2 (0.75-1.0) 1 Año; G3 (0.50-0.75) 2 Años; G4 (<0.50) 4 Años." },
  { re: /antig[uü]edad|\ber\b|a[ñn]o.*fab/i, titulo: "Antigüedad / Edad Real (ER)", desc: "Años de operación transcurridos desde la fabricación o instalación." },
  { re: /repuesto|n[°º]?\s*parte/i, titulo: "Repuestos y Partes (Anexo 4)", desc: "Componentes consumibles o piezas de recambio asociadas al costo de mantenimiento." },
  { re: /proveedor|contrato|garant[ií]a/i, titulo: "Contratos Técnicos (Anexo 9)", desc: "Servicios tercerizados preventivos/correctivos, vigencia y montos contratados." }
];

function enriquecerTooltipsTablaExcel(viewport) {
  if (!viewport) return;
  const rows = Array.from(viewport.querySelectorAll("tr")).slice(0, 6);
  rows.forEach((tr, rowIdx) => {
    Array.from(tr.children).forEach(cell => {
      const isHeader = cell.tagName === "TH" || rowIdx < 3;
      if (!isHeader) return;
      const txt = (cell.textContent || "").trim();
      if (!txt || txt.length > 75) return;
      const match = EXCEL_HEADER_TOOLTIPS.find(item => item.re.test(txt));
      if (match) {
        cell.setAttribute("data-tooltip-title", match.titulo);
        cell.setAttribute("data-tooltip", match.desc);
      }
    });
  });
}

// ==========================================================================
// MÓDULO DE AUTENTICACIÓN Y ROLES (MAESTRO / PERSONAL)
// ==========================================================================

function inicializarAutenticacion() {
  const overlay = document.getElementById("auth-login-overlay");
  const inputUser = document.getElementById("auth-input-user");
  const inputPwd = document.getElementById("auth-input-pwd");
  const btnTogglePwd = document.getElementById("auth-pwd-toggle");
  const eyeIcon = document.getElementById("auth-eye-icon");
  const checkRemember = document.getElementById("auth-remember-check");
  const btnSubmit = document.getElementById("btn-auth-submit");
  const authForm = document.getElementById("auth-form");
  const errorBanner = document.getElementById("auth-error-banner");
  const errorMsg = document.getElementById("auth-error-msg");
  const btnLogout = document.getElementById("btn-user-logout");

  // Ocultar mensaje de error al escribir
  inputUser?.addEventListener("input", () => {
    if (errorBanner) errorBanner.style.display = "none";
  });
  inputPwd?.addEventListener("input", () => {
    if (errorBanner) errorBanner.style.display = "none";
  });

  // Toggle mostrar u ocultar contraseña
  btnTogglePwd?.addEventListener("pointerdown", (e) => {
    // Evita que el botón robe foco/click del input en móvil.
    e.preventDefault();
  });
  btnTogglePwd?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!inputPwd) return;
    const isPwd = inputPwd.type === "password";
    inputPwd.type = isPwd ? "text" : "password";
    btnTogglePwd.setAttribute("aria-pressed", String(isPwd));
    btnTogglePwd.setAttribute("aria-label", isPwd ? "Ocultar contraseña" : "Mostrar contraseña");
    if (eyeIcon) {
      eyeIcon.innerHTML = isPwd
        ? `<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line>`
        : `<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle>`;
    }
    // Mantiene usable el campo contraseña en móvil.
    try { inputPwd.focus({ preventScroll: true }); } catch (_) { try { inputPwd.focus(); } catch (_) {} }
  });

  async function procesarLogin(usuarioCustom = null, claveCustom = null) {
    const usr = usuarioCustom !== null ? usuarioCustom : (inputUser?.value || "");
    const pwd = claveCustom !== null ? claveCustom : (inputPwd?.value || "");
    const recordar = checkRemember ? checkRemember.checked : false;

    const res = await iniciarSesion({
      usuario: usr,
      clave: pwd,
      recordar
    });

    if (res.ok) {
      if (errorBanner) errorBanner.style.display = "none";
      aplicarUsuarioAutenticado(res.usuario, true);
      try { await registrarSesionRemotaActiva("inicio"); } catch (_) {}
      iniciarMonitoreoSesionRemota();
      try { renderizarSesionesActivasUI(); } catch (_) {}

      // Redirección por rol solicitada por el usuario:
      // Modo Administrador Maestro -> Redirige directamente al Panel de Control de usuarios y auditoría
      // Modo Personal -> Redirige a la página principal de siempre (tab-inicio)
      if (res.usuario.rol === "maestro") {
        cambiarPestana("tab-control-maestro");
      } else {
        cambiarPestana("tab-inicio");
      }
    } else {
      if (errorBanner && errorMsg) {
        errorMsg.innerText = res.mensaje;
        errorBanner.style.display = "flex";
      }
      if (!usr.trim() && inputUser) {
        inputUser.focus();
      } else if (inputPwd) {
        inputPwd.focus();
        inputPwd.select();
      }
    }
  }

  btnSubmit?.addEventListener("click", () => procesarLogin());
  authForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    procesarLogin();
  });

  // Botón cerrar sesión en la barra superior
  btnLogout?.addEventListener("click", manejarCerrarSesion);

  // Configuración del modal de autorización con Clave de Seguridad
  configurarModalAutorizacionMaestro();

  // Verificar si ya hay una sesión activa persistida
  const sesionActiva = obtenerSesionActiva();
  if (sesionActiva) {
    const estadoSesion = sincronizarSesionActivaUI({ mostrarAviso: false });
    if (!estadoSesion.activa) {
      if (inputUser) inputUser.value = "";
      if (inputPwd) inputPwd.value = "";
      if (overlay) overlay.style.display = "flex";
      document.documentElement.classList.remove("auth-session-restore");
      setTimeout(() => inputUser?.focus(), 250);
    } else {
      registrarSesionRemotaActiva("restaurar").then(async () => {
        await validarSesionRemotaActual({ silencioso: true });
        iniciarMonitoreoSesionRemota();
        renderizarSesionesActivasUI();
      }).catch(() => {
        iniciarMonitoreoSesionRemota();
      });
    }
  } else {
    if (inputUser) inputUser.value = "";
    if (inputPwd) inputPwd.value = "";
    if (overlay) overlay.style.display = "flex";
    document.documentElement.classList.remove("auth-session-restore");
    setTimeout(() => inputUser?.focus(), 250);
  }
}

const SESSION_HEARTBEAT_MS = 25000;
const SESSION_CHECK_MS = 30000;
let sessionHeartbeatTimer = null;
let sessionCheckTimer = null;
let sessionRegistroEnCurso = false;

function obtenerIdSesionLocal() {
  return obtenerSesionActiva()?.sessionId || null;
}

function describirDispositivoActual() {
  const ua = navigator.userAgent || "";
  const plataforma = /android/i.test(ua) ? "Android" : /iphone|ipad|ipod/i.test(ua) ? "iOS" : /windows/i.test(ua) ? "Windows" : /mac/i.test(ua) ? "macOS" : /linux/i.test(ua) ? "Linux" : "Dispositivo";
  const navegador = /edg\//i.test(ua) ? "Edge" : /chrome\//i.test(ua) && !/edg\//i.test(ua) ? "Chrome" : /firefox\//i.test(ua) ? "Firefox" : /safari\//i.test(ua) && !/chrome\//i.test(ua) ? "Safari" : "Navegador";
  return { plataforma, navegador, etiqueta: `${navegador} en ${plataforma}` };
}

function construirRegistroSesionRemota(sesion, estado = {}) {
  const ahora = new Date().toISOString();
  const dispositivo = describirDispositivoActual();
  return {
    id: sesion.sessionId,
    sessionId: sesion.sessionId,
    usuario_id: sesion.id || "",
    usuario: sesion.usuario || "",
    nombre: sesion.nombre || "",
    cargo: sesion.cargo || "",
    rol: sesion.rol || "",
    nivelAcceso: sesion.nivelAcceso || "",
    inicio_at: sesion.fechaInicio || ahora,
    ultimo_visto_at: ahora,
    activa: estado.activa !== false,
    motivo_cierre: estado.motivo_cierre || null,
    revocada_at: estado.revocada_at || null,
    revocada_por: estado.revocada_por || null,
    dispositivo: dispositivo.etiqueta,
    plataforma: dispositivo.plataforma,
    navegador: dispositivo.navegador,
    user_agent: (navigator.userAgent || "").slice(0, 180)
  };
}

async function registrarSesionRemotaActiva(motivo = "inicio") {
  const sesion = obtenerSesionActiva();
  if (!sesion?.sessionId || sessionRegistroEnCurso) return { ok: false };
  if (getEstadoSesionesRemotas().disponible === false) return { ok: false, omitido: true };
  sessionRegistroEnCurso = true;
  try {
    const actual = await leerSesionRemota(sesion.sessionId);
    if (!actual?.ok && getEstadoSesionesRemotas().disponible === false) {
      return { ok: false, omitido: true };
    }
    if (actual?.ok && actual.data && actual.data.activa === false) {
      manejarSesionRemotaInvalidada(actual.data.motivo_cierre || "revocada", sesion);
      return { ok: false, cerrada: true };
    }
    const registro = construirRegistroSesionRemota(sesion, { activa: true, motivo_cierre: null });
    if (motivo === "inicio") registro.inicio_at = sesion.fechaInicio || registro.inicio_at;
    const res = await guardarSesionRemota(registro);
    return res;
  } catch (err) {
    return { ok: false, error: err?.message };
  } finally {
    sessionRegistroEnCurso = false;
  }
}

async function cerrarSesionRemotaActual(motivo = "logout") {
  const sesion = obtenerSesionActiva();
  if (!sesion?.sessionId) return;
  if (getEstadoSesionesRemotas().disponible === false) return;
  try {
    const registro = construirRegistroSesionRemota(sesion, { activa: false, motivo_cierre: motivo, revocada_at: new Date().toISOString() });
    await guardarSesionRemota(registro);
  } catch (_) {}
}

async function validarSesionRemotaActual({ silencioso = true } = {}) {
  const sesion = obtenerSesionActiva();
  if (!sesion?.sessionId) return { activa: !!sesion, motivo: "sin_sesion" };
  if (getEstadoSesionesRemotas().disponible === false) {
    return { activa: true, motivo: "control_no_disponible" };
  }
  const res = await leerSesionRemota(sesion.sessionId);
  if (!res.ok) return { activa: true, motivo: "sin_conexion" };
  const remota = res.data;
  if (!remota) {
    // Si no existe registro remoto aún, lo recreamos.
    await registrarSesionRemotaActiva("recrear");
    return { activa: true, motivo: "recreada" };
  }
  if (remota.activa === false) {
    manejarSesionRemotaInvalidada(remota.motivo_cierre || "revocada", sesion);
    return { activa: false, motivo: remota.motivo_cierre || "revocada" };
  }
  if (!silencioso) await registrarSesionRemotaActiva("heartbeat");
  return { activa: true, motivo: null, session: remota };
}

function detenerMonitoreoSesionRemota() {
  if (sessionHeartbeatTimer) clearInterval(sessionHeartbeatTimer);
  if (sessionCheckTimer) clearInterval(sessionCheckTimer);
  sessionHeartbeatTimer = null;
  sessionCheckTimer = null;
}

function iniciarMonitoreoSesionRemota() {
  detenerMonitoreoSesionRemota();
  sessionHeartbeatTimer = setInterval(() => {
    if (!obtenerSesionActiva()) return;
    if (getEstadoSesionesRemotas().disponible === false) return;
    registrarSesionRemotaActiva("heartbeat").catch(() => {});
  }, SESSION_HEARTBEAT_MS);
  sessionCheckTimer = setInterval(() => {
    if (!obtenerSesionActiva()) return;
    if (getEstadoSesionesRemotas().disponible === false) return;
    validarSesionRemotaActual({ silencioso: true }).catch(() => {});
  }, SESSION_CHECK_MS);
}

function limpiarUsuarioAutenticadoUI() {
  detenerMonitoreoSesionRemota();
  const nameEl = document.getElementById("user-capsule-name");
  const badgeEl = document.getElementById("user-capsule-role-badge");
  const avatarEl = document.getElementById("user-capsule-avatar");
  const btnTopCtrl = document.getElementById("btn-topbar-panel-control");
  if (nameEl) nameEl.innerText = "Sin sesión";
  if (badgeEl) {
    badgeEl.innerText = "Sin acceso";
    badgeEl.classList.remove("badge-role-personal");
  }
  if (avatarEl) {
    avatarEl.className = "user-capsule-avatar";
    avatarEl.innerHTML = `
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3">
        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
        <circle cx="12" cy="7" r="4"></circle>
      </svg>
    `;
  }
  if (btnTopCtrl) btnTopCtrl.style.display = "none";
  renderizarEstadoSesionActual(null);
  aplicarPermisosEliminacion();
}

function renderizarEstadoSesionActual(usuario = null) {
  const panel = document.getElementById("session-status-panel");
  if (!panel) return;
  const sesion = usuario || obtenerSesionActiva();
  if (!sesion) {
    panel.innerHTML = `
      <div>
        <span class="page-eyebrow">Sesión actual</span>
        <h2 class="page-title" style="font-size: 18px;">No hay sesión activa</h2>
        <p class="page-subtitle">Inicie sesión para ver permisos y estado de la cuenta.</p>
      </div>`;
    return;
  }
  const nivel = NIVELES_ACCESO[sesion.nivelAcceso] || { nombre: sesion.nombreNivel || sesion.nivelAcceso || "Sin nivel" };
  const inicio = sesion.fechaInicio ? new Date(sesion.fechaInicio).toLocaleString("es-BO") : "Sin registro";
  panel.innerHTML = `
    <div style="display:flex; justify-content:space-between; gap:16px; align-items:flex-start; flex-wrap:wrap; width:100%;">
      <div>
        <span class="page-eyebrow">Sesión actual en este dispositivo</span>
        <h2 class="page-title" style="font-size: 18px;">${escapeHtml(sesion.nombre || "Usuario")}</h2>
        <p class="page-subtitle">@${escapeHtml(sesion.usuario || "")} · ${escapeHtml(sesion.cargo || "Personal hospitalario")}</p>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
        <span class="badge-status" style="background:#f0fdf4; color:#166534; border:1px solid #bbf7d0; font-weight:700;">Sesión activa</span>
        <span class="badge-status" style="background:#f8fafc; color:#334155; border:1px solid #cbd5e1; font-weight:700;">${escapeHtml(nivel.nombre)}</span>
      </div>
    </div>
    <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap:10px; margin-top:14px; width:100%;">
      <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:10px 12px;">
        <div style="font-size:11px; color:#64748b; font-weight:700; text-transform:uppercase;">Permisos vigentes</div>
        <div style="font-size:13px; color:#0f172a; margin-top:4px;">${escapeHtml(nivel.nombre)}</div>
      </div>
      <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:10px 12px;">
        <div style="font-size:11px; color:#64748b; font-weight:700; text-transform:uppercase;">Inicio de sesión</div>
        <div style="font-size:13px; color:#0f172a; margin-top:4px;">${escapeHtml(inicio)}</div>
      </div>
      <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:10px 12px;">
        <div style="font-size:11px; color:#64748b; font-weight:700; text-transform:uppercase;">Control remoto</div>
        <div style="font-size:13px; color:#0f172a; margin-top:4px;">Se revisa al cambiar usuarios o recibir sincronización.</div>
      </div>
    </div>
    <p style="margin:12px 0 0; font-size:12px; color:#64748b;">Si un administrador elimina, desactiva o cierra esta sesión desde otro dispositivo, el acceso se bloquea automáticamente al recibir el cambio.</p>
  `;
}

function aplicarUsuarioAutenticado(usuario, conToast = true) {
  const overlay = document.getElementById("auth-login-overlay");
  const appMain = document.getElementById("app-main-content");
  const topbar = document.getElementById("app-global-topbar");
  const esIngresoReal = !!conToast;
  const overlayVisible = !!overlay && window.getComputedStyle(overlay).display !== "none";
  const esRestoreInicial = overlayVisible && document.documentElement.classList.contains("auth-session-restore");

  if (overlayVisible) {
    overlay.classList.remove("auth-entering");
    if (esIngresoReal || esRestoreInicial) {
      overlay.classList.add(esRestoreInicial ? "auth-restoring" : "auth-leaving");
      overlay.classList.add("auth-leaving");
      document.body.classList.add("app-entering");
      appMain?.classList.add("app-entering");
      topbar?.classList.add("app-entering");
      // Revelar la app detrás mientras el login/splash sale.
      overlay.style.display = "flex";
      overlay.style.opacity = "";
      const duracion = esRestoreInicial ? 920 : 820;
      setTimeout(() => {
        overlay.style.display = "none";
        overlay.classList.remove("auth-leaving", "auth-restoring");
        document.body.classList.remove("app-entering");
        appMain?.classList.remove("app-entering");
        topbar?.classList.remove("app-entering");
        document.body.classList.add("app-entered");
        setTimeout(() => document.body.classList.remove("app-entered"), 1400);
        document.documentElement.classList.remove("auth-session-restore");
      }, duracion);
    } else {
      // Actualización silenciosa de sesión: no reproducir animación grande.
      overlay.style.opacity = "0";
      setTimeout(() => {
        overlay.style.display = "none";
        overlay.style.opacity = "";
        overlay.classList.remove("auth-leaving", "auth-restoring");
        document.documentElement.classList.remove("auth-session-restore");
      }, 180);
    }
  } else {
    document.documentElement.classList.remove("auth-session-restore");
  }

  // Actualizar la cápsula de usuario en la barra superior
  const nameEl = document.getElementById("user-capsule-name");
  const badgeEl = document.getElementById("user-capsule-role-badge");
  const avatarEl = document.getElementById("user-capsule-avatar");

  if (nameEl) nameEl.innerText = usuario.nombre;
  if (badgeEl) {
    badgeEl.innerText = usuario.rol === "maestro" ? "Administrador" : "Personal biomédico";
    if (usuario.rol === "personal") {
      badgeEl.classList.add("badge-role-personal");
    } else {
      badgeEl.classList.remove("badge-role-personal");
    }
  }
  if (avatarEl) {
    if (usuario.rol === "personal") {
      avatarEl.className = "user-capsule-avatar avatar-personal";
      avatarEl.innerHTML = `
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3">
          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
          <circle cx="12" cy="7" r="4"></circle>
        </svg>
      `;
    } else {
      avatarEl.className = "user-capsule-avatar";
      avatarEl.innerHTML = `
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3">
          <path d="M2 4l3 12h14l3-12-6 7-4-7-4 7-6-7z"></path>
          <circle cx="12" cy="19" r="2"></circle>
        </svg>
      `;
    }
  }

  // Visibilidad del botón de Panel de Control en la barra superior (exclusivo Maestro)
  const btnTopCtrl = document.getElementById("btn-topbar-panel-control");
  if (btnTopCtrl) {
    btnTopCtrl.style.display = usuario.rol === "maestro" ? "inline-flex" : "none";
  }

  renderizarEstadoSesionActual(usuario);

  if (conToast) {
    mostrarToast(`Sesión iniciada: ${usuario.nombre} (${usuario.etiquetaRol})`);
  }

  aplicarPermisosEliminacion();
  try { cargarInventario({ soloTabla: true }); } catch (_) {}
}

function manejarSesionRemotaInvalidada(motivo, usuarioPrevio = null) {
  const nombre = usuarioPrevio?.nombre || usuarioPrevio?.usuario || "Esta cuenta";
  cerrarSesion();
  desactivarModoEliminacionMasiva();
  limpiarUsuarioAutenticadoUI();
  const overlay = document.getElementById("auth-login-overlay");
  const inputPwd = document.getElementById("auth-input-pwd");
  const inputUser = document.getElementById("auth-input-user");
  const errorBanner = document.getElementById("auth-error-banner");
  const errorMsg = document.getElementById("auth-error-msg");
  if (inputPwd) inputPwd.value = "";
  if (overlay) {
    overlay.style.display = "flex";
    overlay.style.opacity = "1";
    overlay.classList.remove("auth-leaving", "auth-restoring");
    overlay.classList.add("auth-entering");
    document.documentElement.classList.remove("auth-session-restore");
    setTimeout(() => overlay.classList.remove("auth-entering"), 450);
  }
  const mensajes = {
    eliminado: `${nombre} fue eliminada por el administrador. La sesión se cerró en este dispositivo.`,
    inactivo: `${nombre} fue desactivada por el administrador. La sesión se cerró en este dispositivo.`,
    revocada: `La sesión de ${nombre} fue cerrada por administración. Vuelva a iniciar sesión.`,
    logout: `La sesión de ${nombre} se cerró correctamente.`,
    sin_sesion: "La sesión ya no es válida. Inicie sesión nuevamente."
  };
  const mensaje = mensajes[motivo] || mensajes.sin_sesion;
  if (errorBanner && errorMsg) {
    errorMsg.innerText = mensaje;
    errorBanner.style.display = "flex";
  }
  const tabActiva = document.querySelector(".tab-content.active")?.id;
  if (tabActiva === "tab-control-maestro") {
    cambiarPestana("tab-inicio");
  }
  mostrarToast(mensaje, motivo === "logout" ? "success" : "warning");
  setTimeout(() => inputUser?.focus(), 150);
}

function sincronizarSesionActivaUI({ mostrarAviso = false } = {}) {
  const sesion = obtenerSesionActiva();
  if (!sesion) {
    renderizarEstadoSesionActual(null);
    return { activa: false, motivo: "sin_sesion" };
  }

  const validacion = validarSesionActivaContraUsuarios();
  if (!validacion.valida) {
    manejarSesionRemotaInvalidada(validacion.motivo, sesion);
    return { activa: false, motivo: validacion.motivo };
  }

  const actualizada = refrescarSesionActivaDesdeUsuarios();
  const sesionFinal = actualizada.session || obtenerSesionActiva();
  if (sesionFinal) {
    aplicarUsuarioAutenticado(sesionFinal, false);
    if (mostrarAviso) {
      const cambioNivel = sesion.nivelAcceso !== sesionFinal.nivelAcceso;
      const cambioNombre = sesion.nombre !== sesionFinal.nombre;
      if (cambioNivel || cambioNombre) {
        mostrarToast("Sesión actualizada con los permisos vigentes.", "info");
      }
    }
  }
  return { activa: true, motivo: null, session: sesionFinal };
}

function formatearFechaSesion(valor) {
  if (!valor) return "Sin registro";
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return String(valor);
  return d.toLocaleString("es-BO");
}

function estadoSesionRemota(s) {
  if (!s) return { texto: "Sin registro", color: "#64748b", bg: "#f8fafc", border: "#cbd5e1" };
  if (s.activa === false) return { texto: "Cerrada", color: "#991b1b", bg: "#fef2f2", border: "#fecaca" };
  const ms = Date.now() - new Date(s.ultimo_visto_at || s._actualizado || s.inicio_at || 0).getTime();
  if (ms < 45000) return { texto: "Conectada", color: "#166534", bg: "#f0fdf4", border: "#bbf7d0" };
  if (ms < 5 * 60 * 1000) return { texto: "Reciente", color: "#92400e", bg: "#fffbeb", border: "#fde68a" };
  return { texto: "Sin señal", color: "#475569", bg: "#f8fafc", border: "#cbd5e1" };
}

async function renderizarSesionesActivasUI(forzarRemoto = false) {
  const tbody = document.getElementById("tbody-sesiones-control");
  const aviso = document.getElementById("sesiones-permiso-aviso");
  if (!tbody) return { ok: false, motivo: "sin_panel" };
  const sesionActual = obtenerSesionActiva();
  if (!sesionActual || !esUsuarioMaestro()) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:20px; color:#6b7280;">Disponible solo para administrador.</td></tr>`;
    if (aviso) aviso.style.display = "none";
    return { ok: false, motivo: "sin_permiso" };
  }

  let sesiones = [];
  let consultaOk = false;
  let errorConsulta = "";
  const estadoPrevio = getEstadoSesionesRemotas();
  const bloqueado = estadoPrevio.disponible === false;

  try {
    if (bloqueado && !forzarRemoto) {
      errorConsulta = estadoPrevio.error || "";
      try { sesiones = JSON.parse(localStorage.getItem("biomed_reb_sesiones") || "[]"); } catch (_) { sesiones = []; }
    } else {
      const res = await listarSesionesRemotas();
      sesiones = Array.isArray(res.data) ? res.data : [];
      consultaOk = res.ok === true;
      if (!res.ok) errorConsulta = res.error || "";
      if (!res.ok && !sesiones.length) {
        const local = localStorage.getItem("biomed_reb_sesiones");
        sesiones = local ? JSON.parse(local) : [];
      }
    }
  } catch (err) {
    errorConsulta = err?.message || String(err);
    try { sesiones = JSON.parse(localStorage.getItem("biomed_reb_sesiones") || "[]"); } catch (_) { sesiones = []; }
  }

  const estado = getEstadoSesionesRemotas();
  const sinPermisos = estado.disponible === false;
  if (aviso) {
    if (sinPermisos) {
      aviso.style.display = "block";
      aviso.innerHTML = `<strong>Control de sesiones no disponible.</strong> La tabla <code>sesiones</code> de Supabase no tiene permisos para la clave pública. Un administrador debe ejecutar el script <code>supabase/sesiones_setup.sql</code> en el editor SQL de Supabase y volver a pulsar <strong>Actualizar sesiones</strong>.`;
    } else if (errorConsulta) {
      aviso.style.display = "block";
      aviso.innerHTML = `<strong>No se pudo consultar el control de sesiones.</strong> ${escapeHtml(errorConsulta)}. Se muestran los últimos datos guardados en este equipo.`;
    } else {
      aviso.style.display = "none";
      aviso.textContent = "";
    }
  }

  sesiones.sort((a, b) => new Date(b.ultimo_visto_at || b.inicio_at || 0).getTime() - new Date(a.ultimo_visto_at || a.inicio_at || 0).getTime());
  const visibles = sesiones.slice(0, 30);
  if (!visibles.length) {
    tbody.innerHTML = consultaOk
      ? `<tr><td colspan="6" style="text-align:center; padding:20px; color:#6b7280;">No hay sesiones registradas todavía.</td></tr>`
      : `<tr><td colspan="6" style="text-align:center; padding:20px; color:#92400e;">No se pudo leer el registro de sesiones. ${escapeHtml(errorConsulta || "Revise la conexión con Supabase.")}</td></tr>`;
    return { ok: consultaOk, sinPermisos, error: errorConsulta };
  }

  tbody.innerHTML = visibles.map(s => {
    const estado = estadoSesionRemota(s);
    const esActual = String(s.id) === String(sesionActual.sessionId);
    const accion = s.activa === false
      ? `<span style="font-size:11px; color:#64748b;">${escapeHtml(s.motivo_cierre || "cerrada")}</span>`
      : `<button type="button" class="btn btn-sm" onclick="window.revocarSesionDispositivo('${escapeHtml(String(s.id || ""))}')"
          style="font-size:11px; padding:3px 8px; background:${esActual ? '#fef2f2' : '#fff7ed'}; color:${esActual ? '#dc2626' : '#c2410c'}; border:1px solid ${esActual ? '#fecaca' : '#fed7aa'}; font-weight:600;">
          ${esActual ? 'Cerrar esta sesión' : 'Cerrar sesión'}
        </button>`;
    return `
      <tr style="border-bottom:1px solid #f1f5f9;">
        <td data-label="Usuario">
          <strong style="display:block; color:#0f172a; font-size:13px;">${escapeHtml(s.nombre || s.usuario || "Usuario")}</strong>
          <span style="font-size:11px; color:#64748b; font-family:monospace;">@${escapeHtml(s.usuario || "")}${esActual ? " · este dispositivo" : ""}</span>
        </td>
        <td data-label="Dispositivo"><span style="font-size:12px; color:#334155;">${escapeHtml(s.dispositivo || s.plataforma || "Dispositivo")}</span></td>
        <td data-label="Inicio"><span style="font-size:11.5px; color:#64748b;">${escapeHtml(formatearFechaSesion(s.inicio_at))}</span></td>
        <td data-label="Última señal"><span style="font-size:11.5px; color:#64748b;">${escapeHtml(formatearFechaSesion(s.ultimo_visto_at || s._actualizado))}</span></td>
        <td data-label="Estado"><span class="badge-status" style="background:${estado.bg}; color:${estado.color}; border:1px solid ${estado.border}; font-weight:700;">${estado.texto}</span></td>
        <td data-label="Acción">${accion}</td>
      </tr>`;
  }).join("");
  return { ok: consultaOk, sinPermisos, error: errorConsulta };
}

window.revocarSesionDispositivo = async function(sessionId) {
  if (!sessionId) return;
  const sesionActual = obtenerSesionActiva();
  const esActual = String(sessionId) === String(sesionActual?.sessionId);
  const confirmar = await mostrarModalConfirmacion({
    tipo: "warning",
    titulo: "Cerrar sesión de dispositivo",
    subtitulo: "Control de sesiones activas",
    mensaje: esActual
      ? "¿Desea cerrar esta sesión en este dispositivo?"
      : "¿Desea cerrar esta sesión remota? El dispositivo saldrá al recibir la sincronización o en la próxima verificación.",
    textoConfirmar: "Sí, cerrar sesión",
    textoCancelar: "Cancelar",
    colorConfirmar: "#c2410c"
  });
  if (!confirmar) return;

  if (esActual) {
    await cerrarSesionRemotaActual("revocada");
    manejarSesionRemotaInvalidada("revocada", sesionActual);
    return;
  }

  const listado = await listarSesionesRemotas();
  if (!listado.ok && !(Array.isArray(listado.data) && listado.data.length)) {
    mostrarToast(
      listado.permisoDenegado
        ? "La tabla de sesiones no tiene permisos en Supabase. Ejecute supabase/sesiones_setup.sql."
        : (listado.error || "No se pudo consultar el control de sesiones."),
      "warning"
    );
    renderizarSesionesActivasUI(true);
    return;
  }
  const sesiones = Array.isArray(listado.data) ? listado.data : [];
  const target = sesiones.find(s => String(s.id) === String(sessionId));
  if (!target) {
    mostrarToast("No se encontró la sesión seleccionada.", "warning");
    return;
  }
  const ahora = new Date().toISOString();
  const cierre = await guardarSesionRemota({ ...target, activa: false, motivo_cierre: "revocada", revocada_at: ahora, revocada_por: sesionActual?.usuario || "admin" });
  if (!cierre.ok) {
    mostrarToast(
      cierre.permisoDenegado
        ? "La tabla de sesiones no tiene permisos en Supabase. Ejecute supabase/sesiones_setup.sql."
        : "No se pudo cerrar la sesión remota.",
      "warning"
    );
    return;
  }
  addAuditLog("Seguridad / Acceso", "Sesión cerrada", `Sesión cerrada para @${target.usuario || "usuario"} (${target.dispositivo || "dispositivo"})`);
  mostrarToast("Sesión marcada para cierre. Se aplicará al sincronizar/verificar.", "info");
  renderizarSesionesActivasUI(true);
};

window.revocarMisOtrasSesiones = async function() {
  const sesion = obtenerSesionActiva();
  if (!sesion?.sessionId) return;
  const confirmar = await mostrarModalConfirmacion({
    tipo: "warning",
    titulo: "Cerrar otras sesiones",
    subtitulo: "Control de sesiones activas",
    mensaje: "¿Desea cerrar sus otras sesiones activas y mantener solo este dispositivo?",
    textoConfirmar: "Sí, cerrar otras sesiones",
    textoCancelar: "Cancelar",
    colorConfirmar: "#c2410c"
  });
  if (!confirmar) return;
  const res = await revocarSesionesRemotas({ usuarioId: sesion.id, usuario: sesion.usuario, exceptoSessionId: sesion.sessionId, motivo: "revocada", revocadaPor: sesion.usuario });
  addAuditLog("Seguridad / Acceso", "Revocación de sesiones", `Se cerraron otras sesiones de @${sesion.usuario}`);
  if (res.ok) {
    mostrarToast(`Sesiones cerradas: ${res.afectadas || 0}.`, "success");
  } else {
    mostrarToast(
      res.permisoDenegado
        ? "La tabla de sesiones no tiene permisos en Supabase. Ejecute supabase/sesiones_setup.sql."
        : (res.error || "No se pudo cerrar sesiones remotas."),
      "warning"
    );
  }
  renderizarSesionesActivasUI(true);
};

async function manejarCerrarSesion() {
  const sesion = obtenerSesionActiva();
  const nombreUsuario = sesion ? sesion.nombre : "Usuario";

  const confirmar = await mostrarModalConfirmacion({
    tipo: "info",
    titulo: "Cerrar Sesión Activa",
    subtitulo: "Seguridad y Control de Acceso AUDIMED",
    mensaje: `¿Desea cerrar la sesión de "${nombreUsuario}" y regresar a la pantalla de acceso?`,
    textoConfirmar: "Sí, Cerrar Sesión",
    textoCancelar: "Permanecer Conectado",
    colorConfirmar: "#980433"
  });

  if (confirmar) {
    try { await cerrarSesionRemotaActual("logout"); } catch (_) {}
    detenerMonitoreoSesionRemota();
    cerrarSesion();
    desactivarModoEliminacionMasiva();
    limpiarUsuarioAutenticadoUI();
    try { cargarInventario({ soloTabla: true }); } catch (_) {}
    cambiarPestana("tab-inicio");

    const overlay = document.getElementById("auth-login-overlay");
    if (overlay) {
      overlay.style.opacity = "0";
      overlay.style.display = "flex";
      setTimeout(() => {
        overlay.style.opacity = "1";
        const errBanner = document.getElementById("auth-error-banner");
        if (errBanner) errBanner.style.display = "none";
        const userInput = document.getElementById("auth-input-user");
        const pwdInput = document.getElementById("auth-input-pwd");
        if (pwdInput) {
          pwdInput.value = "";
          pwdInput.type = "password";
        }
        if (userInput) {
          userInput.value = "";
          userInput.focus();
        }
      }, 50);
    }
    mostrarToast("Sesión cerrada correctamente.");
  }
}

/**
 * Determina si el usuario autenticado tiene nivel de Editor (Editable / Control Total)
 */
export function tieneNivelEditor() {
  const sesion = obtenerSesionActiva();
  return !!(sesion && (sesion.nivelAcceso === "editable" || sesion.rol === "maestro"));
}

function solicitarAutorizacionSeguridadParaEliminar(id) {
  equipoPendienteEliminarPersonal = id;
  const modal = document.getElementById("modal-auth-maestro-req");
  const inputClave = document.getElementById("input-clave-maestro-auth");
  const errTxt = document.getElementById("txt-error-auth-maestro");
  if (errTxt) errTxt.style.display = "none";
  if (inputClave) {
    inputClave.value = "";
    setTimeout(() => inputClave.focus(), 150);
  }
  if (modal) modal.style.display = "flex";
}

function configurarModalAutorizacionMaestro() {
  const modal = document.getElementById("modal-auth-maestro-req");
  const btnCerrar = document.getElementById("btn-cerrar-auth-maestro-req");
  const btnCancelar = document.getElementById("btn-cancelar-auth-maestro-req");
  const btnConfirmar = document.getElementById("btn-confirmar-auth-maestro-req");
  const inputClave = document.getElementById("input-clave-maestro-auth");
  const errTxt = document.getElementById("txt-error-auth-maestro");

  function cerrarModalAuthMaestro() {
    equipoPendienteEliminarPersonal = null;
    if (modal) modal.style.display = "none";
  }

  btnCerrar?.addEventListener("click", cerrarModalAuthMaestro);
  btnCancelar?.addEventListener("click", cerrarModalAuthMaestro);

  async function validarYEjecutarAutorizacion() {
    const clave = inputClave?.value || "";
    if (await validarClaveSeguridad(clave)) {
      if (errTxt) errTxt.style.display = "none";
      const idTarget = equipoPendienteEliminarPersonal;
      cerrarModalAuthMaestro();
      mostrarToast("Clave de seguridad autorizada.");
      const eq = getEquipoById(idTarget);
      if (eq) procederConModalEliminar(eq);
    } else {
      if (errTxt) {
        errTxt.innerText = "Clave de seguridad incorrecta. Intente nuevamente.";
        errTxt.style.display = "block";
      }
      if (inputClave) {
        inputClave.focus();
        inputClave.select();
      }
    }
  }

  btnConfirmar?.addEventListener("click", validarYEjecutarAutorizacion);
  inputClave?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      validarYEjecutarAutorizacion();
    }
  });
}

// ==========================================================================
// MÓDULO DEL PANEL DE CONTROL Y AUDITORÍA MAESTRO
// ==========================================================================

function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function renderizarPanelControlMaestro() {
  renderizarEstadoSesionActual(obtenerSesionActiva());
  const usuarios = obtenerListaUsuarios();

  const total = usuarios.length;
  const editables = usuarios.filter(u => u.nivelAcceso === "editable").length;
  const operativos = usuarios.filter(u => u.nivelAcceso === "operativo").length;
  const lectura = usuarios.filter(u => u.nivelAcceso === "lectura").length;

  const kpiTot = document.getElementById("ctrl-kpi-total-usuarios");
  const kpiEdit = document.getElementById("ctrl-kpi-editables");
  const kpiOp = document.getElementById("ctrl-kpi-operativos");
  const kpiLec = document.getElementById("ctrl-kpi-lectura");

  if (kpiTot) kpiTot.innerText = total;
  if (kpiEdit) kpiEdit.innerText = editables;
  if (kpiOp) kpiOp.innerText = operativos;
  if (kpiLec) kpiLec.innerText = lectura;

  renderizarTablaUsuariosControl(usuarios);
  renderizarSesionesActivasUI(false);

  const filtroSelect = document.getElementById("filtro-modulo-auditoria");
  renderizarTablaAuditoriaControl(filtroSelect ? filtroSelect.value : "");
}

function renderizarTablaUsuariosControl(usuarios = null) {
  const tbody = document.getElementById("tbody-usuarios-control");
  if (!tbody) return;

  const list = usuarios || obtenerListaUsuarios();
  if (!list || list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 24px; color: #94a3b8;">No hay usuarios registrados en el sistema.</td></tr>`;
    return;
  }

  tbody.innerHTML = list.map(u => {
    const esMaestroPrincipal = u.esInmutable && u.rol === "maestro";
    const avatarIcon = u.rol === "maestro"
      ? `<div style="width: 32px; height: 32px; border-radius: 8px; background: #fdf2f8; color: #980433; border: 1.5px solid #fbcfe8; display: flex; align-items: center; justify-content: center;"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3"><path d="M2 4l3 12h14l3-12-6 7-4-7-4 7-6-7z"></path><circle cx="12" cy="19" r="2"></circle></svg></div>`
      : `<div style="width: 32px; height: 32px; border-radius: 8px; background: #f0f9ff; color: #0284c7; border: 1.5px solid #bae6fd; display: flex; align-items: center; justify-content: center;"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg></div>`;

    const rolBadge = u.rol === "maestro"
      ? `<span class="badge-status" style="background: #fdf2f8; color: #980433; border: 1px solid #fbcfe8; font-weight: 700;">Administrador</span>`
      : `<span class="badge-status" style="background: #f0f9ff; color: #0284c7; border: 1px solid #bae6fd; font-weight: 700;">Personal biomédico</span>`;

    const estadoBadge = u.estado === "activo"
      ? `<span class="badge-status" style="background: #f0fdf4; color: #166534; border: 1px solid #bbf7d0; font-weight: 700;">● Activo</span>`
      : `<span class="badge-status" style="background: #f8fafc; color: #64748b; border: 1px solid #cbd5e1; font-weight: 600;">○ Inactivo</span>`;

    const selectDisabled = esMaestroPrincipal ? "disabled" : "";
    const tooltipSelect = esMaestroPrincipal ? "La cuenta principal del administrador conserva la edición completa" : "Modificar los permisos del usuario";

    const optionsHtml = Object.keys(NIVELES_ACCESO).map(k => {
      const info = NIVELES_ACCESO[k];
      const selected = (u.nivelAcceso === k) ? "selected" : "";
      return `<option value="${k}" ${selected}>${info.nombre}</option>`;
    }).join("");

    let accionesHtml = "";
    if (esMaestroPrincipal) {
      accionesHtml = `
        <div style="display: flex; align-items: center; gap: 6px; flex-wrap:wrap;">
          <span style="font-size: 11px; color: #980433; font-weight: 700; background: #fdf2f8; padding: 4px 8px; border-radius: 6px; border: 1px solid #fbcfe8;">Protegido</span>
          <button type="button" class="btn btn-sm" onclick="window.confirmarRevocarSesionesUsuario('${u.id}')"
            style="font-size: 11px; padding: 3px 8px; background: #fff7ed; color: #c2410c; border: 1px solid #fed7aa; font-weight: 600;"
            title="Cerrar sesiones activas de ${escapeHtml(u.nombre)} en otros dispositivos">
            Cerrar sesiones
          </button>
        </div>
      `;
    } else {
      const toggleText = u.estado === "activo" ? "Desactivar" : "Activar";
      const toggleColor = u.estado === "activo" ? "#dc2626" : "#16a34a";
      const toggleBorder = u.estado === "activo" ? "#fecaca" : "#bbf7d0";
      const toggleBg = u.estado === "activo" ? "#fef2f2" : "#f0fdf4";

      accionesHtml = `
        <div style="display: flex; align-items: center; gap: 6px; flex-wrap:wrap;">
          <button type="button" class="btn btn-sm" onclick="window.toggleEstadoUsuario('${u.id}')"
            style="font-size: 11px; padding: 3px 8px; background: ${toggleBg}; color: ${toggleColor}; border: 1px solid ${toggleBorder}; font-weight: 600;"
            title="${toggleText} cuenta de ${escapeHtml(u.nombre)}">
            ${toggleText}
          </button>
          <button type="button" class="btn btn-sm" onclick="window.confirmarRevocarSesionesUsuario('${u.id}')"
            style="font-size: 11px; padding: 3px 8px; background: #fff7ed; color: #c2410c; border: 1px solid #fed7aa; font-weight: 600;"
            title="Cerrar sesiones activas de ${escapeHtml(u.nombre)} en otros dispositivos">
            Cerrar sesiones
          </button>
          <button type="button" class="btn btn-sm" onclick="window.confirmarEliminarUsuario('${u.id}')"
            style="font-size: 11px; padding: 3px 8px; background: #fef2f2; color: #dc2626; border: 1px solid #fecaca; font-weight: 600;"
            title="Eliminar usuario ${escapeHtml(u.nombre)}">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
          </button>
        </div>
      `;
    }

    return `
      <tr style="border-bottom: 1px solid #f1f5f9;">
        <td>
          <div style="display: flex; align-items: center; gap: 10px;">
            ${avatarIcon}
            <div>
              <strong style="color: #0f172a; font-size: 13px; display: block;">${escapeHtml(u.nombre)}</strong>
              <span style="font-size: 11px; color: #64748b; font-family: monospace;">@${escapeHtml(u.usuario)}</span>
            </div>
          </div>
        </td>
        <td>
          <span style="font-size: 12px; color: #334155; font-weight: 600;">${escapeHtml(u.cargo || "Personal Hospitalario")}</span>
        </td>
        <td>${rolBadge}</td>
        <td>
          <select class="user-access-select sel-${u.nivelAcceso || 'operativo'}"
            onchange="window.cambiarNivelAccesoUsuario('${u.id}', this)"
            title="${tooltipSelect}"
            ${selectDisabled}>
            ${optionsHtml}
          </select>
        </td>
        <td>${estadoBadge}</td>
        <td>
          <span style="font-size: 11.5px; color: #64748b; font-family: monospace;">${escapeHtml(u.ultimoAcceso || "Sin registro")}</span>
        </td>
        <td>${accionesHtml}</td>
      </tr>
    `;
  }).join("");
}

function renderizarTablaAuditoriaControl(filtroModulo = "") {
  const tbody = document.getElementById("tbody-auditoria-control");
  if (!tbody) return;

  let logs = getAuditLogs();
  if (filtroModulo && filtroModulo.trim() !== "") {
    const fNorm = filtroModulo.trim().toLowerCase();
    logs = logs.filter(l => (l.modulo || "").toLowerCase().includes(fNorm));
  }

  if (!logs || logs.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; padding: 24px; color: #94a3b8;">No se registraron cambios en el módulo seleccionado.</td></tr>`;
    return;
  }

  function resolverClaseModulo(mod) {
    const m = (mod || "").toLowerCase();
    if (m.includes("inventario")) return "badge-mod-inventario";
    if (m.includes("calculadora") || m.includes("reb")) return "badge-mod-reb";
    if (m.includes("doc") || m.includes("anexo")) return "badge-mod-documentacion";
    if (m.includes("seguridad") || m.includes("acceso")) return "badge-mod-seguridad";
    return "badge-mod-default";
  }

  tbody.innerHTML = logs.map(l => {
    const claseBadge = resolverClaseModulo(l.modulo);
    const esMaestro = (l.usuario || "").includes("Maestro");
    const iconoUserSvg = esMaestro
      ? `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#980433" stroke-width="2.3"><path d="M2 4l3 12h14l3-12-6 7-4-7-4 7-6-7z"></path><circle cx="12" cy="19" r="2"></circle></svg>`
      : `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#0284c7" stroke-width="2.3"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>`;

    return `
      <tr style="border-bottom: 1px solid #f1f5f9;">
        <td>
          <div style="display: flex; align-items: center; gap: 6px; font-family: monospace; font-size: 11.5px; color: #0f172a; font-weight: 700;">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#64748b" stroke-width="2.3"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
            <span>${escapeHtml(l.timestamp)}</span>
          </div>
        </td>
        <td>
          <div style="display: flex; align-items: center; gap: 6px;">
            <span style="display: inline-flex; align-items: center;">${iconoUserSvg}</span>
            <span style="font-size: 12.5px; color: #1e293b; font-weight: 600;">${escapeHtml(l.usuario)}</span>
          </div>
        </td>
        <td>
          <span class="badge-mod-audit ${claseBadge}">${escapeHtml(l.modulo)}</span>
        </td>
        <td>
          <strong style="font-size: 12.5px; color: #0f172a;">${escapeHtml(l.accion)}</strong>
        </td>
        <td>
          <span style="font-size: 12px; color: #475569; line-height: 1.45;">${escapeHtml(l.detalles || "-")}</span>
        </td>
      </tr>
    `;
  }).join("");
}

window.cambiarNivelAccesoUsuario = function(usuarioId, selectElement) {
  const nuevoNivel = typeof selectElement === "string" ? selectElement : selectElement.value;
  const actualizado = actualizarNivelAccesoUsuario(usuarioId, nuevoNivel);
  if (actualizado) {
    const nivelInfo = NIVELES_ACCESO[nuevoNivel] || { nombre: nuevoNivel };
    addAuditLog(
      "Seguridad / Acceso",
      "Actualización de Nivel de Acceso",
      `Usuario @${actualizado.usuario} reconfigurado con nivel '${nivelInfo.nombre}'`
    );
    mostrarToast(`Nivel de acceso actualizado: ${actualizado.nombre} ahora es "${nivelInfo.nombre}".`);
    renderizarPanelControlMaestro();
  }
};

window.toggleEstadoUsuario = async function(usuarioId) {
  const usuarios = obtenerListaUsuarios();
  const u = usuarios.find(x => x.id === usuarioId);
  if (!u) return;
  const nuevoEstado = u.estado === "activo" ? "inactivo" : "activo";
  const actualizado = cambiarEstadoUsuario(usuarioId, nuevoEstado);
  if (actualizado) {
    if (nuevoEstado === "inactivo") {
      try { await revocarSesionesRemotas({ usuarioId: actualizado.id, usuario: actualizado.usuario, motivo: "inactivo", revocadaPor: obtenerSesionActiva()?.usuario || "admin" }); } catch (_) {}
    }
    addAuditLog(
      "Seguridad / Acceso",
      `Usuario ${nuevoEstado === "activo" ? "Activado" : "Desactivado"}`,
      `El usuario @${actualizado.usuario} (${actualizado.nombre}) fue marcado como ${nuevoEstado}`
    );
    mostrarToast(
      nuevoEstado === "inactivo"
        ? `Usuario @${actualizado.usuario} desactivado. Sus sesiones se cerrarán en otros dispositivos.`
        : `Usuario @${actualizado.usuario} activado.`,
      nuevoEstado === "inactivo" ? "warning" : "success"
    );
    sincronizarSesionActivaUI({ mostrarAviso: false });
    renderizarPanelControlMaestro();
    renderizarSesionesActivasUI(true);
  }
};

window.confirmarEliminarUsuario = async function(usuarioId) {
  const usuarios = obtenerListaUsuarios();
  const target = usuarios.find(u => u.id === usuarioId);
  if (!target) return;
  if (target.esInmutable) {
    mostrarToast("No se puede eliminar la cuenta principal del administrador.", "warning");
    return;
  }

  const confirmar = await mostrarModalConfirmacion({
    tipo: "peligro",
    titulo: "Eliminar Usuario Hospitalario",
    subtitulo: "Seguridad y Control de Acceso AUDIMED",
    mensaje: `¿Está seguro de revocar y eliminar permanentemente las credenciales de "${target.nombre}" (@${target.usuario})? Si la cuenta está abierta en otro dispositivo, su sesión se cerrará automáticamente al recibir la sincronización o la verificación periódica.`,
    textoConfirmar: "Sí, Eliminar Usuario",
    textoCancelar: "Cancelar",
    colorConfirmar: "#dc2626"
  });

  if (confirmar) {
    try { await revocarSesionesRemotas({ usuarioId: target.id, usuario: target.usuario, motivo: "eliminado", revocadaPor: obtenerSesionActiva()?.usuario || "admin" }); } catch (_) {}
    const ok = eliminarUsuario(usuarioId);
    if (ok) {
      addAuditLog(
        "Seguridad / Acceso",
        "Eliminación de Usuario",
        `Usuario @${target.usuario} (${target.nombre}) eliminado del sistema`
      );
      mostrarToast(`Usuario @${target.usuario} eliminado. Sus sesiones activas se cerrarán en otros dispositivos.`);
      sincronizarSesionActivaUI({ mostrarAviso: false });
      renderizarPanelControlMaestro();
      renderizarSesionesActivasUI(true);
    }
  }
};

window.confirmarRevocarSesionesUsuario = async function(usuarioId) {
  const usuarios = obtenerListaUsuarios();
  const target = usuarios.find(u => u.id === usuarioId);
  if (!target) return;

  const esSesionActual = obtenerSesionActiva()?.id === target.id || obtenerSesionActiva()?.usuario === target.usuario;
  const confirmar = await mostrarModalConfirmacion({
    tipo: "warning",
    titulo: "Cerrar sesiones del usuario",
    subtitulo: "Control de sesiones activas",
    mensaje: esSesionActual
      ? `¿Desea cerrar las sesiones activas de "${target.nombre}" (@${target.usuario})? Esta sesión también se cerrará en este dispositivo.`
      : `¿Desea cerrar las sesiones activas de "${target.nombre}" (@${target.usuario}) en otros dispositivos? El usuario deberá volver a iniciar sesión.`,
    textoConfirmar: "Sí, cerrar sesiones",
    textoCancelar: "Cancelar",
    colorConfirmar: "#c2410c"
  });

  if (!confirmar) return;
  const actualizado = revocarSesionesUsuario(usuarioId);
  if (!actualizado) return;
  try { await revocarSesionesRemotas({ usuarioId: target.id, usuario: target.usuario, motivo: "revocada", revocadaPor: obtenerSesionActiva()?.usuario || "admin" }); } catch (_) {}

  addAuditLog(
    "Seguridad / Acceso",
    "Revocación de sesiones",
    `Se cerraron las sesiones activas de @${actualizado.usuario} (${actualizado.nombre})`
  );
  sincronizarSesionActivaUI({ mostrarAviso: false });
  renderizarPanelControlMaestro();
  renderizarSesionesActivasUI(true);
  mostrarToast(`Sesiones de @${actualizado.usuario} cerradas. Los otros dispositivos saldrán al sincronizarse o verificarse.`, "info");
};

function inicializarUI() {
  // Navegación bidireccional por pestañas
  function cambiarPestana(tabId) {
    if (!tabId) return;

    // Protección de acceso al Panel de Control Maestro
    if (tabId === "tab-control-maestro") {
      if (!esUsuarioMaestro()) {
        mostrarToast("El panel de cuentas y permisos es exclusivo del administrador.", "warning");
        return;
      }
      renderizarPanelControlMaestro();
    }

    // Pestañas superiores
    document.querySelectorAll(".tab-btn").forEach(b => {
      if (b.getAttribute("data-tab") === tabId) {
        b.classList.add("active");
      } else {
        b.classList.remove("active");
      }
    });

    // Contenidos
    document.querySelectorAll(".tab-content").forEach(c => {
      if (c.id === tabId) {
        c.classList.add("active");
      } else {
        c.classList.remove("active");
      }
    });

    // Botón de Panel de Control en la barra superior
    const btnTopCtrl = document.getElementById("btn-topbar-panel-control");
    if (btnTopCtrl) {
      if (tabId === "tab-control-maestro") {
        btnTopCtrl.classList.add("active");
      } else {
        btnTopCtrl.classList.remove("active");
      }
    }

    // Menú inferior de 3 botones y desplegable superior
    const btnInv = document.getElementById("bottom-btn-inventario");
    const btnCap = document.getElementById("bottom-btn-captura");
    const btnBrand = document.getElementById("bottom-btn-brand");
    const btnCalcInf = document.getElementById("bottom-btn-calc-inf");
    const popoverCalc = document.getElementById("popover-btn-calc");
    const popoverInf = document.getElementById("popover-btn-inf");
    const topBtnCalcInf = document.getElementById("top-btn-calc-inf");
    const topPopoverCalc = document.getElementById("top-popover-btn-calc");
    const topPopoverInf = document.getElementById("top-popover-btn-inf");

    btnInv?.classList.remove("active");
    btnCap?.classList.remove("active");
    btnBrand?.classList.remove("active");
    btnCalcInf?.classList.remove("active");
    topBtnCalcInf?.classList.remove("active");
    topPopoverCalc?.classList.remove("active");
    topPopoverInf?.classList.remove("active");

    if (tabId === "tab-inicio") {
      btnBrand?.classList.add("active");
    } else if (tabId === "tab-inventario") {
      btnInv?.classList.add("active");
    } else if (tabId === "tab-captura-anexos") {
      btnInv?.classList.add("active");
      btnCap?.classList.add("active");
      try { cargarCapturaAnexos(); } catch (e) { console.error("Error al cargar captura de anexos:", e); }
    } else if (tabId === "tab-calculadora" || tabId === "tab-informes") {
      btnCalcInf?.classList.add("active");
      topBtnCalcInf?.classList.add("active");
      if (tabId === "tab-calculadora") {
        popoverCalc?.classList.add("active");
        popoverInf?.classList.remove("active");
        topPopoverCalc?.classList.add("active");
        const sel = document.getElementById("calc-select-equipo");
        if (sel && (!sel.value || sel.value === "")) {
          const eqs = getEquipos();
          if (eqs.length > 0) {
            sel.value = eqs[0].id;
            cargarEquipoEnCamposCalculadora(eqs[0].id);
          }
        }
      } else {
        popoverInf?.classList.add("active");
        popoverCalc?.classList.remove("active");
        topPopoverInf?.classList.add("active");
        try { renderizarHistorialInformes(); } catch (e) { console.error("Error al renderizar historial de anexos:", e); }
      }
    }

    cerrarPopoverCalcInf();
    cerrarTopPopoverCalcInf();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  window.cambiarPestana = cambiarPestana;

  window.abrirInventarioGrupo = (grupo) => {
    const selGrupo = document.getElementById("filtro-grupo");
    if (selGrupo) {
      selGrupo.value = grupo || "";
      selGrupo.dispatchEvent(new Event("change"));
    }
    cambiarPestana("tab-inventario");
  };

  // Desplegable superior: Informes y Analizador de Equipos
  function cerrarTopPopoverCalcInf() {
    const pop = document.getElementById("top-popover-calc-inf");
    const wrap = document.getElementById("top-nav-dropdown-wrap");
    if (pop) pop.classList.remove("show");
    if (wrap) wrap.classList.remove("open");
  }

  function toggleTopPopoverCalcInf() {
    const pop = document.getElementById("top-popover-calc-inf");
    const wrap = document.getElementById("top-nav-dropdown-wrap");
    const isShowing = pop?.classList.contains("show");
    if (isShowing) {
      cerrarTopPopoverCalcInf();
    } else {
      cerrarPopoverCalcInf();
      if (pop) pop.classList.add("show");
      if (wrap) wrap.classList.add("open");
    }
  }

  document.getElementById("top-btn-calc-inf")?.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleTopPopoverCalcInf();
  });

  document.getElementById("top-popover-btn-calc")?.addEventListener("click", (e) => {
    e.stopPropagation();
    cambiarPestana("tab-calculadora");
  });

  document.getElementById("top-popover-btn-inf")?.addEventListener("click", (e) => {
    e.stopPropagation();
    cambiarPestana("tab-informes");
  });

  // 1. Botón Izquierdo: Inventario
  document.getElementById("bottom-btn-inventario")?.addEventListener("click", () => {
    cambiarPestana("tab-inventario");
  });

  // 1b. Botón junto al inventario: Captura de anexos
  document.getElementById("bottom-btn-captura")?.addEventListener("click", () => {
    cambiarPestana("tab-captura-anexos");
  });

  // 2. Botón Centro: Página Inicial (BIOMED-REB)
  document.getElementById("bottom-btn-brand")?.addEventListener("click", () => {
    cambiarPestana("tab-inicio");
  });

  // 3. Botón Derecho: Une Analizador de Equipos e Informes
  function cerrarPopoverCalcInf() {
    const pop = document.getElementById("popover-calc-inf");
    const wrap = document.querySelector(".bottom-nav-dropdown-wrap");
    if (pop) pop.classList.remove("show");
    if (wrap) wrap.classList.remove("open");
  }

  function togglePopoverCalcInf() {
    const pop = document.getElementById("popover-calc-inf");
    const wrap = document.querySelector(".bottom-nav-dropdown-wrap");
    const isShowing = pop?.classList.contains("show");
    if (isShowing) {
      cerrarPopoverCalcInf();
    } else {
      cerrarTopPopoverCalcInf();
      if (pop) pop.classList.add("show");
      if (wrap) wrap.classList.add("open");
    }
  }

  document.getElementById("bottom-btn-calc-inf")?.addEventListener("click", (e) => {
    e.stopPropagation();
    togglePopoverCalcInf();
  });

  document.getElementById("popover-btn-calc")?.addEventListener("click", (e) => {
    e.stopPropagation();
    cambiarPestana("tab-calculadora");
  });

  document.getElementById("popover-btn-inf")?.addEventListener("click", (e) => {
    e.stopPropagation();
    cambiarPestana("tab-informes");
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".bottom-nav-dropdown-wrap")) {
      cerrarPopoverCalcInf();
    }
    if (!e.target.closest("#top-nav-dropdown-wrap")) {
      cerrarTopPopoverCalcInf();
    }
  });

  // Filtros de inventario con respuesta ultrarrápida (búsqueda instantánea por código, nombre, marca o serie)
  let timerFiltroBuscar = null;
  const inputBuscar = document.getElementById("filtro-buscar");
  if (inputBuscar) {
    inputBuscar.addEventListener("input", () => {
      clearTimeout(timerFiltroBuscar);
      timerFiltroBuscar = setTimeout(() => {
        cargarInventario({ soloTabla: true });
      }, 70);
    });
    inputBuscar.addEventListener("keydown", async (e) => {
      if (e.key === "Enter") {
        clearTimeout(timerFiltroBuscar);
        const valor = inputBuscar.value.trim();
        try {
          if (await validarClaveEliminacionMasiva(valor)) {
            inputBuscar.value = "";
            activarModoEliminacionMasiva();
            return;
          }
        } catch (_) {}
        cargarInventario({ soloTabla: true });
      }
    });
  }
  document.getElementById("filtro-grupo")?.addEventListener("change", () => {
    cargarInventario({ soloTabla: true });
  });

  document.getElementById("btn-toggle-filtros-inventario")?.addEventListener("click", () => {
    const panel = document.getElementById("panel-filtros-inventario");
    const btn = document.getElementById("btn-toggle-filtros-inventario");
    if (!panel) return;
    const abrir = !panel.classList.contains("is-open");
    panel.classList.toggle("is-open", abrir);
    btn?.setAttribute("aria-expanded", String(abrir));
  });
  document.getElementById("btn-limpiar-filtros-inventario")?.addEventListener("click", () => {
    const q = document.getElementById("filtro-buscar");
    const g = document.getElementById("filtro-grupo");
    if (q) q.value = "";
    if (g) g.value = "";
    window.seleccionarAreaFiltro?.("");
    try { cargarInventario(); } catch (_) {}
  });

  // Filtro rápido de áreas hospitalarias en la barra lateral
  document.getElementById("filtro-areas-input")?.addEventListener("input", () => {
    const allEquipos = getEquipos();
    renderizarSidebarAreasHospital(allEquipos, _filtroAreaActiva);
  });

  const sidebarAreas = document.getElementById("sidebar-areas-hospital");
  const toggleAreas = document.getElementById("btn-toggle-areas-hospital");
  toggleAreas?.addEventListener("click", () => {
    const abierto = sidebarAreas?.classList.toggle("areas-panel-open") || false;
    toggleAreas.setAttribute("aria-expanded", String(abierto));
  });
  document.getElementById("lista-areas-hospital")?.addEventListener("click", event => {
    if (!window.matchMedia("(max-width: 720px)").matches) return;
    if (!event.target.closest(".btn-area-item")) return;
    sidebarAreas?.classList.remove("areas-panel-open");
    toggleAreas?.setAttribute("aria-expanded", "false");
  });

  // Botón Nuevo Equipo y Modal
  document.getElementById("btn-nuevo-equipo")?.addEventListener("click", () => {
    if (!tieneNivelEditor()) {
      mostrarModalAlerta({
        tipo: "warning",
        titulo: "Acceso Denegado",
        subtitulo: "Nivel de Editor Requerido",
        mensaje: "Solo los usuarios con nivel de Editor (Editable) tienen autorización para registrar nuevos equipos.",
        textoBoton: "Entendido"
      });
      return;
    }
    abrirModalEquipo();
  });
  document.getElementById("btn-cerrar-modal")?.addEventListener("click", cerrarModalEquipo);
  document.getElementById("btn-cancelar-modal")?.addEventListener("click", cerrarModalEquipo);
  document.getElementById("btn-guardar-modal")?.addEventListener("click", guardarEquipoDesdeModal);

  // Servicio clínico y ubicación específica son campos independientes:
  // el servicio agrupa el equipo para filtros e informes; la ubicación indica
  // el sitio físico exacto (piso, sala, almacén). No se sincronizan.

  // Bajas múltiples (solo Maestro, activadas con clave exclusiva en el buscador)
  document.getElementById("btn-bulk-seleccionar-todos")?.addEventListener("click", seleccionarTodosLosVisibles);
  document.getElementById("btn-bulk-deseleccionar")?.addEventListener("click", () => {
    seleccionEliminacion.clear();
    actualizarBarraEliminacionMasiva();
    cargarInventario({ soloTabla: true });
  });
  document.getElementById("btn-bulk-eliminar")?.addEventListener("click", abrirConfirmacionEliminacionMasiva);
  document.getElementById("btn-bulk-salir")?.addEventListener("click", () => desactivarModoEliminacionMasiva());
  document.getElementById("tbody-inventario")?.addEventListener("change", (e) => {
    if (!e.target.classList?.contains("chk-eliminar-eq")) return;
    const id = String(e.target.dataset.id || "");
    if (e.target.checked) seleccionEliminacion.add(id);
    else seleccionEliminacion.delete(id);
    actualizarBarraEliminacionMasiva();
  });
  document.getElementById("chk-seleccionar-todos")?.addEventListener("change", (e) => {
    if (e.target.checked) seleccionarTodosLosVisibles();
    else {
      seleccionEliminacion.clear();
      actualizarBarraEliminacionMasiva();
      cargarInventario({ soloTabla: true });
    }
  });
  document.getElementById("btn-bulk-cerrar-modal")?.addEventListener("click", cerrarConfirmacionEliminacionMasiva);
  document.getElementById("btn-bulk-confirmar-cancelar")?.addEventListener("click", cerrarConfirmacionEliminacionMasiva);
  document.getElementById("btn-bulk-confirmar-eliminar")?.addEventListener("click", ejecutarEliminacionMasiva);
  document.getElementById("modal-confirmar-eliminacion-masiva")?.addEventListener("click", (e) => {
    if (e.target.id === "modal-confirmar-eliminacion-masiva") cerrarConfirmacionEliminacionMasiva();
  });

  // Modal Elegante Confirmar Eliminación
  document.getElementById("btn-cancelar-eliminar")?.addEventListener("click", cerrarModalEliminar);
  document.getElementById("btn-confirmar-eliminar")?.addEventListener("click", ejecutarEliminacion);
  document.getElementById("modal-confirmar-eliminar")?.addEventListener("click", (e) => {
    if (e.target.id === "modal-confirmar-eliminar") cerrarModalEliminar();
  });

  // Modal Detalle / Ficha Completa del Equipo
  document.getElementById("btn-cerrar-modal-detalle")?.addEventListener("click", cerrarModalDetalle);
  document.getElementById("btn-cerrar-modal-detalle-footer")?.addEventListener("click", cerrarModalDetalle);
  document.getElementById("modal-detalle-equipo")?.addEventListener("click", (e) => {
    if (e.target.id === "modal-detalle-equipo") cerrarModalDetalle();
  });

  // Modal Orden de Trabajo (Hospital del Niño)
  document.getElementById("btn-cerrar-modal-ot")?.addEventListener("click", cerrarModalOrdenTrabajo);
  document.getElementById("btn-cerrar-modal-ot-footer")?.addEventListener("click", cerrarModalOrdenTrabajo);
  document.getElementById("modal-reporte-ot")?.addEventListener("click", (e) => {
    if (e.target.id === "modal-reporte-ot") cerrarModalOrdenTrabajo();
  });
  document.getElementById("btn-ot-descargar-pdf")?.addEventListener("click", ejecutarDescargaOrdenTrabajo);
  document.getElementById("btn-ot-descarga-rapida")?.addEventListener("click", async () => {
    const fieldId = document.getElementById("ot-field-equipo-id");
    if (!fieldId?.value) return;
    const equipo = getEquipoById(fieldId.value);
    const ordenes = listaOrdenesServicio(equipo);
    if (!ordenes.length) {
      mostrarToast("Aún no hay una orden guardada. Regístrela primero para generar ambos formatos.", "warning");
      return;
    }
    try {
      const ultima = ordenes[ordenes.length - 1];
      const res = await sincronizarOrdenTrabajo(fieldId.value, {
        ordenId: String(ultima.id || ultima._registroId || ultima.numero_orden || ""),
        origen: "descarga-rapida"
      });
      mostrarToast(`✓ Ambos formatos generados: ${res.pdf?.fileName || "PDF del Hospital del Niño"} y Anexo 6 (Excel oficial).`);
      cerrarModalOrdenTrabajo();
    } catch (err) {
      mostrarToast(err.message || "No se pudieron generar ambos formatos.", "error");
    }
  });

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      cerrarGlosario();
      cerrarModalEliminar();
      cerrarModalEquipo();
      cerrarPopoverCalcInf();
      cerrarModalDetalle();
      cerrarModalOrdenTrabajo();
      cerrarModalCrearUsuario();
    }
  });

  // ------------------------------------------------------------------------
  // Respaldo y restauración de datos
  // ------------------------------------------------------------------------
  function leerJsonLocalStorage(clave, valorPorDefecto) {
    try {
      const raw = localStorage.getItem(clave);
      return raw == null ? valorPorDefecto : JSON.parse(raw);
    } catch (_) {
      return valorPorDefecto;
    }
  }

  function mostrarEstadoRespaldo(mensaje, tipo = "info") {
    const el = document.getElementById("respaldo-estado");
    if (!el) return;
    const estilos = {
      success: { bg: "#f0fdf4", border: "#bbf7d0", color: "#166534" },
      warning: { bg: "#fffbeb", border: "#fde68a", color: "#92400e" },
      error: { bg: "#fef2f2", border: "#fecaca", color: "#991b1b" },
      info: { bg: "#eff6ff", border: "#bfdbfe", color: "#1e3a8a" }
    };
    const estilo = estilos[tipo] || estilos.info;
    el.style.display = "block";
    el.style.background = estilo.bg;
    el.style.border = `1px solid ${estilo.border}`;
    el.style.color = estilo.color;
    el.textContent = mensaje;
  }

  function construirRespaldoAUDIMED() {
    const usuarios = obtenerListaUsuarios().map(usuario => {
      const copia = { ...usuario };
      delete copia.clavesAceptadas;
      return copia;
    });
    return {
      formato: "audimed-respaldo",
      version: 1,
      aplicacion: "AUDIMED",
      generado_at: new Date().toISOString(),
      fotografias_incluidas: false,
      datos: {
        equipos: leerJsonLocalStorage("biomed_reb_equipos", []),
        evaluaciones: leerJsonLocalStorage("biomed_reb_evaluaciones", []),
        anexos: leerJsonLocalStorage("biomed_reb_anexos", {}),
        usuarios,
        logs: getAuditLogs(),
        escenarios_pagem: getEscenariosPagem()
      }
    };
  }

  function descargarRespaldoAUDIMED() {
    try {
      const respaldo = construirRespaldoAUDIMED();
      const texto = JSON.stringify(respaldo, null, 2);
      const blob = new Blob([texto], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const enlace = document.createElement("a");
      const ahora = new Date();
      const sello = `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, "0")}-${String(ahora.getDate()).padStart(2, "0")}_${String(ahora.getHours()).padStart(2, "0")}-${String(ahora.getMinutes()).padStart(2, "0")}`;
      enlace.href = url;
      enlace.download = `AUDIMED_respaldo_${sello}.json`;
      document.body.appendChild(enlace);
      enlace.click();
      enlace.remove();
      setTimeout(() => URL.revokeObjectURL(url), 3000);
      const equipos = Array.isArray(respaldo.datos.equipos) ? respaldo.datos.equipos.length : 0;
      mostrarEstadoRespaldo(`Respaldo descargado correctamente (${equipos} equipos).`, "success");
      addAuditLog("Seguridad / Acceso", "Respaldo de datos descargado", `Equipos: ${equipos}; usuarios: ${respaldo.datos.usuarios.length}`);
      mostrarToast("Respaldo descargado.", "success");
    } catch (err) {
      mostrarEstadoRespaldo(err?.message || "No se pudo generar el respaldo.", "error");
      mostrarToast("No se pudo generar el respaldo.", "error");
    }
  }

  async function restaurarRespaldoDesdeArchivo(archivo) {
    if (!archivo) return;
    try {
      const texto = await archivo.text();
      const respaldo = JSON.parse(texto);
      const datos = respaldo?.datos;
      if (respaldo?.formato !== "audimed-respaldo" || !datos || typeof datos !== "object") {
        throw new Error("El archivo no tiene el formato de respaldo de AUDIMED.");
      }
      const equipos = Array.isArray(datos.equipos) ? datos.equipos : [];
      const evaluaciones = Array.isArray(datos.evaluaciones) ? datos.evaluaciones : [];
      const usuarios = Array.isArray(datos.usuarios) ? datos.usuarios : [];
      const anexos = datos.anexos && typeof datos.anexos === "object" && !Array.isArray(datos.anexos) ? datos.anexos : {};
      const logs = Array.isArray(datos.logs) ? datos.logs : [];
      const escenarios = Array.isArray(datos.escenarios_pagem) ? datos.escenarios_pagem : [];

      if (!usuarios.length) {
        throw new Error("El respaldo no contiene cuentas de usuario. No se puede restaurar sin acceso al sistema.");
      }

      const confirmar = await mostrarModalConfirmacion({
        tipo: "peligro",
        titulo: "Restaurar respaldo de datos",
        subtitulo: "Esta acción reemplaza el inventario compartido",
        mensaje: `Se reemplazarán los datos actuales por: ${equipos.length} equipos, ${evaluaciones.length} evaluaciones, ${Object.keys(anexos).length} anexos y ${usuarios.length} cuentas. Las fotografías locales no se modifican. ¿Desea continuar?`,
        textoConfirmar: "Sí, restaurar respaldo",
        textoCancelar: "Cancelar",
        colorConfirmar: "#dc2626"
      });
      if (!confirmar) return;

      mostrarEstadoRespaldo("Restaurando datos...", "info");

      localStorage.setItem("biomed_reb_equipos", JSON.stringify(equipos));
      localStorage.setItem("biomed_reb_evaluaciones", JSON.stringify(evaluaciones));
      localStorage.setItem("biomed_reb_anexos", JSON.stringify(anexos));
      localStorage.setItem("biomed_reb_logs", JSON.stringify(logs));
      localStorage.setItem("biomed_reb_escenarios_pagem", JSON.stringify(escenarios));
      localStorage.setItem("biomed_reb_datos_timestamp", String(Date.now()));
      localStorage.setItem("biomed_reb_lista_usuarios", JSON.stringify(usuarios));

      invalidarCacheEquipos();
      await migrarClavesUsuarios();
      const usuariosFinales = obtenerListaUsuarios();

      guardarEnBackendServer({
        equipos,
        evaluaciones,
        anexos,
        usuarios: usuariosFinales,
        logs,
        escenarios_pagem: escenarios
      });

      const nube = [];
      for (const [coleccion, valor] of [
        ["equipos", equipos],
        ["evaluaciones", evaluaciones],
        ["anexos", anexos],
        ["usuarios", usuariosFinales]
      ]) {
        try {
          const res = await replaceCollectionInCloud(coleccion, valor);
          nube.push({ coleccion, ...res });
        } catch (err) {
          nube.push({ coleccion, ok: false, error: err?.message });
        }
      }

      _paginaTablaInventario = PASO_TABLA_INVENTARIO;
      _paginaMovilInventario = PASO_MOVIL_INVENTARIO;
      _mostrarTodosInventario = false;
      try { await hidratarFotosEquipos(); } catch (_) {}
      refrescarVistasActuales();
      addAuditLog("Seguridad / Acceso", "Respaldo restaurado", `Equipos: ${equipos.length}; evaluaciones: ${evaluaciones.length}; usuarios: ${usuarios.length}`);
      try { sincronizarSesionActivaUI({ mostrarAviso: true }); } catch (_) {}
      renderizarPanelControlMaestro();

      const fallos = nube.filter(r => !r.ok);
      if (fallos.length) {
        mostrarEstadoRespaldo(`Datos restaurados en este equipo. No se pudieron publicar en la nube: ${fallos.map(f => f.coleccion).join(", ")}.`, "warning");
        mostrarToast("Respaldo restaurado localmente; revise la sincronización con la nube.", "warning");
      } else {
        mostrarEstadoRespaldo(`Respaldo restaurado y publicado en la nube: ${equipos.length} equipos, ${evaluaciones.length} evaluaciones y ${usuarios.length} cuentas.`, "success");
        mostrarToast("Respaldo restaurado correctamente.", "success");
      }
    } catch (err) {
      mostrarEstadoRespaldo(err?.message || "No se pudo restaurar el respaldo.", "error");
      mostrarToast(err?.message || "No se pudo restaurar el respaldo.", "error");
    }
  }

  document.getElementById("btn-descargar-respaldo")?.addEventListener("click", descargarRespaldoAUDIMED);
  document.getElementById("btn-restaurar-respaldo")?.addEventListener("click", () => {
    const input = document.getElementById("input-restaurar-respaldo");
    if (input) {
      input.value = "";
      input.click();
    }
  });
  document.getElementById("input-restaurar-respaldo")?.addEventListener("change", async (e) => {
    const archivo = e.target.files?.[0];
    if (archivo) await restaurarRespaldoDesdeArchivo(archivo);
    e.target.value = "";
  });

  // ------------------------------------------------------------------------
  // Panel de Control Maestro y Auditoría
  // ------------------------------------------------------------------------
  document.getElementById("btn-refrescar-panel-control")?.addEventListener("click", async () => {
    renderizarPanelControlMaestro();
    await renderizarSesionesActivasUI(true);
    mostrarToast("Datos del Panel de Control actualizados.");
  });

  document.getElementById("btn-refrescar-sesiones")?.addEventListener("click", async () => {
    const resultado = await renderizarSesionesActivasUI(true);
    if (resultado?.sinPermisos) {
      mostrarToast("La tabla de sesiones no tiene permisos en Supabase. Ejecute supabase/sesiones_setup.sql.", "warning");
    } else if (resultado?.ok === false) {
      mostrarToast("No se pudo consultar el control de sesiones.", "warning");
    } else {
      mostrarToast("Sesiones actualizadas.");
    }
  });

  document.getElementById("btn-cerrar-otras-sesiones-propias")?.addEventListener("click", async () => {
    await window.revocarMisOtrasSesiones?.();
  });

  document.getElementById("filtro-modulo-auditoria")?.addEventListener("change", (e) => {
    renderizarTablaAuditoriaControl(e.target.value);
  });

  document.getElementById("btn-limpiar-historial-auditoria")?.addEventListener("click", async () => {
    const confirmar = await mostrarModalConfirmacion({
      tipo: "peligro",
      titulo: "Limpiar Historial de Auditoría",
      subtitulo: "Seguridad y Trazabilidad Institucional",
      mensaje: "¿Desea vaciar el historial de cambios y trazabilidad del sistema? Esta acción no se puede deshacer.",
      textoConfirmar: "Sí, Vaciar Registro",
      textoCancelar: "Cancelar",
      colorConfirmar: "#dc2626"
    });
    if (confirmar) {
      clearAuditLogs();
      renderizarTablaAuditoriaControl();
      mostrarToast("Historial de auditoría vaciado.");
    }
  });

  // Modal Registrar Nuevo Usuario
  const modalCrearUsr = document.getElementById("modal-crear-usuario");
  const btnAbrirModalUsr = document.getElementById("btn-abrir-modal-nuevo-usuario");
  const btnCerrarModalUsr = document.getElementById("btn-cerrar-modal-crear-usuario");
  const btnCancelModalUsr = document.getElementById("btn-cancelar-crear-usuario");
  const btnGuardarModalUsr = document.getElementById("btn-guardar-nuevo-usuario");

  function abrirModalCrearUsuario() {
    if (modalCrearUsr) modalCrearUsr.style.display = "flex";
    const inNombre = document.getElementById("nuevo-usr-nombre");
    if (inNombre) {
      inNombre.value = "";
      setTimeout(() => inNombre.focus(), 150);
    }
    const inUsr = document.getElementById("nuevo-usr-usuario");
    if (inUsr) inUsr.value = "";
    const inPwd = document.getElementById("nuevo-usr-clave");
    if (inPwd) inPwd.value = "";
    const inCargo = document.getElementById("nuevo-usr-cargo");
    if (inCargo) inCargo.value = "";
  }

  function cerrarModalCrearUsuario() {
    if (modalCrearUsr) modalCrearUsr.style.display = "none";
  }

  btnAbrirModalUsr?.addEventListener("click", abrirModalCrearUsuario);
  btnCerrarModalUsr?.addEventListener("click", cerrarModalCrearUsuario);
  btnCancelModalUsr?.addEventListener("click", cerrarModalCrearUsuario);

  btnGuardarModalUsr?.addEventListener("click", async () => {
    const nombre = document.getElementById("nuevo-usr-nombre")?.value?.trim() || "";
    const usuario = document.getElementById("nuevo-usr-usuario")?.value?.trim() || "";
    const clave = document.getElementById("nuevo-usr-clave")?.value?.trim() || "";
    const cargo = document.getElementById("nuevo-usr-cargo")?.value?.trim() || "";
    const rol = document.getElementById("nuevo-usr-rol")?.value || "personal";
    const nivel = document.getElementById("nuevo-usr-nivel")?.value || "operativo";

    if (!nombre) {
      mostrarToast("Por favor ingrese el nombre del funcionario.", "warning");
      document.getElementById("nuevo-usr-nombre")?.focus();
      return;
    }
    if (!usuario) {
      mostrarToast("Por favor ingrese un identificador de usuario único.", "warning");
      document.getElementById("nuevo-usr-usuario")?.focus();
      return;
    }
    if (!clave) {
      mostrarToast("Por favor ingrese una contraseña para el nuevo usuario.", "warning");
      document.getElementById("nuevo-usr-clave")?.focus();
      return;
    }

    try {
      const nuevo = await crearUsuarioNuevo({
        nombre,
        usuario,
        clave,
        cargo,
        rol,
        nivelAcceso: nivel
      });

      addAuditLog(
        "Seguridad / Acceso",
        "Registro de Nuevo Usuario",
        `Usuario @${nuevo.usuario} (${nuevo.nombre}) registrado con nivel '${NIVELES_ACCESO[nivel]?.nombre || nivel}'`
      );

      cerrarModalCrearUsuario();
      mostrarToast(`Usuario @${nuevo.usuario} creado con éxito.`);
      renderizarPanelControlMaestro();
    } catch (err) {
      mostrarToast(err.message || "Error al registrar el usuario.", "error");
    }
  });

  // Sugerencia inteligente de nombres biomédicos estandarizados y vida útil oficial
  document.getElementById("modal-eq-nombre")?.addEventListener("input", (e) => {
    actualizarSugerenciaNombre(e.target.value);
    const eqId = document.getElementById("modal-eq-id")?.value;
    if (!eqId && e.target.value.length >= 3) {
      const autoVida = resolverVidaUtilOficial(e.target.value);
      const inputVida = document.getElementById("modal-eq-vida-util");
      if (inputVida && (!inputVida.value || inputVida.value === "10")) {
        inputVida.value = autoVida;
      }
    }
  });

  // Exportar Excel
  document.getElementById("btn-exportar-matriz")?.addEventListener("click", () => {
    exportarMatrizConsolidadaExcel();
    mostrarToast("Matriz consolidada descargada en Excel.");
  });

  document.getElementById("btn-descargar-matriz-excel")?.addEventListener("click", () => {
    exportarMatrizConsolidadaExcel();
    mostrarToast("Matriz consolidada descargada en Excel.");
  });

  document.getElementById("btn-descargar-anexo3")?.addEventListener("click", () => {
    exportarAnexo3Excel();
    mostrarToast("Inventario técnico descargado.");
  });

  // Acciones en Hojas Excel (Descargar activa y filtrar celdas)
  document.getElementById("btn-descargar-hoja-activa")?.addEventListener("click", () => {
    if (!activeAnexoClave || !currentAnexos[activeAnexoClave]) {
      return mostrarToast("Seleccione una hoja de anexo primero.");
    }
    const hoja = currentAnexos[activeAnexoClave];
    const sel = document.getElementById("select-equipo-informe");
    const eq = sel?.value ? getEquipoById(sel.value) : null;
    exportarHojaActivaExcel(hoja.titulo || hoja.sheet_name || activeAnexoClave, hoja.filas, activeAnexoClave, eq);
    mostrarToast(`Hoja "${hoja.titulo || hoja.sheet_name}" descargada en Excel.`);
  });

  document.getElementById("input-buscar-anexo")?.addEventListener("input", (e) => {
    filtrarFilasHojaActiva(e.target.value);
  });

  // Centro de Importación y Vinculación de Documentos y Anexos (UGEM)
  document.getElementById("btn-importar-anexo3")?.addEventListener("click", () => {
    abrirModalVinculador();
  });
  const inputAnexo3 = document.getElementById("input-importar-anexo3");
  inputAnexo3?.addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (file) {
      abrirModalVinculador(file);
      e.target.value = "";
    }
  });

  // Inicializar handlers del Centro de Vinculación
  setupVinculadorModal();

  // Importar Excel externo (Tab Inventario y Tab Anexos)
  const inputInv = document.getElementById("input-importar-excel-inv");
  document.getElementById("btn-trigger-importar-excel")?.addEventListener("click", () => inputInv?.click());
  inputInv?.addEventListener("change", (e) => procesarArchivoExcelSubido(e.target.files[0]));

  const inputAnx = document.getElementById("input-cargar-excel-anexos");
  document.getElementById("btn-trigger-cargar-anexos")?.addEventListener("click", () => inputAnx?.click());
  inputAnx?.addEventListener("change", (e) => procesarArchivoExcelSubido(e.target.files[0]));

  // Acciones de informes individuales y globales
  document.getElementById("btn-descargar-pdf-individual")?.addEventListener("click", () => {
    const sel = document.getElementById("select-equipo-informe");
    if (!sel?.value) return mostrarToast("Seleccione un equipo primero.");
    try {
      const sesion = obtenerSesionActiva();
      const evaluador = sesion ? `${sesion.nombre} (${sesion.etiquetaRol})` : "Ing. Biomédico Evaluador";
      generarInformeIndividualPDF(sel.value, null, evaluador);
      mostrarToast("Informe técnico PDF generado con éxito.");
    } catch (err) {
      mostrarToast(err.message);
    }
  });

  document.getElementById("btn-descargar-ot-individual")?.addEventListener("click", () => {
    const sel = document.getElementById("select-equipo-informe");
    if (!sel?.value) return mostrarToast("Seleccione un equipo primero.");
    // Se abre el formulario de OT para que la orden quede guardada (Anexo 6)
    // e historizada antes de emitir el PDF.
    abrirModalOrdenTrabajo(sel.value);
  });

  document.getElementById("btn-inf-ver-ficha")?.addEventListener("click", () => {
    const sel = document.getElementById("select-equipo-informe");
    if (sel?.value) verDetalleEquipo(sel.value);
  });

  let timerInfBuscar = null;
  document.getElementById("inf-buscar-equipo")?.addEventListener("input", (e) => {
    clearTimeout(timerInfBuscar);
    const val = e.target.value || "";
    timerInfBuscar = setTimeout(() => {
      poblarSelectInformes(getEquipos(), val, true);
    }, 100);
  });

  document.getElementById("select-equipo-informe")?.addEventListener("change", (e) => {
    actualizarVistaPreviaEquipoInforme(e.target.value);
    renderizarHistorialInformes();
  });

  document.getElementById("btn-descargar-pdf-ejecutivo")?.addEventListener("click", () => {
    try {
      const evaluador = obtenerEvaluadorPagem();
      const escenario = calcularEscenarioDesdeUI();
      const res = generarInformeEjecutivoPresupuestoPDF({ escenario, evaluador });
      mostrarToast(`Dictamen PDF generado desde el escenario (${res.totalEquipos} equipos).`);
    } catch (err) {
      mostrarToast(err.message || "Error al generar el dictamen PDF.");
    }
  });

  document.getElementById("btn-descargar-excel-g1")?.addEventListener("click", () => {
    const area = document.getElementById("in-presupuesto-area")?.value || "";
    const cant = exportarMatrizConsolidadaExcel({ grupo: "G1", area });
    mostrarToast(cant > 0
      ? `Listado G1 exportado (${cant} equipo${cant === 1 ? "" : "s"}).`
      : "No hay equipos G1 en el alcance seleccionado.");
  });

  document.getElementById("btn-descargar-depreciacion-excel")?.addEventListener("click", () => {
    try {
      const total = exportarResumenDepreciacionExcel();
      mostrarToast(`Resumen patrimonial de depreciación descargado (${total} equipos).`);
    } catch (err) {
      mostrarToast(err.message || "No se pudo exportar el resumen de depreciación.", "error");
    }
  });

  document.getElementById("btn-descargar-libro-anexos")?.addEventListener("click", () => {
    try {
      const sel = document.getElementById("select-equipo-informe");
      const eq = sel?.value ? getEquipoById(sel.value) : null;
      const hojas = exportarLibroCompletoAnexosExcel(eq);
      mostrarToast(`Libro oficial R.M. N° 0129/2026 descargado (${hojas} hojas en Excel).`);
    } catch (err) {
      mostrarToast(err.message || "Error al exportar el libro completo de anexos.");
    }
  });

  document.getElementById("btn-descargar-pdf-calc")?.addEventListener("click", () => {
    const eqId = document.getElementById("calc-select-equipo")?.value;
    if (!eqId) return mostrarToast("Cargue o guarde un equipo primero para generar el informe.");
    try {
      const sesion = obtenerSesionActiva();
      const evaluador = sesion ? `${sesion.nombre} (${sesion.etiquetaRol})` : "Ing. Biomédico Evaluador";
      const justTxt = (document.getElementById("calc-justificacion-manual")?.value || "").trim();
      const calcConNota = currentCalcResult ? {
        ...currentCalcResult,
        es_modificado_manual: !!calculadoraModoEdicionManual || !!getEquipoById(eqId)?.es_modificado_manual,
        justificacion_manual: justTxt
      } : null;
      generarInformeIndividualPDF(eqId, calcConNota, evaluador);
      mostrarToast("Informe técnico PDF generado.");
    } catch (err) {
      mostrarToast(err.message);
    }
  });

  // Guardar cálculo REB en equipo
  document.getElementById("btn-guardar-evaluacion")?.addEventListener("click", async () => {
    if (!currentCalcResult) return;
    const eqId = document.getElementById("calc-select-equipo")?.value;
    if (!eqId) return mostrarToast("Seleccione un equipo para asociar la evaluación.");

    const sesion = obtenerSesionActiva();
    if (sesion && sesion.nivelAcceso === "lectura") {
      mostrarModalAlerta({
        tipo: "warning",
        titulo: "Acceso de solo consulta",
        subtitulo: "Permisos para evaluar equipos",
        mensaje: "Su perfil solo permite consultar. No puede guardar ni modificar evaluaciones.",
        textoBoton: "Entendido"
      });
      return;
    }

    const esModificado = !!calculadoraModoEdicionManual;
    const justificacionManual = esModificado
      ? (document.getElementById("calc-justificacion-manual")?.value || "").trim()
      : "";
    const evaluadorNombre = sesion ? `${sesion.nombre} (${sesion.etiquetaRol})` : "Ing. Biomédico Evaluador";

    const guardadaEval = await saveEvaluacionReb({
      equipo_id: parseInt(eqId),
      evaluador: evaluadorNombre,
      es_modificado_manual: esModificado,
      origen_calculo: esModificado ? "manual" : "automatico",
      justificacion_manual: justificacionManual,
      ndr: currentCalcResult.sm.ndr,
      trh: currentCalcResult.tr.trh,
      fh: currentCalcResult.tr.fh_original,
      trh_rep: currentCalcResult.ti.trh,
      tr_resultado: currentCalcResult.tr.resultado,
      ti_resultado: currentCalcResult.ti.resultado,
      sm_resultado: currentCalcResult.sm.resultado,
      ct: currentCalcResult.cs.ct,
      ca: currentCalcResult.cs.ca,
      cs_resultado: currentCalcResult.cs.resultado,
      d_valor: currentCalcResult.c.d,
      c_resultado: currentCalcResult.c.resultado,
      er: currentCalcResult.vu.er,
      ev: currentCalcResult.vu.ev,
      vu_manual: document.getElementById("in-vu-manual")?.value ? parseFloat(document.getElementById("in-vu-manual").value) : null,
      vu_resultado: currentCalcResult.vu.resultado,
      funcion_pts: currentCalcResult.fe.funcion,
      riesgo_pts: currentCalcResult.fe.riesgo,
      mantenimiento_pts: currentCalcResult.fe.mantenimiento,
      fe_resultado: currentCalcResult.fe.resultado,
      ea_resultado: currentCalcResult.ea.resultado,
      r_resultado: currentCalcResult.r.resultado,
      reb_resultado: currentCalcResult.reb.resultado,
      grupo_prioridad: currentCalcResult.prioridad.grupo,
      prioridad_nombre: currentCalcResult.prioridad.nombre,
      prioridad_accion: currentCalcResult.prioridad.accion,
      desarrollo_texto: currentCalcResult.desarrollo_completo
    });

    if (!guardadaEval) {
      mostrarToast("No se pudo guardar la evaluación REB. Verifique el espacio disponible.", "error");
      return;
    }
    const eq = getEquipoById(eqId);

    // Re-bloquear campos para proteger el cálculo guardado
    calculadoraModoEdicionManual = false;
    aplicarEstadoBloqueoCampos(false);
    actualizarBarraEstadoCalculadora(eq, false);
    renderizarHistorialEvaluacionesAnalizador(eq);

    cargarInventario();
    actualizarSimulacionPresupuesto();
    mostrarToast(esModificado
      ? "Evaluación REB guardada con etiqueta [Modificado Manualmente]."
      : "Evaluación REB oficial guardada con éxito.");
  });

  // Reactividad del simulador presupuestario
  document.getElementById("in-factor-reemplazo")?.addEventListener("input", actualizarSimulacionPresupuesto);
  document.getElementById("in-factor-inflacion")?.addEventListener("input", actualizarSimulacionPresupuesto);
  document.getElementById("in-tipo-cambio-usd")?.addEventListener("input", actualizarSimulacionPresupuesto);
  document.getElementById("in-presupuesto-area")?.addEventListener("change", actualizarSimulacionPresupuesto);
  document.getElementById("btn-pres-reset-area")?.addEventListener("click", () => {
    const selArea = document.getElementById("in-presupuesto-area");
    if (selArea) selArea.value = "";
    actualizarSimulacionPresupuesto();
  });

  [
    "pagem-fuente-parametros", "pagem-fecha-tipo-cambio", "pagem-fuente-financiamiento",
    "pagem-partida-presupuestaria", "pagem-justificacion", "pagem-alternativa", "pagem-criterio-baja", "pagem-informe-baja"
  ].forEach(id => {
    document.getElementById(id)?.addEventListener("change", actualizarSimulacionPresupuesto);
    document.getElementById(id)?.addEventListener("input", actualizarSimulacionPresupuesto);
  });

  document.getElementById("btn-pagem-congelar")?.addEventListener("click", congelarEscenarioPagem);
}

let _mostrarTodosInventario = false;
let _filtroAreaActiva = "";
const PASO_TABLA_INVENTARIO = 120;
const PASO_MOVIL_INVENTARIO = 24;
let _paginaTablaInventario = PASO_TABLA_INVENTARIO;
let _paginaMovilInventario = PASO_MOVIL_INVENTARIO;

window.seleccionarAreaFiltro = function(areaKey) {
  _filtroAreaActiva = areaKey || "";
  _mostrarTodosInventario = false;
  _paginaTablaInventario = PASO_TABLA_INVENTARIO;
  _paginaMovilInventario = PASO_MOVIL_INVENTARIO;
  cargarInventario({ mantenerVerTodos: false });
};

window.cargarTodosEquiposInventario = function() {
  _mostrarTodosInventario = true;
  cargarInventario({ soloTabla: true, mantenerVerTodos: true });
};

window.mostrarMasInventario = function() {
  _paginaTablaInventario += PASO_TABLA_INVENTARIO;
  cargarInventario({ soloTabla: true, mantenerVerTodos: true });
};

window.mostrarMasInventarioMovil = function() {
  _paginaMovilInventario += PASO_MOVIL_INVENTARIO;
  cargarInventario({ soloTabla: true, mantenerVerTodos: true });
};

/* ==================== BAJAS MÚLTIPLES (SOLO ADMINISTRADOR MAESTRO) ==================== */

function activarModoEliminacionMasiva() {
  if (!puedeEliminacionMasiva()) {
    mostrarModalAlerta({
      tipo: "warning",
      titulo: "Acceso Denegado",
      subtitulo: "Bajas múltiples restringidas",
      mensaje: "Esta opción está disponible únicamente para el administrador con clave de seguridad.",
      textoBoton: "Entendido"
    });
    return;
  }
  modoEliminacionMasiva = true;
  seleccionEliminacion.clear();
  addAuditLog("Auditoría", "Activación de bajas múltiples", {
    medio: "Clave exclusiva introducida en el buscador del catálogo"
  });
  aplicarPermisosEliminacion();
  cargarInventario({ soloTabla: true });
  mostrarToast("Modo de bajas múltiples activado. Seleccione los equipos a dar de baja.");
}

function desactivarModoEliminacionMasiva(recargar = true) {
  if (!modoEliminacionMasiva) return;
  modoEliminacionMasiva = false;
  seleccionEliminacion.clear();
  aplicarPermisosEliminacion();
  if (recargar) cargarInventario({ soloTabla: true });
}

function aplicarPermisosEliminacion() {
  const puedeIndividual = puedeEliminarEquipos();
  const puedeMasiva = puedeEliminacionMasiva() && modoEliminacionMasiva;

  document.querySelectorAll(".btn-eliminar-equipo").forEach((btn) => {
    btn.style.display = puedeIndividual ? "inline-flex" : "none";
  });
  const btnDetalle = document.getElementById("btn-detalle-eliminar");
  if (btnDetalle && !puedeIndividual) btnDetalle.style.display = "none";

  const chkTodos = document.getElementById("chk-seleccionar-todos");
  if (chkTodos) chkTodos.style.display = puedeMasiva ? "inline-block" : "none";
  if (chkTodos && !puedeMasiva) chkTodos.checked = false;

  const barra = document.getElementById("barra-eliminacion-masiva");
  if (barra) barra.style.display = puedeMasiva ? "flex" : "none";

  actualizarBarraEliminacionMasiva();
}

function actualizarBarraEliminacionMasiva() {
  const count = seleccionEliminacion.size;
  const contador = document.getElementById("bulk-contador");
  if (contador) {
    contador.innerText = `${count} equipo${count === 1 ? "" : "s"} seleccionado${count === 1 ? "" : "s"}`;
  }
  const btnEliminar = document.getElementById("btn-bulk-eliminar");
  if (btnEliminar) btnEliminar.disabled = count === 0;

  const chkTodos = document.getElementById("chk-seleccionar-todos");
  if (chkTodos && inventarioFiltradoActual.length) {
    chkTodos.checked = inventarioFiltradoActual.every(e => seleccionEliminacion.has(String(e.id)));
    chkTodos.indeterminate = !chkTodos.checked && inventarioFiltradoActual.some(e => seleccionEliminacion.has(String(e.id)));
  } else if (chkTodos) {
    chkTodos.checked = false;
    chkTodos.indeterminate = false;
  }
}

function seleccionarTodosLosVisibles() {
  if (!puedeEliminacionMasiva() || !modoEliminacionMasiva) return;
  inventarioFiltradoActual.forEach(e => seleccionEliminacion.add(String(e.id)));
  actualizarBarraEliminacionMasiva();
  cargarInventario({ soloTabla: true });
}

function abrirConfirmacionEliminacionMasiva() {
  if (!puedeEliminacionMasiva() || !modoEliminacionMasiva || !seleccionEliminacion.size) return;

  const equipos = getEquipos().filter(e => seleccionEliminacion.has(String(e.id)));
  if (!equipos.length) {
    mostrarToast("No hay equipos válidos en la selección.", "warning");
    return;
  }

  const resumen = document.getElementById("bulk-confirm-resumen");
  if (resumen) {
    resumen.innerHTML = `Va a dar de baja <strong>${equipos.length}</strong> equipo${equipos.length === 1 ? "" : "s"} del inventario.`;
  }
  const lista = document.getElementById("bulk-confirm-lista");
  if (lista) {
    lista.innerHTML = equipos.map(e => {
      const codigo = e.codigo_institucional || e.codigo_patrimonial || e.codigo_biomedico || e.codigo || "S/C";
      return `<li><strong>${escapeHtml(codigo)}</strong> — ${escapeHtml(e.nombre || "Sin nombre")}</li>`;
    }).join("");
  }

  const modal = document.getElementById("modal-confirmar-eliminacion-masiva");
  if (modal) modal.style.display = "flex";
}

function cerrarConfirmacionEliminacionMasiva() {
  const modal = document.getElementById("modal-confirmar-eliminacion-masiva");
  if (modal) modal.style.display = "none";
}

async function ejecutarEliminacionMasiva() {
  if (!puedeEliminacionMasiva() || !modoEliminacionMasiva || !seleccionEliminacion.size) {
    cerrarConfirmacionEliminacionMasiva();
    return;
  }

  const ids = [...seleccionEliminacion];
  const resultado = await deleteEquiposLote(ids);
  addAuditLog("Auditoría", "Confirmación de baja múltiple", {
    cantidadSolicitada: ids.length,
    cantidadEliminada: resultado.eliminados,
    ids
  });

  cerrarConfirmacionEliminacionMasiva();
  desactivarModoEliminacionMasiva(false);
  refrescarVistasActuales();

  if (resultado.eliminados > 0) {
    mostrarToast(`Se dieron de baja ${resultado.eliminados} equipo${resultado.eliminados === 1 ? "" : "s"} y quedó registro en auditoría.`);
  } else {
    mostrarToast("No se pudo dar de baja ningún equipo; verifique la selección.", "warning");
  }
}

function renderizarChipsFiltrosInventario(q = "", grupo = "", area = "") {
  const cont = document.getElementById("chips-filtros-inventario");
  if (!cont) return;
  const chips = [];
  if (q) chips.push(`<button type="button" class="inv-chip" data-clear="q">Búsqueda: ${escapeHtml(q)} <span aria-hidden="true">×</span></button>`);
  if (grupo) chips.push(`<button type="button" class="inv-chip" data-clear="grupo">Grupo: ${escapeHtml(grupo)} <span aria-hidden="true">×</span></button>`);
  if (area) {
    const nombre = document.getElementById("texto-area-activa-banner")?.innerText || area;
    chips.push(`<button type="button" class="inv-chip" data-clear="area">Área: ${escapeHtml(nombre)} <span aria-hidden="true">×</span></button>`);
  }
  cont.innerHTML = chips.join("");
  cont.onclick = (e) => {
    const btn = e.target.closest("[data-clear]");
    if (!btn) return;
    const tipo = btn.getAttribute("data-clear");
    if (tipo === "q") {
      const i = document.getElementById("filtro-buscar"); if (i) i.value = "";
    } else if (tipo === "grupo") {
      const s = document.getElementById("filtro-grupo"); if (s) s.value = "";
    } else if (tipo === "area") {
      window.seleccionarAreaFiltro?.("");
      return;
    }
    cargarInventario();
  };
}

// INVENTARIO
export function cargarInventario(options = {}) {
  try {
    const qRaw = document.getElementById("filtro-buscar")?.value || "";
    const q = qRaw.trim();
    const grupo = document.getElementById("filtro-grupo")?.value || "";
    const area = _filtroAreaActiva;
    const equipos = getEquipos({ q, grupo, area });

    const filtroKey = `${q}|${grupo}|${area}`;
    if (filtroKey !== filtroInventarioActualKey) {
      filtroInventarioActualKey = filtroKey;
      if (modoEliminacionMasiva) seleccionEliminacion.clear();
      _paginaTablaInventario = PASO_TABLA_INVENTARIO;
      _paginaMovilInventario = PASO_MOVIL_INVENTARIO;
    }
    inventarioFiltradoActual = equipos;
    actualizarBarraEliminacionMasiva();

    if (!q && !area && !options.mantenerVerTodos) {
      _mostrarTodosInventario = false;
    }

    const allEquipos = getEquipos();

    // Actualizar sidebar de áreas hospitalarias
    renderizarSidebarAreasHospital(allEquipos, _filtroAreaActiva);

    if (!options.soloTabla) {
      // KPIs y contadores por grupo en una sola pasada eficiente
      let invTotal = 0;
      let g1Count = 0, g2Count = 0, g3Count = 0, g4Count = 0;
      for (let i = 0; i < allEquipos.length; i++) {
        const e = allEquipos[i];
        invTotal += parsearCostoMoneda(e.costo_adquisicion);
        // Si el equipo aún no tiene una evaluación guardada, se estima su grupo
        // con el mismo algoritmo que usa la tabla, para que el panel no quede en cero.
        let grupo = e.grupo_prioridad;
        if (!grupo) {
          try {
            grupo = calcularRebAutomaticoEquipo(e)?.grupo_prioridad || "";
          } catch (_) {
            grupo = "";
          }
        }
        if (grupo === "G1") g1Count++;
        else if (grupo === "G2") g2Count++;
        else if (grupo === "G3") g3Count++;
        else if (grupo === "G4") g4Count++;
      }

      const totalGrupos = g1Count + g2Count + g3Count + g4Count;
      const pct = (n) => totalGrupos > 0 ? `${((n / totalGrupos) * 100).toFixed(1)}%` : "0%";
      const barW = (n) => totalGrupos > 0 ? `${(n / totalGrupos) * 100}%` : "0%";

      const cntG1 = document.getElementById("home-count-g1");
      if (cntG1) cntG1.innerText = `${g1Count} equipo${g1Count === 1 ? "" : "s"}`;
      const cntG2 = document.getElementById("home-count-g2");
      if (cntG2) cntG2.innerText = `${g2Count} equipo${g2Count === 1 ? "" : "s"}`;
      const cntG3 = document.getElementById("home-count-g3");
      if (cntG3) cntG3.innerText = `${g3Count} equipo${g3Count === 1 ? "" : "s"}`;
      const cntG4 = document.getElementById("home-count-g4");
      if (cntG4) cntG4.innerText = `${g4Count} equipo${g4Count === 1 ? "" : "s"}`;

      const pctG1 = document.getElementById("home-pct-g1");
      if (pctG1) pctG1.innerText = pct(g1Count);
      const pctG2 = document.getElementById("home-pct-g2");
      if (pctG2) pctG2.innerText = pct(g2Count);
      const pctG3 = document.getElementById("home-pct-g3");
      if (pctG3) pctG3.innerText = pct(g3Count);
      const pctG4 = document.getElementById("home-pct-g4");
      if (pctG4) pctG4.innerText = pct(g4Count);

      const barG1 = document.getElementById("dist-bar-g1");
      if (barG1) barG1.style.width = barW(g1Count);
      const barG2 = document.getElementById("dist-bar-g2");
      if (barG2) barG2.style.width = barW(g2Count);
      const barG3 = document.getElementById("dist-bar-g3");
      if (barG3) barG3.style.width = barW(g3Count);
      const barG4 = document.getElementById("dist-bar-g4");
      if (barG4) barG4.style.width = barW(g4Count);

      // Actualizar badges de menú superior e inferior
      const bottomBadge = document.getElementById("bottom-badge-inventario");
      if (bottomBadge) bottomBadge.innerText = allEquipos.length;
      const topBadge = document.getElementById("top-badge-inventario");
      if (topBadge) topBadge.innerText = allEquipos.length;

      const bottomInfo = document.getElementById("bottom-nav-info");
      if (bottomInfo) {
        bottomInfo.innerHTML = `
          <span class="status-dot"></span>
          <span class="status-text">${allEquipos.length} equipos • Inversión: Bs. ${invTotal.toLocaleString()}</span>
        `;
      }

      // Actualizar selects de equipos en calculadora e informes
      poblarSelectsEquipos(allEquipos);
    }

    const tbody = document.getElementById("tbody-inventario");
    const cards = document.getElementById("inventario-cards-mobile");
    if (!tbody) return;

    if (!equipos.length) {
      tbody.innerHTML = `<tr><td colspan="9" style="text-align: center; color: #94a3b8; padding: 24px;">No se encontraron equipos registrados que coincidan con la búsqueda.</td></tr>`;
      if (cards) cards.innerHTML = `<div class="inventario-empty-mobile" style="padding:16px;text-align:center;color:#64748b;background:#f8fafc;border:1px dashed #cbd5e1;border-radius:12px;">No se encontraron equipos registrados que coincidan con la búsqueda.</div>`;
      renderizarChipsFiltrosInventario(q, grupo, area);
      return;
    }

    // Renderizado incremental: la tabla y las tarjetas móviles crecen por páginas
    // para no construir miles de nodos ocultos de una sola vez.
    const limiteTabla = _mostrarTodosInventario ? equipos.length : _paginaTablaInventario;
    const equiposTabla = equipos.slice(0, Math.max(limiteTabla, 0));
    const equiposCards = equipos.slice(0, Math.max(_paginaMovilInventario, 0));
    const debePaginarTabla = equiposTabla.length < equipos.length;
    const debePaginarMovil = equiposCards.length < equipos.length;

    const grpDescMap = {
      G1: "Grupo 1 (REB > 1.0): Condición crítica. Reemplazo urgente e inmediato.",
      G2: "Grupo 2 (0.75 ≤ REB ≤ 1.0): Condición regular. Planificar reemplazo en el próximo año.",
      G3: "Grupo 3 (0.50 ≤ REB < 0.75): Condición aceptable. Reevaluar en 2 años.",
      G4: "Grupo 4 (REB < 0.50): Buenas condiciones operativas. Reevaluación en 4 años."
    };

    const rowsHtml = equiposTabla.map((eq, i) => {
      // Uso directo de valores ya calculados para evitar ejecutar algoritmos pesados en miles de filas
      let rebVal = eq.reb_resultado;
      let grp = eq.grupo_prioridad;
      let esEstimado = eq.es_estimado;
      if (rebVal == null || !grp) {
        const autoReb = calcularRebAutomaticoEquipo(eq);
        rebVal = autoReb?.reb_resultado;
        grp = autoReb?.grupo_prioridad || "G2";
        esEstimado = autoReb ? autoReb.es_estimado : true;
      }
      const esModificado = !!eq.es_modificado_manual;

      const badgeHtml = `
        <div style="display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap;">
          <span class="badge-priority badge-${grp}" data-tooltip-title="Prioridad ${grp}" data-tooltip="${grpDescMap[grp] || 'Clasificación metodológica REB'}">${grp}</span>
          ${esModificado ? `<span class="badge-manual" data-tooltip-title="Cálculo Modificado Manualmente" data-tooltip="El puntaje REB fue ajustado manualmente por un evaluador autorizado respecto a los valores por defecto.">Modificado Manual</span>` : (esEstimado ? `<span class="badge-estimado" data-tooltip-title="Valor Estimado Preliminar" data-tooltip="Faltan anexos históricos (Hoja de Vida, Contratos o Repuestos); se usaron valores estimados estándar.">Estimado</span>` : '')}
        </div>
      `;

      const antER = obtenerAntiguedadNumero(eq);
      const erDisplay = `${antER} años`;
      const costoNum = parsearCostoMoneda(eq.costo_adquisicion);
      const depreciacionCA = calcularValorDepreciadoEquipo(eq);
      const ayudaDepreciacion = `Estimación lineal: 12,5% anual durante ${depreciacionCA.anios} año(s), tomando como base ${depreciacionCA.fuente}. Si el cálculo llega a cero, se muestra un mínimo de Bs. 1. No es una tasación de mercado.`;
      const codDisplay = eq.codigo_institucional || eq.codigo_patrimonial || eq.codigo_biomedico || eq.codigo || "S/C";
      const marcaDisplay = eq.fabricante || eq.marca || eq.empresa_proveedora || "";
      const modeloDisplay = eq.modelo || "";
      const serieDisplay = eq.serie || eq.numero_serie || eq.no_serie || "S/S";
      const idEquipo = String(eq.id);
      const puedeEliminarIndividual = puedeEliminarEquipos();
      const chkBulk = modoEliminacionMasiva
        ? `<input type="checkbox" class="chk-eliminar-eq" data-id="${idEquipo}" onclick="event.stopPropagation()" ${seleccionEliminacion.has(idEquipo) ? "checked" : ""} title="Seleccionar para baja múltiple" style="margin-right: 6px;">`
        : "";

      return `
        <tr class="inventario-tr-clickable" onclick="window.verDetalleEquipo('${eq.id}')" title="Clic para ver toda la información de ${eq.nombre || 'este equipo'}">
          <td>${chkBulk}${i + 1}</td>
          <td><button type="button" class="codigo-copiable" onclick="event.stopPropagation(); window.copiarCodigoEquipo(this)" title="Clic para copiar el código institucional al portapapeles">${codDisplay}</button></td>
          <td>
            <div style="display: flex; align-items: center; gap: 8px;">
              ${fotoDelEquipo(eq) ? `
                <img src="${fotoDelEquipo(eq)}" alt="" style="width: 28px; height: 28px; border-radius: 6px; object-fit: cover; border: 1px solid #cbd5e1; flex-shrink: 0; box-shadow: 0 1px 2px rgba(0,0,0,0.08);" />
              ` : `
                <span style="width: 28px; height: 28px; border-radius: 6px; background: #f1f5f9; display: inline-flex; align-items: center; justify-content: center; color: #94a3b8; flex-shrink: 0; border: 1px solid #e2e8f0;">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
                    <circle cx="8.5" cy="8.5" r="1.5"></circle>
                    <polyline points="21 15 16 10 5 21"></polyline>
                  </svg>
                </span>
              `}
              <div style="min-width: 0;">
                <span style="font-weight: 600; display: block; line-height: 1.3;">${eq.nombre || ""}</span>
                <span style="font-size: 11px; color: #64748b; display: inline-flex; align-items: center; gap: 3px; margin-top: 2px;" title="Área / Servicio hospitalario">
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" style="opacity: 0.75; flex-shrink: 0;">
                    <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path>
                    <circle cx="12" cy="10" r="3"></circle>
                  </svg>
                  ${extraerAreaEquipo(eq)}
                </span>
              </div>
            </div>
          </td>
          <td>${marcaDisplay} ${modeloDisplay}</td>
          <td>${serieDisplay}</td>
          <td>
            <span style="display: block;">Bs. ${costoNum.toLocaleString("es-BO")}</span>
            <small title="${ayudaDepreciacion}" style="display: block; margin-top: 3px; color: #64748b; font-size: 10.5px; white-space: nowrap;">
              Valor actual est.: ${depreciacionCA.valor == null ? "N/D" : `Bs. ${depreciacionCA.valor.toLocaleString("es-BO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
            </small>
          </td>
          <td>${erDisplay}</td>
          <td>${badgeHtml}</td>
          <td>
            ${puedeEliminarIndividual ? `
            <button class="btn btn-sm btn-danger btn-eliminar-equipo" onclick="event.stopPropagation(); window.abrirModalEliminar('${eq.id}')" title="Eliminar este equipo del inventario">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M3 6h18"></path>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
              </svg>
              <span>Eliminar</span>
            </button>
            ` : ""}
          </td>
        </tr>
      `;
    }).join("");

    const cardsHtml = equiposCards.map((eq, i) => {
      let rebVal = eq.reb_resultado;
      let grp = eq.grupo_prioridad;
      let esEstimado = eq.es_estimado;
      if (rebVal == null || !grp) {
        const autoReb = calcularRebAutomaticoEquipo(eq);
        rebVal = autoReb?.reb_resultado;
        grp = autoReb?.grupo_prioridad || "G2";
        esEstimado = autoReb ? autoReb.es_estimado : true;
      }
      const esModificado = !!eq.es_modificado_manual;
      const antER = obtenerAntiguedadNumero(eq);
      const costoNum = parsearCostoMoneda(eq.costo_adquisicion);
      const codDisplay = eq.codigo_institucional || eq.codigo_patrimonial || eq.codigo_biomedico || eq.codigo || "S/C";
      const marcaModelo = [eq.fabricante || eq.marca || "", eq.modelo || ""].filter(Boolean).join(" / ") || "Sin marca/modelo";
      const idEquipo = String(eq.id);
      const puedeEliminarIndividual = puedeEliminarEquipos();
      const chkBulk = modoEliminacionMasiva
        ? `<label class="inv-card-check" onclick="event.stopPropagation()"><input type="checkbox" class="chk-eliminar-eq" data-id="${idEquipo}" ${seleccionEliminacion.has(idEquipo) ? "checked" : ""}> Seleccionar</label>`
        : "";
      const foto = fotoDelEquipo(eq);
      return `
        <article class="inv-card inv-card-${grp}" onclick="window.verDetalleEquipo('${eq.id}')">
          <div class="inv-card-top">
            <div class="inv-card-media">${foto ? `<img src="${foto}" alt="" loading="lazy">` : `<div class="inv-card-media-empty">Sin foto</div>`}</div>
            <div class="inv-card-main">
              <div class="inv-card-head">
                <span class="inv-card-code">${escapeHtml(String(codDisplay))}</span>
                <span class="badge-priority badge-${grp}">${grp}</span>
              </div>
              <h4 class="inv-card-name">${escapeHtml(eq.nombre || "Equipo sin nombre")}</h4>
              <p class="inv-card-meta">${escapeHtml(marcaModelo)}</p>
              <p class="inv-card-meta">${escapeHtml(extraerAreaEquipo(eq))}</p>
            </div>
          </div>
          <div class="inv-card-stats">
            <span><strong>Antigüedad</strong> ${antER} años</span>
            <span><strong>Costo</strong> Bs. ${costoNum.toLocaleString("es-BO")}</span>
            <span><strong>Estado</strong> ${escapeHtml(eq.estado_operativo || "Sin dato")}</span>
          </div>
          <div class="inv-card-flags">
            ${esModificado ? `<span class="badge-manual">Modificado manual</span>` : (esEstimado ? `<span class="badge-estimado">Estimado</span>` : ``)}
            ${chkBulk}
          </div>
          <div class="inv-card-actions">
            <button type="button" class="btn btn-sm btn-secondary" onclick="event.stopPropagation(); window.verDetalleEquipo('${eq.id}')">Ver ficha</button>
            ${puedeEliminarIndividual ? `<button type="button" class="btn btn-sm btn-danger" onclick="event.stopPropagation(); window.abrirModalEliminar('${eq.id}')">Eliminar</button>` : ``}
          </div>
        </article>`;
    }).join("");

    const restantesMovil = Math.max(equipos.length - equiposCards.length, 0);
    const paginadorMovil = debePaginarMovil ? `
      <div class="inventario-load-more">
        <span>Mostrando <strong>${equiposCards.length}</strong> de <strong>${equipos.length}</strong> equipos.</span>
        <button type="button" class="btn btn-sm btn-secondary" onclick="window.mostrarMasInventarioMovil()">Ver ${Math.min(PASO_MOVIL_INVENTARIO, restantesMovil)} más</button>
      </div>` : `
      <div class="inventario-load-more inventario-load-more-completo">
        <span>Mostrando los <strong>${equipos.length}</strong> equipos del filtro actual.</span>
      </div>`;

    if (debePaginarTabla) {
      const restantesTabla = Math.max(equipos.length - equiposTabla.length, 0);
      tbody.innerHTML = rowsHtml + `
        <tr id="tr-cargar-mas-inventario">
          <td colspan="9" style="text-align: center; padding: 14px; background: #f8fafc; border-top: 2px solid #e2e8f0;">
            <span style="font-size: 13px; color: #64748b; margin-right: 12px;">Mostrando <strong>${equiposTabla.length}</strong> de <strong>${equipos.length}</strong> equipos registrados.</span>
            <button type="button" class="btn btn-sm btn-secondary" onclick="window.mostrarMasInventario()" style="display: inline-flex; align-items: center; gap: 6px;">
              <span>Ver ${Math.min(PASO_TABLA_INVENTARIO, restantesTabla)} más</span>
            </button>
          </td>
        </tr>
      `;
    } else {
      tbody.innerHTML = rowsHtml;
    }
    if (cards) cards.innerHTML = cardsHtml + paginadorMovil;
    renderizarChipsFiltrosInventario(q, grupo, area);
  } catch (err) {
    console.error("Error al cargar inventario:", err);
    const tbody = document.getElementById("tbody-inventario");
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="9" style="text-align: center; color: #ef4444; padding: 24px;">Error al cargar el inventario: ${err.message}</td></tr>`;
    }
  }
}

export function renderizarSidebarAreasHospital(allEquipos, activeAreaKey) {
  const container = document.getElementById("lista-areas-hospital");
  const totalBadge = document.getElementById("badge-total-areas");
  const bannerFiltro = document.getElementById("banner-filtro-area-activa");
  const bannerTexto = document.getElementById("texto-area-activa-banner");
  const bannerCount = document.getElementById("texto-area-count-banner");

  if (!container) return;

  const areas = obtenerResumenAreas(allEquipos);
  if (totalBadge) {
    totalBadge.innerText = `${areas.length} área${areas.length === 1 ? "" : "s"}`;
  }

  // Si hay un área activa, actualizar el banner visual del catálogo
  if (activeAreaKey) {
    const areaSel = areas.find(a => a.key === activeAreaKey);
    const nombreArea = areaSel ? areaSel.nombre : activeAreaKey;
    const countArea = areaSel ? areaSel.count : 0;
    if (bannerFiltro) bannerFiltro.style.display = "flex";
    if (bannerTexto) bannerTexto.innerText = nombreArea;
    if (bannerCount) bannerCount.innerText = countArea;
  } else {
    if (bannerFiltro) bannerFiltro.style.display = "none";
  }

  if (!areas.length) {
    container.innerHTML = `
      <div style="text-align: center; padding: 24px 10px; color: #94a3b8; font-size: 12px;">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" style="margin-bottom: 6px; opacity: 0.7;">
          <path d="M3 21h18M5 21V7l8-4v18M13 9h4v12"></path>
        </svg>
        <p style="margin: 0;">Sin áreas registradas aún.</p>
      </div>
    `;
    return;
  }

  const queryArea = (document.getElementById("filtro-areas-input")?.value || "").trim().toLowerCase();
  const areasFiltradas = queryArea
    ? areas.filter(a => a.nombre.toLowerCase().includes(queryArea))
    : areas;

  const esTodasActiva = !activeAreaKey;

  let html = `
    <button type="button" 
      class="btn-area-item ${esTodasActiva ? 'is-active' : ''}" 
      onclick="window.seleccionarAreaFiltro('')"
      title="Ver todos los equipos registrados (${allEquipos.length})">
      <div style="display: flex; align-items: center; gap: 8px; overflow: hidden; min-width: 0;">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="flex-shrink: 0;">
          <rect x="3" y="3" width="7" height="7"></rect>
          <rect x="14" y="3" width="7" height="7"></rect>
          <rect x="14" y="14" width="7" height="7"></rect>
          <rect x="3" y="14" width="7" height="7"></rect>
        </svg>
        <span style="font-size: 12px; font-weight: ${esTodasActiva ? '700' : '600'}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
          Todas las Áreas
        </span>
      </div>
      <span class="badge-area-count">${allEquipos.length}</span>
    </button>
  `;

  if (!areasFiltradas.length) {
    html += `
      <div style="text-align: center; padding: 14px 6px; color: #94a3b8; font-size: 11.5px;">
        Sin coincidencias para "${queryArea}".
      </div>
    `;
  } else {
    html += areasFiltradas.map(a => {
      const isActive = activeAreaKey === a.key;
      return `
        <button type="button" 
          class="btn-area-item ${isActive ? 'is-active' : ''}" 
          onclick="window.seleccionarAreaFiltro('${a.key}')"
          title="Filtrar equipos de: ${a.nombre} (${a.count})">
          <div style="display: flex; align-items: center; gap: 8px; overflow: hidden; min-width: 0;">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="flex-shrink: 0; opacity: 0.85;">
              <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path>
              <circle cx="12" cy="10" r="3"></circle>
            </svg>
            <span style="font-size: 12px; font-weight: ${isActive ? '700' : '500'}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
              ${a.nombre}
            </span>
          </div>
          <span class="badge-area-count">${a.count}</span>
        </button>
      `;
    }).join("");
  }

  container.innerHTML = html;
}

function formatearOpcionEquipoSelect(e) {
  const cod = e.codigo_institucional || e.codigo_patrimonial || "S/C";
  const nom = (e.nombre || "Equipo sin nombre").trim();
  const fab = (e.fabricante || "N/D").trim();
  const texto = `${cod} — ${nom} (${fab})`;
  return texto.length > 88 ? `${texto.slice(0, 85)}...` : texto;
}

function poblarSelectAnalizador(equipos, query = "", autoSeleccionarPrimero = false) {
  const selCalc = document.getElementById("calc-select-equipo");
  const countEl = document.getElementById("calc-buscar-count");
  const q = (query || "").trim();

  const filtrados = q
    ? equipos.filter(e => coincideBuscadorEquipos(e, q))
    : equipos;

  calcEquiposFiltrados = filtrados;

  if (countEl) {
    countEl.innerText = q
      ? `${filtrados.length} de ${equipos.length}`
      : `${equipos.length} equipo${equipos.length === 1 ? "" : "s"}`;
  }

  if (selCalc) {
    const prevVal = selCalc.value;
    const opts = filtrados.length > 0
      ? `<option value="">-- Seleccionar equipo --</option>` +
        filtrados.map(e => `<option value="${e.id}">${formatearOpcionEquipoSelect(e)}</option>`).join("")
      : `<option value="">Sin equipos coincidentes</option>`;
    selCalc.innerHTML = opts;

    const sigueEnLista = prevVal && filtrados.some(e => String(e.id) === String(prevVal));
    if (sigueEnLista) {
      selCalc.value = prevVal;
    } else if (autoSeleccionarPrimero && filtrados.length > 0) {
      selCalc.value = String(filtrados[0].id);
      cargarEquipoEnCamposCalculadora(filtrados[0].id);
    } else if (!q && prevVal) {
      selCalc.value = prevVal;
    }
  }
  actualizarBotonesSecuenciaAnalizador();
}

function actualizarBotonesSecuenciaAnalizador() {
  const selCalc = document.getElementById("calc-select-equipo");
  const btnPrev = document.getElementById("btn-calc-prev");
  const btnNext = document.getElementById("btn-calc-next");
  if (!selCalc || !btnPrev || !btnNext) return;

  const idx = calcEquiposFiltrados.findIndex(e => String(e.id) === String(selCalc.value));
  btnPrev.disabled = idx <= 0;
  btnNext.disabled = idx < 0 || idx >= calcEquiposFiltrados.length - 1;
}

function actualizarContextoEquipoAnalizador(eq, esSlide18 = false) {
  const elArea = document.getElementById("ctx-eq-area");
  const elMarca = document.getElementById("ctx-eq-marca");
  const elSerie = document.getElementById("ctx-eq-serie");
  const elEstado = document.getElementById("ctx-eq-estado");
  const elFuente = document.getElementById("ctx-eq-fuente");
  const btnFicha = document.getElementById("btn-calc-ver-ficha");

  if (!eq) {
    if (elArea) elArea.innerText = esSlide18 ? "Caso de referencia (Slide 18)" : "—";
    if (elMarca) elMarca.innerText = esSlide18 ? "Validación oficial UGEM" : "—";
    if (elSerie) elSerie.innerText = "—";
    if (elEstado) { elEstado.className = "badge-status"; elEstado.innerText = "—"; }
    if (elFuente) {
      elFuente.className = "badge-status";
      elFuente.innerText = esSlide18 ? "Referencia normativa" : "—";
      elFuente.title = "";
    }
    if (btnFicha) btnFicha.disabled = true;
    actualizarEvidenciaParametrosAnalizador(null);
    renderizarHistorialEvaluacionesAnalizador(null);
    actualizarDictamenPatrimonialUI(null);
    return;
  }

  const area = extraerAreaEquipo(eq) || eq.servicio_clinico || eq.ubicacion || "Sin área asignada";
  const marcaModelo = [eq.fabricante, eq.modelo].filter(Boolean).join(" / ") || "No especificado";
  const serie = eq.serie || "S/N";
  const estOp = (eq.estado_operativo || "Operativo").trim();
  const estUpper = estOp.toUpperCase();
  const claseEstado = estUpper.includes("C") || estUpper.includes("INOPER") || estUpper.includes("BAJA") || estUpper.includes("MALO")
    ? "badge-status badge-op-c"
    : (estUpper.includes("B") || estUpper.includes("REGULAR") || estUpper.includes("LIMIT")
      ? "badge-status badge-op-b"
      : "badge-status badge-op-a");

  if (elArea) elArea.innerText = area;
  if (elMarca) elMarca.innerText = marcaModelo;
  if (elSerie) elSerie.innerText = serie;
  if (elEstado) {
    elEstado.className = claseEstado;
    elEstado.innerText = estOp;
  }
  if (elFuente) {
    const docEstado = verificarEstadoDocumentacion(eq);
    if (eq.es_modificado_manual) {
      elFuente.className = "badge-status badge-manual";
      elFuente.innerText = "Calibración manual";
      elFuente.title = "Parámetros ajustados manualmente; consulte la justificación registrada antes de guardar o dictaminar.";
    } else if (docEstado.completo) {
      elFuente.className = "badge-status badge-op-a";
      elFuente.innerText = `Anexos documentados (${docEstado.tiposPresentes}/5)`;
      elFuente.title = "Cálculo derivado de anexos vinculados al expediente del equipo.";
    } else {
      elFuente.className = "badge-status badge-estimado";
      elFuente.innerText = `Parámetros estimados (${docEstado.tiposPresentes}/5)`;
      elFuente.title = `Faltan: ${docEstado.faltantes.join(", ") || "evidencia por parámetro"}. Abra Formularios para completar el expediente.`;
    }
  }
  if (btnFicha) btnFicha.disabled = false;
  actualizarEvidenciaParametrosAnalizador(eq);
  renderizarHistorialEvaluacionesAnalizador(eq);
  actualizarDictamenPatrimonialUI(eq);
}

/** Evidencia auditable de cada parámetro usado en el índice REB del equipo. */
function evidenciaParametrosAnalizador(eq) {
  const auto = calcularRebAutomaticoEquipo(eq);
  const fact = auto?.factores || {};
  const doc = auto?.docEstado || verificarEstadoDocumentacion(eq);
  const sug = eq?.parametros_reb_sugeridos || {};
  const historial = Array.isArray(eq?.historial_anexos) ? eq.historial_anexos : [];

  const desdeAnexo = (anexo, detalle, valor) => ({
    tipo: "documentado",
    origen: anexo,
    detalle,
    valor
  });
  const desdeInventario = (detalle, valor) => ({
    tipo: "inventario",
    origen: "Inventario / ficha técnica",
    detalle,
    valor
  });
  const estimado = (detalle, valor) => ({
    tipo: "estimado",
    origen: "Estimación metodológica UGEM",
    detalle,
    valor
  });
  const manual = (detalle, valor) => ({
    tipo: "manual",
    origen: "Calibración manual del evaluador",
    detalle,
    valor
  });

  const edicionManual = calculadoraModoEdicionManual || !!eq?.es_modificado_manual;
  const ndrManual = sug.ndr != null || edicionManual;
  const trManual = edicionManual || (sug.trh != null && sug.fh != null);
  const ctManual = sug.ct != null || edicionManual;
  const dManual = sug.d != null || edicionManual;
  const tieneHoja = !!doc.tieneHoja;
  const tieneContratos = !!doc.tieneContratos;
  const tieneRepuestos = !!doc.tieneRepuestos;
  const estadoOp = (eq?.estado_operativo || "").trim() || "No registrado";
  const valorCampo = (id, def) => {
    const valor = parseFloat(document.getElementById(id)?.value);
    return Number.isFinite(valor) ? valor : def;
  };
  const trhActual = valorCampo("in-trh", sug.trh ?? 0);
  const fhActual = valorCampo("in-fh", sug.fh ?? 1);
  const trhRepActual = valorCampo("in-trh-rep", sug.trh_rep ?? 1);

  const ultimaVersion = (anexo) => {
    const entradas = historial.filter(v => v?.anexo === anexo);
    if (!entradas.length) return null;
    return entradas.reduce((a, b) => (String(b.fecha || "") >= String(a.fecha || "") ? b : a));
  };
  const fechaAnexo = (anexo) => {
    const v = ultimaVersion(anexo);
    return v?.fecha ? ` · actualizado el ${v.fecha}` : "";
  };

  const params = [
    {
      clave: "CA", nombre: "Costo de adquisición",
      ...(parsearCostoMoneda(eq?.costo_adquisicion) > 0
        ? desdeInventario(`Registro patrimonial del inventario${fechaAnexo("anexo_3")}`, `Bs. ${Number(fact.ca ?? 0).toLocaleString("es-BO")}`)
        : estimado("Sin costo documentado: se aplica el valor metodológico de referencia para no detener el cálculo", `Bs. ${Number(fact.ca ?? 0).toLocaleString("es-BO")}`))
    },
    {
      clave: "CT", nombre: "Costos de mantenimiento acumulados",
      ...(ctManual ? manual("Valor calibrado por el evaluador", `Bs. ${Number(fact.ct ?? 0).toLocaleString("es-BO")}`)
        : (tieneContratos || tieneRepuestos)
          ? desdeAnexo("Anexo 4 / Anexo 9", `Contratos y repuestos vinculados${fechaAnexo("anexo_4")}${fechaAnexo("anexo_9")}`, `Bs. ${Number(fact.ct ?? 0).toLocaleString("es-BO")}`)
          : estimado(`5% anual del costo de adquisición por ${Number(fact.er ?? 1)} año(s) de antigüedad`, `Bs. ${Number(fact.ct ?? 0).toLocaleString("es-BO")}`))
    },
    {
      clave: "D", nombre: "Inactividad operativa",
      ...(dManual ? manual("Valor calibrado por el evaluador", String(fact.d ?? 0))
        : desdeInventario(`Estado operativo registrado: ${estadoOp}`, String(fact.d ?? 0)))
    },
    {
      clave: "NDR", nombre: "Disponibilidad de repuestos",
      ...(ndrManual ? manual("Valor calibrado por el evaluador", String(fact.ndr ?? 0))
        : (tieneRepuestos || tieneContratos)
          ? desdeAnexo("Anexo 4 / Anexo 9", `Repuestos y contratos vinculados${fechaAnexo("anexo_4")}${fechaAnexo("anexo_9")}`, String(fact.ndr ?? 0))
          : estimado("Derivado del estado operativo; sin constancia de repuestos en el expediente", String(fact.ndr ?? 0)))
    },
    {
      clave: "TR / Fh / Trh", nombre: "Tiempos de soporte",
      ...(trManual
        ? manual("Valores calibrados por el evaluador", `TRh ${trhActual} · Fh ${fhActual} · Trh ${trhRepActual}`)
        : tieneHoja
          ? desdeAnexo("Anexo 7 — Hoja de vida", `Eventos de soporte registrados${fechaAnexo("anexo_7")}`, `TRh ${trhActual} · Fh ${fhActual} · Trh ${trhRepActual}`)
          : estimado("Sin hoja de vida: se aplican tiempos de referencia por estado operativo", `TRh ${trhActual} · Fh ${fhActual} · Trh ${trhRepActual}`))
    },
    {
      clave: "ER", nombre: "Antigüedad del equipo",
      ...desdeInventario(`Año de fabricación / recepción y antigüedad derivada`, `${Number(fact.er ?? 0)} año(s)`)
    },
    {
      clave: "EV", nombre: "Vida útil esperada",
      ...desdeInventario("Vida útil estimada registrada o tabla técnica por categoría del equipo", `${Number(fact.ev ?? 0)} año(s)`)
    },
    {
      clave: "EA", nombre: "Eventos adversos",
      ...(tieneHoja
        ? desdeAnexo(
            "Anexo 7 — Hoja de vida",
            Number(fact.ea ?? 0) > 0
              ? `Eventos adversos registrados${fechaAnexo("anexo_7")}`
              : `Sin eventos adversos registrados en la hoja de vida${fechaAnexo("anexo_7")}`,
            String(fact.ea ?? 0)
          )
        : estimado("Sin registros de tecnovigilancia vinculados: se asume 0 eventos", String(fact.ea ?? 0)))
    },
    {
      clave: "FE", nombre: "Factor clínico (función / riesgo / mantenimiento)",
      ...desdeInventario("Puntajes por categoría clínica del equipo, conforme a la tabla del Analizador", String(fact.fe ?? 0))
    }
  ];

  return { params, faltantes: doc.faltantes || [], completo: doc.completo, estimado: auto?.es_estimado !== false };
}

function actualizarEvidenciaParametrosAnalizador(eq) {
  const cont = document.getElementById("anlz-evidencia-parametros");
  const resumen = document.getElementById("anlz-evidencia-resumen");
  const nota = document.getElementById("anlz-evidencia-nota");
  if (!cont) return;

  if (!eq) {
    cont.innerHTML = `<div class="anlz-evidencia-empty">Seleccione un equipo para consultar el origen de cada parámetro.</div>`;
    if (resumen) resumen.innerText = "—";
    if (nota) nota.innerText = "La evidencia se deriva del inventario y de los anexos vinculados.";
    return;
  }

  const evidencia = evidenciaParametrosAnalizador(eq);
  const conteos = evidencia.params.reduce((acc, p) => {
    acc[p.tipo] = (acc[p.tipo] || 0) + 1;
    return acc;
  }, {});
  const etiquetas = {
    documentado: "Con anexo",
    inventario: "Del inventario",
    estimado: "Estimado",
    manual: "Manual"
  };
  const clases = {
    documentado: "ev-documentado",
    inventario: "ev-inventario",
    estimado: "ev-estimado",
    manual: "ev-manual"
  };

  const resumenPartes = Object.entries(conteos).map(([tipo, n]) => `${n} ${etiquetas[tipo] || tipo}`);
  if (resumen) resumen.innerText = resumenPartes.join(" · ");
  if (nota) {
    nota.innerText = evidencia.faltantes.length
      ? `Faltan ${evidencia.faltantes.length} respaldo(s): ${evidencia.faltantes.join(", ")}. El índice calculado es estimado hasta completar el expediente.`
      : "Expediente documentado: todos los respaldos mínimos están vinculados al equipo.";
  }

  cont.innerHTML = `<div class="anlz-evidencia-grid">
    ${evidencia.params.map(p => `
      <div class="anlz-evidencia-item">
        <div class="anlz-evidencia-head">
          <strong>${escapeHtml(p.clave)}</strong>
          <span>${escapeHtml(p.nombre)}</span>
          <span class="anlz-ev-tipo ${clases[p.tipo] || "ev-estimado"}">${etiquetas[p.tipo] || p.tipo}</span>
        </div>
        <div class="anlz-evidencia-origen">${escapeHtml(p.origen)}</div>
        <div class="anlz-evidencia-detalle">${escapeHtml(p.detalle)}</div>
        <div class="anlz-evidencia-valor">${escapeHtml(p.valor)}</div>
      </div>
    `).join("")}
  </div>`;
}

/** Historial cronológico de evaluaciones guardadas, con variación entre versiones. */
function renderizarHistorialEvaluacionesAnalizador(eq) {
  const cont = document.getElementById("anlz-historial-evaluaciones");
  const count = document.getElementById("anlz-historial-evaluaciones-count");
  if (!cont) return;

  if (!eq) {
    if (count) count.innerText = "0 evaluaciones";
    cont.innerHTML = `<div class="anlz-evidencia-empty">Seleccione un equipo para consultar sus evaluaciones guardadas.</div>`;
    return;
  }

  const evals = getEvaluaciones(eq.id).slice().sort((a, b) => {
    const porFecha = String(a.fecha_evaluacion || "").localeCompare(String(b.fecha_evaluacion || ""));
    return porFecha || (Number(a.id) || 0) - (Number(b.id) || 0);
  });

  if (count) count.innerText = `${evals.length} ${evals.length === 1 ? "evaluación" : "evaluaciones"}`;
  if (!evals.length) {
    cont.innerHTML = `<div class="anlz-eval-empty">Sin evaluaciones guardadas para este equipo. Al guardar el cálculo se registrará aquí la primera versión con fecha, evaluador y origen.</div>`;
    return;
  }

  cont.innerHTML = evals.map((ev, idx) => {
    const anterior = idx > 0 ? evals[idx - 1] : null;
    const reb = Number(ev.reb_resultado);
    const rebAnterior = anterior ? Number(anterior.reb_resultado) : null;
    let variacion = "Primera evaluación registrada";
    let claseVar = "eval-neutral";
    if (anterior && Number.isFinite(reb) && Number.isFinite(rebAnterior)) {
      const delta = reb - rebAnterior;
      const signo = delta > 0 ? "+" : "";
      const grupoAnt = anterior.grupo_prioridad || "—";
      const grupoAct = ev.grupo_prioridad || "—";
      variacion = `${signo}${delta.toFixed(4)} REB · ${grupoAnt} → ${grupoAct}`;
      claseVar = delta > 0 ? "eval-up" : (delta < 0 ? "eval-down" : "eval-neutral");
    }

    const esManual = !!ev.es_modificado_manual ||
      /manual/i.test(String(ev.origen_calculo || "")) ||
      ev.origen_calculo === "manual";
    const origen = esManual ? "Ajuste manual" : "Cálculo automático";
    const claseOrigen = esManual ? "eval-manual" : "eval-auto";
    const fecha = String(ev.fecha_evaluacion || "Sin fecha");
    const evaluador = ev.evaluador || "Evaluador no registrado";
    const justificacion = ev.justificacion_manual
      ? `Justificación: ${ev.justificacion_manual}`
      : "Sin ajuste manual; no requiere justificación adicional.";
    const clave = escapeHtml(`${ev.id || idx}-${fecha}`);

    return `
      <article class="anlz-eval-history-item ${esManual ? "es-manual" : ""}" data-eval-id="${clave}">
        <div class="anlz-eval-row-main">
          <div class="anlz-eval-fecha">
            <strong>${escapeHtml(fecha)}</strong>
            <span>Versión ${idx + 1}</span>
          </div>
          <div class="anlz-eval-reb">
            <strong>${Number.isFinite(reb) ? reb.toFixed(4) : "—"}</strong>
            <span class="badge-priority badge-${ev.grupo_prioridad || "G4"}">${escapeHtml(ev.grupo_prioridad || "—")}</span>
          </div>
        </div>
        <div class="anlz-eval-meta">
          <span>${escapeHtml(evaluador)}</span>
          <span class="anlz-eval-origen ${claseOrigen}">${origen}</span>
        </div>
        <div class="anlz-eval-justificacion">${escapeHtml(justificacion)}</div>
        <div class="anlz-eval-variacion ${claseVar}">${escapeHtml(variacion)}</div>
      </article>
    `;
  }).join("");
}

/** Carga en el Analizador el último dictamen patrimonial guardado del equipo. */
function actualizarDictamenPatrimonialUI(eq) {
  const criterio = document.getElementById("dict-criterio-baja");
  const alternativa = document.getElementById("dict-alternativa");
  const informe = document.getElementById("dict-informe-tecnico");
  const justificacion = document.getElementById("dict-justificacion");
  const estado = document.getElementById("dict-estado");
  const meta = document.getElementById("dict-meta");
  const btnGuardar = document.getElementById("btn-guardar-dictamen");
  const btnAnexo = document.getElementById("btn-dictamen-anexar-informe");
  if (!criterio || !alternativa || !informe || !justificacion) return;

  const sinEquipo = !eq;
  const actual = eq?.dictamen_patrimonial || null;
  criterio.value = actual?.criterioBajaTabla13 || "No documentado";
  alternativa.value = actual?.alternativa || "Sin evaluar";
  informe.checked = !!actual?.informeTecnico;
  justificacion.value = actual?.justificacion || "";

  if (btnGuardar) btnGuardar.disabled = sinEquipo;
  if (btnAnexo) btnAnexo.disabled = sinEquipo;

  if (estado) {
    if (!actual) {
      estado.className = "anlz-dictamen-estado dict-sin-registro";
      estado.innerText = "Sin dictamen registrado";
    } else if (actual.criterioBajaTabla13 === "No documentado" && actual.alternativa === "Sin evaluar") {
      estado.className = "anlz-dictamen-estado dict-incompleto";
      estado.innerText = `Registro incompleto · ${actual.fecha}`;
    } else {
      estado.className = "anlz-dictamen-estado dict-registrado";
      estado.innerText = `Registrado ${actual.fecha} · pendiente de aprobación`;
    }
  }

  if (meta) {
    if (!actual) {
      meta.innerText = "Guarde el dictamen para dejar constancia fechada con el evaluador de la sesión.";
      return;
    }
    const historial = Array.isArray(eq.historial_dictamenes) ? eq.historial_dictamenes : [];
    const ultimos = historial.slice(-3).reverse().map((h, i) => {
      const fecha = String(h.fecha || "sin fecha");
      const ev = h.evaluador || "evaluador no registrado";
      const crit = h.criterioBajaTabla13 === "No documentado" ? "sin criterio de baja" : "con criterio de baja";
      const alt = h.alternativa === "Sin evaluar" ? "sin alternativa" : "con alternativa";
      return `${i + 1}) ${fecha} — ${ev}: ${crit}, ${alt}${h.informeTecnico ? ", con informe técnico" : ""}`;
    });
    meta.innerHTML = `
      <strong>Último registro:</strong> ${escapeHtml(actual.evaluador || "Evaluador no registrado")} · ${escapeHtml(String(actual.fecha || "sin fecha"))}<br>
      <span>Este registro es técnico y auditable; no constituye aprobación institucional.</span>
      ${ultimos.length ? `<div class="anlz-dictamen-historial">${ultimos.map(u => `<div>${escapeHtml(u)}</div>`).join("")}</div>` : ""}
    `;
  }
}

/** Guarda el dictamen patrimonial como parte del expediente del equipo. */
async function guardarDictamenPatrimonialDesdeUI() {
  const eqId = document.getElementById("calc-select-equipo")?.value;
  const eq = eqId ? getEquipoById(eqId) : null;
  if (!eq) {
    mostrarToast("Seleccione un equipo antes de guardar el dictamen.", "warning");
    return;
  }

  const sesion = obtenerSesionActiva();
  if (sesion && sesion.nivelAcceso === "lectura") {
    mostrarModalAlerta({
      tipo: "warning",
      titulo: "Acceso de solo consulta",
      subtitulo: "Permisos para dictaminar equipos",
      mensaje: "Su perfil solo permite consultar. No puede registrar dictámenes patrimoniales.",
      textoBoton: "Entendido"
    });
    return;
  }

  const criterioBajaTabla13 = (document.getElementById("dict-criterio-baja")?.value || "No documentado").trim();
  const alternativa = (document.getElementById("dict-alternativa")?.value || "Sin evaluar").trim();
  const informeTecnico = !!document.getElementById("dict-informe-tecnico")?.checked;
  const justificacion = (document.getElementById("dict-justificacion")?.value || "").trim();

  if (criterioBajaTabla13 === "No documentado" && alternativa === "Sin evaluar") {
    mostrarToast("Registre al menos un criterio de baja de la Tabla 13 o una alternativa del numeral 3.1.3.", "warning");
    return;
  }
  if (justificacion.length < 10) {
    mostrarToast("La justificación técnica debe describir la evidencia con al menos 10 caracteres.", "warning");
    return;
  }
  if (criterioBajaTabla13 !== "No documentado" && !informeTecnico) {
    mostrarToast("Para documentar un criterio de baja debe existir un informe técnico UGEM de respaldo.", "warning");
    return;
  }

  const btn = document.getElementById("btn-guardar-dictamen");
  const htmlOriginal = btn?.innerHTML;
  if (btn) { btn.disabled = true; btn.innerText = "Guardando dictamen…"; }

  try {
    const evaluador = sesion
      ? `${sesion.nombre} (${sesion.etiquetaRol || sesion.rol})`
      : "Ing. Biomédico Evaluador";
    const registro = await guardarDictamenPatrimonialEquipo({
      equipo_id: eq.id,
      evaluador,
      criterioBajaTabla13,
      alternativa,
      informeTecnico,
      justificacion
    });
    if (!registro) {
      mostrarToast("No se pudo guardar el dictamen. Verifique el almacenamiento local e intente nuevamente.", "error");
      return;
    }

    cargarInventario();
    actualizarDictamenPatrimonialUI(getEquipoById(eq.id));
    actualizarSimulacionPresupuesto();
    mostrarToast("Dictamen patrimonial guardado en el expediente. PAGEM lo agregará como evidencia; no implica aprobación automática.");
  } catch (err) {
    mostrarToast(err.message || "Error al guardar el dictamen patrimonial.", "error");
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = htmlOriginal; }
  }
}

function actualizarVistaPreviaEquipoInforme(equipoId) {
  const elArea = document.getElementById("inf-prev-area");
  const elMarca = document.getElementById("inf-prev-marca");
  const elCa = document.getElementById("inf-prev-ca");
  const elReb = document.getElementById("inf-prev-reb");
  const elGrp = document.getElementById("inf-prev-grupo");
  const elDepreciacion = document.getElementById("inf-depreciacion-panel");
  const btnFicha = document.getElementById("btn-inf-ver-ficha");

  const eq = equipoId ? getEquipoById(equipoId) : null;
    if (!eq) {
      if (elArea) elArea.innerText = "—";
      if (elMarca) elMarca.innerText = "—";
      if (elCa) elCa.innerText = "—";
      if (elReb) elReb.innerText = "—";
      if (elGrp) { elGrp.className = "badge-priority badge-pend"; elGrp.innerText = "—"; }
      if (btnFicha) btnFicha.disabled = true;
      if (elDepreciacion) {
        elDepreciacion.innerHTML = "";
        elDepreciacion.style.display = "none";
      }
      renderizarTablaAnexosNormativos();
      return;
    }

  const area = extraerAreaEquipo(eq) || eq.servicio_clinico || eq.ubicacion || "Sin área";
  const marcaMod = [eq.fabricante, eq.modelo].filter(Boolean).join(" / ") || "No especificado";
  const ca = parsearCostoMoneda(eq.costo_adquisicion);
  const reb = eq.reb_resultado != null ? Number(eq.reb_resultado).toFixed(4) : "—";
  const grp = eq.grupo_prioridad || "Pend";

  if (elArea) elArea.innerText = area;
  if (elMarca) elMarca.innerText = marcaMod;
  if (elCa) elCa.innerText = ca > 0 ? `Bs. ${Math.round(ca).toLocaleString("es-BO")}` : "N/D";
  if (elDepreciacion) {
    const dep = calcularValorDepreciadoEquipo(eq);
    const moneda = valor => valor == null
      ? "N/D"
      : `Bs. ${Number(valor).toLocaleString("es-BO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const periodo = dep.anios == null ? "Sin antigüedad calculable" : `${dep.anios} año(s) completo(s)`;
    const base = dep.fechaBase ? `${dep.fuente}: ${dep.fechaBase}` : dep.fuente;
    elDepreciacion.innerHTML = `
      <div class="inf-depreciacion-head">
        <div>
          <div class="inf-depreciacion-title">Depreciación referencial — D.S. 24051</div>
          <div class="inf-depreciacion-nota">Información patrimonial complementaria; no interviene en las fórmulas REB ni representa valor de mercado.</div>
        </div>
        <span class="anlz-match-count">Coeficiente anual: ${(dep.tasa * 100).toFixed(2)}%</span>
      </div>
      <div class="inf-depreciacion-grid">
        <div class="inf-depreciacion-metrica"><span>CA original</span><strong>${moneda(dep.costo > 0 ? dep.costo : null)}</strong></div>
        <div class="inf-depreciacion-metrica"><span>Depreciación anual</span><strong>${moneda(dep.costo > 0 ? dep.depreciacionAnual : null)}</strong></div>
        <div class="inf-depreciacion-metrica"><span>Depreciación acumulada estimada</span><strong>${moneda(dep.depreciacionAcumulada)}</strong></div>
        <div class="inf-depreciacion-metrica"><span>Valor neto estimado al ${new Date().toLocaleDateString("es-BO")}</span><strong>${moneda(dep.valor)}</strong></div>
      </div>
      <div class="inf-depreciacion-nota">Base de cálculo: ${escapeHtml(base)} · ${periodo}. El valor mínimo mostrado es Bs. 1 cuando existe CA positivo.</div>
    `;
    elDepreciacion.style.display = "block";
  }
  if (elReb) elReb.innerText = reb;
  if (elGrp) {
    elGrp.className = ["G1", "G2", "G3", "G4"].includes(grp)
      ? `badge-priority badge-${grp}`
      : "badge-priority badge-pend";
    elGrp.innerText = grp;
  }
  if (btnFicha) btnFicha.disabled = false;
  renderizarTablaAnexosNormativos();
}

const CATALOGO_ANEXOS_RM0129 = [
  { clave: "anexo_3", codigo: "Anexo 3", titulo: "Inventario técnico de equipos", desc: "Datos base de cada equipo: identificación, ubicación, compra y estado.", alcance: "hospital" },
  { clave: "anexo_4", codigo: "Anexo 4", titulo: "Repuestos y accesorios", desc: "Piezas y consumibles con existencia, costo y disponibilidad.", alcance: "hospital" },
  { clave: "anexo_8", codigo: "Anexo 8", titulo: "Indicadores de gestión", desc: "Disponibilidad, plazos de reposición, documentos e inversión.", alcance: "hospital" },
  { clave: "anexo_9", codigo: "Anexo 9", titulo: "Contratos de mantenimiento", desc: "Contratos preventivos y correctivos, vigencia y montos ejecutados.", alcance: "hospital" },
  { clave: "anexo_5", codigo: "Anexo 5", titulo: "Ficha técnica del equipo", desc: "Datos de fábrica, alimentación, accesorios y fotografía del activo.", alcance: "equipo" },
  { clave: "anexo_6", codigo: "Anexo 6", titulo: "Orden de servicio técnico", desc: "Solicitud, diagnóstico, trabajo realizado y conformidad. Se emite en Excel oficial y PDF del Hospital del Niño; admite la importación de ambos PDF.", alcance: "equipo" },
  { clave: "anexo_7", codigo: "Anexo 7", titulo: "Hoja de vida del equipo", desc: "Historial por fecha de intervenciones, costos y eventos técnicos.", alcance: "equipo" },
  { clave: "anexo_10", codigo: "Anexo 10", titulo: "Mantenimiento preventivo", desc: "Verificación de seguridad eléctrica, calibración y pruebas funcionales.", alcance: "equipo" },
  { clave: "anexo_11", codigo: "Anexo 11", titulo: "Cuidado diario", desc: "Rutina de revisión previa al uso clínico, a cargo del operador.", alcance: "equipo" },
  { clave: "anexo_15", codigo: "Anexo 15", titulo: "Registro de uso del equipo", desc: "Bitácora por turno, horas de operación e incidentes clínicos.", alcance: "equipo" }
];

let _filtroAlcanceAnexos = "todos";

window.filtrarAnexosNormativos = (alcance, btnEl = null) => {
  _filtroAlcanceAnexos = alcance || "todos";
  document.querySelectorAll(".inf-filter-tab").forEach(b => {
    b.classList.toggle("active", b.getAttribute("data-anexo-scope") === _filtroAlcanceAnexos);
  });
  if (btnEl) btnEl.classList.add("active");
  renderizarTablaAnexosNormativos();
};

window.verAnexoEnVisor = (clave) => {
  sincronizarEquipoInformesDesdeCaptura();
  cambiarPestana("tab-anexos");
  if (MAPA_HOJAS_OFICIALES[clave]) {
    mostrarHojaAnexo(clave);
    return;
  }
  if (!currentAnexos || !Object.keys(currentAnexos).length) {
    currentAnexos = getAnexos();
    renderizarBotonesAnexos();
  }
  if (currentAnexos[clave]) {
    mostrarHojaAnexo(clave);
  }
};

window.descargarAnexoNormativo = async (clave, registroId = null) => {
  try {
    sincronizarEquipoInformesDesdeCaptura();
    const sel = document.getElementById("select-equipo-informe");
    const eq = sel?.value ? getEquipoById(sel.value) : null;

    // El Anexo 6 ES la orden de servicio. Desde aquí también se emite el
    // talonario del Hospital del Niño: un registro, dos formatos.
    if (clave === "anexo_6") {
      const ordenes = listaOrdenesServicio(eq);
      if (!ordenes.length) {
        if (eq) abrirModalOrdenTrabajo(eq.id);
        mostrarToast("Registre la orden de servicio: se guardarán automáticamente el Anexo 6 y el formato del Hospital del Niño.", "warning");
        return;
      }
      const id = registroId || ordenes[ordenes.length - 1].id ||
        ordenes[ordenes.length - 1]._registroId || ordenes[ordenes.length - 1].numero_orden;
      const res = await sincronizarOrdenTrabajo(eq.id, {
        ordenId: String(id),
        origen: registroId ? "anexo-6-historial" : "anexo-6"
      });
      mostrarToast(`✓ Ambos formatos generados: ${res.pdf?.fileName || "PDF del Hospital del Niño"} y Anexo 6 (Excel oficial).`);
      return;
    }

    const res = exportarAnexoNormativoExcel(clave, eq, registroId ? { ordenId: registroId } : {});
    mostrarToast(`Descargado: ${res?.nombre || clave} (Excel).`);
  } catch (err) {
    mostrarToast(err.message || "Error al exportar el anexo.", "error");
  }
};

function renderizarTablaAnexosNormativos() {
  const tbody = document.getElementById("tbody-anexos-normativos");
  if (!tbody) return;

  const equipos = getEquipos();
  const sel = document.getElementById("select-equipo-informe");
  const eq = sel?.value ? getEquipoById(sel.value) : null;
  const docsEq = eq?.documentos_vinculados || {};

  const subEl = document.getElementById("inf-anexos-subtitulo");
  if (subEl) {
    subEl.innerText = eq
      ? `Formularios completados con los datos del equipo ${eq.codigo_institucional || eq.codigo_patrimonial || "S/C"} — ${eq.nombre}`
      : "Diez formularios oficiales prellenados con los datos del inventario. Use «Ver formulario» para revisarlos antes de descargar.";
  }

  let totalRepuestos = 0;
  let totalContratos = 0;
  equipos.forEach(e => {
    totalRepuestos += (e.documentos_vinculados?.repuestos || []).length;
    totalContratos += (e.documentos_vinculados?.contratos || []).length;
  });

  const lista = _filtroAlcanceAnexos === "todos"
    ? CATALOGO_ANEXOS_RM0129
    : CATALOGO_ANEXOS_RM0129.filter(a => a.alcance === _filtroAlcanceAnexos);

  tbody.innerHTML = lista.map(anx => {
    let estadoTxt = "Plantilla oficial";
    let estadoCls = "badge-status";

    if (anx.clave === "anexo_3") {
      estadoTxt = `En vivo (${equipos.length} eq.)`;
      estadoCls = "badge-status badge-op-a";
    } else if (anx.clave === "anexo_8") {
      estadoTxt = "Calculado en vivo";
      estadoCls = "badge-status badge-op-a";
    } else if (anx.clave === "anexo_4") {
      if (totalRepuestos > 0) { estadoTxt = `Con datos (${totalRepuestos} reg.)`; estadoCls = "badge-status badge-op-a"; }
    } else if (anx.clave === "anexo_9") {
      if (totalContratos > 0) { estadoTxt = `Con datos (${totalContratos} cont.)`; estadoCls = "badge-status badge-op-a"; }
    } else if (eq) {
      const tieneVinculo =
        (anx.clave === "anexo_5" && !!docsEq.ficha_tecnica) ||
        (anx.clave === "anexo_6" && (docsEq.ordenes_servicio || []).length > 0) ||
        (anx.clave === "anexo_7" && !!docsEq.hoja_vida) ||
        (anx.clave === "anexo_10" && (docsEq.protocolos || []).length > 0) ||
        (anx.clave === "anexo_15" && (docsEq.registros_uso || []).length > 0);

      if (tieneVinculo) {
        estadoTxt = "Vinculado al equipo";
        estadoCls = "badge-status badge-op-a";
      } else {
        estadoTxt = "Prellenado del equipo";
        estadoCls = "badge-status";
      }
    }

    const alcanceTxt = anx.alcance === "hospital" ? "Hospitalario" : "Por equipo";
    const btnOtPdf = anx.clave === "anexo_6"
      ? `<button type="button" class="btn btn-sm" onclick="document.getElementById('btn-descargar-ot-individual')?.click()" title="Descargar la orden de trabajo del Hospital del Niño en PDF">Orden PDF</button>`
      : "";

    return `
      <tr>
        <td>
          <div class="inf-anexo-doc">
            <strong>${anx.titulo}</strong>
            <span class="inf-anexo-code">${anx.codigo}</span>
          </div>
        </td>
        <td><span style="font-size: 12px; color: var(--text-secondary);">${anx.desc}</span></td>
        <td><span style="font-size: 12px; color: var(--text-secondary);">${alcanceTxt}</span></td>
        <td><span class="${estadoCls}">${estadoTxt}</span></td>
        <td style="text-align: right;">
          <div class="inf-anexo-actions">
            <button type="button" class="btn btn-sm" onclick="window.verAnexoEnVisor('${anx.clave}')" title="Ver el formulario oficial prellenado">Ver formulario</button>
            <button type="button" class="btn btn-sm" onclick="window.descargarAnexoNormativo('${anx.clave}')" title="Descargar ${anx.titulo} (${anx.codigo}) en Excel">Descargar Excel</button>
            ${btnOtPdf}
          </div>
        </td>
      </tr>
    `;
  }).join("");
}

function poblarSelectInformes(equipos, query = "", autoSeleccionarPrimero = false) {
  const selInf = document.getElementById("select-equipo-informe");
  const countEl = document.getElementById("inf-buscar-count");
  const q = (query || "").trim();

  const filtrados = q
    ? equipos.filter(e => coincideBuscadorEquipos(e, q))
    : equipos;

  if (countEl) {
    countEl.innerText = q
      ? `${filtrados.length} de ${equipos.length}`
      : `${equipos.length} equipo${equipos.length === 1 ? "" : "s"}`;
  }

  if (selInf) {
    const prevVal = selInf.value;
    const opts = filtrados.length > 0
      ? `<option value="">-- Seleccionar equipo --</option>` +
        filtrados.map(e => `<option value="${e.id}">${formatearOpcionEquipoSelect(e)}</option>`).join("")
      : `<option value="">Sin equipos coincidentes</option>`;
    selInf.innerHTML = opts;

    const sigueEnLista = prevVal && filtrados.some(e => String(e.id) === String(prevVal));
    if (sigueEnLista) {
      selInf.value = prevVal;
    } else if ((autoSeleccionarPrimero || !prevVal) && filtrados.length > 0) {
      selInf.value = String(filtrados[0].id);
    }
    actualizarVistaPreviaEquipoInforme(selInf.value);
  }
}

function poblarSelectsEquipos(equipos) {
  const queryCalc = document.getElementById("calc-buscar-equipo")?.value || "";
  poblarSelectAnalizador(equipos, queryCalc, false);

  const queryInf = document.getElementById("inf-buscar-equipo")?.value || "";
  poblarSelectInformes(equipos, queryInf, false);
}

// MODAL EQUIPO
function abrirModalEquipo(eq = null) {
  if (!tieneNivelEditor()) {
    mostrarModalAlerta({
      tipo: "warning",
      titulo: "Acceso Denegado",
      subtitulo: "Nivel de Editor Requerido",
      mensaje: "Su perfil actual no tiene nivel de Editor (Editable). Solo usuarios con nivel de Editor pueden registrar o modificar equipos.",
      textoBoton: "Entendido"
    });
    return;
  }

  document.getElementById("modal-equipo-titulo").innerText = eq ? "Editar Equipo Biomédico" : "Registrar Nuevo Equipo";
  document.getElementById("modal-eq-id").value = eq?.id || "";
  document.getElementById("modal-eq-codigo").value = eq?.codigo_institucional || eq?.codigo_patrimonial || "";
  document.getElementById("modal-eq-cod-bio").value = eq?.codigo_biomedico || "";
  document.getElementById("modal-eq-nombre").value = eq?.nombre || "";
  document.getElementById("modal-eq-marca").value = eq?.fabricante || "";
  document.getElementById("modal-eq-pais-fabricacion").value = eq?.pais_fabricacion || eq?.paisFabricacion || "";
  document.getElementById("modal-eq-modelo").value = eq?.modelo || "";
  document.getElementById("modal-eq-serie").value = eq?.serie || "";
  const servicioInicial = eq?.servicio_clinico || (eq ? extraerAreaEquipo(eq) : "") || "General";
  const ubicacionInicial = eq?.ubicacion || servicioInicial || "General";
  document.getElementById("modal-eq-servicio").value = servicioInicial;
  document.getElementById("modal-eq-ubicacion").value = ubicacionInicial;
  document.getElementById("modal-eq-costo").value = eq?.costo_adquisicion || 0;
  document.getElementById("modal-eq-vida-util").value = eq?.vida_util_estimada || (eq?.nombre ? resolverVidaUtilOficial(eq.nombre) : 10);
  document.getElementById("modal-eq-ano").value = eq?.ano_fabricacion ?? new Date().getFullYear();
  document.getElementById("modal-eq-fecha-adquisicion").value = normalizarFechaISO(eq?.fecha_adquisicion || "", { modoFecha: true }) || "";
  const syncFechaAdq = () => {
    const fecha = document.getElementById("modal-eq-fecha-adquisicion").value;
    if (fecha.slice(0, 4)) document.getElementById("modal-eq-ano").value = Number(fecha.slice(0, 4));
  };
  document.getElementById("modal-eq-fecha-adquisicion").onchange = syncFechaAdq;
  const voltajeOriginal = String(eq?.voltaje_entrada ?? eq?.voltaje ?? eq?.voltaje_entrada_v ?? "");
  const voltajeSeparado = eq?.voltaje_valor != null && String(eq.voltaje_valor) !== ""
    ? { valor: String(eq.voltaje_valor), unidad: eq.voltaje_unidad || eq.unidad_voltaje || "V" }
    : voltajeOriginal
      ? (() => {
          const m = voltajeOriginal.match(/^\s*([+-]?\d+(?:[.,]\d+)?)\s*(VAC|VDC|V)\s*$/i);
          return m ? { valor: m[1].replace(",", "."), unidad: m[2].toUpperCase() } : null;
        })()
      : null;
  document.getElementById("modal-eq-voltaje-valor").value = voltajeSeparado?.valor || "";
  document.getElementById("modal-eq-voltaje-unidad").value = voltajeSeparado?.unidad || "V";
  const conAccesorios = eq?.con_accesorios ?? eq?.tiene_accesorios ?? eq?.accesorios_incluidos_confirmados;
  document.getElementById("modal-eq-con-accesorios").value =
    conAccesorios === true || conAccesorios === "sí" || conAccesorios === "si" || conAccesorios === "Sí" || conAccesorios === "Si" || conAccesorios === "si" || conAccesorios === "SI"
      ? "si"
      : conAccesorios === false || conAccesorios === "no" || conAccesorios === "No" || conAccesorios === "NO"
        ? "no"
        : conAccesorios === "sin_verificar" || conAccesorios === "sin verificar" ? "sin_verificar" : "sin_verificar";
  document.getElementById("modal-eq-accesorios-incluidos").value =
    typeof eq?.accesorios_incluidos === "string" ? eq.accesorios_incluidos :
    Array.isArray(eq?.accesorios_incluidos) ? eq.accesorios_incluidos.join(", ") :
    typeof eq?.accesorios === "string" ? eq.accesorios :
    Array.isArray(eq?.accesorios) ? eq.accesorios.join(", ") : "";

  const syncAccesorios = () => {
    const v = document.getElementById("modal-eq-con-accesorios")?.value;
    const wrap = document.getElementById("wrap-accesorios-incluidos");
    if (wrap) wrap.style.display = v === "si" ? "" : "none";
  };
  document.getElementById("modal-eq-con-accesorios").onchange = syncAccesorios;
  syncAccesorios();
  document.getElementById("modal-eq-estado-op").value = eq?.estado_operativo || "A: Operativo";

  actualizarDatalistNombres();
  actualizarSugerenciaNombre(eq?.nombre || "");

  const modal = document.getElementById("modal-equipo");
  if (modal) modal.style.display = "flex";
}

function actualizarDatalistNombres() {
  const datalist = document.getElementById("lista-nombres-sugeridos");
  if (!datalist) return;
  const canonicalNames = Array.from(new Set(Object.values(ALIASES_EQUIPOS))).sort();
  datalist.innerHTML = canonicalNames.map(nom => `<option value="${nom}">`).join("");
}

function actualizarSugerenciaNombre(val) {
  const sugEl = document.getElementById("modal-eq-sugerencia");
  if (!sugEl) return;
  const query = (val || "").trim();
  if (query.length < 3) {
    sugEl.style.display = "none";
    return;
  }
  const canonico = obtenerNombreCanonico(query);
  if (canonico && normalizarTexto(canonico) !== normalizarTexto(query)) {
    sugEl.style.display = "block";
    sugEl.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align: -2px; margin-right: 4px;"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>¿Quisiste decir: <strong>${canonico}</strong>? Haz clic aquí para usar el nombre estándar oficial.`;
    sugEl.onclick = () => {
      const input = document.getElementById("modal-eq-nombre");
      if (input) {
        input.value = canonico;
        const inputVida = document.getElementById("modal-eq-vida-util");
        if (inputVida) inputVida.value = resolverVidaUtilOficial(canonico);
      }
      sugEl.style.display = "none";
    };
  } else {
    sugEl.style.display = "none";
  }
}

function cerrarModalEquipo() {
  const modal = document.getElementById("modal-equipo");
  if (modal) modal.style.display = "none";
  const sugEl = document.getElementById("modal-eq-sugerencia");
  if (sugEl) sugEl.style.display = "none";
}

async function guardarEquipoDesdeModal() {
  if (!tieneNivelEditor()) {
    mostrarModalAlerta({
      tipo: "warning",
      titulo: "Acceso Denegado",
      subtitulo: "Nivel de Editor Requerido",
      mensaje: "Su perfil actual no tiene nivel de Editor (Editable). No tiene autorización para crear ni modificar equipos biomédicos en el catálogo.",
      textoBoton: "Entendido"
    });
    return;
  }

  const nom = document.getElementById("modal-eq-nombre").value.trim();
  const cod = document.getElementById("modal-eq-codigo").value.trim();
  if (!nom || !cod) {
    mostrarModalAlerta({
      tipo: "warning",
      titulo: "Campos Obligatorios Incompletos",
      subtitulo: "Registro de Equipo Biomédico",
      mensaje: "El Nombre del Equipo y el Código Institucional son obligatorios para guardar el registro.",
      textoBoton: "Entendido"
    });
    return;
  }

  const idVal = document.getElementById("modal-eq-id").value;
  const anioFabricacionActual = parseInt(document.getElementById("modal-eq-ano").value) || 2015;
  const anioFabricacion = document.getElementById("modal-eq-fecha-adquisicion").value
    ? parseInt(document.getElementById("modal-eq-fecha-adquisicion").value.slice(0, 4))
    : anioFabricacionActual;
  const servicioClinico = document.getElementById("modal-eq-servicio").value.trim();
  const ubicacionEspecifica = document.getElementById("modal-eq-ubicacion").value.trim();
  const eqData = {
    id: idVal ? parseInt(idVal) : undefined,
    codigo_patrimonial: cod,
    codigo_institucional: cod,
    codigo_biomedico: document.getElementById("modal-eq-cod-bio").value.trim(),
    nombre: nom,
    fabricante: document.getElementById("modal-eq-marca").value.trim(),
    pais_fabricacion: document.getElementById("modal-eq-pais-fabricacion").value.trim(),
    modelo: document.getElementById("modal-eq-modelo").value.trim(),
    serie: document.getElementById("modal-eq-serie").value.trim(),
    servicio_clinico: servicioClinico,
    ubicacion: ubicacionEspecifica,
    // El área que alimenta filtros y consolidados es el servicio clínico,
    // nunca la ubicación física (que puede incluir piso, sala o almacén).
    area: servicioClinico || ubicacionEspecifica || "General",
    costo_adquisicion: parseFloat(document.getElementById("modal-eq-costo").value || 0),
    vida_util_estimada: parseFloat(document.getElementById("modal-eq-vida-util").value || 10),
    ano_fabricacion: anioFabricacion,
    fecha_adquisicion: document.getElementById("modal-eq-fecha-adquisicion").value || null,
    voltaje_valor: document.getElementById("modal-eq-voltaje-valor").value === "" ? null : Number(document.getElementById("modal-eq-voltaje-valor").value),
    voltaje_unidad: document.getElementById("modal-eq-voltaje-unidad").value,
    con_accesorios: document.getElementById("modal-eq-con-accesorios").value,
    accesorios_incluidos: document.getElementById("modal-eq-accesorios-incluidos").value.trim(),
    estado_operativo: document.getElementById("modal-eq-estado-op").value
  };

  const idGuardado = await saveEquipo(eqData);
  if (!idGuardado) {
    mostrarModalAlerta({
      tipo: "error",
      titulo: "No se pudo guardar",
      subtitulo: "Error de almacenamiento",
      mensaje: "El equipo no pudo escribirse en el almacenamiento local. Verifique el espacio disponible y vuelva a intentarlo. No cierre la aplicación.",
      textoBoton: "Entendido"
    });
    return;
  }

  cerrarModalEquipo();
  await hidratarFotosEquipos();
  cargarInventario();
  actualizarSimulacionPresupuesto();
  mostrarToast("Equipo guardado correctamente.");
}

// ==========================================================================
// CALCULADORA REB CUANTITATIVA
// ==========================================================================

export function obtenerLiteralComponente(tipo, valor) {
  const v = typeof valor === "number" ? valor : parseFloat(valor) || 0;
  switch (tipo) {
    case "sm":
      if (v === 0) return { texto: "Excelente", clase: "literal-good" };
      if (v <= 0.25) return { texto: "Soporte Bueno", clase: "literal-good" };
      if (v <= 0.60) return { texto: "Soporte Regular", clase: "literal-warning" };
      return { texto: "Soporte Crítico", clase: "literal-danger" };
    case "c":
      if (v <= 0.05) return { texto: "Gasto Mínimo", clase: "literal-good" };
      if (v <= 0.20) return { texto: "Costo Moderado", clase: "literal-info" };
      if (v <= 0.40) return { texto: "Costo Elevado", clase: "literal-warning" };
      return { texto: "Gasto Crítico", clase: "literal-danger" };
    case "vu":
      if (v >= 1.0) return { texto: "Vida Excedida", clase: "literal-danger" };
      if (v >= 0.85) return { texto: "Vida Agotada", clase: "literal-danger" };
      if (v <= 0.60) return { texto: "En Vida Útil", clase: "literal-good" };
      return { texto: "Envejecimiento Medio", clase: "literal-warning" };
    case "r":
      if (v <= 0.10) return { texto: "Riesgo Bajo", clase: "literal-good" };
      if (v <= 0.25) return { texto: "Riesgo Moderado", clase: "literal-info" };
      if (v <= 0.40) return { texto: "Riesgo Alto", clase: "literal-warning" };
      return { texto: "Riesgo Crítico", clase: "literal-danger" };
    case "reb":
      if (v >= 1.20) return { texto: "Reemplazo Inmediato", clase: "literal-danger" };
      if (v >= 0.75) return { texto: "Reemplazo Corto Plazo", clase: "literal-warning" };
      if (v >= 0.50) return { texto: "Reemplazo Mediano Plazo", clase: "literal-info" };
      return { texto: "Reemplazo Largo Plazo", clase: "literal-good" };
    case "prioridad":
      const g = String(valor).toUpperCase();
      if (g.includes("G1")) return { texto: "Prioridad Urgente", clase: "literal-danger" };
      if (g.includes("G2")) return { texto: "Prioridad Alta", clase: "literal-warning" };
      if (g.includes("G3")) return { texto: "Prioridad Media", clase: "literal-info" };
      return { texto: "Prioridad Normal", clase: "literal-good" };
    default:
      return { texto: "Normal", clase: "literal-good" };
  }
}

function aplicarEstadoBloqueoCampos(desbloqueado) {
  const campos = document.querySelectorAll(".input-calc-field");
  campos.forEach(el => {
    if (el.tagName === "INPUT") {
      el.readOnly = !desbloqueado;
    } else if (el.tagName === "SELECT") {
      el.style.pointerEvents = desbloqueado ? "auto" : "none";
      el.tabIndex = desbloqueado ? 0 : -1;
    }
    if (desbloqueado) {
      el.classList.remove("input-locked");
    } else {
      el.classList.add("input-locked");
    }
  });
}

function actualizarBarraEstadoCalculadora(eq, modoManual, esSlide18 = false) {
  const badgeCandado = document.getElementById("calc-badge-candado");
  const titModo = document.getElementById("calc-txt-modo-titulo");
  const subModo = document.getElementById("calc-txt-modo-sub");
  const pillOrigen = document.getElementById("calc-pill-estado-origen");
  const tagTipo = document.getElementById("calc-tag-tipo-calculo");
  const txtBtnDesbloquear = document.getElementById("btn-desbloquear-calc-texto");
  const btnRestaurar = document.getElementById("btn-restaurar-calc");
  const justWrap = document.getElementById("calc-justificacion-wrap");
  const justInput = document.getElementById("calc-justificacion-manual");

  const esModificadoGuardado = !!eq?.es_modificado_manual;
  const tieneJustGuardada = !!(eq?.justificacion_manual && eq.justificacion_manual.trim());

  if (modoManual) {
    if (badgeCandado) {
      badgeCandado.style.background = "#fffbeb";
      badgeCandado.style.color = "#b45309";
      badgeCandado.innerHTML = `
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
          <path d="M7 11V7a5 5 0 0 1 9.9-1"></path>
        </svg>
      `;
    }
    if (titModo) {
      titModo.innerText = "Edición manual habilitada";
      titModo.style.color = "#92400e";
    }
    if (subModo) {
      subModo.innerText = "Ajusta cualquier variable para simular el impacto en vivo. Al guardar se registrará como modificación manual.";
    }
    if (pillOrigen) {
      pillOrigen.style.background = "";
      pillOrigen.style.color = "";
      pillOrigen.style.borderColor = "";
      pillOrigen.className = "badge-status badge-manual";
      pillOrigen.innerText = "Edición manual activa";
    }
    if (tagTipo) {
      tagTipo.innerHTML = `<span class="badge-status badge-manual">Edición manual</span>`;
    }
    if (txtBtnDesbloquear) txtBtnDesbloquear.innerText = "Bloquear edición";
    if (btnRestaurar) btnRestaurar.style.display = "inline-flex";
    if (justWrap) justWrap.style.display = "flex";
    if (justInput) justInput.readOnly = false;
  } else {
    if (badgeCandado) {
      badgeCandado.style.background = esModificadoGuardado ? "#fdf2f5" : "#f3f4f6";
      badgeCandado.style.color = esModificadoGuardado ? "#7d062b" : "#374151";
      badgeCandado.innerHTML = `
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
          <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
        </svg>
      `;
    }
    if (titModo) {
      titModo.innerText = esModificadoGuardado
        ? "Parámetros protegidos (calibración manual guardada)"
        : (esSlide18 ? "Caso de referencia normativa (Slide 18)" : "Parámetros oficiales bloqueados");
      titModo.style.color = esModificadoGuardado ? "#7d062b" : "#111827";
    }
    if (subModo) {
      subModo.innerText = esModificadoGuardado
        ? "Este equipo tiene un ajuste manual guardado. Puedes desbloquear para editarlo o restaurar el cálculo oficial."
        : (esSlide18
            ? "Ejemplo de validación oficial (Slide 18) con puntaje de referencia REB = 0.9954."
            : "Valores calculados automáticamente desde el inventario y anexos vinculados. Desbloquea para calibración manual.");
    }
    if (pillOrigen) {
      pillOrigen.style.background = "";
      pillOrigen.style.color = "";
      pillOrigen.style.borderColor = "";
      if (esModificadoGuardado) {
        pillOrigen.className = "badge-status badge-manual";
        pillOrigen.innerText = "Modificado manualmente";
      } else if (esSlide18) {
        pillOrigen.className = "badge-status badge-op-a";
        pillOrigen.innerText = "Referencia Slide 18";
      } else {
        pillOrigen.className = eq?.es_estimado ? "badge-status badge-estimado" : "badge-status";
        pillOrigen.innerText = eq?.es_estimado ? "Cálculo preliminar (estimado)" : "Cálculo oficial automatizado";
      }
    }
    if (tagTipo) {
      tagTipo.innerHTML = esModificadoGuardado
        ? `<span class="badge-status badge-manual">Modificado manual</span>`
        : `<span class="badge-status">Cálculo oficial</span>`;
    }
    if (txtBtnDesbloquear) txtBtnDesbloquear.innerText = "Desbloquear edición manual";
    if (btnRestaurar) {
      btnRestaurar.style.display = esModificadoGuardado ? "inline-flex" : "none";
    }
    if (justWrap) {
      justWrap.style.display = (esModificadoGuardado && tieneJustGuardada) ? "flex" : "none";
    }
    if (justInput) justInput.readOnly = true;
  }

  actualizarDeltaManual();
}

async function solicitarDesbloqueoModificacionManual() {
  const selEqId = document.getElementById("calc-select-equipo")?.value;
  const eq = selEqId ? getEquipoById(selEqId) : null;
  const nombreEquipo = eq ? (eq.nombre || "Equipo Seleccionado") : "el equipo seleccionado";

  const confirmado = await mostrarModalConfirmacion({
    tipo: "warning",
    titulo: "Desbloquear Modificación Manual de Parámetros",
    subtitulo: "Advertencia Metodológica y de Auditoría Técnica",
    htmlContenido: `
      <div style="background: #fffbeb; border: 1.5px solid #fde68a; border-radius: 10px; padding: 14px 16px; margin-bottom: 6px;">
        <p style="margin: 0 0 10px 0; font-size: 13px; color: #92400e; line-height: 1.5;">
          ¿Está seguro de que desea modificar manualmente los parámetros cuantitativos de <strong>${nombreEquipo}</strong>?
        </p>
        <div style="background: #ffffff; border: 1px solid #fcd34d; border-radius: 8px; padding: 10px 12px; margin-bottom: 10px; font-size: 12px; color: #78350f; line-height: 1.45;">
          <strong style="display: flex; align-items: center; gap: 6px; color: #b45309; margin-bottom: 5px;">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>
            Registro de Auditoría Biomédica:
          </strong>
          Si modifica y guarda estos valores, se agregará automáticamente una etiqueta indicando que el <strong>cálculo ha sido modificado manualmente</strong>. Dicha marca aparecerá en la tabla del inventario, en los detalles del equipo y en el encabezado del <strong>Informe Técnico en PDF</strong>.
        </div>
        <p style="margin: 0; font-size: 11.5px; color: #92400e;">
          Podrá restaurar los valores oficiales calculados automáticamente en cualquier momento con el botón "Restaurar Oficial".
        </p>
      </div>
    `,
    textoConfirmar: "Sí, Desbloquear para Edición Manual",
    textoCancelar: "Mantener Parámetros Oficiales",
    colorConfirmar: "#d97706"
  });

  if (confirmado) {
    calculadoraModoEdicionManual = true;
    aplicarEstadoBloqueoCampos(true);
    actualizarBarraEstadoCalculadora(eq, true);
    mostrarToast("Modo edición manual activado. Se registrará la etiqueta de auditoría al guardar.");
  }
}

function bloquearEdicionCalculadora() {
  calculadoraModoEdicionManual = false;
  aplicarEstadoBloqueoCampos(false);
  const selEqId = document.getElementById("calc-select-equipo")?.value;
  const eq = selEqId ? getEquipoById(selEqId) : null;
  actualizarBarraEstadoCalculadora(eq, false);
  mostrarToast("Edición bloqueada. Parámetros protegidos.");
}

function inicializarCalculadora() {
  // Llenar catálogos
  const selFun = document.getElementById("in-funcion");
  if (selFun) {
    selFun.innerHTML = CATALOGO_FUNCION.map(f =>
      `<option value="${f.puntaje}">${f.puntaje} pts - [${f.categoria}] ${f.funcion}</option>`
    ).join("");
    selFun.value = 2; // Mesa quirúrgica / Varios
  }

  const selRiesgo = document.getElementById("in-riesgo");
  if (selRiesgo) {
    selRiesgo.innerHTML = CATALOGO_RIESGO_CLINICO.map(r =>
      `<option value="${r.puntaje}">${r.puntaje} pts - ${r.descripcion}</option>`
    ).join("");
    selRiesgo.value = 1;
  }

  const selMtto = document.getElementById("in-mantenimiento");
  if (selMtto) {
    selMtto.innerHTML = CATALOGO_MANTENIMIENTO.map(m =>
      `<option value="${m.puntaje}">Nivel ${m.nivel} (${m.puntaje} pts) - ${m.descripcion}</option>`
    ).join("");
    selMtto.value = 3;
  }

  // Reactividad de inputs
  const inputs = [
    "in-ndr", "in-trh", "in-fh", "in-trh-rep", "in-ca", "in-ct", "in-d",
    "in-er", "in-ev", "in-vu-manual", "in-funcion", "in-riesgo", "in-mantenimiento", "in-ea"
  ];
  inputs.forEach(id => {
    document.getElementById(id)?.addEventListener("input", ejecutarCalculoEnVivo);
    document.getElementById(id)?.addEventListener("change", ejecutarCalculoEnVivo);
  });

  // Interceptar clics en el contenedor de parámetros cuando los campos están bloqueados
  const gridParametros = document.getElementById("calc-parametros-grid");
  if (gridParametros) {
    gridParametros.addEventListener("click", (e) => {
      if (!calculadoraModoEdicionManual) {
        const target = e.target.closest(".input-calc-field, .form-group, .calc-field-hint, label");
        if (target) {
          e.preventDefault();
          e.stopPropagation();
          solicitarDesbloqueoModificacionManual();
        }
      }
    });
  }

  // Botón Desbloquear / Bloquear
  document.getElementById("btn-desbloquear-calc")?.addEventListener("click", () => {
    if (!calculadoraModoEdicionManual) {
      solicitarDesbloqueoModificacionManual();
    } else {
      bloquearEdicionCalculadora();
    }
  });

  // Botón Restaurar Oficial
  document.getElementById("btn-restaurar-calc")?.addEventListener("click", async () => {
    const selEq = document.getElementById("calc-select-equipo")?.value;
    if (!selEq) return;
    const eq = getEquipoById(selEq);
    if (!eq) return;

    const confirmar = await mostrarModalConfirmacion({
      tipo: "warning",
      titulo: "Restaurar Parámetros Oficiales Automatizados",
      subtitulo: "Descartar ajustes manuales y recalcular según anexos del equipo",
      mensaje: `¿Desea restaurar los parámetros originales calculados automáticamente para "${eq.nombre || 'este equipo'}"? Se eliminará la etiqueta de modificación manual.`,
      textoConfirmar: "Sí, Restaurar Oficial",
      textoCancelar: "Cancelar",
      colorConfirmar: "#0284c7"
    });

    if (confirmar) {
      eq.es_modificado_manual = false;
      eq.origen_calculo = "automatico";
      eq.justificacion_manual = "";
      const guardadoCalc = await saveEquipo(eq);
      if (!guardadoCalc) {
        mostrarToast("No se pudo guardar la restauración. Verifique el espacio disponible.", "error");
        return;
      }
      calculadoraModoEdicionManual = false;
      cargarEquipoEnCamposCalculadora(eq.id, true /* forzarRecalculoOficial */);
      cargarInventario();
      actualizarSimulacionPresupuesto();
      mostrarToast("Parámetros oficiales restablecidos con éxito.");
    }
  });

  // Buscador inteligente de equipos en el Analizador
  let timerCalcBuscar = null;
  document.getElementById("calc-buscar-equipo")?.addEventListener("input", (e) => {
    clearTimeout(timerCalcBuscar);
    const val = e.target.value || "";
    timerCalcBuscar = setTimeout(() => {
      poblarSelectAnalizador(getEquipos(), val, true);
    }, 100);
  });

  // Navegación rápida Anterior / Siguiente entre equipos
  document.getElementById("btn-calc-prev")?.addEventListener("click", () => {
    const selCalc = document.getElementById("calc-select-equipo");
    if (!selCalc || !calcEquiposFiltrados.length) return;
    const idx = calcEquiposFiltrados.findIndex(e => String(e.id) === String(selCalc.value));
    if (idx > 0) {
      const target = calcEquiposFiltrados[idx - 1];
      selCalc.value = String(target.id);
      cargarEquipoEnCamposCalculadora(target.id);
    }
  });

  document.getElementById("btn-calc-next")?.addEventListener("click", () => {
    const selCalc = document.getElementById("calc-select-equipo");
    if (!selCalc || !calcEquiposFiltrados.length) return;
    const idx = calcEquiposFiltrados.findIndex(e => String(e.id) === String(selCalc.value));
    if (idx >= 0 && idx < calcEquiposFiltrados.length - 1) {
      const target = calcEquiposFiltrados[idx + 1];
      selCalc.value = String(target.id);
      cargarEquipoEnCamposCalculadora(target.id);
    }
  });

  // Acceso directo a Ficha Técnica / Fotografía desde el Analizador
  document.getElementById("btn-calc-ver-ficha")?.addEventListener("click", () => {
    const eqId = document.getElementById("calc-select-equipo")?.value;
    if (eqId) verDetalleEquipo(eqId);
  });

  document.getElementById("btn-calc-completar-anexos")?.addEventListener("click", () => {
    const eqId = document.getElementById("calc-select-equipo")?.value;
    if (eqId) abrirFormulariosParaOrdenTrabajo(eqId);
  });

  document.getElementById("btn-calc-evidencia-pdf")?.addEventListener("click", () => {
    document.getElementById("btn-descargar-pdf-calc")?.click();
  });

  document.getElementById("btn-guardar-dictamen")?.addEventListener("click", guardarDictamenPatrimonialDesdeUI);

  document.getElementById("btn-dictamen-anexar-informe")?.addEventListener("click", () => {
    const eqId = document.getElementById("calc-select-equipo")?.value;
    if (eqId) {
      abrirFormulariosParaEquipoYAnexo(eqId, "anexo_10", "Formularios abiertos para adjuntar el informe técnico (Anexo 10) y su orden de trabajo.");
    }
  });

  // Selector de equipo
  document.getElementById("calc-select-equipo")?.addEventListener("change", (e) => {
    if (e.target.value) {
      cargarEquipoEnCamposCalculadora(e.target.value);
    }
  });

  // Carga inicial: Si hay equipos en inventario, cargar el primero automáticamente
  const selCalc = document.getElementById("calc-select-equipo");
  const todosEquipos = getEquipos();
  if (todosEquipos && todosEquipos.length > 0) {
    if (selCalc && !selCalc.value) {
      selCalc.value = todosEquipos[0].id;
    }
    cargarEquipoEnCamposCalculadora(selCalc ? selCalc.value || todosEquipos[0].id : todosEquipos[0].id);
  } else {
    // Si aún no hay equipos en inventario, precargar el caso oficial del Slide 18 bloqueado
    window.cargarCasoOficialSlide18();
  }
}

function cargarEquipoEnCamposCalculadora(equipoId, forzarOficial = false) {
  if (!equipoId) return;
  const eq = getEquipoById(equipoId);
  if (!eq) return;

  const evals = getEvaluaciones(equipoId);
  const last = (evals && evals.length > 0) ? evals[evals.length - 1] : null;

  // Cálculo automático oficial derivado (línea base para comparativo)
  const autoReb = calcularRebAutomaticoEquipo(eq);
  const fact = autoReb?.factores || {};
  const ptsClinicos = determinarPuntajesClinicosPorEquipo(eq.nombre || "");

  currentOfficialCalcBaseline = autoReb
    ? { reb: Number(autoReb.reb_resultado) || 0, grupo: autoReb.grupo_prioridad || "G4" }
    : null;

  const esModificado = !forzarOficial && (eq.es_modificado_manual || last?.es_modificado_manual);

  const justInput = document.getElementById("calc-justificacion-manual");
  if (justInput) {
    justInput.value = esModificado ? (eq.justificacion_manual || last?.justificacion_manual || "") : "";
  }

  if (esModificado && last) {
    if (last.ndr != null) document.getElementById("in-ndr").value = String(last.ndr);
    if (last.trh != null) document.getElementById("in-trh").value = last.trh;
    if (last.fh != null) document.getElementById("in-fh").value = last.fh;
    if (last.trh_rep != null) document.getElementById("in-trh-rep").value = last.trh_rep;
    if (last.ca != null) document.getElementById("in-ca").value = last.ca;
    if (last.ct != null) document.getElementById("in-ct").value = last.ct;
    if (last.d_valor != null) document.getElementById("in-d").value = last.d_valor;
    if (last.er != null) document.getElementById("in-er").value = last.er;
    if (last.ev != null) document.getElementById("in-ev").value = last.ev;
    if (last.vu_manual != null) document.getElementById("in-vu-manual").value = last.vu_manual;
    if (last.funcion_pts != null) document.getElementById("in-funcion").value = last.funcion_pts;
    if (last.riesgo_pts != null) document.getElementById("in-riesgo").value = last.riesgo_pts;
    if (last.mantenimiento_pts != null) document.getElementById("in-mantenimiento").value = last.mantenimiento_pts;
    if (last.ea_resultado != null) document.getElementById("in-ea").value = last.ea_resultado;
  } else {
    // Carga oficial automática derivada de los datos y anexos del equipo
    const caVal = fact.ca != null ? fact.ca : (parsearCostoMoneda(eq.costo_adquisicion) || 10000);
    const ctVal = fact.ct != null ? Math.round(fact.ct) : 0;
    const dVal = fact.d != null ? fact.d : 0.02;
    const erVal = fact.er != null ? fact.er : (obtenerAntiguedadNumero(eq) || 1);
    const evVal = fact.ev != null ? fact.ev : (Number(eq.vida_util_estimada) || resolverVidaUtilOficial(eq.nombre) || 10);
    const ndrVal = fact.ndr != null ? fact.ndr : 0;
    const eaVal = fact.ea != null ? fact.ea : 0;

    let trhVal = 0;
    let fhVal = 1;
    let trhRepVal = 1;
    if (eq.parametros_reb_sugeridos) {
      const sug = eq.parametros_reb_sugeridos;
      if (sug.trh != null) trhVal = sug.trh;
      if (sug.fh != null) fhVal = sug.fh;
      if (sug.trh_rep != null) trhRepVal = sug.trh_rep;
    }

    document.getElementById("in-ndr").value = String(ndrVal);
    document.getElementById("in-trh").value = trhVal;
    document.getElementById("in-fh").value = fhVal;
    document.getElementById("in-trh-rep").value = trhRepVal;
    document.getElementById("in-ca").value = caVal;
    document.getElementById("in-ct").value = ctVal;
    document.getElementById("in-d").value = dVal;
    document.getElementById("in-er").value = erVal;
    document.getElementById("in-ev").value = evVal;
    const inVuMan = document.getElementById("in-vu-manual");
    if (inVuMan) inVuMan.value = "";

    document.getElementById("in-funcion").value = ptsClinicos.funcion;
    document.getElementById("in-riesgo").value = ptsClinicos.riesgo;
    document.getElementById("in-mantenimiento").value = ptsClinicos.mantenimiento;
    document.getElementById("in-ea").value = eaVal;
  }

  calculadoraModoEdicionManual = false;
  aplicarEstadoBloqueoCampos(false);
  actualizarContextoEquipoAnalizador(eq, false);
  actualizarBotonesSecuenciaAnalizador();
  actualizarBarraEstadoCalculadora(eq, false);
  ejecutarCalculoEnVivo();
}

function actualizarDeltaManual() {
  const box = document.getElementById("anlz-delta-box");
  if (!box) return;

  if (!calculadoraModoEdicionManual || !currentOfficialCalcBaseline || !currentCalcResult) {
    box.style.display = "none";
    return;
  }

  const baseReb = currentOfficialCalcBaseline.reb;
  const baseGrp = currentOfficialCalcBaseline.grupo;
  const curReb = currentCalcResult.reb.resultado;
  const curGrp = currentCalcResult.prioridad.grupo;
  const diff = curReb - baseReb;

  const elOf = document.getElementById("anlz-delta-oficial");
  const elAc = document.getElementById("anlz-delta-actual");
  const elDf = document.getElementById("anlz-delta-diff");

  if (elOf) elOf.innerText = `${baseReb.toFixed(4)} (${baseGrp})`;
  if (elAc) elAc.innerText = `${curReb.toFixed(4)} (${curGrp})`;
  if (elDf) {
    const sign = diff > 0 ? "+" : "";
    elDf.innerText = `${sign}${diff.toFixed(4)}`;
  }
  box.style.display = "block";
}

function actualizarAlertasNormativas(payload, res) {
  const cont = document.getElementById("anlz-alertas-normativas");
  if (!cont) return;

  const alertas = [];
  const ratioCosto = payload.ca > 0 ? (payload.ct / payload.ca) : 0;

  if (ratioCosto >= 0.5) {
    alertas.push({
      tipo: "danger",
      titulo: `Causal económica NB-SABS (CT/CA = ${(ratioCosto * 100).toFixed(0)}%)`,
      texto: "El gasto acumulado en mantenimiento alcanza o supera el 50% del valor de adquisición."
    });
  }
  if (payload.ndr === 1) {
    alertas.push({
      tipo: "danger",
      titulo: "Obsolescencia de soporte (NDR = 1)",
      texto: "Repuestos descontinuados o sin respaldo técnico disponible en plaza."
    });
  }
  if (payload.ev > 0 && payload.er >= payload.ev) {
    alertas.push({
      tipo: "warn",
      titulo: `Vida útil técnica superada (${payload.er} / ${payload.ev} años)`,
      texto: "El equipo igualó o excedió la esperanza de vida útil establecida para su categoría."
    });
  }
  if (payload.ea_cuadro > 0) {
    alertas.push({
      tipo: "danger",
      titulo: `Alerta de tecnovigilancia (EA = ${payload.ea_cuadro})`,
      texto: "Se registran eventos adversos clínicos asociados al dispositivo."
    });
  }

  if (alertas.length === 0) {
    cont.innerHTML = `<div class="anlz-alert-ok">Sin causales críticas automáticas activas.</div>`;
    return;
  }

  cont.innerHTML = alertas.map(a => `
    <div class="anlz-alert-item ${a.tipo === "warn" ? "alert-warn" : ""}">
      <strong>${a.titulo}</strong>
      <span>${a.texto}</span>
    </div>
  `).join("");
}

function ejecutarCalculoEnVivo() {
  const getF = (id, def = 0) => {
    const el = document.getElementById(id);
    if (!el || el.value === "" || el.value === null || el.value === undefined) return def;
    const v = parseFloat(el.value);
    return isNaN(v) ? def : v;
  };

  const payload = {
    equipo_id: document.getElementById("calc-select-equipo")?.value,
    ndr: parseInt(document.getElementById("in-ndr")?.value || "0", 10),
    trh: getF("in-trh", 0),
    fh: Math.max(0.01, getF("in-fh", 1)),
    trh_rep: getF("in-trh-rep", 1),
    ca: Math.max(1, getF("in-ca", 28000)),
    ct: getF("in-ct", 5880),
    d: getF("in-d", 0.01),
    er: Math.min(70, Math.max(0, getF("in-er", 14))),
    ev: Math.max(1, getF("in-ev", 15)),
    vu_manual: document.getElementById("in-vu-manual")?.value ? getF("in-vu-manual") : null,
    funcion_pts: getF("in-funcion", 2),
    riesgo_pts: getF("in-riesgo", 1),
    mantenimiento_pts: getF("in-mantenimiento", 3),
    ea_cuadro: getF("in-ea", 0)
  };

  try {
    const res = evaluarEquipoCompleto(payload);
    currentCalcResult = res;

    // Sub-badges interactivos en las 4 ramas
    const bSm = document.getElementById("badge-sm");
    const bC = document.getElementById("badge-c");
    const bVu = document.getElementById("badge-vu");
    const bR = document.getElementById("badge-r");
    if (bSm) bSm.innerText = `Soporte: ${res.sm.resultado.toFixed(4)}`;
    if (bC) bC.innerText = `Costos: ${res.c.resultado.toFixed(4)}`;
    if (bVu) bVu.innerText = `Vida útil: ${res.vu.resultado.toFixed(4)}`;
    if (bR) bR.innerText = `Riesgo: ${res.r.resultado.toFixed(4)}`;

    // 1. SOPORTE (SM) - Numeral arriba, literal abajo
    const elSm = document.getElementById("kpi-res-sm");
    const elLitSm = document.getElementById("kpi-literal-sm");
    if (elSm) elSm.innerText = res.sm.resultado.toFixed(4);
    if (elLitSm) {
      const lit = obtenerLiteralComponente("sm", res.sm.resultado);
      elLitSm.innerText = lit.texto;
      elLitSm.className = `res-kpi-literal ${lit.clase}`;
    }

    // 2. COSTOS (C) - Numeral arriba, literal abajo
    const elC = document.getElementById("kpi-res-c");
    const elLitC = document.getElementById("kpi-literal-c");
    if (elC) elC.innerText = res.c.resultado.toFixed(4);
    if (elLitC) {
      const lit = obtenerLiteralComponente("c", res.c.resultado);
      elLitC.innerText = lit.texto;
      elLitC.className = `res-kpi-literal ${lit.clase}`;
    }

    // 3. VIDA ÚTIL (VU) - Numeral arriba, literal abajo
    const elVu = document.getElementById("kpi-res-vu");
    const elLitVu = document.getElementById("kpi-literal-vu");
    if (elVu) elVu.innerText = res.vu.resultado.toFixed(4);
    if (elLitVu) {
      const lit = obtenerLiteralComponente("vu", res.vu.resultado);
      elLitVu.innerText = lit.texto;
      elLitVu.className = `res-kpi-literal ${lit.clase}`;
    }

    // 4. RIESGOS (R) - Numeral arriba, literal abajo
    const elR = document.getElementById("kpi-res-r");
    const elLitR = document.getElementById("kpi-literal-r");
    if (elR) elR.innerText = res.r.resultado.toFixed(4);
    if (elLitR) {
      const lit = obtenerLiteralComponente("r", res.r.resultado);
      elLitR.innerText = lit.texto;
      elLitR.className = `res-kpi-literal ${lit.clase}`;
    }

    // 5. REB FINAL - Numeral arriba, literal abajo
    const elReb = document.getElementById("kpi-res-reb");
    const elLitReb = document.getElementById("kpi-literal-reb");
    if (elReb) elReb.innerText = res.reb.resultado.toFixed(4);
    if (elLitReb) {
      const lit = obtenerLiteralComponente("reb", res.reb.resultado);
      elLitReb.innerText = lit.texto;
      elLitReb.className = `res-kpi-literal ${lit.clase}`;
    }

    // 6. PRIORIDAD (G1 a G4) - Numeral / Grupo arriba, literal abajo
    const grp = res.prioridad.grupo;
    const elGrp = document.getElementById("kpi-res-grupo");
    const elLitGrp = document.getElementById("kpi-literal-grupo");
    if (elGrp) {
      elGrp.innerHTML = `<span class="badge-priority badge-${grp}">${grp} - ${res.prioridad.nombre}</span>`;
    }
    if (elLitGrp) {
      const lit = obtenerLiteralComponente("prioridad", grp);
      elLitGrp.innerText = lit.texto;
      elLitGrp.className = `res-kpi-literal ${lit.clase}`;
    }

    const actEl = document.getElementById("txt-accion-recomendada");
    if (actEl) actEl.innerText = `${res.prioridad.accion} (Plazo: ${res.prioridad.plazo})`;

    const formEl = document.getElementById("txt-formula-desarrollo");
    if (formEl) formEl.innerText = res.desarrollo_completo;

    // Escala visual de umbrales (0.00 -> 1.50 mapeado a 0% -> 100%)
    const scaleMarker = document.getElementById("anlz-scale-marker");
    if (scaleMarker) {
      const pctScale = Math.max(0, Math.min(100, (res.reb.resultado / 1.5) * 100));
      scaleMarker.style.left = `${pctScale.toFixed(1)}%`;
    }

    // Desglose proporcional de causa raíz por rama
    const smV = Math.max(0, res.sm.resultado);
    const cV = Math.max(0, res.c.resultado);
    const vuV = Math.max(0, res.vu.resultado);
    const rV = Math.max(0, res.r.resultado);
    const sumaRamas = smV + cV + vuV + rV;
    const share = (v) => sumaRamas > 0 ? (v / sumaRamas) * 100 : 0;

    const pSm = share(smV), pC = share(cV), pVu = share(vuV), pR = share(rV);
    const barSm = document.getElementById("anlz-contrib-sm");
    const barC = document.getElementById("anlz-contrib-c");
    const barVu = document.getElementById("anlz-contrib-vu");
    const barR = document.getElementById("anlz-contrib-r");
    if (barSm) barSm.style.width = `${pSm.toFixed(1)}%`;
    if (barC) barC.style.width = `${pC.toFixed(1)}%`;
    if (barVu) barVu.style.width = `${pVu.toFixed(1)}%`;
    if (barR) barR.style.width = `${pR.toFixed(1)}%`;

    const txtPSm = document.getElementById("anlz-pct-sm");
    const txtPC = document.getElementById("anlz-pct-c");
    const txtPVu = document.getElementById("anlz-pct-vu");
    const txtPR = document.getElementById("anlz-pct-r");
    if (txtPSm) txtPSm.innerText = `${Math.round(pSm)}%`;
    if (txtPC) txtPC.innerText = `${Math.round(pC)}%`;
    if (txtPVu) txtPVu.innerText = `${Math.round(pVu)}%`;
    if (txtPR) txtPR.innerText = `${Math.round(pR)}%`;

    // Alertas normativas automáticas y comparativo en modo manual
    actualizarAlertasNormativas(payload, res);
    actualizarDeltaManual();
  } catch (err) {
    const formEl = document.getElementById("txt-formula-desarrollo");
    if (formEl) formEl.innerText = `Error de cálculo: ${err.message}`;
  }
}

// HOJAS EXCEL (ANEXOS 3 A 11 Y 15)
function cargarAnexosIniciales() {
  currentAnexos = getAnexos();
  renderizarBotonesAnexos();
}

/* ==========================================================================
   CAPTURA DE ANEXOS Y HISTORIAL POR EQUIPO (R.M. N° 0129/2026)
   ========================================================================== */
let capturaAnexoActiva = "anexo_10";
let capturaEquipoId = null;
let capturaRegistroCargado = null;
let filtroHistorialInformes = null;

function inicializarCapturaAnexos() {
  document.getElementById("cap-buscar-equipo")?.addEventListener("input", (e) => {
    poblarSelectCaptura(getEquipos(), e.target.value || "", true);
  });

  document.getElementById("cap-select-equipo")?.addEventListener("change", (e) => {
    capturaEquipoId = e.target.value || null;
    capturaRegistroCargado = null;
    renderizarFormularioCapturaActual();
    renderizarHistorialCapturaUI();
    actualizarPreviewCaptura();
  });

  document.getElementById("btn-cap-ver-planilla")?.addEventListener("click", () => {
    window.verAnexoEnVisor(capturaAnexoActiva);
  });

  document.getElementById("btn-cap-descargar-excel")?.addEventListener("click", () => {
    window.descargarAnexoNormativo(capturaAnexoActiva);
  });

  document.getElementById("btn-cap-ir-informes")?.addEventListener("click", () => {
    const infBuscar = document.getElementById("inf-buscar-equipo");
    const infSel = document.getElementById("select-equipo-informe");
    if (infBuscar) infBuscar.value = "";
    poblarSelectInformes(getEquipos(), "", false);
    if (infSel && capturaEquipoId) infSel.value = String(capturaEquipoId);
    infSel?.dispatchEvent(new Event("change"));
    cambiarPestana("tab-informes");
  });

  document.getElementById("btn-inf-capturar-anexos")?.addEventListener("click", () => {
    const infSel = document.getElementById("select-equipo-informe");
    const capBuscar = document.getElementById("cap-buscar-equipo");
    if (capBuscar) capBuscar.value = "";
    capturaEquipoId = infSel?.value || capturaEquipoId;
    capturaRegistroCargado = null;
    cambiarPestana("tab-captura-anexos");
  });

  cargarCapturaAnexos();
}

/**
 * El visor y el exportador toman el equipo del módulo Informes. Cuando la
 * acción se origina en Captura, se traslada ahí la selección para que la
 * planilla mostrada corresponda exactamente al equipo del historial.
 */
function sincronizarEquipoInformesDesdeCaptura() {
  const capActiva = document.getElementById("tab-captura-anexos")?.classList.contains("active");
  if (!capActiva || !capturaEquipoId) return;
  const infBuscar = document.getElementById("inf-buscar-equipo");
  const infSel = document.getElementById("select-equipo-informe");
  if (!infSel) return;
  if (infBuscar && infBuscar.value) {
    infBuscar.value = "";
    poblarSelectInformes(getEquipos(), "", false);
  }
  if (Array.from(infSel.options).some(o => o.value === String(capturaEquipoId))) {
    infSel.value = String(capturaEquipoId);
  }
}

function cargarCapturaAnexos() {
  const query = document.getElementById("cap-buscar-equipo")?.value || "";
  poblarSelectCaptura(getEquipos(), query, false);
  const sel = document.getElementById("cap-select-equipo");
  if (capturaEquipoId && sel && Array.from(sel.options).some(o => o.value === String(capturaEquipoId))) {
    sel.value = String(capturaEquipoId);
  } else {
    capturaEquipoId = sel?.value || null;
  }
  renderizarTabsCaptura();
  renderizarFormularioCapturaActual();
  renderizarHistorialCapturaUI();
  actualizarPreviewCaptura();
}

function poblarSelectCaptura(equipos, query = "", autoSeleccionarPrimero = false) {
  const sel = document.getElementById("cap-select-equipo");
  const countEl = document.getElementById("cap-equipos-count");
  const q = (query || "").trim();
  const filtrados = q ? equipos.filter(e => coincideBuscadorEquipos(e, q)) : equipos;

  if (countEl) {
    countEl.innerText = q ? `${filtrados.length} de ${equipos.length}` : `${equipos.length} equipo${equipos.length === 1 ? "" : "s"}`;
  }
  if (!sel) return;

  const previo = sel.value || capturaEquipoId;
  sel.innerHTML = filtrados.length > 0
    ? `<option value="">-- Seleccionar equipo --</option>` +
      filtrados.map(e => `<option value="${e.id}">${formatearOpcionEquipoSelect(e)}</option>`).join("")
    : `<option value="">Sin equipos coincidentes</option>`;

  const sigue = previo && filtrados.some(e => String(e.id) === String(previo));
  if (sigue) {
    sel.value = String(previo);
    capturaEquipoId = String(previo);
  } else if ((autoSeleccionarPrimero || !previo) && filtrados.length > 0) {
    sel.value = String(filtrados[0].id);
    capturaEquipoId = String(filtrados[0].id);
    capturaRegistroCargado = null;
  } else {
    capturaEquipoId = sel.value || null;
  }
  actualizarPreviewCaptura();
  renderizarFormularioCapturaActual();
  renderizarHistorialCapturaUI();
}

function renderizarTabsCaptura() {
  const cont = document.getElementById("cap-tabs-anexos");
  if (!cont) return;
  cont.innerHTML = CAPTURA_ANEXOS.map(a => `
    <button type="button" class="cap-tab-btn ${a.clave === capturaAnexoActiva ? "active" : ""}"
      onclick="window.seleccionarAnexoCaptura('${a.clave}')" title="${a.titulo}">
      <strong>${a.titulo.length > 31 ? a.titulo.slice(0, 31) + "…" : a.titulo}</strong><span>${a.codigo}</span>
    </button>
  `).join("");
}

window.seleccionarAnexoCaptura = (clave) => {
  if (!CAPTURA_ANEXOS.some(a => a.clave === clave)) return;
  capturaAnexoActiva = clave;
  capturaRegistroCargado = null;
  renderizarTabsCaptura();
  renderizarFormularioCapturaActual();
};

function renderizarFormularioCapturaActual() {
  const cont = document.getElementById("cap-formulario");
  const desc = document.getElementById("cap-anexo-descripcion");
  if (!cont) return;
  const cfg = CAPTURA_ANEXOS.find(a => a.clave === capturaAnexoActiva);
  if (desc) desc.innerText = cfg?.desc || "";

  const eq = capturaEquipoId ? getEquipoById(capturaEquipoId) : null;
  if (!eq) {
    cont.innerHTML = `<div class="cap-empty">Elija un equipo en el paso 1 para registrar sus formularios.</div>`;
    return;
  }

  cont.innerHTML = renderizarFormularioCaptura(capturaAnexoActiva, eq, capturaRegistroCargado);
  document.getElementById("btn-guardar-captura")?.addEventListener("click", guardarAnexoCaptura);
  document.getElementById("btn-limpiar-captura")?.addEventListener("click", () => {
    capturaRegistroCargado = null;
    renderizarFormularioCapturaActual();
  });

  // Subida del respaldo original de cualquier anexo capturado en Formularios.
  const uploadAdjunto = document.getElementById("cap-upload-adjunto");
  const statusAdjunto = document.getElementById("cap-upload-adjunto-status");
  const urlAdjunto = document.getElementById("cap-upload-adjunto-url");
  const nombreAdjunto = document.getElementById("cap-upload-adjunto-nombre");
  const linkAdjunto = document.getElementById("cap-upload-adjunto-link");
  if (uploadAdjunto) {
    uploadAdjunto.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const botonGuardar = document.getElementById("btn-guardar-captura");
      if (statusAdjunto) statusAdjunto.textContent = `Subiendo ${file.name}…`;
      if (botonGuardar) botonGuardar.disabled = true;
      let archivoSubido = false;
      try {
        const remoto = await subirArchivoAX02(file);
        if (urlAdjunto) urlAdjunto.value = remoto.url;
        if (nombreAdjunto) nombreAdjunto.value = remoto.originalFilename || file.name;
        if (statusAdjunto) statusAdjunto.textContent = `Archivo subido: ${remoto.originalFilename || file.name}`;
        if (linkAdjunto) {
          linkAdjunto.href = remoto.url;
          linkAdjunto.style.display = "inline";
        }
        archivoSubido = true;
      } catch (err) {
        console.error("No se pudo subir el archivo de respaldo:", err);
        if (statusAdjunto) statusAdjunto.textContent = `No se pudo subir: ${err.message}`;
        mostrarToast(`No se pudo subir el archivo de respaldo. ${err.message}`, "error");
      } finally {
        if (botonGuardar) botonGuardar.disabled = false;
      }

      if (capturaAnexoActiva === "anexo_9" && /\.xlsx?$/i.test(file.name)) {
        try {
          const { workbook } = await leerArchivoExcel(file);
          const sheet = (workbook?.Sheets || []).find(sh => /contrato/i.test(sh.name || ""));
          if (sheet) {
            const rows = window.XLSX ? window.XLSX.utils.sheet_to_json(sheet) : [];
            if (rows.length > 0) {
              const r = rows[0];
              const setVal = (k, v) => {
                const el = document.getElementById("cap-campo-" + k);
                if (el && v != null && v !== "") el.value = v;
              };
              setVal("empresa", r["Proveedor"] || r["Empresa"] || r["Proveedor / Empresa"]);
              setVal("tipo_contrato", r["Tipo"] || r["Tipo de Contrato"] || r["Tipo Contrato"]);
              setVal("periodo", r["Periodo"] || r["Periodo Contractual"]);
              setVal("vencimiento", r["Vencimiento"] || r["Vencimiento Garantia"] || r["Vencimiento Garantía"]);
              setVal("costo_contrato", r["Costo"] || r["Costo [Bs]"] || r["Costo Contrato"]);
              if (archivoSubido) mostrarToast("Contrato adjuntado y datos cargados en el formulario.", "success");
            } else {
              mostrarToast("El archivo se adjuntó, pero no contiene filas de contrato legibles.", "warning");
            }
          } else {
            mostrarToast("El archivo se adjuntó, pero no se encontró una hoja llamada Contrato.", "warning");
          }
        } catch (err) {
          console.warn("No se pudieron leer los datos del Excel; el archivo original puede haberse subido correctamente.", err);
          if (archivoSubido) mostrarToast("Archivo adjuntado. No se pudieron extraer sus datos; complete el formulario manualmente.", "warning");
        }
      } else if (archivoSubido) {
        mostrarToast("Respaldo original adjuntado. Guarde la versión del formulario para vincularlo al equipo.", "success");
      }
      e.target.value = "";
    });
  }
}

async function guardarAnexoCaptura() {
  const form = document.getElementById("form-captura-anexo");
  if (!form || !capturaEquipoId) {
    mostrarToast("Seleccione un equipo antes de guardar el anexo.", "warning");
    return;
  }
  if (typeof form.reportValidity === "function" && !form.reportValidity()) return;

  const btn = document.getElementById("btn-guardar-captura");
  const htmlOriginal = btn?.innerHTML;
  if (btn) { btn.disabled = true; btn.innerText = "Guardando versión…"; }

  const cfg = CAPTURA_ANEXOS.find(a => a.clave === capturaAnexoActiva);
  const eq = getEquipoById(capturaEquipoId);
  const datos = leerFormularioCaptura(capturaAnexoActiva, form);

  try {
    const opcionesGuardado = {
      titulo: `${cfg?.titulo || "Formulario técnico"} — ${eq?.nombre || "Equipo"}`
    };
    let datosGuardar = datos;

    // Si el evento se captura en la hoja de vida, le asignamos desde el inicio
    // el número de orden que se usará en ambos formatos para que quede visible
    // tanto en el Anexo 7 como en el Anexo 6.
    if (capturaAnexoActiva === "anexo_7") {
      opcionesGuardado.id = crearIdRegistroAnexo();
      const fechaEvento = fechaCaptura(datos?.fecha);
      datosGuardar = {
        ...datos,
        orden_servicio: datos?.orden_servicio || numeroOrdenDesdeRegistro(opcionesGuardado.id, fechaEvento)
      };
    }
    datosGuardar = {
      ...datos,
      archivo_url: form.querySelector("#cap-upload-adjunto-url")?.value || "",
      archivo_nombre: form.querySelector("#cap-upload-adjunto-nombre")?.value || ""
    };

    const registro = await guardarRegistroAnexo(capturaEquipoId, capturaAnexoActiva, datosGuardar, opcionesGuardado);
    if (!registro) {
      mostrarToast("No se pudo guardar la versión. Revise el almacenamiento local e intente nuevamente.", "error");
      return;
    }

    capturaRegistroCargado = null;

    if (capturaAnexoActiva === "anexo_6") {
      try {
        const res = await sincronizarOrdenTrabajo(capturaEquipoId, {
          datos,
          registroYaGuardado: registro,
          guardar: false,
          origen: "captura-anexo-6"
        });
        mostrarToast(`✓ Orden guardada con fecha ${registro.fecha} y emitida en ambos formatos: ${res.pdf?.fileName || "PDF del Hospital del Niño"} y Anexo 6 (Excel oficial).`);
      } catch (err) {
        mostrarToast(`Orden guardada, pero no se pudieron generar ambos formatos: ${err.message}`, "warning");
      }
    } else if (capturaAnexoActiva === "anexo_7") {
      try {
        const datosOT = datosOrdenDesdeHojaVida(registro, datosGuardar, eq);
        const res = await sincronizarOrdenTrabajo(capturaEquipoId, {
          datos: datosOT,
          sinHojaVida: true,
          origen: "captura-anexo-7"
        });
        mostrarToast(`✓ Evento guardado en la hoja de vida con fecha ${registro.fecha}. Se creó la orden ${datosOT.numero_orden} en ambos formatos: ${res.pdf?.fileName || "PDF del Hospital del Niño"} y Anexo 6 (Excel oficial).`);
      } catch (err) {
        mostrarToast(`Evento guardado, pero no se pudieron generar ambos formatos: ${err.message}`, "warning");
      }
    } else {
      mostrarToast(`✓ ${cfg?.codigo} guardado con fecha ${registro.fecha}. El historial del equipo quedó actualizado.`);
    }

    renderizarFormularioCapturaActual();
    renderizarHistorialCapturaUI();
    renderizarHistorialInformes();
    actualizarPreviewCaptura();
    actualizarDocumentosDetalleAbierto(capturaEquipoId);
    try { await cargarInventario(); } catch (_) {}
  } catch (err) {
    mostrarToast(err.message || "Error al guardar el anexo.", "error");
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = htmlOriginal; }
  }
}

function actualizarPreviewCaptura() {
  const eq = capturaEquipoId ? getEquipoById(capturaEquipoId) : null;
  const area = document.getElementById("cap-prev-area");
  const marca = document.getElementById("cap-prev-marca");
  const codigo = document.getElementById("cap-prev-codigo");
  const versiones = document.getElementById("cap-prev-versiones");
  if (area) area.innerText = eq ? (extraerAreaEquipo(eq) || eq.ubicacion || "—") : "—";
  if (marca) marca.innerText = eq ? `${eq.fabricante || "N/D"} / ${eq.modelo || "S/M"}` : "—";
  if (codigo) codigo.innerText = eq ? `${eq.serie || "S/S"} — ${eq.codigo_institucional || eq.codigo_patrimonial || "S/C"}` : "—";
  if (versiones) versiones.innerText = eq ? String(obtenerHistorialCaptura(eq).length) : "0";
}

function renderizarHistorialCapturaUI() {
  const cont = document.getElementById("cap-historial");
  const count = document.getElementById("cap-historial-count");
  if (!cont) return;
  const eq = capturaEquipoId ? getEquipoById(capturaEquipoId) : null;
  const versiones = obtenerHistorialCaptura(eq);
  if (count) count.innerText = `${versiones.length} ${versiones.length === 1 ? "versión" : "versiones"}`;
  cont.innerHTML = eq
    ? renderizarHistorialCaptura(eq)
    : `<div class="cap-empty">Seleccione un equipo para consultar su historial.</div>`;
}

window.cargarEntradaCaptura = (id) => {
  const eq = capturaEquipoId ? getEquipoById(capturaEquipoId) :
    (document.getElementById("select-equipo-informe")?.value
      ? getEquipoById(document.getElementById("select-equipo-informe").value) : null);
  if (!eq) return;
  const version = (eq.historial_anexos || []).find(v => String(v.id) === String(id));
  if (!version) return;

  capturaEquipoId = String(eq.id);
  capturaAnexoActiva = version.anexo;
  capturaRegistroCargado = version;
  const capSel = document.getElementById("cap-select-equipo");
  if (capSel && Array.from(capSel.options).some(o => o.value === String(eq.id))) capSel.value = String(eq.id);
  renderizarTabsCaptura();
  renderizarFormularioCapturaActual();
  const capTab = document.getElementById("tab-captura-anexos");
  if (!capTab?.classList.contains("active")) {
    cambiarPestana("tab-captura-anexos");
  }
  mostrarToast(`Versión del ${version.fecha} cargada. Al guardar se creará una nueva actualización fechada.`);
};

window.filtrarHistorialInformes = (clave, btnEl = null) => {
  filtroHistorialInformes = clave || null;
  document.querySelectorAll("#inf-historial-filtros .cap-tab-btn").forEach(b => {
    b.classList.toggle("active", b.getAttribute("data-filtro") === String(filtroHistorialInformes || "todos"));
  });
  if (btnEl) btnEl.classList.add("active");
  renderizarHistorialInformes();
};

function renderizarHistorialInformes() {
  const cont = document.getElementById("inf-historial-anexos");
  const filtros = document.getElementById("inf-historial-filtros");
  const count = document.getElementById("inf-historial-count");
  const subtitulo = document.getElementById("inf-historial-subtitulo");
  if (!cont) return;

  if (filtros) {
    filtros.innerHTML = `<button type="button" class="cap-tab-btn ${!filtroHistorialInformes ? "active" : ""}"
        data-filtro="todos" onclick="window.filtrarHistorialInformes(null, this)">Todos</button>` +
      CAPTURA_ANEXOS.map(a => `
        <button type="button" class="cap-tab-btn ${filtroHistorialInformes === a.clave ? "active" : ""}"
          data-filtro="${a.clave}" onclick="window.filtrarHistorialInformes('${a.clave}', this)">${a.codigo}</button>
      `).join("");
  }

  const sel = document.getElementById("select-equipo-informe");
  const eq = sel?.value ? getEquipoById(sel.value) : null;
  const versiones = obtenerHistorialCaptura(eq, filtroHistorialInformes);
  if (count) count.innerText = `${versiones.length} ${versiones.length === 1 ? "versión" : "versiones"}`;
  if (subtitulo) {
    subtitulo.innerText = eq
      ? `${eq.codigo_institucional || eq.codigo_patrimonial || "S/C"} — ${eq.nombre}. Versiones ordenadas por fecha de actualización.`
      : "Seleccione un equipo para ver sus anexos organizados por fecha y actualización";
  }
  cont.innerHTML = eq
    ? renderizarHistorialCaptura(eq, { clave: filtroHistorialInformes, compacto: true })
    : `<div class="cap-empty">Seleccione un equipo en “Documentos por Equipo Individual” para ver su historial.</div>`;
}

function renderizarBotonesAnexos() {
  const container = document.getElementById("contenedor-botones-anexos");
  if (!container) return;
  const keys = Object.keys(currentAnexos);
  if (!keys.length) {
    container.innerHTML = `<span style="color: #94a3b8; font-size: 12px;">No hay anexos cargados. Importe un archivo Excel.</span>`;
    return;
  }

  container.innerHTML = keys.map((k, i) => {
    const item = currentAnexos[k];
    const label = item.titulo || item.sheet_name || k;
    const isAct = (activeAnexoClave ? activeAnexoClave === k : i === 0);
    return `<button class="excel-tab-btn ${isAct ? "active" : ""}" onclick="window.verHojaAnexo('${k}', this)">${label}</button>`;
  }).join("");

  const claveInicial = (activeAnexoClave && currentAnexos[activeAnexoClave]) ? activeAnexoClave : keys[0];
  mostrarHojaAnexo(claveInicial);
}

function mostrarHojaAnexo(clave) {
  const esNormativo = !!MAPA_HOJAS_OFICIALES[clave];
  const hoja = currentAnexos[clave];
  if (!esNormativo && !hoja) return;
  activeAnexoClave = clave;

  // Actualizar clases en botones
  document.querySelectorAll(".excel-tab-btn").forEach(b => {
    const isThis = b.getAttribute("onclick")?.includes(`'${clave}'`);
    if (isThis) b.classList.add("active");
    else b.classList.remove("active");
  });

  const titleEl = document.getElementById("titulo-hoja-anexo-activa");
  const descEl = document.getElementById("desc-hoja-anexo-activa");
  const tituloHoja = (esNormativo && MAPA_HOJAS_OFICIALES[clave].titulo)
    || hoja?.titulo || hoja?.sheet_name || clave;
  const descCatalogo = esNormativo
    ? (CATALOGO_ANEXOS_RM0129.find(a => a.clave === clave)?.desc || "")
    : "";
  const descHoja = descCatalogo || hoja?.descripcion || "Formulario y matriz metodológica oficial UGEM / R.M. N° 0129/2026";
  if (titleEl) {
    titleEl.innerText = tituloHoja;
    titleEl.setAttribute("data-tooltip-badge", "");
    titleEl.setAttribute("data-tooltip-title", tituloHoja);
    titleEl.setAttribute("data-tooltip", descHoja);
  }
  if (descEl) descEl.innerText = descHoja;

  const viewport = document.getElementById("excel-viewport");
  if (!viewport) return;

  if (esNormativo) {
    // Previsualización fiel: se construye con los mismos datos y el mismo XML
    // que el botón "Excel" descarga, no con la plantilla vacía original.
    const sel = document.getElementById("select-equipo-informe");
    const eq = sel?.value ? getEquipoById(sel.value) : null;
    const html = htmlPrevisualizacionAnexo(clave, eq);
    viewport.innerHTML = html || `<div style="padding:24px;text-align:center;color:#94a3b8;">No se pudo generar la previsualización del anexo.</div>`;
  } else if (hoja.table_html) {
    viewport.innerHTML = hoja.table_html;
  } else if (Array.isArray(hoja.filas) && hoja.filas.length) {
    const maxCols = Math.max(...hoja.filas.map(r => Array.isArray(r) ? r.length : 0));
    const rowsHtml = hoja.filas.map((row, ri) => {
      const isHeader = ri < 2;
      const tag = isHeader ? "th" : "td";
      const cells = [];
      for (let c = 0; c < maxCols; c++) {
        const val = (row && row[c] != null) ? row[c] : "";
        cells.push(`<${tag}>${val}</${tag}>`);
      }
      return `<tr>${cells.join("")}</tr>`;
    }).join("");
    viewport.innerHTML = `<table><tbody>${rowsHtml}</tbody></table>`;
  } else {
    viewport.innerHTML = `<div style="padding: 24px; text-align: center; color: #94a3b8;">La hoja seleccionada está vacía.</div>`;
  }

  // Enriquecer encabezados reconocibles de Excel con descripciones emergentes
  enriquecerTooltipsTablaExcel(viewport);

  // Contar filas y columnas
  const trs = viewport.querySelectorAll("tr");
  const rowCount = trs.length;
  const colCount = trs[0] ? trs[0].children.length : 0;
  const badgeEl = document.getElementById("anexo-stats-badge");
  if (badgeEl) badgeEl.innerText = `${rowCount} filas × ${colCount} cols`;

  // Limpiar buscador
  const searchInp = document.getElementById("input-buscar-anexo");
  if (searchInp) searchInp.value = "";
}

function filtrarFilasHojaActiva(query) {
  const viewport = document.getElementById("excel-viewport");
  if (!viewport) return;
  const trs = viewport.querySelectorAll("tr");
  if (!trs.length) return;

  const q = (query || "").trim();
  let visibles = 0;

  trs.forEach((tr, idx) => {
    // Mantener siempre visible la fila de título/cabecera (fila 0)
    if (idx === 0 || !q) {
      tr.style.display = "";
      visibles++;
      return;
    }
    const text = tr.innerText;
    if (coincideBusqueda(text, q)) {
      tr.style.display = "";
      visibles++;
    } else {
      tr.style.display = "none";
    }
  });

  const badgeEl = document.getElementById("anexo-stats-badge");
  if (badgeEl) {
    badgeEl.innerText = q ? `${visibles} de ${trs.length} filas` : `${trs.length} filas`;
  }
}

async function procesarArchivoExcelSubido(file) {
  if (!file) return;
  try {
    const { sheetNames, hojas, tablasHtml } = await leerArchivoExcel(file);
    const converted = {};
    sheetNames.forEach(name => {
      converted[name] = {
        sheet_name: name,
        titulo: name,
        descripcion: `Planilla importada desde ${file.name}`,
        filas: hojas[name],
        table_html: tablasHtml ? tablasHtml[name] : null
      };
    });
    currentAnexos = converted;
    saveAnexos(converted);
    activeAnexoClave = sheetNames[0];
    renderizarBotonesAnexos();

    // Cambiar a la pestaña de anexos para ver inmediatamente
    cambiarPestana("tab-anexos");
    mostrarToast(`Archivo '${file.name}' cargado con éxito (${sheetNames.length} hojas) y guardado en almacenamiento persistente.`);
    addAuditLog("Documentación", "Subida de Planilla Anexos", { archivo: file.name, hojas: sheetNames.length });
  } catch (err) {
    mostrarModalAlerta({
      tipo: "danger",
      titulo: "Error al Leer Archivo Excel",
      subtitulo: "Fallo durante la lectura de hojas",
      mensaje: err.message,
      textoBoton: "Aceptar"
    });
  }
}

// ESCENARIOS DEL PAGEM PARA AUDITORÍA (R.M. N° 0129/2026)
function obtenerEvaluadorPagem() {
  const sesion = obtenerSesionActiva();
  return sesion ? `${sesion.nombre} (${sesion.etiquetaRol || sesion.rol})` : "Unidad de Ingeniería Biomédica";
}

function obtenerParametrosPagemDesdeUI() {
  const valor = (id) => (document.getElementById(id)?.value ?? "").toString().trim();
  return {
    factorReemplazo: valor("in-factor-reemplazo") || 1.15,
    factorInflacion: valor("in-factor-inflacion") || 1.05,
    tipoCambioUsd: valor("in-tipo-cambio-usd") || 0,
    fuenteFactorReemplazo: valor("pagem-fuente-parametros"),
    fechaTipoCambio: valor("pagem-fecha-tipo-cambio"),
    fuenteFinanciamiento: valor("pagem-fuente-financiamiento") || "Sin definir",
    partidaPresupuestaria: valor("pagem-partida-presupuestaria"),
    justificacionRiesgo: valor("pagem-justificacion"),
    alternativaSeleccionada: valor("pagem-alternativa") || "Sin evaluar",
    criterioBajaTabla13: valor("pagem-criterio-baja") || "No documentado",
    informeTecnicoBaja: !!document.getElementById("pagem-informe-baja")?.checked,
    responsableParametros: obtenerEvaluadorPagem()
  };
}

function calcularEscenarioDesdeUI() {
  const area = document.getElementById("in-presupuesto-area")?.value || "";
  return calcularEscenarioPagem({
    equipos: getEquipos(),
    evaluaciones: getEvaluaciones(),
    parametros: obtenerParametrosPagemDesdeUI(),
    area
  });
}

window.seleccionarAreaPresupuesto = (areaName) => {
  const selArea = document.getElementById("in-presupuesto-area");
  if (!selArea) return;
  const opcion = Array.from(selArea.options).find(o => areaCorresponde(o.value, areaName));
  const valorArea = opcion ? opcion.value : areaName;
  selArea.value = selArea.value === valorArea ? "" : valorArea;
  actualizarSimulacionPresupuesto();
};

function actualizarSimulacionPresupuesto() {
  const escenario = calcularEscenarioDesdeUI();
  const selArea = document.getElementById("in-presupuesto-area");
  const t = escenario.totales;
  const tcUsd = escenario.parametros.tipoCambioUsd;
  const areaActiva = escenario.area;

  if (selArea) {
    const areaActivaPrev = selArea.value;
    const nombresAlpha = escenario.areasHospital.map(a => a.area).sort((a, b) => a.localeCompare(b, "es"));
    selArea.replaceChildren();
    selArea.appendChild(new Option("Todas las áreas (Hospital completo)", ""));
    nombresAlpha.forEach(nombre => selArea.appendChild(new Option(nombre, nombre)));
    const canon = areaActivaPrev
      ? nombresAlpha.find(n => areaCorresponde(n, areaActivaPrev))
      : "";
    selArea.value = canon || "";
  }

  const fmtBs = (v) => `Bs. ${Math.round(v).toLocaleString("es-BO")}`;
  const fmtUsd = (v) => tcUsd > 0 ? `$us ${Math.round(v / tcUsd).toLocaleString("en-US")}` : "—";
  const fmtPct = (v, total) => total > 0 ? `${((v / total) * 100).toFixed(1)}%` : "0.0%";
  const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.innerText = val; };

  setTxt("pres-val-g1", fmtBs(t.G1.monto));
  setTxt("pres-val-g2", fmtBs(t.G2.monto));
  setTxt("pres-val-g3", fmtBs(t.G3.monto));
  setTxt("pres-val-mantenimiento", fmtBs(t.mantenimiento));
  setTxt("pres-val-total", fmtBs(t.totalReposicion));
  setTxt("pres-val-pagem", fmtBs(t.totalPagem));

  setTxt("pres-cnt-g1", String(t.G1.cantidad));
  setTxt("pres-cnt-g2", String(t.G2.cantidad));
  setTxt("pres-cnt-g3", String(t.G3.cantidad));
  setTxt("pres-cnt-mantenimiento", String(t.equipos));
  setTxt("pres-cnt-total", String(t.G1.cantidad + t.G2.cantidad + t.G3.cantidad));
  setTxt("pres-cnt-pagem", String(t.equipos));

  setTxt("pres-usd-g1", fmtUsd(t.G1.monto));
  setTxt("pres-usd-g2", fmtUsd(t.G2.monto));
  setTxt("pres-usd-g3", fmtUsd(t.G3.monto));
  setTxt("pres-usd-mantenimiento", fmtUsd(t.mantenimiento));
  setTxt("pres-usd-total", fmtUsd(t.totalReposicion));
  setTxt("pres-usd-pagem", fmtUsd(t.totalPagem));

  setTxt("pres-pct-g1", fmtPct(t.G1.monto, t.totalReposicion));
  setTxt("pres-pct-g2", fmtPct(t.G2.monto, t.totalReposicion));
  setTxt("pres-pct-g3", fmtPct(t.G3.monto, t.totalReposicion));
  setTxt("pres-pct-mantenimiento", "—");
  setTxt("pres-pct-total", fmtPct(t.totalReposicion, t.totalReposicion));

  const totalReposicion = t.totalReposicion || 1;
  [["pres-bar-g1", t.G1.monto], ["pres-bar-g2", t.G2.monto], ["pres-bar-g3", t.G3.monto]].forEach(([id, val]) => {
    const bar = document.getElementById(id);
    if (bar) bar.style.width = `${(val / totalReposicion) * 100}%`;
  });

  setTxt("pres-alcance-meta", areaActiva ? `Alcance: ${areaActiva}` : "Alcance: Hospital completo");
  const descG1 = document.getElementById("inf-desc-excel-g1");
  if (descG1) {
    descG1.innerText = areaActiva
      ? `Matriz G1 del área "${areaActiva}". ${t.aptos.cantidad} equipo(s) tienen evidencia completa para dictamen.`
      : `Matriz G1 de todo el hospital. ${t.aptos.cantidad} equipo(s) tienen evidencia completa para dictamen.`;
  }

  const btnReset = document.getElementById("btn-pres-reset-area");
  if (btnReset) btnReset.style.display = areaActiva ? "inline-flex" : "none";

  const dictamen = document.getElementById("pres-dictamen");
  if (dictamen) {
    const sinEvidencia = t.noAptos.cantidad;
    dictamen.classList.toggle("is-apto", sinEvidencia === 0 && t.equipos > 0);
    dictamen.textContent = `BORRADOR NO OFICIAL · ${t.oficiales} evaluación(es) oficial(es) y ${t.estimados} estimación(es) automática(s). ` +
      `${sinEvidencia} equipo(s) con proyección requieren evidencia antes de aprobar reposición; ${t.aptos.cantidad} están aptos para dictamen. ` +
      `Mantenimiento anual normativo: ${fmtBs(t.mantenimiento)}. La congelación registra la evidencia; no la aprueba.`;
  }

  const contenedorAvisos = document.getElementById("pres-advertencias");
  if (contenedorAvisos) {
    contenedorAvisos.replaceChildren();
    escenario.advertencias.forEach(av => {
      const chip = document.createElement("span");
      chip.className = "pagem-advertencia-chip";
      const etiqueta = document.createElement("span");
      etiqueta.textContent = ETIQUETAS_ADVERTENCIA[av.codigo] || av.etiqueta || av.codigo;
      const cantidad = document.createElement("strong");
      cantidad.textContent = ` ${av.equipos}`;
      chip.append(etiqueta, cantidad);
      contenedorAvisos.appendChild(chip);
    });
    if (!escenario.advertencias.length) {
      const chip = document.createElement("span");
      chip.className = "pagem-advertencia-chip";
      chip.textContent = "Sin advertencias de evidencia en el alcance seleccionado.";
      contenedorAvisos.appendChild(chip);
    }
  }

  const tbodyAreas = document.getElementById("tbody-presupuesto-areas");
  if (tbodyAreas) {
    tbodyAreas.replaceChildren();
    const areas = escenario.areasHospital;
    const totalHospital = areas.reduce((acc, a) => acc + a.totalPagem, 0) || 1;
    if (!areas.length) {
      const fila = document.createElement("tr");
      const celda = document.createElement("td");
      celda.colSpan = 8;
      celda.style.cssText = "text-align:center;padding:18px;color:#6b7280;";
      celda.textContent = "No hay equipos para proyectar el PAGEM.";
      fila.appendChild(celda);
      tbodyAreas.appendChild(fila);
    } else {
      areas.forEach(a => {
        const fila = document.createElement("tr");
        fila.className = `inf-area-row${areaCorresponde(a.area, areaActiva) ? " is-selected" : ""}`;
        fila.title = "Clic para enfocar el escenario en esta área";
        fila.addEventListener("click", () => window.seleccionarAreaPresupuesto(a.area));

        const celdas = [
          a.area,
          String(a.equipos),
          fmtBs(a.G1.monto),
          fmtBs(a.G2.monto),
          fmtBs(a.G3.monto),
          fmtBs(a.totalPagem),
          `${((a.totalPagem / totalHospital) * 100).toFixed(1)}%`,
          ""
        ];
        celdas.forEach((texto, i) => {
          const celda = document.createElement("td");
          if (i > 0) celda.style.textAlign = "right";
          if (i === 0) {
            const strong = document.createElement("strong");
            strong.textContent = texto;
            celda.appendChild(strong);
          } else if (i === 5) {
            const strong = document.createElement("strong");
            strong.textContent = texto;
            celda.appendChild(strong);
          } else if (i === 7) {
            const badge = document.createElement("span");
            const conflictivo = a.esNoClinica || a.cantidadNoApta > 0;
            badge.className = conflictivo ? "pagem-badge-evidencia" : "pagem-badge-apto";
            badge.textContent = a.esNoClinica ? "Confirmar uso clínico" : a.cantidadNoApta > 0 ? `${a.cantidadNoApta} sin evidencia` : "Apto";
            celda.style.textAlign = "left";
            celda.appendChild(badge);
          } else {
            celda.textContent = texto;
          }
          fila.appendChild(celda);
        });
        tbodyAreas.appendChild(fila);
      });
    }
  }
}

function renderizarEscenariosPagemGuardados() {
  const contenedor = document.getElementById("pagem-escenarios-guardados");
  if (!contenedor) return;
  const registros = getEscenariosPagem();
  contenedor.replaceChildren();
  if (!registros.length) {
    const vacio = document.createElement("div");
    vacio.className = "pagem-empty";
    vacio.textContent = "Todavía no hay escenarios congelados. Genere un borrador y congélelo para dejar trazabilidad.";
    contenedor.appendChild(vacio);
    return;
  }

  registros.forEach(registro => {
    const item = document.createElement("div");
    item.className = "pagem-escenario-item";

    const id = document.createElement("div");
    const idFuerte = document.createElement("strong");
    idFuerte.textContent = registro.id;
    const idNota = document.createElement("small");
    idNota.textContent = `Huella: ${registro.hashDatos || "—"}`;
    id.append(idFuerte, idNota);

    const detalle = document.createElement("div");
    const detalleFuerte = document.createElement("strong");
    detalleFuerte.textContent = registro.resumen?.area || "Hospital completo";
    const detalleNota = document.createElement("small");
    detalleNota.textContent = `${registro.fechaISO} · ${registro.evaluador || "Sin responsable registrado"} · ` +
      `${registro.resumen?.equipos || 0} equipos (${registro.resumen?.oficiales || 0} oficiales / ${registro.resumen?.estimados || 0} estimados)`;
    detalle.append(detalleFuerte, detalleNota);

    const montos = document.createElement("div");
    const montoFuerte = document.createElement("strong");
    montoFuerte.textContent = `Bs. ${Math.round(registro.resumen?.pagem || 0).toLocaleString("es-BO")}`;
    const montoNota = document.createElement("small");
    montoNota.textContent = `${registro.resumen?.aptos || 0} aptos · ${registro.resumen?.noAptos || 0} requieren evidencia`;
    montos.append(montoFuerte, montoNota);

    const boton = document.createElement("button");
    boton.type = "button";
    boton.className = "btn btn-sm";
    boton.textContent = "Ver dictamen";
    boton.addEventListener("click", () => window.verDictamenEscenario(registro.id));

    item.append(id, detalle, montos, boton);
    contenedor.appendChild(item);
  });
}

function congelarEscenarioPagem() {
  if (!tieneNivelEditor()) {
    mostrarToast("Solo el personal con permisos de edición puede congelar escenarios.", "warning");
    return;
  }

  try {
    const escenario = calcularEscenarioDesdeUI();
    const registros = getEscenariosPagem();
    const hoy = new Date().toISOString().slice(0, 10);
    const seq = registros.filter(r => (r.fechaISO || "").slice(0, 10) === hoy).length + 1;
    const registro = crearRegistroEscenario(escenario, {
      evaluador: obtenerEvaluadorPagem(),
      notas: "Escenario congelado desde la vista del PAGEM; no constituye aprobación de compra.",
      secuencia: seq,
      id: generarIdEscenario(hoy, seq)
    });

    if (!guardarEscenarioPagem(registro)) {
      throw new Error("No se pudo guardar el escenario congelado.");
    }

    addAuditLog(
      "PAGEM / Planificación",
      "Escenario congelado para auditoría",
      `${registro.id} | ${registro.resumen.area} | ${registro.resumen.equipos} equipos | ` +
      `${Math.round(registro.resumen.pagem)} Bs. | huella ${registro.hashDatos} | ` +
      `${registro.resumen.noAptos} requieren evidencia`
    );

    renderizarEscenariosPagemGuardados();
    mostrarToast(`Escenario ${registro.id} congelado con huella de datos ${registro.hashDatos}.`);
  } catch (err) {
    mostrarToast(err.message || "Error al congelar el escenario.", "error");
  }
}

window.verDictamenEscenario = (id) => {
  const registro = getEscenariosPagem().find(r => r.id === id);
  if (!registro) {
    mostrarToast("No se encontró el escenario congelado.", "warning");
    return;
  }
  try {
    const res = generarInformeEjecutivoPresupuestoPDF({
      escenarioCongelado: registro,
      evaluador: registro.evaluador
    });
    mostrarToast(`Dictamen ${registro.id} generado (${res.totalEquipos} equipos).`);
  } catch (err) {
    mostrarToast(err.message || "Error al generar el dictamen del escenario.", "error");
  }
};

window.actualizarSimulacionPresupuesto = actualizarSimulacionPresupuesto;

// TOAST
function mostrarToast(msg, tipo = "info") {
  const t = document.getElementById("toast");
  if (!t) return;
  t.innerText = msg;
  t.classList.remove("toast-warning", "toast-error");
  if (tipo === "warning" || tipo === "error") t.classList.add(`toast-${tipo}`);
  t.setAttribute("role", "status");
  t.style.display = "block";
  clearTimeout(t._toastTimer);
  t._toastTimer = setTimeout(() => { t.style.display = "none"; }, 3200);
}

// Funciones globales para botones inline
window.verHojaAnexo = (clave, btn) => {
  document.querySelectorAll(".excel-tab-btn").forEach(b => b.classList.remove("active"));
  btn?.classList.add("active");
  mostrarHojaAnexo(clave);
};

window.cargarEnCalculadora = (id) => {
  cambiarPestana("tab-calculadora");
  const inpBuscar = document.getElementById("calc-buscar-equipo");
  if (inpBuscar && inpBuscar.value) {
    inpBuscar.value = "";
    poblarSelectAnalizador(getEquipos(), "", false);
  }
  const sel = document.getElementById("calc-select-equipo");
  if (sel) {
    sel.value = String(id);
    cargarEquipoEnCamposCalculadora(id);
  }
};

window.cargarCasoOficialSlide18 = function() {
  const sel = document.getElementById("calc-select-equipo");
  if (sel) sel.value = "";
  currentOfficialCalcBaseline = null;
  const justInput = document.getElementById("calc-justificacion-manual");
  if (justInput) justInput.value = "";
  actualizarContextoEquipoAnalizador(null, true);
  actualizarBotonesSecuenciaAnalizador();

  document.getElementById("in-ndr").value = "0";
  document.getElementById("in-trh").value = "0";
  document.getElementById("in-fh").value = "1";
  document.getElementById("in-trh-rep").value = "1";
  document.getElementById("in-ca").value = "28000";
  document.getElementById("in-ct").value = "5880";
  document.getElementById("in-d").value = "0.01";
  document.getElementById("in-er").value = "14";
  document.getElementById("in-ev").value = "15";
  const vm = document.getElementById("in-vu-manual");
  if (vm) vm.value = "";
  document.getElementById("in-funcion").value = "2";
  document.getElementById("in-riesgo").value = "1";
  document.getElementById("in-mantenimiento").value = "3";
  document.getElementById("in-ea").value = "0";

  calculadoraModoEdicionManual = false;
  aplicarEstadoBloqueoCampos(false);
  actualizarBarraEstadoCalculadora(null, false, true);
  ejecutarCalculoEnVivo();
  mostrarToast("Caso oficial cargado: REB = 0.9954 (Grupo 2 - Reemplazo en el próximo año)");
};

window.editarEquipo = (id) => {
  if (!tieneNivelEditor()) {
    mostrarModalAlerta({
      tipo: "warning",
      titulo: "Acceso Denegado",
      subtitulo: "Nivel de Editor Requerido",
      mensaje: "Su perfil actual no tiene nivel de Editor (Editable). No tiene autorización para modificar los datos de los equipos.",
      textoBoton: "Entendido"
    });
    return;
  }
  const eq = getEquipoById(id);
  if (eq) abrirModalEquipo(eq);
};

export function abrirModalEliminar(id) {
  const eq = getEquipoById(id);
  if (!eq) {
    mostrarToast("No se encontró el equipo seleccionado.");
    return;
  }

  if (!puedeEliminarEquipos()) {
    mostrarModalAlerta({
      tipo: "warning",
      titulo: "Acceso Denegado",
      subtitulo: "Permisos Insuficientes",
      mensaje: "Solo los perfiles con edición completa o administración pueden dar de baja equipos.",
      textoBoton: "Entendido"
    });
    return;
  }

  // Solicitar Clave de Seguridad para autorizar la eliminación del equipo
  solicitarAutorizacionSeguridadParaEliminar(eq.id);
}

async function procederConModalEliminar(eq) {
  equipoAEliminarId = eq.id;

  const nomEl = document.getElementById("confirm-del-nombre");
  if (nomEl) nomEl.innerText = eq.nombre || "Equipo";

  const codEl = document.getElementById("confirm-del-codigo");
  if (codEl) codEl.innerText = eq.codigo_patrimonial ? `[${eq.codigo_patrimonial}]` : "";

  const detallesEl = document.getElementById("confirm-del-detalles");
  if (detallesEl) {
    const costo = parsearCostoMoneda(eq.costo_adquisicion);
    const ant = obtenerAntiguedadNumero(eq);
    detallesEl.innerHTML = `
      <div><strong>Marca:</strong> ${eq.fabricante || "N/D"}</div>
      <div><strong>Modelo:</strong> ${eq.modelo || "S/M"}</div>
      <div><strong>Serie:</strong> ${eq.serie || "S/S"}</div>
      <div><strong>Antigüedad:</strong> ${ant} años</div>
      <div><strong>Costo CA:</strong> Bs. ${costo.toLocaleString()}</div>
      <div><strong>Ubicación:</strong> ${eq.ubicacion || "Hospital"}</div>
    `;
  }

  const modal = document.getElementById("modal-confirmar-eliminar");
  if (modal) modal.style.display = "flex";
}

export function cerrarModalEliminar() {
  equipoAEliminarId = null;
  const modal = document.getElementById("modal-confirmar-eliminar");
  if (modal) modal.style.display = "none";
}

export async function ejecutarEliminacion() {
  if (equipoAEliminarId == null) return;
  const ok = await deleteEquipo(equipoAEliminarId);
  cerrarModalEliminar();
  cargarInventario();
  actualizarSimulacionPresupuesto();
  if (ok) {
    mostrarToast("Equipo eliminado con éxito del inventario.");
  } else {
    mostrarToast("El inventario fue actualizado.");
  }
}

window.abrirModalEliminar = abrirModalEliminar;
window.cerrarModalEliminar = cerrarModalEliminar;
window.borrarEquipo = abrirModalEliminar;

window.descargarPDF = (id) => {
  try {
    const sesion = obtenerSesionActiva();
    const evaluador = sesion ? `${sesion.nombre} (${sesion.etiquetaRol})` : "Ing. Biomédico Evaluador";
    generarInformeIndividualPDF(id, null, evaluador);
    mostrarToast("Descargando informe individual en PDF...");
  } catch (err) {
    mostrarToast(err.message);
  }
};

// ==========================================================================
// FICHA TÉCNICA DETALLADA DEL EQUIPO (MODAL DETALLE)
// ==========================================================================
export function verDetalleEquipo(id) {
  const eq = getEquipoById(id);
  if (!eq) {
    mostrarToast("No se encontró el equipo seleccionado.");
    return;
  }
  detalleEquipoIdActual = String(eq.id);

  const evals = getEvaluaciones(eq.id);
  const ultimaEval = evals.length ? evals[evals.length - 1] : null;

  const autoReb = calcularRebAutomaticoEquipo(eq);
  const rebVal = autoReb?.reb_resultado ?? eq.reb_resultado ?? ultimaEval?.reb_resultado;
  const rebNum = rebVal != null ? Number(rebVal).toFixed(4) : "—";
  const grp = autoReb?.grupo_prioridad || eq.grupo_prioridad || ultimaEval?.grupo_prioridad || "G2";
  const nombrePrioridad = autoReb?.prioridad_nombre || eq.prioridad_nombre || ultimaEval?.prioridad_nombre || `Grupo ${grp}`;
  const accionPrioridad = autoReb?.prioridad_accion || eq.prioridad_accion || ultimaEval?.prioridad_accion || "Revisión programada";
  const esEstimado = autoReb ? autoReb.es_estimado : (eq.es_estimado ?? true);
  const esModificado = !!eq.es_modificado_manual || !!ultimaEval?.es_modificado_manual;

  const antER = obtenerAntiguedadNumero(eq);
  const vidaUtil = Number(eq.vida_util_estimada) || 10;
  const costoNum = parsearCostoMoneda(eq.costo_adquisicion);
  const depreciacionCA = calcularValorDepreciadoEquipo(eq);
  const fotosEquipo = fotosDelEquipo(eq);

  const pctVidaUtil = Math.min(100, Math.round((antER / vidaUtil) * 100));
  let colorBarraVida = "#10b981"; // verde
  if (pctVidaUtil >= 100) colorBarraVida = "#ef4444"; // rojo
  else if (pctVidaUtil >= 75) colorBarraVida = "#f59e0b"; // ámbar

  // Estado operativo
  const estadoOp = eq.estado_operativo || "A: Operativo";
  let badgeEstadoClass = "badge-op-a";
  if (estadoOp.startsWith("B")) badgeEstadoClass = "badge-op-b";
  else if (estadoOp.startsWith("C")) badgeEstadoClass = "badge-op-c";

  // Badge Prioridad
  const badgePrioridadHtml = `
    <div style="display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap;">
      <span class="badge-priority badge-${grp}">${grp}</span>
      ${esModificado ? `<span class="badge-manual" title="El cálculo REB de este equipo fue modificado manualmente por el evaluador">Modificado Manualmente</span>` : (esEstimado ? `<span class="badge-estimado" title="Cálculo automático preliminar por falta de documentación completa (Anexos UGEM)">Estimado</span>` : '')}
    </div>
  `;

  // Encabezado del modal
  const nomEl = document.getElementById("modal-detalle-nombre");
  if (nomEl) nomEl.innerText = eq.nombre || "Equipo Biomédico";

  const codEl = document.getElementById("modal-detalle-cod-pat");
  const codVal = eq.codigo_institucional || eq.codigo_patrimonial;
  if (codEl) codEl.innerText = codVal && codVal !== "S/C" ? `Cód. Institucional: ${codVal}` : "Sin código institucional";

  const badgeOpEl = document.getElementById("modal-detalle-badge-op");
  if (badgeOpEl) {
    badgeOpEl.innerText = estadoOp;
    badgeOpEl.className = `badge-status ${badgeEstadoClass}`;
  }

  const badgeRebEl = document.getElementById("modal-detalle-badge-reb");
  if (badgeRebEl) badgeRebEl.innerHTML = badgePrioridadHtml;

  // Cuerpo del modal
  const contenedorBody = document.getElementById("modal-detalle-body-content");
  if (contenedorBody) {
    contenedorBody.innerHTML = `
      ${esModificado ? `
        <div style="background: #fdf2f8; border: 1.5px solid #fbcfe8; border-radius: 8px; padding: 10px 14px; margin-bottom: 14px; display: flex; align-items: center; gap: 10px;">
          <span style="display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: 50%; background: #fce7f3; color: #9d174d; flex-shrink: 0;">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
              <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
              <line x1="12" y1="9" x2="12" y2="13"></line>
              <line x1="12" y1="17" x2="12.01" y2="17"></line>
            </svg>
          </span>
          <div>
            <strong style="color: #9d174d; font-size: 12px; display: block;">AUDITORÍA BIOMÉDICA: Cálculo REB Modificado Manualmente</strong>
            <span style="font-size: 11px; color: #831843;">Los parámetros cuantitativos de este equipo fueron calibrados de forma manual por el evaluador, prevaleciendo sobre el cálculo automático derivado.</span>
          </div>
        </div>
      ` : ''}
      <!-- FOTOGRAFÍAS DEL EQUIPO BIOMÉDICO (ANEXO 5) -->
      <div class="detail-photo-card" style="margin-bottom: 14px; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px 16px; box-shadow: 0 1px 3px rgba(0,0,0,0.04);">
        ${fotosEquipo.length ? `
          <div style="display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 12px; margin-bottom: 12px;">
            <div>
              <div style="display: flex; align-items: center; gap: 6px; margin-bottom: 4px; flex-wrap: wrap;">
                <span style="background: #ecfdf5; color: #166534; font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 4px; border: 1px solid #bbf7d0;">✓ ${fotosEquipo.length} Fotografía${fotosEquipo.length === 1 ? '' : 's'} Registrada${fotosEquipo.length === 1 ? '' : 's'}</span>
                <span style="font-size: 11px; color: #64748b;">La primera foto subida es la principal (Anexo 5 / Ficha Técnica)</span>
              </div>
              <strong style="font-size: 14px; color: #0f172a; display: block; margin-bottom: 2px;">${eq.nombre || 'Equipo Biomédico'}</strong>
              <span style="font-size: 12px; color: #475569;">${eq.fabricante || 'Fabricante'} • Modelo: ${eq.modelo || 'S/M'} • Serie: ${eq.serie || 'S/S'}</span>
            </div>
            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
              <label class="btn btn-sm btn-primary" style="display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; cursor: pointer; margin: 0; background: #980433; border-color: #7b0228;">
                <span style="font-size: 15px; line-height: 1;">＋</span>
                <span>Agregar más fotos</span>
                <input type="file" accept="image/*" multiple style="display: none;" onchange="window.agregarFotosEquipo('${eq.id}', this)" />
              </label>
              <label class="btn btn-sm" style="display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; cursor: pointer; margin: 0;">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path>
                  <circle cx="12" cy="13" r="4"></circle>
                </svg>
                <span>Cambiar foto principal</span>
                <input type="file" accept="image/*" style="display: none;" onchange="window.cambiarFotoEquipoManual('${eq.id}', this)" />
              </label>
            </div>
          </div>
          <div style="display: flex; gap: 10px; flex-wrap: wrap;">
            ${fotosEquipo.map((foto, idx) => `
              <div style="position: relative; width: 96px;">
                <div style="position: relative; cursor: pointer; border-radius: 8px; overflow: hidden; border: ${idx === 0 ? '2px solid #16a34a' : '1.5px solid #cbd5e1'}; box-shadow: 0 2px 6px rgba(0,0,0,0.08);" onclick="window.ampliarFotoEquipo('${eq.id}', ${idx})" title="Clic para ampliar fotografía">
                  <img src="${foto}" alt="${eq.nombre || 'Equipo'} - Foto ${idx + 1}" style="width: 96px; height: 96px; object-fit: cover; display: block;" />
                  <div style="position: absolute; inset: 0; background: rgba(0,0,0,0.25); opacity: 0; transition: opacity 0.2s ease; display: flex; align-items: center; justify-content: center; color: white;" onmouseover="this.style.opacity='1'" onmouseout="this.style.opacity='0'">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                      <circle cx="11" cy="11" r="8"></circle>
                      <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                      <line x1="11" y1="8" x2="11" y2="14"></line>
                      <line x1="8" y1="11" x2="14" y2="11"></line>
                    </svg>
                  </div>
                </div>
                ${idx === 0
                  ? `<span style="display: block; margin-top: 4px; text-align: center; font-size: 10px; font-weight: 700; color: #166534;">Principal · Anexo 5</span>`
                  : `<button type="button" class="btn btn-sm" onclick="window.eliminarFotoEquipo('${eq.id}', ${idx})" title="Eliminar esta foto adicional" style="position: absolute; top: 4px; right: 4px; width: 22px; height: 22px; padding: 0; line-height: 1; border-radius: 50%; background: rgba(185,28,28,0.9); color: white; border: none; cursor: pointer;">&times;</button>
                     <span style="display: block; margin-top: 4px; text-align: center; font-size: 10px; color: #64748b;">Foto ${idx + 1}</span>`}
              </div>
            `).join('')}
          </div>
        ` : `
          <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; background: #f8fafc; border: 1.5px dashed #cbd5e1; border-radius: 8px; padding: 12px 14px;">
            <div style="display: flex; align-items: center; gap: 12px;">
              <span style="width: 48px; height: 48px; border-radius: 8px; background: #e2e8f0; display: inline-flex; align-items: center; justify-content: center; color: #64748b; flex-shrink: 0;">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
                  <circle cx="8.5" cy="8.5" r="1.5"></circle>
                  <polyline points="21 15 16 10 5 21"></polyline>
                </svg>
              </span>
              <div>
                <strong style="font-size: 13px; color: #334155;">Sin fotografía registrada</strong>
                <p style="margin: 2px 0 0 0; font-size: 11.5px; color: #64748b;">
                  Puede subir varias fotos a la vez. La primera que suba será la foto principal de la ficha técnica (Anexo 5).
                </p>
              </div>
            </div>
            <label class="btn btn-sm btn-primary" style="display: inline-flex; align-items: center; gap: 6px; font-size: 11.5px; cursor: pointer; margin: 0; background: #980433; border-color: #7b0228;">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                <polyline points="17 8 12 3 7 8"></polyline>
                <line x1="12" y1="3" x2="12" y2="15"></line>
              </svg>
              <span>+ Subir Fotografías</span>
              <input type="file" accept="image/*" multiple style="display: none;" onchange="window.agregarFotosEquipo('${eq.id}', this)" />
            </label>
          </div>
        `}
      </div>

      <!-- KPIS DESTACADOS -->
      <div class="detail-kpi-grid">
        <div class="detail-kpi-item" data-tooltip-title="¿Qué es el Índice REB?" data-tooltip="Calificación oficial de Baja y Reemplazo (REB = SM + C + VU + R). Valores > 1.0 indican reemplazo urgente; 'Estimado' significa que aún faltan anexos históricos.">
          <span class="detail-kpi-label" data-tooltip-badge data-tooltip-title="Índice REB" data-tooltip="Métrica de priorización UGEM / R.M. N° 0129/2026 según soporte, costos, vida útil y riesgo clínico.">Índice REB ${esEstimado ? '<small style="color: #92400e; font-weight: 700; margin-left: 4px;">(Estimado)</small>' : ''}</span>
          <strong class="detail-kpi-value ${rebNum ? (Number(rebNum) > 1.0 ? 'text-danger' : Number(rebNum) >= 0.75 ? 'text-warning' : 'text-success') : ''}">
            ${rebNum !== null ? rebNum : '—'}
          </strong>
          <span class="detail-kpi-sub">${nombrePrioridad} ${esEstimado ? '• Documentación pendiente' : '• Documentación completa'}</span>
        </div>
        <div class="detail-kpi-item" data-tooltip-title="Costo de Adquisición (CA)" data-tooltip="Valor original de compra o reposición registrado en Activos Fijos. Sirve para validar el umbral legal del 50% en reparaciones.">
          <span class="detail-kpi-label" data-tooltip-badge data-tooltip-title="Costo Adquisición (CA)" data-tooltip="Precio patrimonial registrado en Bolivianos [Bs] del equipo médico.">Costo Adquisición (CA)</span>
          <strong class="detail-kpi-value" style="color: var(--primary);">Bs. ${costoNum.toLocaleString()}</strong>
          <span class="detail-kpi-sub">Costo original registrado</span>
          <span class="detail-kpi-sub" title="Estimación lineal: 12,5% anual durante ${depreciacionCA.anios} año(s), tomando como base ${depreciacionCA.fuente}. Se aplica un mínimo de Bs. 1. No equivale al valor de mercado.">
            Valor actual estimado: ${depreciacionCA.valor == null ? "N/D" : `Bs. ${depreciacionCA.valor.toLocaleString("es-BO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          </span>
        </div>
        <div class="detail-kpi-item" data-tooltip-title="Antigüedad (ER) vs Vida Útil (EV)" data-tooltip="Compara los años reales transcurridos desde la fabricación/instalación frente a la esperanza de vida normativa (${pctVidaUtil}% transcurrida).">
          <span class="detail-kpi-label" data-tooltip-badge data-tooltip-title="Antigüedad vs Vida Útil" data-tooltip="Relación ER / EV que alimenta la rama de Vida Útil (VU) en el cálculo REB.">Antigüedad vs Vida Útil</span>
          <strong class="detail-kpi-value">${antER} / ${vidaUtil} años</strong>
          <div class="detail-progress-wrap" data-tooltip-title="Desgaste de Vida Útil" data-tooltip="${pctVidaUtil}% de vida útil estimada transcurrida">
            <div class="detail-progress-bar" style="width: ${pctVidaUtil}%; background-color: ${colorBarraVida};"></div>
          </div>
        </div>
      </div>

      <!-- SECCIÓN 1: IDENTIFICACIÓN Y UBICACIÓN CLÍNICA -->
      <div class="detail-section-card">
        <details open class="mobile-detail-details">
        <summary class="mobile-section-summary"><h4 class="detail-section-title" style="margin:0;">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path>
            <circle cx="12" cy="10" r="3"></circle>
          </svg>
          Identificación Institucional & Ubicación
        </h4></summary>
        ${(() => {
          const paisFabricacion = eq.pais_fabricacion || eq.paisFabricacion || eq.pais || "No registrado";
          const fechaAdquisicionRaw = eq.fecha_adquisicion || eq.fecha_compra || eq.fecha_compra_adquisicion || "";
          let fechaAdquisicion = "No registrada";
          if (fechaAdquisicionRaw) {
            const fechaISO = normalizarFechaISO(fechaAdquisicionRaw, { modoFecha: true });
            fechaAdquisicion = fechaISO
              ? (() => { const [y, m, d] = fechaISO.split("-").map(Number); return new Date(y, m - 1, d).toLocaleDateString("es-BO", { year: "numeric", month: "long", day: "numeric" }); })()
              : String(fechaAdquisicionRaw);
          }
          const voltajeValor = eq.voltaje_valor ?? eq.voltaje_entrada ?? eq.voltaje ?? eq.voltaje_entrada_v ?? "";
          const voltajeUnidad = eq.voltaje_unidad || eq.unidad_voltaje || "";
          const voltaje = voltajeValor !== "" && voltajeValor != null
            ? `${voltajeValor} ${voltajeUnidad || (typeof voltajeValor === "string" ? "" : "V")}`.trim()
            : "No registrado";
          const conAccesoriosRaw = eq.con_accesorios ?? eq.tiene_accesorios ?? eq.accesorios_incluidos_confirmados;
          const conAccesorios = conAccesoriosRaw === true || conAccesoriosRaw === "si" || conAccesoriosRaw === "sí" || conAccesoriosRaw === "Sí" || conAccesoriosRaw === "Si" || conAccesoriosRaw === "SI"
            ? "Sí"
            : conAccesoriosRaw === false || conAccesoriosRaw === "no" || conAccesoriosRaw === "No" || conAccesoriosRaw === "NO"
              ? "No"
              : "Sin verificar";
          const accesoriosIncluidos = Array.isArray(eq.accesorios_incluidos)
            ? eq.accesorios_incluidos.filter(Boolean).join(", ")
            : eq.accesorios_incluidos || eq.accesorios_lista || eq.lista_accesorios || eq.accesorios_detalle ||
              (Array.isArray(eq.accesorios) ? eq.accesorios.filter(Boolean).join(", ") : typeof eq.accesorios === "string" ? eq.accesorios : "");
          return `<div class="detail-info-grid" style="margin-bottom: 14px;" aria-label="Datos adicionales de fabricación">
            <div class="detail-info-cell"><span class="detail-cell-label">País de Fabricación:</span><strong class="detail-cell-value">${paisFabricacion}</strong></div>
            <div class="detail-info-cell"><span class="detail-cell-label">Fecha Exacta de Adquisición:</span><strong class="detail-cell-value">${fechaAdquisicion}</strong></div>
            <div class="detail-info-cell"><span class="detail-cell-label">Voltaje de Entrada:</span><strong class="detail-cell-value">${voltaje}</strong></div>
            <div class="detail-info-cell"><span class="detail-cell-label">Con Accesorios:</span><strong class="detail-cell-value">${conAccesorios}</strong></div>
            <div class="detail-info-cell"><span class="detail-cell-label">Accesorios Incluidos:</span><strong class="detail-cell-value">${accesoriosIncluidos || "No registrado"}</strong></div>
          </div>`;
        })()}
        <div class="detail-info-grid">
          <div class="detail-info-cell">
            <span class="detail-cell-label">Código Institucional:</span>
            <button type="button" class="codigo-copiable" onclick="window.copiarCodigoEquipo(this)" title="Clic para copiar el código institucional al portapapeles">${eq.codigo_institucional || eq.codigo_patrimonial || "No registrado"}</button>
          </div>
          <div class="detail-info-cell">
            <span class="detail-cell-label">Código Biomédico:</span>
            <span class="detail-cell-value">${eq.codigo_biomedico || "No registrado"}</span>
          </div>
          <div class="detail-info-cell">
            <span class="detail-cell-label">Denominación Técnica:</span>
            <strong class="detail-cell-value">${eq.nombre || "—"}</strong>
          </div>
          <div class="detail-info-cell">
            <span class="detail-cell-label">Servicio Clínico:</span>
            <strong class="detail-cell-value">${eq.servicio_clinico || "General"}</strong>
          </div>
          <div class="detail-info-cell">
            <span class="detail-cell-label">Ubicación / Sala:</span>
            <span class="detail-cell-value">${eq.ubicacion || "Quirófano / Sala"}</span>
          </div>
          <div class="detail-info-cell">
            <span class="detail-cell-label">Categoría:</span>
            <span class="detail-cell-value">${eq.categoria || "Equipamiento Médico"}</span>
          </div>
        </div>
        </details>
      </div>

      <!-- SECCIÓN 2: ESPECIFICACIONES TÉCNICAS Y OPERATIVAS -->
      <div class="detail-section-card">
        <details class="mobile-detail-details">
        <summary class="mobile-section-summary"><h4 class="detail-section-title" style="margin:0;">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="4" y="4" width="16" height="16" rx="2" ry="2"></rect>
            <rect x="9" y="9" width="6" height="6"></rect>
            <line x1="9" y1="1" x2="9" y2="4"></line>
            <line x1="15" y1="1" x2="15" y2="4"></line>
            <line x1="9" y1="20" x2="9" y2="23"></line>
            <line x1="15" y1="20" x2="15" y2="23"></line>
            <line x1="20" y1="9" x2="23" y2="9"></line>
            <line x1="20" y1="14" x2="23" y2="14"></line>
            <line x1="1" y1="9" x2="4" y2="9"></line>
            <line x1="1" y1="14" x2="4" y2="14"></line>
          </svg>
          Especificaciones Técnicas & Operativas
        </h4>
        <div class="detail-info-grid">
          <div class="detail-info-cell">
            <span class="detail-cell-label">Marca / Fabricante:</span>
            <strong class="detail-cell-value">${eq.fabricante || "No especificado"}</strong>
          </div>
          <div class="detail-info-cell">
            <span class="detail-cell-label">Modelo:</span>
            <strong class="detail-cell-value">${eq.modelo || "S/M"}</strong>
          </div>
          <div class="detail-info-cell">
            <span class="detail-cell-label">Número de Serie:</span>
            <span class="detail-cell-value"><code>${eq.serie || "S/S"}</code></span>
          </div>
          <div class="detail-info-cell">
            <span class="detail-cell-label">Año de Fabricación:</span>
            <span class="detail-cell-value">${eq.ano_fabricacion || "—"}</span>
          </div>
          <div class="detail-info-cell">
            <span class="detail-cell-label">Estado de Operación:</span>
            <span class="detail-cell-value">${eq.estado_operativo || "A: Operativo"}</span>
          </div>
          <div class="detail-info-cell">
            <span class="detail-cell-label">Estado de Uso:</span>
            <span class="detail-cell-value">${eq.estado_uso || "1: Operativo en uso"}</span>
          </div>
          <div class="detail-info-cell">
            <span class="detail-cell-label">Fecha de Adquisición:</span>
            <span class="detail-cell-value">${eq.fecha_adquisicion || "—"}</span>
          </div>
          <div class="detail-info-cell">
            <span class="detail-cell-label">Fecha de Instalación:</span>
            <span class="detail-cell-value">${eq.fecha_instalacion || "—"}</span>
          </div>
        </div>
        </details>
      </div>

      <!-- SECCIÓN 3: DOCUMENTOS Y ANEXOS VINCULADOS (UGEM) -->
      <div class="detail-section-card">
        <details class="mobile-detail-details">
        <summary class="mobile-section-summary"><div style="display:flex; align-items:center; justify-content:space-between; gap:8px; width:100%;">
          <h4 class="detail-section-title" style="margin: 0;">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path>
              <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>
            </svg>
            Documentos Técnicos y Anexos Vinculados (UGEM)
          </h4>
        </div></summary>
          ${(eq.documentos_vinculados?.hoja_vida || eq.documentos_vinculados?.ficha_tecnica || eq.documentos_vinculados?.contratos?.length || eq.documentos_vinculados?.repuestos?.length || eq.documentos_vinculados?.ordenes_servicio?.length || eq.documentos_vinculados?.registros_uso?.length) ? `
            <button type="button" class="btn btn-sm" id="btn-detalle-vincular-docs" style="font-size: 11.5px; display: inline-flex; align-items: center; gap: 5px;">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path>
                <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>
              </svg>
              <span>Gestionar Documentos</span>
            </button>
          ` : ''}
        </div>

        ${generarHtmlDocumentosVinculados(eq)}
      </div>
    `;
  }

  // Configurar botón vincular en detalle
  const btnVincular = document.getElementById("btn-detalle-vincular-docs");
  if (btnVincular) {
    btnVincular.onclick = () => {
      cerrarModalDetalle();
      abrirModalVinculadorParaEquipo(eq.id);
    };
  }

  // Configurar botones del pie
  const btnCalc = document.getElementById("btn-detalle-calc");
  if (btnCalc) {
    btnCalc.onclick = () => {
      cerrarModalDetalle();
      window.cargarEnCalculadora(eq.id);
    };
  }

  const btnPdf = document.getElementById("btn-detalle-pdf");
  if (btnPdf) {
    btnPdf.onclick = () => {
      window.descargarPDF(eq.id);
    };
  }

  const btnOt = document.getElementById("btn-detalle-orden-trabajo");
  if (btnOt) {
    btnOt.onclick = () => {
      cerrarModalDetalle();
      abrirFormulariosParaOrdenTrabajo(eq.id);
    };
  }

  const btnEditar = document.getElementById("btn-detalle-editar");
  if (btnEditar) {
    if (tieneNivelEditor()) {
      btnEditar.style.display = "inline-flex";
      btnEditar.onclick = () => {
        cerrarModalDetalle();
        window.editarEquipo(eq.id);
      };
    } else {
      btnEditar.style.display = "none";
    }
  }

  const btnEliminar = document.getElementById("btn-detalle-eliminar");
  if (btnEliminar) {
    if (!puedeEliminarEquipos()) {
      btnEliminar.style.display = "none";
    } else {
      btnEliminar.style.display = "inline-flex";
      btnEliminar.onclick = () => {
        cerrarModalDetalle();
        window.abrirModalEliminar(eq.id);
      };
    }
  }

  const modal = document.getElementById("modal-detalle-equipo");
  if (modal) modal.style.display = "flex";
}

export function cerrarModalDetalle() {
  const modal = document.getElementById("modal-detalle-equipo");
  if (modal) modal.style.display = "none";
  detalleEquipoIdActual = null;
}

/** Abre Formularios con el equipo y un anexo concreto listos para completar. */
function abrirFormulariosParaEquipoYAnexo(id, anexoClave = "anexo_6", mensaje = "") {
  const eq = getEquipoById(id);
  if (!eq) {
    mostrarToast("No se encontró el equipo seleccionado.", "warning");
    return;
  }
  const clave = CAPTURA_ANEXOS.some(a => a.clave === anexoClave) ? anexoClave : "anexo_6";

  const buscador = document.getElementById("cap-buscar-equipo");
  if (buscador) buscador.value = "";
  capturaEquipoId = String(eq.id);
  capturaAnexoActiva = clave;
  capturaRegistroCargado = null;

  window.cambiarPestana?.("tab-captura-anexos");

  const sel = document.getElementById("cap-select-equipo");
  if (sel && Array.from(sel.options).some(o => o.value === String(eq.id))) {
    sel.value = String(eq.id);
    capturaEquipoId = String(eq.id);
  }
  renderizarTabsCaptura();
  renderizarFormularioCapturaActual();
  renderizarHistorialCapturaUI();
  actualizarPreviewCaptura();
  document.getElementById("cap-formulario")?.scrollIntoView({ behavior: "smooth", block: "start" });
  mostrarToast(mensaje || `Formularios abiertos para ${eq.nombre}. Complete el anexo y guarde para actualizar el historial y los documentos.`);
}

/** Atajo del detalle y del Analizador: abre la orden de servicio (Anexo 6). */
function abrirFormulariosParaOrdenTrabajo(id) {
  const eq = getEquipoById(id);
  abrirFormulariosParaEquipoYAnexo(
    id,
    "anexo_6",
    eq
      ? `Formularios abiertos para ${eq.nombre}. Complete la orden de servicio (Anexo 6) y guarde para actualizar el historial y los documentos.`
      : ""
  );
}
window.abrirFormulariosParaOrdenTrabajo = abrirFormulariosParaOrdenTrabajo;
window.abrirFormulariosParaEquipoYAnexo = abrirFormulariosParaEquipoYAnexo;

/** Vuelve a dibujar la ficha abierta cuando cambian los anexos del equipo. */
function actualizarDocumentosDetalleAbierto(equipoId = null) {
  const modal = document.getElementById("modal-detalle-equipo");
  if (!modal || modal.style.display === "none" || !detalleEquipoIdActual) return;
  if (equipoId && String(equipoId) !== String(detalleEquipoIdActual)) return;
  verDetalleEquipo(detalleEquipoIdActual);
}

export function abrirModalOrdenTrabajo(equipoId) {
  const eq = getEquipoById(equipoId);
  if (!eq) {
    mostrarToast("No se encontró el equipo seleccionado.");
    return;
  }

  const modal = document.getElementById("modal-reporte-ot");
  if (!modal) return;

  // Asignar ID en campo oculto
  const fieldId = document.getElementById("ot-field-equipo-id");
  if (fieldId) fieldId.value = eq.id;

  // Badges y datos del encabezado
  const badgeNom = document.getElementById("ot-badge-nombre");
  if (badgeNom) badgeNom.innerText = eq.nombre || "Equipo Biomédico";

  const badgeDet = document.getElementById("ot-badge-detalles");
  if (badgeDet) {
    badgeDet.innerText = `${eq.fabricante || "Fabricante N/D"} • Modelo: ${eq.modelo || "S/M"} • Serie: ${eq.serie || "S/S"}`;
  }

  const badgeCod = document.getElementById("ot-badge-cod");
  const codVal = eq.codigo_institucional || eq.codigo_patrimonial || "S/C";
  if (badgeCod) badgeCod.innerText = codVal;

  // Órdenes de servicio vinculadas (Anexo 6)
  const ordenes = Array.isArray(eq.documentos_vinculados?.ordenes_servicio) ? eq.documentos_vinculados.ordenes_servicio : [];
  const wrapOrdenes = document.getElementById("ot-wrap-ordenes-vinculadas");
  const selectOrdenes = document.getElementById("ot-select-orden-vinculada");

  if (wrapOrdenes && selectOrdenes) {
    if (ordenes.length > 0) {
      wrapOrdenes.style.display = "block";
      selectOrdenes.innerHTML = `<option value="">-- Usar datos automáticos del equipo --</option>` +
        ordenes.map((o, idx) => {
          const num = o.numero_orden || o.id || `Orden #${idx + 1}`;
          const f = o.fecha || "Sin fecha";
          const tipo = o.tipo_mantenimiento || "Servicio";
          return `<option value="${o.id || num}">[${f}] ${num} - ${tipo}</option>`;
        }).join("");

      selectOrdenes.onchange = () => {
        const selVal = selectOrdenes.value;
        const oSel = ordenes.find(o => String(o.id || o.numero_orden) === String(selVal));
        if (oSel) {
          cargarDatosEnFormularioOT(eq, oSel);
        } else {
          cargarDatosEnFormularioOT(eq, null);
        }
      };
    } else {
      wrapOrdenes.style.display = "none";
      selectOrdenes.innerHTML = "";
    }
  }

  // Pre-cargar datos (usando la orden más reciente si existe)
  const ordenInicial = ordenes.length > 0 ? ordenes[ordenes.length - 1] : null;
  if (selectOrdenes && ordenInicial) {
    selectOrdenes.value = String(ordenInicial.id || ordenInicial.numero_orden);
  }
  cargarDatosEnFormularioOT(eq, ordenInicial);

  modal.style.display = "flex";
}

function cargarDatosEnFormularioOT(eq, orden) {
  const hoy = new Date();
  const dStr = String(hoy.getDate()).padStart(2, "0");
  const mStr = String(hoy.getMonth() + 1).padStart(2, "0");
  const aStr = String(hoy.getFullYear());
  const fechaHoyStr = `${dStr}/${mStr}/${aStr}`;

  let fechaVal = fechaHoyStr;
  if (orden?.fecha) {
    const rawF = String(orden.fecha).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(rawF)) {
      const p = rawF.split("-");
      fechaVal = `${p[2]}/${p[1]}/${p[0]}`;
    } else {
      fechaVal = rawF;
    }
  }

  let unidadSol = orden?.solicitante || orden?.servicio_solicitante || eq.servicio_clinico || "";
  if (!unidadSol || unidadSol === "General" || unidadSol === "Hospital Central") {
    if (eq.ubicacion && eq.ubicacion !== "Hospital Central") {
      unidadSol = eq.ubicacion.replace(/^P(?:\d+|B)\s*-\s*/i, "").trim();
    }
  }
  if (!unidadSol) unidadSol = "NEONATOLOGIA";

  const reqVal = orden?.tipo_mantenimiento ? String(orden.tipo_mantenimiento).toUpperCase() : "REVISION";

  let ubiVal = eq.ubicacion || "";
  if (!ubiVal || ubiVal === "Hospital Central") {
    ubiVal = `${unidadSol}, PISO 1`;
  }

  const nomEq = (eq.nombre || "EQUIPO BIOMÉDICO").toUpperCase();
  const probVal = orden?.descripcion_problema || orden?.problema ||
    `LA ${nomEq} REQUERÍA UNA REVISIÓN TÉCNICA PARA SU USO EN EL ÁREA DE ${unidadSol.toUpperCase()} TRAS UN TIEMPO DE ESTAR EN DESUSO`;

  const diagVal = orden?.diagnostico ||
    `CON LA INSPECCIÓN VISUAL SE IDENTIFICÓ ESTADO GENERAL DEL EQUIPO Y ACCESORIOS REQUIRIENDO MANTENIMIENTO PREVENTIVO Y VERIFICACIÓN METROLÓGICA`;

  const trabVal = orden?.trabajo_realizado ||
    `LIMPIEZA GENERAL, MANTENIMIENTO PREVENTIVO, AJUSTE DE CONEXIONES Y VERIFICACIÓN DE PARÁMETROS OPERATIVOS`;

  const repVal = orden?.repuestos || orden?.repuestos_utilizados || "NINGUNO";
  const pruebVal = orden?.pruebas || orden?.resultado || "PRUEBA DE OPERATIVIDAD Y SEGURIDAD EXITOSA";
  const obsVal = orden?.observaciones || `EQUIPO EN CONDICIONES OPERATIVAS PARA SU USO EN ${unidadSol.toUpperCase()}`;

  // Actualizar valores en el formulario
  const elFecha = document.getElementById("ot-field-fecha");
  if (elFecha) elFecha.value = fechaVal;

  const elUnidad = document.getElementById("ot-field-unidad");
  if (elUnidad) elUnidad.value = unidadSol.toUpperCase();

  const elReq = document.getElementById("ot-field-requerimiento");
  if (elReq) elReq.value = reqVal;

  const elUbi = document.getElementById("ot-field-ubicacion");
  if (elUbi) elUbi.value = ubiVal.toUpperCase();

  const elProb = document.getElementById("ot-field-problema");
  if (elProb) elProb.value = probVal;

  const elDiag = document.getElementById("ot-field-diagnostico");
  if (elDiag) elDiag.value = diagVal;

  const elTrab = document.getElementById("ot-field-trabajo");
  if (elTrab) elTrab.value = trabVal;

  const elRep = document.getElementById("ot-field-repuestos");
  if (elRep) elRep.value = repVal;

  const elPrueb = document.getElementById("ot-field-pruebas");
  if (elPrueb) elPrueb.value = pruebVal;

  const elObs = document.getElementById("ot-field-observaciones");
  if (elObs) elObs.value = obsVal;

  // Checkboxes de servicios
  const chks = document.querySelectorAll('input[name="ot_servicio"]');
  const tLower = reqVal.toLowerCase();
  chks.forEach(chk => {
    if (tLower.includes("prev")) {
      chk.checked = (chk.value === "preventivo" || chk.value === "pruebas");
    } else if (tLower.includes("corr")) {
      chk.checked = (chk.value === "correctivo" || chk.value === "pruebas");
    } else if (tLower.includes("inst")) {
      chk.checked = (chk.value === "instalacion" || chk.value === "pruebas");
    } else {
      chk.checked = (chk.value === "pruebas" || chk.value === "revision");
    }
  });
}

export async function ejecutarDescargaOrdenTrabajo() {
  const fieldId = document.getElementById("ot-field-equipo-id");
  const eqId = fieldId ? fieldId.value : null;
  if (!eqId) {
    mostrarToast("No hay ningún equipo seleccionado para generar la orden de trabajo.");
    return;
  }

  const eq = getEquipoById(eqId);
  if (!eq) {
    mostrarToast("No se encontró el equipo seleccionado.");
    return;
  }

  const fecha = document.getElementById("ot-field-fecha")?.value?.trim() || "";
  const unidad = document.getElementById("ot-field-unidad")?.value?.trim() || "";
  const requerimiento = document.getElementById("ot-field-requerimiento")?.value?.trim() || "";
  const ubicacion = document.getElementById("ot-field-ubicacion")?.value?.trim() || "";

  const servicios = [];
  document.querySelectorAll('input[name="ot_servicio"]:checked').forEach(c => {
    servicios.push(c.value);
  });

  const reporte_problema = document.getElementById("ot-field-problema")?.value?.trim() || "";
  const reporte_diagnostico = document.getElementById("ot-field-diagnostico")?.value?.trim() || "";
  const reporte_trabajo = document.getElementById("ot-field-trabajo")?.value?.trim() || "";
  const reporte_repuestos = document.getElementById("ot-field-repuestos")?.value?.trim() || "";
  const reporte_pruebas = document.getElementById("ot-field-pruebas")?.value?.trim() || "";
  const observaciones = document.getElementById("ot-field-observaciones")?.value?.trim() || "";
  const generador = document.getElementById("ot-field-generador")?.value?.trim() || "ELECTROMEDICINA";

  try {
    const totalOrdenes = listaOrdenesServicio(eq).length + 1;
    const res = await sincronizarOrdenTrabajo(eqId, {
      datos: {
        numero_orden: `OT-${new Date().getFullYear()}-${String(totalOrdenes).padStart(4, "0")}`,
        fecha,
        tipo_mantenimiento: requerimiento || "Revisión",
        solicitante: unidad,
        unidad_solicitante: unidad,
        ubicacion,
        servicios,
        descripcion_problema: reporte_problema,
        diagnostico: reporte_diagnostico,
        trabajo_realizado: reporte_trabajo,
        repuestos_utilizados: reporte_repuestos,
        pruebas: reporte_pruebas,
        observaciones,
        tecnico: generador,
        generador,
        estado: "Conforme / Resuelto"
      },
      origen: "modal-orden-trabajo"
    });

    if (!res) return;
    mostrarToast(`✓ Orden guardada (${res.registro?.fecha || res.datos.fecha}) y emitida en ambos formatos: ${res.pdf?.fileName || "PDF del Hospital del Niño"} y Anexo 6 (Excel oficial).`);
    cerrarModalOrdenTrabajo();
  } catch (err) {
    console.error("Error al generar Orden de Trabajo:", err);
    mostrarToast(`Error al generar la orden de trabajo: ${err.message}`, "error");
  }
}

export function cerrarModalOrdenTrabajo() {
  const modal = document.getElementById("modal-reporte-ot");
  if (modal) modal.style.display = "none";
}

window.verDetalleEquipo = verDetalleEquipo;
window.cerrarModalDetalle = cerrarModalDetalle;
window.abrirModalOrdenTrabajo = abrirModalOrdenTrabajo;
window.cerrarModalOrdenTrabajo = cerrarModalOrdenTrabajo;
window.generarOrdenDeTrabajo = (id, opts) => generarOrdenDeTrabajoPDF(id, opts);

/* ==========================================================================
   SISTEMA MODERNO DE ALERTAS Y CONFIRMACIONES INTERACTIVAS
   Reemplaza los cuadros de diálogo nativos con tarjetas modales elegantes
   ========================================================================== */

let dialogoResolver = null;

export function mostrarModalConfirmacion({
  tipo = "warning",
  titulo = "Confirmación",
  subtitulo = "",
  mensaje = "",
  htmlContenido = "",
  textoConfirmar = "Confirmar",
  textoCancelar = "Cancelar",
  colorConfirmar = "#980433"
}) {
  return new Promise((resolve) => {
    dialogoResolver = resolve;
    const modal = document.getElementById("modal-sistema-dialogo");
    if (!modal) {
      const res = window.confirm(`${titulo}\n\n${subtitulo ? subtitulo + '\n\n' : ''}${mensaje}`);
      return resolve(res);
    }

    const titEl = document.getElementById("dialogo-titulo");
    const subEl = document.getElementById("dialogo-subtitulo");
    const iconBox = document.getElementById("dialogo-icon-box");
    const bodyEl = document.getElementById("dialogo-body");
    const btnCancel = document.getElementById("btn-dialogo-cancelar");
    const btnConfirm = document.getElementById("btn-dialogo-confirmar");

    if (titEl) titEl.innerText = titulo;
    if (subEl) {
      subEl.innerText = subtitulo;
      subEl.style.display = subtitulo ? "block" : "none";
    }

    if (iconBox) {
      let iconClass = "custom-alert-icon-warning";
      let iconSvg = `
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
          <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
          <line x1="12" y1="9" x2="12" y2="13"></line>
          <line x1="12" y1="17" x2="12.01" y2="17"></line>
        </svg>
      `;

      if (tipo === "discrepancia") {
        iconClass = "custom-alert-icon-warning";
        iconSvg = `
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="16 3 21 3 21 8"></polyline>
            <line x1="4" y1="20" x2="21" y2="3"></line>
            <polyline points="21 16 21 21 16 21"></polyline>
            <line x1="15" y1="15" x2="21" y2="21"></line>
            <line x1="4" y1="4" x2="9" y2="9"></line>
          </svg>
        `;
      } else if (tipo === "faltantes") {
        iconClass = "custom-alert-icon-brand";
        iconSvg = `
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
            <polyline points="14 2 14 8 20 8"></polyline>
            <line x1="16" y1="13" x2="8" y2="13"></line>
            <line x1="16" y1="17" x2="8" y2="17"></line>
            <circle cx="9" cy="9" r="1"></circle>
          </svg>
        `;
      } else if (tipo === "danger") {
        iconClass = "custom-alert-icon-danger";
        iconSvg = `
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="10"></circle>
            <line x1="15" y1="9" x2="9" y2="15"></line>
            <line x1="9" y1="9" x2="15" y2="15"></line>
          </svg>
        `;
      } else if (tipo === "success") {
        iconClass = "custom-alert-icon-success";
        iconSvg = `
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
            <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
            <polyline points="22 4 12 14.01 9 11.01"></polyline>
          </svg>
        `;
      } else if (tipo === "info") {
        iconClass = "custom-alert-icon-info";
        iconSvg = `
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="10"></circle>
            <line x1="12" y1="16" x2="12" y2="12"></line>
            <line x1="12" y1="8" x2="12.01" y2="8"></line>
          </svg>
        `;
      }

      iconBox.className = `custom-alert-icon-wrap ${iconClass}`;
      iconBox.innerHTML = iconSvg;
    }

    if (bodyEl) {
      bodyEl.innerHTML = htmlContenido || (mensaje ? `<p style="margin: 0; font-size: 13px; line-height: 1.5;">${mensaje}</p>` : "");
    }

    if (btnCancel) {
      if (!textoCancelar) {
        btnCancel.style.display = "none";
      } else {
        btnCancel.style.display = "inline-flex";
        btnCancel.innerText = textoCancelar;
      }
      btnCancel.onclick = () => {
        modal.style.display = "none";
        const r = dialogoResolver;
        dialogoResolver = null;
        if (r) r(false);
      };
    }

    if (btnConfirm) {
      btnConfirm.innerText = textoConfirmar;
      btnConfirm.style.background = colorConfirmar || "#980433";
      btnConfirm.style.borderColor = colorConfirmar || "#980433";
      btnConfirm.onclick = () => {
        modal.style.display = "none";
        const r = dialogoResolver;
        dialogoResolver = null;
        if (r) r(true);
      };
    }

    const btnClose = document.getElementById("btn-dialogo-cerrar");
    if (btnClose) {
      btnClose.onclick = () => {
        modal.style.display = "none";
        const r = dialogoResolver;
        dialogoResolver = null;
        if (r) r(false);
      };
    }

    modal.style.display = "flex";
  });
}

export function mostrarModalAlerta({
  tipo = "info",
  titulo = "Atención",
  subtitulo = "",
  mensaje = "",
  htmlContenido = "",
  textoBoton = "Entendido"
}) {
  return new Promise((resolve) => {
    mostrarModalConfirmacion({
      tipo,
      titulo,
      subtitulo,
      mensaje,
      htmlContenido,
      textoConfirmar: textoBoton,
      textoCancelar: ""
    }).then(() => resolve(true));

    const btnCancel = document.getElementById("btn-dialogo-cancelar");
    if (btnCancel) btnCancel.style.display = "none";
  });
}

export async function mostrarAlertaDiscrepanciaArchivo({
  nombreArchivo,
  nombreEsperado,
  nombreDetectado,
  tipoEsperado,
  tipoDetectado
}) {
  const html = `
    <div style="background: #fffbeb; border: 1.5px solid #fde68a; border-radius: 10px; padding: 14px 16px; margin-bottom: 4px;">
      <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 12px;">
        <span style="font-size: 12px; font-weight: 700; color: #92400e;">Archivo cargado:</span>
        <code style="background: #fef3c7; color: #78350f; padding: 2px 8px; border-radius: 4px; font-weight: 700; font-size: 12px;">${nombreArchivo}</code>
      </div>
      
      <div style="display: grid; grid-template-columns: 1fr auto 1fr; gap: 8px; align-items: center; margin: 12px 0;">
        <div style="background: #ffffff; border: 1.5px solid #fecaca; border-radius: 8px; padding: 10px 12px; text-align: center;">
          <span style="display: block; font-size: 10.5px; color: #dc2626; font-weight: 700; text-transform: uppercase;">Segmento Elegido</span>
          <strong style="display: block; font-size: 12px; color: #991b1b; margin-top: 3px;">${nombreEsperado}</strong>
        </div>
        <div style="display: flex; align-items: center; justify-content: center; color: #d97706;">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="9 18 15 12 9 6"></polyline>
          </svg>
        </div>
        <div style="background: #ffffff; border: 1.5px solid #bbf7d0; border-radius: 8px; padding: 10px 12px; text-align: center;">
          <span style="display: block; font-size: 10.5px; color: #166534; font-weight: 700; text-transform: uppercase;">Estructura Detectada</span>
          <strong style="display: block; font-size: 12px; color: #166534; margin-top: 3px;">${nombreDetectado}</strong>
        </div>
      </div>

      <p style="margin: 8px 0 0 0; font-size: 12px; color: #78350f; line-height: 1.45;">
        El análisis de contenido del documento detectó que corresponde a <strong>${nombreDetectado}</strong>.
        ¿Desea redirigir y asignarlo automáticamente a ese segmento, o prefiere cancelar la subida?
      </p>
    </div>
  `;

  return mostrarModalConfirmacion({
    tipo: "discrepancia",
    titulo: "Archivo en Segmento Incompatible",
    subtitulo: "Discrepancia detectada entre el segmento seleccionado y el contenido del Excel",
    htmlContenido: html,
    textoConfirmar: `Redirigir y Cargar en ${nombreDetectado}`,
    textoCancelar: "Cancelar Subida",
    colorConfirmar: "#980433"
  });
}

export async function mostrarAlertaArchivosFaltantes({ vacios, totalEquipos }) {
  const html = `
    <div style="background: #f8fafc; border: 1.5px solid #e2e8f0; border-radius: 10px; padding: 14px 16px; margin-bottom: 4px;">
      <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; padding-bottom: 8px; border-bottom: 1px solid #e2e8f0;">
        <span style="font-size: 12px; font-weight: 700; color: #334155;">Inventario de Equipos:</span>
        <span style="background: #dcfce7; color: #166534; font-size: 11.5px; font-weight: 700; padding: 2px 10px; border-radius: 12px; border: 1px solid #bbf7d0;">
          ${totalEquipos} equipo${totalEquipos === 1 ? '' : 's'} listos para importar
        </span>
      </div>

      <p style="margin: 0 0 10px 0; font-size: 12px; color: #475569; line-height: 1.4;">
        No se han cargado archivos para los siguientes anexos complementarios:
      </p>

      <div style="display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px;">
        ${vacios.map(v => `
          <div style="display: flex; align-items: center; gap: 8px; background: #ffffff; border: 1px solid #fed7aa; border-radius: 6px; padding: 7px 10px; font-size: 12px;">
            <span style="width: 8px; height: 8px; border-radius: 50%; background: #ea580c; flex-shrink: 0;"></span>
            <span style="font-weight: 600; color: #9a3412;">${v}</span>
            <span style="margin-left: auto; font-size: 10.5px; color: #94a3b8; font-weight: 500;">Sin archivo cargado</span>
          </div>
        `).join('')}
      </div>

      <div style="background: #fff7ed; border-left: 3px solid #f97316; padding: 8px 12px; border-radius: 4px; font-size: 11.5px; color: #9a3412; line-height: 1.45;">
        <strong>Nota informativa:</strong> Puede finalizar la importación del inventario ahora. Los documentos complementarios pendientes podrán ser vinculados posteriormente desde la ficha de cada equipo.
      </div>
    </div>
  `;

  return mostrarModalConfirmacion({
    tipo: "faltantes",
    titulo: "Documentos Complementarios Pendientes",
    subtitulo: "Verificación de anexos antes de guardar en el sistema",
    htmlContenido: html,
    textoConfirmar: "Continuar e Importar Inventario",
    textoCancelar: "Subir Anexos Pendientes",
    colorConfirmar: "#980433"
  });
}

export async function mostrarAlertaArchivoInvalido({ nombreArchivo, motivo, sugerencias }) {
  const html = `
    <div style="background: #fef2f2; border: 1.5px solid #fecaca; border-radius: 10px; padding: 14px 16px; margin-bottom: 4px;">
      <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 10px;">
        <span style="font-size: 12px; font-weight: 700; color: #991b1b;">Archivo:</span>
        <code style="background: #fee2e2; color: #7f1d1d; padding: 2px 8px; border-radius: 4px; font-weight: 600; font-size: 12px;">${nombreArchivo}</code>
      </div>
      <p style="margin: 0 0 10px 0; font-size: 12.5px; color: #b91c1c; font-weight: 600; line-height: 1.45;">
        ${motivo}
      </p>
      ${sugerencias ? `
        <div style="background: #ffffff; border: 1px solid #fca5a5; border-radius: 6px; padding: 8px 12px; font-size: 11.5px; color: #7f1d1d; line-height: 1.4;">
          <strong>Sugerencia:</strong> ${sugerencias}
        </div>
      ` : ''}
    </div>
  `;

  return mostrarModalAlerta({
    tipo: "danger",
    titulo: "Archivo no Válido para Importación",
    subtitulo: "El documento seleccionado no cumple con los requisitos mínimos",
    htmlContenido: html,
    textoBoton: "Entendido"
  });
}

/* ==========================================================================
   MÓDULO: CENTRO DE IMPORTACIÓN Y VINCULACIÓN DOCUMENTAL (ANEXOS UGEM)
   ASISTENTE EN 2 PASOS:
   - PASO 1: Importar Inventario Técnico (Anexo 3)
   - PASO 2: Cargar y Vincular Demás Archivos (Anexos 4, 5, 6, 7, 9, 10, 15)
   ========================================================================== */

let currentVinculadorPaso = 1;
let currentEquiposPaso1 = [];
let currentVinculadorAnalisis = null;
let currentVinculadorMapeos = {};
/** DataUrls de PDFs solo cuando IndexedDB no está disponible en la sesión. */
const pdfMemoriaPorDoc = new Map();

export function obtenerEquiposActivosVinculador() {
  if (Array.isArray(currentEquiposPaso1) && currentEquiposPaso1.length > 0) {
    currentEquiposPaso1.forEach((eq, idx) => {
      if (!eq.id) eq.id = idx + 1;
    });
    return currentEquiposPaso1;
  }
  return [];
}

export function abrirModalVinculador(archivoInicial = null) {
  cerrarModalDetalle();
  const detModal = document.getElementById("modal-detalle-equipo");
  if (detModal) detModal.style.display = "none";

  const modal = document.getElementById("modal-importar-vinculador");
  if (!modal) return;

  currentVinculadorMapeos = {};
  currentVinculadorAnalisis = null;
  currentEquiposPaso1 = [];
  pdfMemoriaPorDoc.clear();

  const fName = document.getElementById("vinc-paso1-file-name");
  const fMeta = document.getElementById("vinc-paso1-file-meta");
  if (fName) fName.innerText = "Ningún archivo de inventario seleccionado";
  if (fMeta) fMeta.innerText = "Suba el archivo de inventario (.xlsx, .xls) con los nuevos equipos a registrar.";
  renderizarPreviewPaso1([]);

  if (archivoInicial) {
    procesarInventarioBasePaso1(archivoInicial);
  }

  cambiarPasoVinculador(1);
  modal.style.display = "flex";
}

export function abrirModalVinculadorParaEquipo(equipoId) {
  cerrarModalDetalle();
  const detModal = document.getElementById("modal-detalle-equipo");
  if (detModal) detModal.style.display = "none";

  const eq = getEquipoById(equipoId);
  currentEquiposPaso1 = getEquipos();
  const modal = document.getElementById("modal-importar-vinculador");
  if (!modal) return;
  modal.style.display = "flex";
  cambiarPasoVinculador(2);
  if (eq) {
    mostrarToast(`Asignando documentos para: ${eq.nombre}`);
  }
}

export function cerrarModalVinculador() {
  const modal = document.getElementById("modal-importar-vinculador");
  if (modal) modal.style.display = "none";
}

export async function cambiarPasoVinculador(nuevoPaso) {
  const p1 = document.getElementById("vinculador-paso-1");
  const p2 = document.getElementById("vinculador-paso-2");
  const stepNav1 = document.getElementById("step-nav-1");
  const stepNav2 = document.getElementById("step-nav-2");
  const btnAtras = document.getElementById("btn-paso-atras");
  const btnSig = document.getElementById("btn-paso-siguiente");
  const btnGuardar = document.getElementById("btn-guardar-vinculacion");
  const btnCancelar = document.getElementById("btn-cancelar-modal-vinculador");
  const footerSummary = document.getElementById("vinculador-footer-summary");

  if (nuevoPaso === 1) {
    currentVinculadorPaso = 1;
    if (p1) p1.style.display = "block";
    if (p2) p2.style.display = "none";

    if (stepNav1) {
      stepNav1.className = "vinculador-step active";
      const circ = stepNav1.querySelector(".step-circle");
      if (circ) circ.innerHTML = "1";
    }
    if (stepNav2) {
      stepNav2.className = "vinculador-step";
      const circ = stepNav2.querySelector(".step-circle");
      if (circ) circ.innerHTML = "2";
    }

    if (btnAtras) btnAtras.style.display = "none";
    if (btnSig) btnSig.style.display = "inline-flex";
    if (btnGuardar) btnGuardar.style.display = "none";
    if (btnCancelar) btnCancelar.style.display = "inline-flex";

    const eqCount = currentEquiposPaso1.length;
    if (footerSummary) {
      footerSummary.innerText = eqCount > 0
        ? `Paso 1 de 2: ${eqCount} equipo${eqCount === 1 ? '' : 's'} listos. Presione "Siguiente" para subir los demás documentos.`
        : "Paso 1 de 2: Seleccione el archivo del inventario técnico para continuar.";
    }
  } else if (nuevoPaso === 2) {
    if (!currentEquiposPaso1 || currentEquiposPaso1.length === 0) {
      await mostrarModalAlerta({
        tipo: "warning",
        titulo: "Inventario Técnico Requerido",
        subtitulo: "Sin nuevos equipos para importar",
        mensaje: "No hay nuevos equipos cargados para importar. Por favor suba primero un archivo de inventario con nuevos equipos en el Paso 1 antes de continuar al Paso 2.",
        textoBoton: "Entendido"
      });
      return;
    }

    let equiposDisponibles = obtenerEquiposActivosVinculador();

    if (!equiposDisponibles || equiposDisponibles.length === 0) {
      mostrarToast("Por favor suba primero el archivo del inventario técnico (Anexo 3) antes de continuar.");
      return;
    }

    currentVinculadorPaso = 2;
    if (p1) p1.style.display = "none";
    if (p2) p2.style.display = "block";

    if (stepNav1) {
      stepNav1.className = "vinculador-step completed";
      const circ = stepNav1.querySelector(".step-circle");
      if (circ) {
        circ.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>`;
      }
    }
    if (stepNav2) {
      stepNav2.className = "vinculador-step active";
      const circ = stepNav2.querySelector(".step-circle");
      if (circ) circ.innerHTML = "2";
    }

    if (btnAtras) btnAtras.style.display = "inline-flex";
    if (btnSig) btnSig.style.display = "none";
    if (btnGuardar) btnGuardar.style.display = "inline-flex";
    if (btnCancelar) btnCancelar.style.display = "inline-flex";

    if (!currentVinculadorAnalisis) {
      currentVinculadorAnalisis = {
        nombreArchivo: "Inventario Técnico Base",
        hojasDetectadas: [{ sheetName: "Anexo 3-Inventario técnico", tipo: "anexo_3" }],
        anexo3Equipos: currentEquiposPaso1,
        documentosIndividuales: [],
        documentosMultiEquipo: []
      };
    } else {
      currentVinculadorAnalisis.anexo3Equipos = currentEquiposPaso1;
    }

    renderizarAnalisisVinculador();

    if (footerSummary) {
      footerSummary.innerText = "Paso 2 de 2: Cargue los demás archivos o confirme las vinculaciones de los equipos.";
    }
  }
}

function renderizarPreviewPaso1(equipos) {
  const tbody = document.getElementById("vinc-paso1-tabla-body");
  const badgeCount = document.getElementById("vinc-paso1-badge-count");
  if (badgeCount) badgeCount.innerText = `${equipos.length} nuevo${equipos.length === 1 ? '' : 's'} equipo${equipos.length === 1 ? '' : 's'}`;

  if (!tbody) return;
  if (!equipos || equipos.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="9" style="text-align: center; color: var(--text-muted); padding: 18px;">
          No hay equipos nuevos pendientes de importación. Suba un archivo Excel (.xlsx, .xls) con los nuevos equipos a registrar.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = equipos.map((eq, i) => {
    const costoNum = parsearCostoMoneda(eq.costo_adquisicion);
    const vidaUtil = eq.vida_util_estimada ? `${eq.vida_util_estimada} años` : (eq.antiguedad_er != null ? `${obtenerAntiguedadNumero(eq)} años uso` : "—");
    const cod = eq.codigo_institucional || eq.codigo_patrimonial || "S/C";
    return `
      <tr>
        <td><strong>${i + 1}</strong></td>
        <td><code style="color: #980433; font-weight: 700;">${cod}</code></td>
        <td>
          <div style="display: flex; align-items: center; gap: 8px;">
            ${fotoDelEquipo(eq) ? `
              <img src="${fotoDelEquipo(eq)}" alt="" style="width: 26px; height: 26px; border-radius: 5px; object-fit: cover; border: 1px solid #cbd5e1; flex-shrink: 0; box-shadow: 0 1px 2px rgba(0,0,0,0.08);" />
            ` : ''}
            <span style="font-weight: 600; color: #0f172a;">${eq.nombre || 'Sin nombre'}</span>
          </div>
        </td>
        <td>${eq.fabricante || 'N/D'}</td>
        <td>${eq.modelo || 'S/M'}</td>
        <td>${eq.serie || 'S/S'}</td>
        <td>${eq.ubicacion || 'Hospital'}</td>
        <td style="text-align: right; font-weight: 700; color: #0f172a;">Bs. ${costoNum.toLocaleString()}</td>
        <td>${vidaUtil}</td>
      </tr>
    `;
  }).join("");
}

async function procesarInventarioBasePaso1(file) {
  try {
    mostrarToast("Leyendo archivo de inventario...");
    const { workbook } = await leerArchivoExcel(file);
    const equiposActuales = getEquipos();
    let analisis = null;
    try {
      analisis = analizarLibroCompletoAnexos(workbook, file.name, equiposActuales);
    } catch (e) {
      console.warn("analizarLibroCompletoAnexos error:", e);
    }

    let equiposExtraidos = [];
    if (analisis && analisis.anexo3Equipos && analisis.anexo3Equipos.length > 0) {
      equiposExtraidos = analisis.anexo3Equipos;
    } else {
      try {
        const resGen = await importarInventarioDesdeExcel(file, { guardar: false });
        if (Array.isArray(resGen) && resGen.length > 0) {
          equiposExtraidos = resGen;
        } else if (resGen && Array.isArray(resGen.equiposParsed) && resGen.equiposParsed.length > 0) {
          equiposExtraidos = resGen.equiposParsed;
        } else if (resGen && Array.isArray(resGen.equipos) && resGen.equipos.length > 0) {
          equiposExtraidos = resGen.equipos;
        }
      } catch (errGen) {
        console.warn("importarInventarioDesdeExcel:", errGen.message);
      }
    }

    if (!equiposExtraidos || equiposExtraidos.length === 0) {
      await mostrarAlertaArchivoInvalido({
        nombreArchivo: file.name,
        motivo: "No se detectaron registros de equipos en el archivo seleccionado.",
        sugerencias: "Asegúrese de que el archivo contenga columnas de código institucional, denominación o nombre de equipo, marca o modelo, con al menos una fila de datos."
      });
      return;
    }

    // Filtrar estrictamente: SOLO mostrar y procesar equipos NUEVOS que no estén ya en la base de datos
    // (evitando también filas con código institucional repetido dentro del mismo Excel)
    const existentes = getEquipos();
    const clavesVistasEnLote = new Set();
    const modPlaceholders = new Set(["", "s/m", "n/d", "na", "-", "—"]);
    const serPlaceholders = new Set(["", "s/s", "n/d", "s/n", "na", "-", "—", "0"]);

    // Un código repetido en todas las filas no puede usarse por sí solo para
    // descartar equipos: se compara también serie, nombre, modelo y fecha.
    const fechaDe = (e) => normalizarFechaISO(
      e?.fecha_recepcion || e?.fecha_adquisicion || e?.fecha_instalacion,
      { modoFecha: true }
    );
    const conteoCodigos = new Map();
    equiposExtraidos.forEach(eq => {
      const cod = (eq.codigo_institucional || eq.codigo_patrimonial || "").trim().toLowerCase();
      if (cod && cod !== "s/c") conteoCodigos.set(cod, (conteoCodigos.get(cod) || 0) + 1);
    });

    const equiposNuevos = equiposExtraidos.filter(eq => {
      const cod = (eq.codigo_institucional || eq.codigo_patrimonial || "").trim().toLowerCase();
      const ser = (eq.serie || "").trim().toLowerCase();
      const nom = normalizarTexto(eq.nombre || "");
      const mod = normalizarTexto(eq.modelo || "");
      const fecha = fechaDe(eq);
      const codigoUnico = cod && cod !== "s/c" && (conteoCodigos.get(cod) || 0) === 1;

      const clave = codigoUnico ? `cod:${cod}` : `det:${[ser, nom, mod, fecha].filter(Boolean).join("|")}`;
      if (clavesVistasEnLote.has(clave)) return false;
      clavesVistasEnLote.add(clave);

      const yaExiste = existentes.some(e => {
        const eCod = (e.codigo_institucional || e.codigo_patrimonial || "").trim().toLowerCase();
        const eSer = (e.serie || "").trim().toLowerCase();
        const eNom = normalizarTexto(e.nombre || "");
        const eMod = normalizarTexto(e.modelo || "");

        if (codigoUnico && cod === eCod) return true;
        // Si ambos tienen códigos válidos y distintos, son activos independientes
        // salvo que coincidan todos los datos de identificación.
        if (cod && cod !== "s/c" && eCod && eCod !== "s/c" && cod !== eCod) {
          return [ser, nom, mod, fecha].filter(Boolean).join("|") ===
            [eSer, eNom, eMod, fechaDe(e)].filter(Boolean).join("|");
        }
        if (!serPlaceholders.has(ser) && ser && ser === eSer) return true;
        if (nom && eNom && nom === eNom && !modPlaceholders.has(mod) && !modPlaceholders.has(eMod) && mod === eMod) {
          return true;
        }
        return false;
      });

      return !yaExiste;
    });

    const omitidosGuardados = equiposExtraidos.length - equiposNuevos.length;

    if (equiposNuevos.length === 0) {
      currentEquiposPaso1 = [];
      renderizarPreviewPaso1([]);
      const fName = document.getElementById("vinc-paso1-file-name");
      const fMeta = document.getElementById("vinc-paso1-file-meta");
      if (fName) fName.innerText = file.name;
      if (fMeta) fMeta.innerText = `Todos los equipos (${equiposExtraidos.length}) ya están guardados en el inventario.`;

      await mostrarModalAlerta({
        tipo: "info",
        titulo: "Equipos Ya Registrados",
        subtitulo: "Sin nuevos equipos por importar",
        mensaje: `Los ${equiposExtraidos.length} equipos presentes en el archivo "${file.name}" ya se encuentran guardados previamente en el inventario activo. No hay equipos nuevos para incorporar.`,
        textoBoton: "Entendido"
      });
      return;
    }

    currentEquiposPaso1 = equiposNuevos;

    // Asignar IDs incrementales nuevos para evitar colisiones
    let maxId = 0;
    existentes.forEach(e => {
      const n = Number(e.id);
      if (!isNaN(n) && n > maxId) maxId = n;
    });

    currentEquiposPaso1.forEach(eq => {
      maxId++;
      eq.id = maxId;
    });

    if (analisis) {
      currentVinculadorAnalisis = analisis;
      currentVinculadorMapeos = {};
      analisis.anexo3Equipos = currentEquiposPaso1;

      (analisis.documentosIndividuales || []).forEach(doc => {
        if (!doc.matchedEquipoId) {
          const m = buscarMejorCoincidenciaEquipo(doc.encabezado || doc, currentEquiposPaso1);
          if (m?.equipo) {
            doc.matchedEquipoId = m.equipo.id;
            doc.matchedCriterio = m.criterio;
          }
        }
        if (doc.matchedEquipoId) {
          currentVinculadorMapeos[doc.id] = doc.matchedEquipoId;
          if (doc.foto) {
            const eqTarget = (currentEquiposPaso1 || []).find(e => e.id === doc.matchedEquipoId);
            if (eqTarget) {
              eqTarget.foto = doc.foto;
            }
          }
        }
      });
      (analisis.documentosMultiEquipo || []).forEach(sheet => {
        (sheet.filas || []).forEach(row => {
          if (!row.matchedEquipoId) {
            const m = buscarMejorCoincidenciaEquipo({
              nombre: row.equipo_asociado || row.equipo,
              codigo: row.codigo_equipo || row.codigo || row.equipo_asociado,
              serie: row.serie_equipo || row.serie,
              repuesto: row.repuesto || row.descripcion,
              descripcion: row.descripcion,
              marca: row.marca,
              modelo: row.modelo
            }, currentEquiposPaso1);
            if (m?.equipo) {
              row.matchedEquipoId = m.equipo.id;
              row.matchedCriterio = m.criterio;
            }
          }
          if (row.matchedEquipoId) {
            currentVinculadorMapeos[row.rowId] = row.matchedEquipoId;
          }
        });
      });
    }

    const fName = document.getElementById("vinc-paso1-file-name");
    const fMeta = document.getElementById("vinc-paso1-file-meta");
    if (fName) fName.innerText = file.name;
    if (fMeta) {
      fMeta.innerText = `${currentEquiposPaso1.length} nuevo(s) equipo(s) detectado(s) para importar.${omitidosGuardados > 0 ? ` (${omitidosGuardados} ya registrados o duplicados en el archivo fueron omitidos).` : ''}`;
    }

    renderizarPreviewPaso1(currentEquiposPaso1);
    cambiarPasoVinculador(1);
    mostrarToast(`${currentEquiposPaso1.length} nuevos equipos listos para importar.${omitidosGuardados > 0 ? ` (${omitidosGuardados} omitidos por duplicados o ya registrados).` : ''}`);

    // Si el archivo tenía muchos equipos y casi todos se descartaron, avisar:
    // así se detecta de inmediato un mapeo de código/serie que colapsa los datos.
    if (omitidosGuardados > 0 && currentEquiposPaso1.length > 0 &&
        omitidosGuardados > equiposExtraidos.length * 0.5) {
      await mostrarModalAlerta({
        tipo: "warning",
        titulo: "Revisa los equipos omitidos",
        subtitulo: "Se descartó una cantidad elevada de registros",
        mensaje: `El archivo contiene ${equiposExtraidos.length} equipos, pero solo ${currentEquiposPaso1.length} se consideraron nuevos. Los ${omitidosGuardados} restantes se omitieron por estar ya registrados o por compartir código/serie/nombre. Si esperabas importar más equipos, revisa que el archivo no repita un mismo código institucional en todas las filas.`,
        textoBoton: "Entendido"
      });
    }
  } catch (err) {
    await mostrarModalAlerta({
      tipo: "danger",
      titulo: "Error al Procesar Inventario Técnico",
      subtitulo: "Fallo durante la lectura o análisis del archivo",
      mensaje: err.message,
      textoBoton: "Aceptar"
    });
  }
}

async function procesarArchivoAdicionalEnVinculador(file) {
  try {
    mostrarToast("Añadiendo archivo complementario...");
    const { workbook } = await leerArchivoExcel(file);
    const equipos = obtenerEquiposActivosVinculador();
    const nuevoAnalisis = analizarLibroCompletoAnexos(workbook, file.name, equipos);

    if (!currentVinculadorAnalisis) {
      currentVinculadorAnalisis = nuevoAnalisis;
    } else {
      currentVinculadorAnalisis.hojasDetectadas = [
        ...(currentVinculadorAnalisis.hojasDetectadas || []),
        ...(nuevoAnalisis.hojasDetectadas || [])
      ];
      currentVinculadorAnalisis.documentosIndividuales = [
        ...(currentVinculadorAnalisis.documentosIndividuales || []),
        ...(nuevoAnalisis.documentosIndividuales || [])
      ];
      currentVinculadorAnalisis.documentosMultiEquipo = [
        ...(currentVinculadorAnalisis.documentosMultiEquipo || []),
        ...(nuevoAnalisis.documentosMultiEquipo || [])
      ];
    }

    (nuevoAnalisis.documentosIndividuales || []).forEach(doc => {
      if (!doc.matchedEquipoId) {
        const m = buscarMejorCoincidenciaEquipo(doc.encabezado || doc, equipos);
        if (m?.equipo) {
          doc.matchedEquipoId = m.equipo.id;
          doc.matchedCriterio = m.criterio;
        }
      }
      if (doc.matchedEquipoId) {
        currentVinculadorMapeos[doc.id] = doc.matchedEquipoId;
      }
    });
    (nuevoAnalisis.documentosMultiEquipo || []).forEach(sheet => {
      (sheet.filas || []).forEach(row => {
        if (!row.matchedEquipoId) {
          const m = buscarMejorCoincidenciaEquipo({
            nombre: row.equipo_asociado || row.equipo,
            codigo: row.codigo_equipo || row.codigo || row.equipo_asociado,
            serie: row.serie_equipo || row.serie,
            repuesto: row.repuesto || row.descripcion,
            descripcion: row.descripcion,
            marca: row.marca,
            modelo: row.modelo
          }, equipos);
          if (m?.equipo) {
            row.matchedEquipoId = m.equipo.id;
            row.matchedCriterio = m.criterio;
          }
        }
        if (row.matchedEquipoId) {
          currentVinculadorMapeos[row.rowId] = row.matchedEquipoId;
        }
      });
    });

    renderizarAnalisisVinculador();
    mostrarToast("Documentos complementarios integrados para revisión.");
  } catch (err) {
    await mostrarModalAlerta({
      tipo: "danger",
      titulo: "Error al Añadir Archivo",
      subtitulo: "Fallo durante la lectura del archivo complementario",
      mensaje: err.message,
      textoBoton: "Aceptar"
    });
  }
}

/**
 * Importa una orden de trabajo en PDF (talonario del Hospital del Niño o
 * formulario oficial del Anexo 6). El PDF se guarda en IndexedDB y solo se
 * conserva una referencia en el documento vinculado.
 */
async function procesarArchivoPdfAnexo6(file, tipoAnexoEsperado) {
  const nombreArchivo = file.name || "orden.pdf";

  if (tipoAnexoEsperado && tipoAnexoEsperado !== "anexo_6") {
    await mostrarAlertaArchivoInvalido({
      nombreArchivo,
      motivo: "Los archivos PDF de órdenes de trabajo solo se aceptan en el segmento del Anexo 6.",
      sugerencias: "Cargue el PDF desde «Órdenes de Trabajo y Servicio Técnico» o exporte el anexo correspondiente a Excel."
    });
    return;
  }

  mostrarToast(`Analizando PDF "${nombreArchivo}"...`);

  let guardado;
  try {
    guardado = await guardarPdf(file);
  } catch (err) {
    await mostrarAlertaArchivoInvalido({
      nombreArchivo,
      motivo: err.message || "No se pudo leer el archivo PDF.",
      sugerencias: "Verifique que el archivo sea un PDF válido y vuelva a intentarlo."
    });
    return;
  }

  const texto = await leerTextoBasicoPdf(file);
  const formato = detectarFormatoOrdenPdf(nombreArchivo, texto);
  const campos = extraerCamposOrdenDeTexto(texto);
  const codigo = extraerCodigoEquipoDeTexto(`${nombreArchivo} ${texto}`) || campos.codigo || "";
  const equipos = obtenerEquiposActivosVinculador();
  equipos.forEach((eq, idx) => { if (!eq.id) eq.id = idx + 1; });

  const encabezado = {
    codigo,
    nombre: campos.nombre || "",
    marca: campos.marca || "",
    modelo: campos.modelo || "",
    serie: campos.serie || "",
    ubicacion: campos.ubicacion || ""
  };
  const coincidencia = buscarMejorCoincidenciaEquipo(encabezado, equipos);

  const doc = {
    id: `doc-anexo6-pdf-${guardado.ref || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`,
    tipo: "anexo_6",
    tipoTitulo: `Orden de trabajo — ${formato.etiqueta}`,
    sheetName: nombreArchivo,
    archivoOrigen: nombreArchivo,
    esIndividual: true,
    origenImportacion: "pdf",
    encabezado,
    reporta: campos.reporta || "Servicio solicitante",
    problema: campos.problema || "Revisión técnica correctiva",
    tecnico: campos.tecnico || "Ing. Biomédico / Técnico UGEM",
    horas_reparacion: 4.0,
    pdfRef: guardado.ref || null,
    pdfNombre: nombreArchivo,
    pdfTamano: guardado.tamano || file.size || 0,
    pdfMime: guardado.mime || "application/pdf",
    pdfFormato: formato.clave,
    pdfFormatoEtiqueta: formato.etiqueta,
    matchedEquipoId: coincidencia?.equipo?.id || null,
    matchedCriterio: coincidencia?.criterio || null
  };

  if (!guardado.ref) pdfMemoriaPorDoc.set(doc.id, guardado.dataUrl);

  if (!currentVinculadorAnalisis) {
    currentVinculadorAnalisis = {
      nombreArchivo,
      hojasDetectadas: [],
      anexo3Equipos: equipos,
      documentosIndividuales: [],
      documentosMultiEquipo: []
    };
  } else {
    // Reemplaza una versión previa del mismo archivo sin duplicar tarjetas.
    (currentVinculadorAnalisis.documentosIndividuales || [])
      .filter(d => d.archivoOrigen === nombreArchivo)
      .forEach(d => pdfMemoriaPorDoc.delete(d.id));
    currentVinculadorAnalisis.documentosIndividuales = (currentVinculadorAnalisis.documentosIndividuales || [])
      .filter(d => d.archivoOrigen !== nombreArchivo);
    currentVinculadorAnalisis.documentosMultiEquipo = (currentVinculadorAnalisis.documentosMultiEquipo || [])
      .filter(m => m.archivoOrigen !== nombreArchivo);
  }

  currentVinculadorAnalisis.documentosIndividuales.push(doc);

  if (!currentVinculadorAnalisis.hojasDetectadas) currentVinculadorAnalisis.hojasDetectadas = [];
  if (!currentVinculadorAnalisis.hojasDetectadas.some(h => h.sheetName === nombreArchivo)) {
    currentVinculadorAnalisis.hojasDetectadas.push({
      sheetName: nombreArchivo,
      tipo: "anexo_6",
      tipoArchivo: "pdf",
      formato: formato.clave
    });
  }

  if (doc.matchedEquipoId) currentVinculadorMapeos[doc.id] = doc.matchedEquipoId;

  renderizarAnalisisVinculador();

  if (!guardado.ref) {
    mostrarToast("IndexedDB no está disponible: el PDF se conservó solo durante esta sesión.", "warning");
  }
  if (formato.clave === "orden_trabajo") {
    mostrarToast("Se aceptó el PDF, pero no se pudo identificar si es del Hospital del Niño o del Anexo 6. Revise el formato en la tarjeta.", "warning");
  }

  const destino = doc.matchedEquipoId
    ? ` • vinculado a ${coincidencia.equipo.nombre}`
    : " • seleccione el equipo en la tarjeta";
  mostrarToast(`PDF "${nombreArchivo}" cargado (${formato.etiqueta})${destino}.`);
}

async function procesarArchivoSegmentoAnexo(file, tipoAnexo) {
  try {
    if (esPdf(file)) {
      await procesarArchivoPdfAnexo6(file, tipoAnexo);
      return;
    }

    mostrarToast(`Analizando archivo "${file.name}"...`);
    const { workbook } = await leerArchivoExcel(file);

    // 1. ANÁLISIS PREVIO DE CONTENIDO Y ESTRUCTURA DEL DOCUMENTO
    const analisisPre = validarYAnalizarArchivoSegmento(workbook, file.name, tipoAnexo);
    if (!analisisPre.compatible) {
      await mostrarAlertaArchivoInvalido({
        nombreArchivo: file.name,
        motivo: analisisPre.motivo || "El archivo no cumple con la estructura esperada.",
        sugerencias: analisisPre.sugerencia || "Verifique que el documento corresponda al anexo seleccionado y contenga encabezados válidos."
      });
      return;
    }

    if (analisisPre.esDiscrepancia) {
      const redirigir = await mostrarAlertaDiscrepanciaArchivo({
        nombreArchivo: file.name,
        nombreEsperado: analisisPre.nombreEsperado,
        nombreDetectado: analisisPre.nombreDetectado,
        tipoEsperado: tipoAnexo,
        tipoDetectado: analisisPre.tipoDetectado
      });
      if (!redirigir) {
        mostrarToast("Carga cancelada por discrepancia de documento.");
        return;
      }
      tipoAnexo = analisisPre.tipoDetectado;
    }

    // 2. DETECCIÓN Y GESTIÓN DE ARCHIVOS DUPLICADOS
    let esDuplicado = false;
    if (currentVinculadorAnalisis) {
      const yaEnIndiv = (currentVinculadorAnalisis.documentosIndividuales || []).some(d => d.archivoOrigen === file.name);
      const yaEnMulti = (currentVinculadorAnalisis.documentosMultiEquipo || []).some(m => m.archivoOrigen === file.name);
      if (yaEnIndiv || yaEnMulti) {
        esDuplicado = true;
        // Limpiar versiones previas de este archivo para actualizarlo limpiamente sin duplicados
        currentVinculadorAnalisis.documentosIndividuales = (currentVinculadorAnalisis.documentosIndividuales || [])
          .filter(d => d.archivoOrigen !== file.name);
        currentVinculadorAnalisis.documentosMultiEquipo = (currentVinculadorAnalisis.documentosMultiEquipo || [])
          .filter(m => m.archivoOrigen !== file.name);
      }
    }

    // 3. Obtener equipos del inventario asegurando que tengan ID
    let equipos = obtenerEquiposActivosVinculador();
    equipos.forEach((eq, idx) => { if (!eq.id) eq.id = idx + 1; });

    const res = extraerDocumentoDesdeArchivoEspecifico(workbook, file.name, tipoAnexo, equipos);

    if (!currentVinculadorAnalisis) {
      currentVinculadorAnalisis = {
        nombreArchivo: file.name,
        hojasDetectadas: [],
        anexo3Equipos: equipos,
        documentosIndividuales: [],
        documentosMultiEquipo: []
      };
    }

    // Si el archivo contiene múltiples hojas oficiales reconocidas, integrar todas
    if (res.analisisCompleto) {
      const full = res.analisisCompleto;
      (full.hojasDetectadas || []).forEach(h => {
        if (!currentVinculadorAnalisis.hojasDetectadas.some(x => x.sheetName === h.sheetName)) {
          currentVinculadorAnalisis.hojasDetectadas.push(h);
        }
      });
      (full.documentosIndividuales || []).forEach(doc => {
        doc.archivoOrigen = doc.archivoOrigen || file.name;
        if (!doc.matchedEquipoId) {
          const m = buscarMejorCoincidenciaEquipo(doc.encabezado || doc, equipos);
          if (m?.equipo) {
            doc.matchedEquipoId = m.equipo.id;
            doc.matchedCriterio = m.criterio;
          }
        }
        currentVinculadorAnalisis.documentosIndividuales = (currentVinculadorAnalisis.documentosIndividuales || [])
          .filter(d => !(d.archivoOrigen === file.name && d.sheetName === doc.sheetName));
        currentVinculadorAnalisis.documentosIndividuales.push(doc);
        if (doc.matchedEquipoId) {
          currentVinculadorMapeos[doc.id] = doc.matchedEquipoId;
          if (doc.foto) {
            const eqTarget = (typeof equipos !== "undefined" && equipos ? equipos.find(e => e.id === doc.matchedEquipoId) : null) || (currentEquiposPaso1 || []).find(e => e.id === doc.matchedEquipoId);
            if (eqTarget) {
              eqTarget.foto = doc.foto;
            }
          }
        }
      });
      (full.documentosMultiEquipo || []).forEach(sheet => {
        sheet.archivoOrigen = sheet.archivoOrigen || file.name;
        currentVinculadorAnalisis.documentosMultiEquipo = (currentVinculadorAnalisis.documentosMultiEquipo || [])
          .filter(s => !(s.tipo === sheet.tipo && s.sheetName === sheet.sheetName));
        currentVinculadorAnalisis.documentosMultiEquipo.push(sheet);
        (sheet.filas || []).forEach(row => {
          if (!row.matchedEquipoId) {
            const m = buscarMejorCoincidenciaEquipo({
              nombre: row.equipo_asociado || row.equipo,
              codigo: row.codigo_equipo || row.codigo || row.equipo_asociado,
              serie: row.serie_equipo || row.serie,
              repuesto: row.repuesto || row.descripcion,
              descripcion: row.descripcion,
              marca: row.marca,
              modelo: row.modelo
            }, equipos);
            if (m?.equipo) {
              row.matchedEquipoId = m.equipo.id;
              row.matchedCriterio = m.criterio;
            }
          }
          if (row.matchedEquipoId) {
            currentVinculadorMapeos[row.rowId] = row.matchedEquipoId;
          }
        });
      });
    }

    if (res.hojaDetectada) {
      const yaExiste = (currentVinculadorAnalisis.hojasDetectadas || []).some(h => h.sheetName === res.hojaDetectada.sheetName);
      if (!yaExiste) {
        currentVinculadorAnalisis.hojasDetectadas = [...(currentVinculadorAnalisis.hojasDetectadas || []), res.hojaDetectada];
      }
    }

    // Extraer documentos individuales (soporta múltiples fichas técnicas o documentos)
    const docsIndiv = res.docs || (res.doc ? [res.doc] : (res.documentoIndividual ? [res.documentoIndividual] : []));
    if (docsIndiv.length > 0) {
      docsIndiv.forEach(doc => {
        doc.archivoOrigen = doc.archivoOrigen || file.name;
        if (!doc.matchedEquipoId) {
          const m = buscarMejorCoincidenciaEquipo(doc.encabezado || doc, equipos);
          if (m?.equipo) {
            doc.matchedEquipoId = m.equipo.id;
            doc.matchedCriterio = m.criterio;
          }
        }
        currentVinculadorAnalisis.documentosIndividuales = (currentVinculadorAnalisis.documentosIndividuales || [])
          .filter(d => !(d.id === doc.id || (d.archivoOrigen === file.name && d.sheetName === doc.sheetName && d.encabezado?.codigo === doc.encabezado?.codigo && d.encabezado?.serie === doc.encabezado?.serie)));
        currentVinculadorAnalisis.documentosIndividuales.push(doc);
        if (doc.matchedEquipoId) {
          currentVinculadorMapeos[doc.id] = doc.matchedEquipoId;
          if (doc.foto) {
            const eqTarget = (typeof equipos !== "undefined" && equipos ? equipos.find(e => e.id === doc.matchedEquipoId) : null) || (currentEquiposPaso1 || []).find(e => e.id === doc.matchedEquipoId);
            if (eqTarget) {
              eqTarget.foto = doc.foto;
            }
          }
        }
      });
    }

    // Extraer documentos multi-equipo (Anexo 4, 9, 10)
    const docMul = res.sheet || res.documentoMultiEquipo;
    if (docMul) {
      docMul.archivoOrigen = docMul.archivoOrigen || file.name;
      (docMul.filas || []).forEach(row => {
        if (!row.matchedEquipoId) {
          const m = buscarMejorCoincidenciaEquipo({
            nombre: row.equipo_asociado || row.equipo,
            codigo: row.codigo_equipo || row.codigo || row.equipo_asociado,
            serie: row.serie_equipo || row.serie,
            repuesto: row.repuesto || row.descripcion,
            descripcion: row.descripcion,
            marca: row.marca,
            modelo: row.modelo
          }, equipos);
          if (m?.equipo) {
            row.matchedEquipoId = m.equipo.id;
            row.matchedCriterio = m.criterio;
          }
        }
        if (row.matchedEquipoId) {
          currentVinculadorMapeos[row.rowId] = row.matchedEquipoId;
        }
      });
      currentVinculadorAnalisis.documentosMultiEquipo = (currentVinculadorAnalisis.documentosMultiEquipo || [])
        .filter(s => !(s.tipo === tipoAnexo && s.sheetName === docMul.sheetName));
      currentVinculadorAnalisis.documentosMultiEquipo.push(docMul);
    }

    renderizarAnalisisVinculador();

    const countAdded = docsIndiv.length || (docMul?.filas ? docMul.filas.length : 1);
    if (esDuplicado) {
      mostrarToast(`Archivo duplicado: Se actualizaron los datos de "${file.name}" sin duplicar registros.`);
    } else {
      mostrarToast(`¡Archivo "${file.name}" cargado exitosamente (${countAdded} registro${countAdded === 1 ? '' : 's'})!`);
    }
  } catch (err) {
    await mostrarModalAlerta({
      tipo: "danger",
      titulo: "Error al Cargar Archivo",
      subtitulo: "Ocurrió un error al procesar el archivo en este segmento",
      mensaje: err.message,
      textoBoton: "Aceptar"
    });
  }
}

function actualizarBadgeSegmento(badgeId, textId, total, singular, plural) {
  const badge = document.getElementById(badgeId);
  const text = document.getElementById(textId);
  if (!badge || !text) return;
  if (total > 0) {
    badge.className = "anexo-status-badge status-loaded";
    text.innerText = `Cargado: ${total} ${total === 1 ? singular : plural}`;
  } else {
    badge.className = "anexo-status-badge status-pending";
    text.innerText = "Pendiente de subir";
  }
}

function renderizarCardDocumentoIndividual(doc, equipos) {
  const preSelectedId = currentVinculadorMapeos[doc.id] !== undefined ? currentVinculadorMapeos[doc.id] : doc.matchedEquipoId;
  const matched = equipos.find(e => String(e.id) === String(preSelectedId));
  const tieneCoincidencia = !!matched;

  const optionsHtml = [
    `<option value="">-- No vincular este documento --</option>`,
    ...equipos.map(e => `
      <option value="${e.id}" ${String(e.id) === String(preSelectedId) ? 'selected' : ''}>
        [${e.codigo_institucional || e.codigo_patrimonial || 'S/C'}] ${e.nombre} - ${e.fabricante || ''} ${e.modelo || ''} (Serie: ${e.serie || 'S/S'})
      </option>
    `)
  ].join("");

  const enc = doc.encabezado || {};
  const tienePdf = !!doc.pdfRef || pdfMemoriaPorDoc.has(doc.id);
  const btnPdfHtml = tienePdf ? `
          <button type="button" class="btn-ver-pdf" data-doc-id="${doc.id}"
            data-pdf-ref="${escapeHtml(doc.pdfRef || '')}"
            data-pdf-nombre="${escapeHtml(doc.pdfNombre || doc.archivoOrigen || 'orden.pdf')}"
            title="Abrir el PDF importado">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
              <circle cx="12" cy="12" r="3"></circle>
            </svg>
            <span>Ver PDF</span>
          </button>` : "";

  return `
    <div class="vinculo-card" id="card-${doc.id}" style="border-left: 4px solid ${tieneCoincidencia ? '#16a34a' : '#d97706'}; margin-bottom: 10px;">
      <div class="vinculo-card-top">
        <span class="vinculo-doc-title">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
            <polyline points="14 2 14 8 20 8"></polyline>
          </svg>
          <strong>${doc.tipoTitulo || doc.sheetName || 'Documento Técnico'}</strong>
          ${doc.archivoOrigen ? `<span style="font-size: 11px; color: #64748b; font-weight: normal; margin-left: 6px;">(${doc.archivoOrigen})</span>` : ''}
        </span>
        <div style="display: flex; align-items: center; gap: 8px;">
          ${btnPdfHtml}
          <span class="vinculo-match-status ${tieneCoincidencia ? 'vinculo-match-auto' : 'vinculo-match-manual'}">
            ${tieneCoincidencia ? (doc.matchedCriterio ? '✓ Auto-vinculado: ' + doc.matchedCriterio : '✓ Asignado al equipo') : 'Pendiente de asignación'}
          </span>
          <button type="button" class="btn-quitar-doc" data-doc-id="${doc.id}" title="Eliminar este documento de la lista">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="3 6 5 6 21 6"></polyline>
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
            </svg>
            <span>Eliminar</span>
          </button>
        </div>
      </div>

      ${doc.foto ? `
        <div style="display: flex; align-items: center; gap: 10px; margin: 8px 0; padding: 6px 10px; background: #fff1f2; border: 1px solid #fecdd3; border-radius: 6px;">
          <img src="${doc.foto}" alt="Foto del equipo" style="width: 44px; height: 44px; object-fit: cover; border-radius: 6px; border: 1px solid #fda4af; box-shadow: 0 1px 3px rgba(0,0,0,0.1);" />
          <div>
            <span style="font-size: 11px; font-weight: 700; color: #980433;">Fotografía detectada en Ficha Técnica</span>
            <div style="font-size: 10.5px; color: #64748b;">Se asociará y mostrará automáticamente en el perfil del equipo.</div>
          </div>
        </div>
      ` : ''}

      <div class="vinculo-meta-tags">
        ${enc.codigo ? `<span class="vinculo-tag">Cód: <strong>${enc.codigo}</strong></span>` : ''}
        ${enc.nombre ? `<span class="vinculo-tag">Equipo: <strong>${enc.nombre}</strong></span>` : ''}
        ${enc.marca ? `<span class="vinculo-tag">Marca: <strong>${enc.marca}</strong></span>` : ''}
        ${enc.modelo ? `<span class="vinculo-tag">Modelo: <strong>${enc.modelo}</strong></span>` : ''}
        ${enc.serie ? `<span class="vinculo-tag">Serie: <strong>${enc.serie}</strong></span>` : ''}
        ${enc.ubicacion ? `<span class="vinculo-tag">Ubicación: <strong>${enc.ubicacion}</strong></span>` : ''}
        ${doc.pdfFormatoEtiqueta ? `<span class="vinculo-tag" style="background:#eff6ff;color:#1d4ed8;border-color:#bfdbfe;">Formato: <strong>${escapeHtml(doc.pdfFormatoEtiqueta)}</strong></span>` : ''}
        ${doc.especificaciones?.voltaje ? `<span class="vinculo-tag">Voltaje: <strong>${doc.especificaciones.voltaje}</strong></span>` : ''}
        ${doc.especificaciones?.potencia ? `<span class="vinculo-tag">Potencia: <strong>${doc.especificaciones.potencia}</strong></span>` : ''}
        ${doc.costo_adquisicion ? `<span class="vinculo-tag" style="background: #ecfdf5; color: #166534; font-weight: 700; border-color: #bbf7d0;">Costo: Bs. ${Number(doc.costo_adquisicion).toLocaleString()}</span>` : ''}
        ${doc.eventos ? `<span class="vinculo-tag">Historial: <strong>${doc.eventos.length} eventos</strong></span>` : ''}
        ${doc.horas_reparacion ? `<span class="vinculo-tag">Tiempo servicio: <strong>${doc.horas_reparacion} hrs</strong></span>` : ''}
        ${doc.horas_uso_dia ? `<span class="vinculo-tag">Uso: <strong>${doc.horas_uso_dia} hrs/día</strong></span>` : ''}
      </div>

      <div style="display: flex; flex-direction: column; gap: 4px; margin-top: 4px;">
        <label style="font-size: 11px; font-weight: 700; color: #475569;">
          Equipo del inventario vinculado:
          ${matched ? `<span style="font-weight: 600; color: #166534; margin-left: 4px;">[${matched.codigo_institucional || matched.codigo_patrimonial || 'S/C'}] ${matched.nombre}</span>` : ''}
        </label>
        <select class="vinculo-select select-vinculo-equipo" data-doc-id="${doc.id}">
          ${optionsHtml}
        </select>
      </div>
    </div>
  `;
}

function renderizarTablaMultiEquipo(sheet, equipos) {
  const filas = sheet.filas || [];
  if (!filas.length) {
    return `<p style="margin: 0; font-size: 11.5px; color: #64748b;">Plantilla sin registros detectados.</p>`;
  }

  // Generador de opciones para los desplegables de equipo
  const getEquipoOptions = (selectedId) => {
    return [
      `<option value="">-- Seleccionar equipo del inventario --</option>`,
      ...equipos.map(e => `
        <option value="${e.id}" ${String(e.id) === String(selectedId) ? 'selected' : ''}>
          [${e.codigo_institucional || e.codigo_patrimonial || 'S/C'}] ${e.nombre} - ${e.fabricante || ''} (Serie: ${e.serie || 'S/S'})
        </option>
      `)
    ].join("");
  };

  const headerBarHtml = `
    <div class="multi-sheet-header">
      <div class="multi-sheet-title">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
          <polyline points="14 2 14 8 20 8"></polyline>
        </svg>
        <strong>${sheet.tipoTitulo || sheet.sheetName}</strong>
        <span class="multi-sheet-badge">${filas.length} registros</span>
        ${sheet.archivoOrigen ? `<span class="multi-sheet-file">(${sheet.archivoOrigen})</span>` : ''}
      </div>
      <button type="button" class="btn-quitar-multi-sheet" data-sheet-id="${sheet.id}" title="Quitar este archivo de la lista">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="3 6 5 6 21 6"></polyline>
          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
        </svg>
        <span>Quitar archivo</span>
      </button>
    </div>
  `;

  // TABLA DEDICADA PARA ANEXO 4: INVENTARIO DE REPUESTOS Y ACCESORIOS
  if (sheet.tipo === "anexo_4") {
    return `
      ${headerBarHtml}
      <div style="max-height: 280px; overflow-y: auto; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 6px 6px;">
        <table class="doc-contracts-table" style="width: 100%; border-collapse: collapse; font-size: 12px;">
          <thead>
            <tr style="background: #f8fafc; border-bottom: 2px solid #e2e8f0;">
              <th style="padding: 8px 10px; text-align: left;" data-tooltip-title="Repuesto / Accesorio" data-tooltip="Nombre técnico de la pieza, sensor o consumible adquirido y número de parte (Anexo 4).">Repuesto / Accesorio</th>
              <th style="padding: 8px 10px; text-align: left;" data-tooltip-title="Equipo Asociado (Documento)" data-tooltip="Nombre o código del equipo mencionado en el archivo Excel de origen.">Equipo Asociado (Documento)</th>
              <th style="padding: 8px 10px; text-align: center; width: 60px;" data-tooltip-title="Cantidad" data-tooltip="Unidades del repuesto o accesorio asignadas en este registro.">Cant.</th>
              <th style="padding: 8px 10px; text-align: right; width: 115px;" data-tooltip-title="Costo Total Repuesto" data-tooltip="Monto en Bolivianos que se sumará al Costo Total de Mantenimiento (CT) del equipo vinculado.">Costo [Bs]</th>
              <th style="padding: 8px 10px; text-align: left; min-width: 260px;" data-tooltip-title="Equipo Vinculado" data-tooltip="Seleccione el equipo de su inventario que recibirá este registro y costo de repuesto en su cálculo REB.">Vincular al Equipo en Inventario</th>
              <th style="padding: 8px 10px; text-align: center; width: 45px;" data-tooltip-title="Acción" data-tooltip="Descartar esta fila antes de guardar la importación.">Acción</th>
            </tr>
          </thead>
          <tbody>
            ${filas.map((row, idx) => {
              const assignedId = currentVinculadorMapeos[row.rowId] !== undefined ? currentVinculadorMapeos[row.rowId] : row.matchedEquipoId;
              const matchedEq = equipos.find(e => String(e.id) === String(assignedId));
              const costo = Number(row.costo_total) || (Number(row.costo_compra) * Number(row.cantidad)) || Number(row.costo_compra) || 0;
              const costoUnit = Number(row.costo_compra) || 0;
              const nombreRep = row.repuesto || row.descripcion || `Repuesto #${idx + 1}`;
              const pPart = row.numero_parte ? `<br><small style="color: #64748b;">N° Parte: <strong>${row.numero_parte}</strong></small>` : '';
              const desc = (row.descripcion && row.descripcion !== row.repuesto) ? `<br><small style="color: #94a3b8;">${row.descripcion}</small>` : '';

              return `
                <tr style="border-bottom: 1px solid #f1f5f9;">
                  <td style="padding: 8px 10px;">
                    <strong style="color: #0f172a;">${nombreRep}</strong>
                    ${pPart}
                    ${desc}
                  </td>
                  <td style="padding: 8px 10px; color: #334155; font-weight: 500;">
                    ${row.equipo_asociado || row.equipo || '<em style="color: #94a3b8;">No especificado</em>'}
                  </td>
                  <td style="padding: 8px 10px; text-align: center; font-weight: 600;">
                    ${row.cantidad || 1}
                  </td>
                  <td style="padding: 8px 10px; text-align: right;">
                    <span style="font-weight: 700; color: #0f172a;">Bs. ${costo.toLocaleString()}</span>
                    ${(row.cantidad > 1 && costoUnit > 0) ? `<br><small style="color: #64748b;">(Bs. ${costoUnit.toLocaleString()} c/u)</small>` : ''}
                  </td>
                  <td style="padding: 8px 10px;">
                    <div style="display: flex; flex-direction: column; gap: 3px;">
                      <select class="vinculo-select select-vinculo-multi" data-row-id="${row.rowId}" style="width: 100%; font-size: 11.5px; padding: 4px 6px;">
                        ${getEquipoOptions(assignedId)}
                      </select>
                      ${matchedEq ? `
                        <span style="font-size: 10.5px; color: #166534; font-weight: 600;">✓ Vinculado a: [${matchedEq.codigo_institucional || matchedEq.codigo_patrimonial}] ${matchedEq.nombre}</span>
                      ` : `
                        <span style="font-size: 10.5px; color: #b45309; font-weight: 500;">Seleccione el equipo correspondiente</span>
                      `}
                    </div>
                  </td>
                  <td style="padding: 8px 10px; text-align: center;">
                    <button type="button" class="btn-quitar-multi-row" data-sheet-id="${sheet.id}" data-row-id="${row.rowId}" title="Eliminar este ítem">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                        <line x1="18" y1="6" x2="6" y2="18"></line>
                        <line x1="6" y1="6" x2="18" y2="18"></line>
                      </svg>
                    </button>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  // TABLA DEDICADA PARA ANEXO 9: CONTROL DE CONTRATOS
  if (sheet.tipo === "anexo_9") {
    return `
      ${headerBarHtml}
      <div style="max-height: 280px; overflow-y: auto; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 6px 6px;">
        <table class="doc-contracts-table" style="width: 100%; border-collapse: collapse; font-size: 12px;">
          <thead>
            <tr style="background: #f8fafc; border-bottom: 2px solid #e2e8f0;">
              <th style="padding: 8px 10px; text-align: left;" data-tooltip-title="Proveedor / Tipo Contrato" data-tooltip="Empresa prestadora del servicio técnico y modalidad del contrato (preventivo, correctivo o todo costo, Anexo 9).">Proveedor / Tipo Contrato</th>
              <th style="padding: 8px 10px; text-align: left;" data-tooltip-title="Equipo Asociado (Documento)" data-tooltip="Equipo y número de serie especificado dentro del documento de contrato.">Equipo Asociado (Documento)</th>
              <th style="padding: 8px 10px; text-align: left;" data-tooltip-title="Vigencia / Periodo" data-tooltip="Duración de cobertura contractual y fecha de expiración de garantía o servicio.">Vigencia / Periodo</th>
              <th style="padding: 8px 10px; text-align: right; width: 115px;" data-tooltip-title="Costo del Contrato" data-tooltip="Monto en Bolivianos que alimentará el Costo Total de Mantenimiento (CT) en el índice REB.">Costo [Bs]</th>
              <th style="padding: 8px 10px; text-align: left; min-width: 260px;" data-tooltip-title="Vincular al Equipo" data-tooltip="Asocia este contrato tercerizado con el equipo biomédico correspondiente del inventario.">Vincular al Equipo en Inventario</th>
              <th style="padding: 8px 10px; text-align: center; width: 45px;" data-tooltip-title="Acción" data-tooltip="Excluir este contrato de la importación.">Acción</th>
            </tr>
          </thead>
          <tbody>
            ${filas.map((row, idx) => {
              const assignedId = currentVinculadorMapeos[row.rowId] !== undefined ? currentVinculadorMapeos[row.rowId] : row.matchedEquipoId;
              const matchedEq = equipos.find(e => String(e.id) === String(assignedId));
              const costo = Number(row.costo_contrato) || 0;
              const prov = row.proveedor || `Contrato #${idx + 1}`;
              const tipoCont = row.tipo_contrato ? `<br><small style="color: #64748b;">${row.tipo_contrato}</small>` : '';

              return `
                <tr style="border-bottom: 1px solid #f1f5f9;">
                  <td style="padding: 8px 10px;">
                    <strong style="color: #0f172a;">${prov}</strong>
                    ${tipoCont}
                  </td>
                  <td style="padding: 8px 10px; color: #334155; font-weight: 500;">
                    ${row.equipo || '<em style="color: #94a3b8;">No especificado</em>'}
                    ${row.serie ? `<br><small style="color: #64748b;">S/N: ${row.serie}</small>` : ''}
                  </td>
                  <td style="padding: 8px 10px; color: #475569;">
                    ${row.periodo || 'Anual'}
                    ${row.vencimiento ? `<br><small style="color: #64748b;">Vence: ${row.vencimiento}</small>` : ''}
                  </td>
                  <td style="padding: 8px 10px; text-align: right; font-weight: 700; color: #0f172a;">
                    Bs. ${costo.toLocaleString()}
                  </td>
                  <td style="padding: 8px 10px;">
                    <div style="display: flex; flex-direction: column; gap: 3px;">
                      <select class="vinculo-select select-vinculo-multi" data-row-id="${row.rowId}" style="width: 100%; font-size: 11.5px; padding: 4px 6px;">
                        ${getEquipoOptions(assignedId)}
                      </select>
                      ${matchedEq ? `
                        <span style="font-size: 10.5px; color: #166534; font-weight: 600;">✓ Vinculado a: [${matchedEq.codigo_institucional || matchedEq.codigo_patrimonial}] ${matchedEq.nombre}</span>
                      ` : `
                        <span style="font-size: 10.5px; color: #b45309; font-weight: 500;">Seleccione el equipo correspondiente</span>
                      `}
                    </div>
                  </td>
                  <td style="padding: 8px 10px; text-align: center;">
                    <button type="button" class="btn-quitar-multi-row" data-sheet-id="${sheet.id}" data-row-id="${row.rowId}" title="Eliminar este ítem">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                        <line x1="18" y1="6" x2="6" y2="18"></line>
                        <line x1="6" y1="6" x2="18" y2="18"></line>
                      </svg>
                    </button>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  // TABLA GENERAL PARA DEMÁS FORMATOS MULTI-EQUIPO (ANEXO 10, ETC.)
  return `
    ${headerBarHtml}
    <div style="max-height: 250px; overflow-y: auto; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 6px 6px;">
      <table class="doc-contracts-table" style="width: 100%; border-collapse: collapse; font-size: 12px;">
        <thead>
          <tr style="background: #f8fafc; border-bottom: 2px solid #e2e8f0;">
            <th style="padding: 8px 10px; text-align: left;" data-tooltip-title="Identificador / Ítem" data-tooltip="Código, orden de servicio o identificador extraído de la fila del documento anexo.">Identificador / Ítem</th>
            <th style="padding: 8px 10px; text-align: left;" data-tooltip-title="Equipo en Documento" data-tooltip="Nombre, marca o serie del dispositivo médico detectado en el documento.">Equipo Asociado en Documento</th>
            <th style="padding: 8px 10px; text-align: right; width: 100px;" data-tooltip-title="Costo [Bs]" data-tooltip="Importe económico en Bolivianos asociado al registro, si aplica.">Costo [Bs]</th>
            <th style="padding: 8px 10px; text-align: left; min-width: 250px;" data-tooltip-title="Equipo en Inventario" data-tooltip="Equipo del catálogo BIOMED-REB al que se adjuntará este anexo histórico.">Equipo Vinculado en Inventario</th>
            <th style="padding: 8px 10px; text-align: center; width: 45px;" data-tooltip-title="Acción" data-tooltip="Retirar fila de esta importación.">Acción</th>
          </tr>
        </thead>
        <tbody>
          ${filas.map(row => {
            const assignedId = currentVinculadorMapeos[row.rowId] !== undefined ? currentVinculadorMapeos[row.rowId] : row.matchedEquipoId;
            const matchedEq = equipos.find(e => String(e.id) === String(assignedId));
            const costo = row.costo_contrato || row.costo_total || row.costo_compra || 0;
            return `
              <tr style="border-bottom: 1px solid #f1f5f9;">
                <td style="padding: 8px 10px;"><strong>${row.codigo || row.repuesto || row.serie || row.rowId}</strong></td>
                <td style="padding: 8px 10px;">${row.equipo || row.equipo_asociado || 'Equipo'}</td>
                <td style="padding: 8px 10px; text-align: right; font-weight: 700; color: #0f172a;">Bs. ${costo.toLocaleString()}</td>
                <td style="padding: 8px 10px;">
                  <select class="vinculo-select select-vinculo-multi" data-row-id="${row.rowId}" style="width: 100%; font-size: 11.5px; padding: 4px 6px;">
                    ${getEquipoOptions(assignedId)}
                  </select>
                </td>
                <td style="padding: 8px 10px; text-align: center;">
                  <button type="button" class="btn-quitar-multi-row" data-sheet-id="${sheet.id}" data-row-id="${row.rowId}" title="Eliminar este ítem">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                      <line x1="18" y1="6" x2="6" y2="18"></line>
                      <line x1="6" y1="6" x2="18" y2="18"></line>
                    </svg>
                  </button>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderizarAnalisisVinculador() {
  const equipos = obtenerEquiposActivosVinculador();
  const analisis = currentVinculadorAnalisis;

  // Badges de hojas detectadas
  const badgesCont = document.getElementById("vinculador-contenedor-badges-hojas");
  if (badgesCont) {
    if (analisis && analisis.hojasDetectadas && analisis.hojasDetectadas.length) {
      badgesCont.innerHTML = analisis.hojasDetectadas.map(h => {
        let highlightClass = h.tipo !== "otro" ? "anexo-highlight" : "";
        return `<span class="doc-sheet-badge ${highlightClass}"><strong>${h.sheetName}</strong> (${h.tipo})</span>`;
      }).join("");
    } else {
      badgesCont.innerHTML = `<span style="font-size: 11.5px; color: var(--text-muted);">Sin hojas cargadas aún. Suba archivos por cada anexo o cargue la muestra de prueba.</span>`;
    }
  }

  // KPIs Generales
  const countEq = analisis?.anexo3Equipos?.length || equipos.length;
  const countIndiv = analisis?.documentosIndividuales?.length || 0;
  const countMulti = (analisis?.documentosMultiEquipo || []).reduce((acc, m) => acc + (m.filas ? m.filas.length : 0), 0);

  const elEq = document.getElementById("vinc-count-equipos");
  if (elEq) elEq.innerText = countEq;
  const elInd = document.getElementById("vinc-count-individuales");
  if (elInd) elInd.innerText = countIndiv;
  const elMul = document.getElementById("vinc-count-multi");
  if (elMul) elMul.innerText = countMulti;

  // --- RENDERIZADO POR SEGMENTOS DE ANEXOS ---

  // SEGMENTO 1: Anexo 5 - Fichas Técnicas
  const docs5 = (analisis?.documentosIndividuales || []).filter(d => d.tipo === "anexo_5" || d.tipoAnexo === "anexo_5");
  actualizarBadgeSegmento("vinc-status-anexo5", "vinc-status-text-anexo5", docs5.length, "ficha técnica", "fichas técnicas");
  const cont5 = document.getElementById("vinc-contenedor-anexo5");
  if (cont5) {
    if (docs5.length) {
      cont5.innerHTML = docs5.map(d => renderizarCardDocumentoIndividual(d, equipos)).join("");
    } else {
      cont5.innerHTML = `
        <div class="anexo-empty-placeholder">
          <p>Ningún archivo de Ficha Técnica subido aún para este segmento.</p>
          <small>Pulse "Subir archivo" para cargar el Anexo 5 correspondiente.</small>
        </div>
      `;
    }
  }

  // SEGMENTO 2: Anexo 7 - Hojas de Vida
  const docs7 = (analisis?.documentosIndividuales || []).filter(d => d.tipo === "anexo_7" || d.tipoAnexo === "anexo_7");
  actualizarBadgeSegmento("vinc-status-anexo7", "vinc-status-text-anexo7", docs7.length, "hoja de vida", "hojas de vida");
  const cont7 = document.getElementById("vinc-contenedor-anexo7");
  if (cont7) {
    if (docs7.length) {
      cont7.innerHTML = docs7.map(d => renderizarCardDocumentoIndividual(d, equipos)).join("");
    } else {
      cont7.innerHTML = `
        <div class="anexo-empty-placeholder">
          <p>Ningún archivo de Hoja de Vida subido aún para este segmento.</p>
          <small>Pulse "Subir archivo" para cargar el Anexo 7 correspondiente.</small>
        </div>
      `;
    }
  }

  // SEGMENTO 3: Anexo 6 - Órdenes de Servicio
  const docs6 = (analisis?.documentosIndividuales || []).filter(d => d.tipo === "anexo_6" || d.tipoAnexo === "anexo_6");
  actualizarBadgeSegmento("vinc-status-anexo6", "vinc-status-text-anexo6", docs6.length, "orden", "órdenes");
  const cont6 = document.getElementById("vinc-contenedor-anexo6");
  if (cont6) {
    if (docs6.length) {
      cont6.innerHTML = docs6.map(d => renderizarCardDocumentoIndividual(d, equipos)).join("");
    } else {
      cont6.innerHTML = `
        <div class="anexo-empty-placeholder">
          <p>Ningún archivo de Órdenes de Servicio subido aún para este segmento.</p>
          <small>Pulse "Subir archivo" para cargar el Anexo 6 en Excel oficial o en PDF del Hospital del Niño / Anexo 6.</small>
        </div>
      `;
    }
  }

  // SEGMENTO 4: Anexo 9 - Control de Contratos
  const sheet9 = (analisis?.documentosMultiEquipo || []).find(s => s.tipo === "anexo_9");
  const count9 = sheet9?.filas?.length || 0;
  actualizarBadgeSegmento("vinc-status-anexo9", "vinc-status-text-anexo9", count9, "contrato", "contratos");
  const cont9 = document.getElementById("vinc-contenedor-anexo9");
  if (cont9) {
    if (count9) {
      cont9.innerHTML = renderizarTablaMultiEquipo(sheet9, equipos);
    } else {
      cont9.innerHTML = `
        <div class="anexo-empty-placeholder">
          <p>Ningún archivo de Contratos subido aún para este segmento.</p>
          <small>Pulse "Subir archivo" para cargar el Anexo 9 correspondiente.</small>
        </div>
      `;
    }
  }

  // SEGMENTO 5: Anexo 4 - Repuestos y Accesorios
  const sheet4 = (analisis?.documentosMultiEquipo || []).find(s => s.tipo === "anexo_4");
  const count4 = sheet4?.filas?.length || 0;
  actualizarBadgeSegmento("vinc-status-anexo4", "vinc-status-text-anexo4", count4, "repuesto", "repuestos");
  const cont4 = document.getElementById("vinc-contenedor-anexo4");
  if (cont4) {
    if (count4) {
      cont4.innerHTML = renderizarTablaMultiEquipo(sheet4, equipos);
    } else {
      cont4.innerHTML = `
        <div class="anexo-empty-placeholder">
          <p>Ningún archivo de Repuestos subido aún para este segmento.</p>
          <small>Pulse "Subir archivo" para cargar el Anexo 4 correspondiente.</small>
        </div>
      `;
    }
  }

  // SEGMENTO 6: Anexo 15 - Registro de Uso
  const docs15 = (analisis?.documentosIndividuales || []).filter(d => d.tipo === "anexo_15" || d.tipoAnexo === "anexo_15");
  actualizarBadgeSegmento("vinc-status-anexo15", "vinc-status-text-anexo15", docs15.length, "registro de uso", "registros de uso");
  const cont15 = document.getElementById("vinc-contenedor-anexo15");
  if (cont15) {
    if (docs15.length) {
      cont15.innerHTML = docs15.map(d => renderizarCardDocumentoIndividual(d, equipos)).join("");
    } else {
      cont15.innerHTML = `
        <div class="anexo-empty-placeholder">
          <p>Ningún archivo de Registro de Uso subido aún para este segmento.</p>
          <small>Pulse "Subir archivo" para cargar el Anexo 15 correspondiente.</small>
        </div>
      `;
    }
  }

  // SEGMENTO 7: Anexos 8, 10, 11 - Protocolos e Indicadores
  const multiOtros = (analisis?.documentosMultiEquipo || []).filter(s => s.tipo !== "anexo_9" && s.tipo !== "anexo_4");
  const countOtros = multiOtros.reduce((acc, s) => acc + (s.filas ? s.filas.length : 0), 0);
  actualizarBadgeSegmento("vinc-status-anexo-otros", "vinc-status-text-anexo-otros", countOtros, "protocolo", "protocolos");
  const contOtros = document.getElementById("vinc-contenedor-anexo-otros");
  if (contOtros) {
    if (multiOtros.length) {
      contOtros.innerHTML = multiOtros.map(sheet => `
        <div style="margin-bottom: 8px;">
          <strong style="font-size: 12px; color: #1e293b; display: block; margin-bottom: 4px;">${sheet.tipoTitulo} (${sheet.filas ? sheet.filas.length : 0} registros)</strong>
          ${renderizarTablaMultiEquipo(sheet, equipos)}
        </div>
      `).join("");
    } else {
      contOtros.innerHTML = `
        <div class="anexo-empty-placeholder">
          <p>Ningún archivo de Protocolos subido aún para este segmento.</p>
          <small>Pulse "Subir archivo" para cargar los Anexos 8, 10 u 11.</small>
        </div>
      `;
    }
  }

  // Conectar eventos change en los selectores de vinculación generados (documentos individuales)
  document.querySelectorAll(".select-vinculo-equipo").forEach(sel => {
    sel.addEventListener("change", (e) => {
      const docId = e.target.dataset.docId;
      currentVinculadorMapeos[docId] = e.target.value;
      renderizarPreviewRebVinculador();
    });
  });

  // Conectar eventos change en los selectores de vinculación generados (documentos multi-equipo: repuestos y contratos)
  document.querySelectorAll(".select-vinculo-multi").forEach(sel => {
    sel.addEventListener("change", (e) => {
      const rowId = e.target.dataset.rowId;
      currentVinculadorMapeos[rowId] = e.target.value;
      renderizarPreviewRebVinculador();
    });
  });

  // Conectar eventos click para botones de eliminación de documentos individuales
  document.querySelectorAll(".btn-quitar-doc").forEach(btn => {
    btn.addEventListener("click", () => {
      const docId = btn.dataset.docId;
      eliminarDocumentoIndividual(docId);
    });
  });

  // Conectar eventos click para abrir PDFs importados (Anexo 6)
  document.querySelectorAll(".btn-ver-pdf").forEach(btn => {
    btn.addEventListener("click", async () => {
      try {
        const docId = btn.dataset.docId;
        await abrirPdfRef(btn.dataset.pdfRef || null, {
          dataUrl: pdfMemoriaPorDoc.get(docId) || null,
          nombre: btn.dataset.pdfNombre || "orden.pdf"
        });
      } catch (err) {
        mostrarToast(err.message || "No se pudo abrir el PDF importado.", "error");
      }
    });
  });

  // Conectar eventos click para botones de eliminación de hojas multi-equipo
  document.querySelectorAll(".btn-quitar-multi-sheet").forEach(btn => {
    btn.addEventListener("click", () => {
      const sheetId = btn.dataset.sheetId;
      eliminarHojaMultiEquipo(sheetId);
    });
  });

  // Conectar eventos click para botones de eliminación de filas individuales
  document.querySelectorAll(".btn-quitar-multi-row").forEach(btn => {
    btn.addEventListener("click", () => {
      const sheetId = btn.dataset.sheetId;
      const rowId = btn.dataset.rowId;
      eliminarFilaMultiEquipo(sheetId, rowId);
    });
  });

  // Previa de variables REB
  renderizarPreviewRebVinculador();

  // Footer summary
  const footerSum = document.getElementById("vinculador-footer-summary");
  if (footerSum) {
    footerSum.innerText = `Paso 2 de 2: ${countIndiv} documentos específicos y ${countMulti} registros listos para vincular.`;
  }
}

function eliminarDocumentoIndividual(docId) {
  if (!currentVinculadorAnalisis || !currentVinculadorAnalisis.documentosIndividuales) return;
  const idx = currentVinculadorAnalisis.documentosIndividuales.findIndex(d => String(d.id) === String(docId));
  if (idx !== -1) {
    const docRemovido = currentVinculadorAnalisis.documentosIndividuales.splice(idx, 1)[0];
    delete currentVinculadorMapeos[docId];
    renderizarAnalisisVinculador();
    mostrarToast(`Documento "${docRemovido.tipoTitulo || 'eliminado'}" quitado correctamente.`);
  }
}

function eliminarHojaMultiEquipo(sheetId) {
  if (!currentVinculadorAnalisis || !currentVinculadorAnalisis.documentosMultiEquipo) return;
  const idx = currentVinculadorAnalisis.documentosMultiEquipo.findIndex(s => String(s.id) === String(sheetId));
  if (idx !== -1) {
    const sheetRemovida = currentVinculadorAnalisis.documentosMultiEquipo.splice(idx, 1)[0];
    (sheetRemovida.filas || []).forEach(r => {
      delete currentVinculadorMapeos[r.rowId];
    });
    renderizarAnalisisVinculador();
    mostrarToast(`Archivo/hoja "${sheetRemovida.tipoTitulo || sheetRemovida.sheetName}" eliminada correctamente.`);
  }
}

function eliminarFilaMultiEquipo(sheetId, rowId) {
  if (!currentVinculadorAnalisis || !currentVinculadorAnalisis.documentosMultiEquipo) return;
  const sheet = currentVinculadorAnalisis.documentosMultiEquipo.find(s => String(s.id) === String(sheetId));
  if (sheet && sheet.filas) {
    const fIdx = sheet.filas.findIndex(r => String(r.rowId) === String(rowId));
    if (fIdx !== -1) {
      sheet.filas.splice(fIdx, 1);
      delete currentVinculadorMapeos[rowId];
      if (sheet.filas.length === 0) {
        eliminarHojaMultiEquipo(sheetId);
        return;
      }
      renderizarAnalisisVinculador();
      mostrarToast("Registro eliminado de la lista.");
    }
  }
}

function renderizarPreviewRebVinculador() {
  const prevCont = document.getElementById("vinculador-contenedor-reb-preview");
  if (!prevCont) return;

  const equipos = obtenerEquiposActivosVinculador();
  const analisis = currentVinculadorAnalisis;
  if (!analisis) {
    prevCont.innerHTML = `<p style="margin: 0; font-size: 12px; color: var(--text-muted);">Los parámetros (CT, NDR, TRh, D) se calcularán al vincular documentos a los equipos del inventario.</p>`;
    return;
  }

  const previewData = [];
  equipos.forEach(eq => {
    let ct = 0;
    let partes = 0;
    (analisis.documentosMultiEquipo || []).forEach(sheet => {
      (sheet.filas || []).forEach(row => {
        const assignedId = currentVinculadorMapeos[row.rowId] !== undefined ? currentVinculadorMapeos[row.rowId] : row.matchedEquipoId;
        if (String(assignedId) === String(eq.id)) {
          if (sheet.tipo === "anexo_9") ct += (Number(row.costo_contrato) || 0);
          if (sheet.tipo === "anexo_4") {
            const c = Number(row.costo_total) || (Number(row.costo_compra) * Number(row.cantidad)) || 0;
            ct += c;
            partes += Number(row.cantidad) || 1;
          }
        }
      });
    });

    if (ct > 0 || partes > 0) {
      previewData.push({
        nombre: eq.nombre,
        codigo: eq.codigo_patrimonial,
        ct,
        ndr: partes >= 2 ? 0 : 1
      });
    }
  });

  if (previewData.length) {
    prevCont.innerHTML = `
      <div style="display: flex; flex-direction: column; gap: 6px;">
        <span style="font-size: 11.5px; font-weight: 700; color: #166534;">Impacto directo en parámetros cuantitativos REB:</span>
        <div style="display: flex; flex-wrap: wrap; gap: 8px;">
          ${previewData.map(p => `
            <div style="background: #ffffff; border: 1px solid #bbf7d0; border-radius: 6px; padding: 6px 10px; font-size: 11.5px;">
              <strong>${p.nombre}</strong> <code style="color: #64748b;">[${p.codigo}]</code>:
              <span style="color: #0f172a; font-weight: 700;">CT = Bs. ${p.ct.toLocaleString()}</span> |
              <span style="color: #1d4ed8; font-weight: 600;">NDR = ${p.ndr}</span>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  } else {
    prevCont.innerHTML = `<p style="margin: 0; font-size: 12px; color: var(--text-muted);">Asigne documentos a equipos del inventario para previsualizar el cálculo de CT, NDR y TRh.</p>`;
  }
}

function setupVinculadorModal() {
  document.getElementById("btn-cerrar-modal-vinculador")?.addEventListener("click", cerrarModalVinculador);
  document.getElementById("btn-cancelar-modal-vinculador")?.addEventListener("click", cerrarModalVinculador);

  // Navegación entre pasos
  document.getElementById("btn-paso-siguiente")?.addEventListener("click", async () => {
    await cambiarPasoVinculador(2);
  });
  document.getElementById("btn-paso-atras")?.addEventListener("click", async () => {
    await cambiarPasoVinculador(1);
  });

  // Paso 1: Subir inventario técnico
  const inpInvBase = document.getElementById("input-archivo-inventario-base");
  document.getElementById("btn-subir-inventario-base")?.addEventListener("click", () => inpInvBase?.click());
  inpInvBase?.addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (file) {
      procesarInventarioBasePaso1(file);
      e.target.value = "";
    }
  });

  const uploadBoxPaso1 = document.querySelector(".vinculador-upload-box");
  if (uploadBoxPaso1) {
    uploadBoxPaso1.addEventListener("dragover", (e) => {
      e.preventDefault();
      uploadBoxPaso1.style.borderColor = "#980433";
      uploadBoxPaso1.style.background = "#fff1f2";
    });
    uploadBoxPaso1.addEventListener("dragleave", () => {
      uploadBoxPaso1.style.borderColor = "";
      uploadBoxPaso1.style.background = "";
    });
    uploadBoxPaso1.addEventListener("drop", (e) => {
      e.preventDefault();
      uploadBoxPaso1.style.borderColor = "";
      uploadBoxPaso1.style.background = "";
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        procesarInventarioBasePaso1(file);
      }
    });
  }

  // Paso 1: Usar inventario actual registrado
  document.getElementById("btn-usar-inventario-existente")?.addEventListener("click", () => {
    const equiposGuardados = getEquipos();
    if (!equiposGuardados || equiposGuardados.length === 0) {
      mostrarToast("No hay equipos registrados previamente. Por favor suba un archivo Excel.");
      return;
    }
    currentEquiposPaso1 = equiposGuardados;
    const fName = document.getElementById("vinc-paso1-file-name");
    const fMeta = document.getElementById("vinc-paso1-file-meta");
    if (fName) fName.innerText = `Inventario actual (${equiposGuardados.length} equipos)`;
    if (fMeta) fMeta.innerText = "Usando los equipos ya registrados en el sistema.";
    renderizarPreviewPaso1(equiposGuardados);
    cambiarPasoVinculador(1);
    mostrarToast(`${equiposGuardados.length} equipos del sistema listos. Pulse "Siguiente" para continuar.`);
  });

  // Paso 1: Cargar muestra demo de Anexo 3
  document.getElementById("btn-cargar-demo-paso1")?.addEventListener("click", () => {
    const demoEquipos = getEquipos();
    currentEquiposPaso1 = demoEquipos;
    const demo = generarMuestraDemostrativaAnexos(demoEquipos);
    currentVinculadorAnalisis = {
      nombreArchivo: "Demostración Institucional Anexos UGEM.xlsx",
      hojasDetectadas: [
        { sheetName: "Anexo 3-Inventario técnico", tipo: "anexo_3" },
        { sheetName: "Anexo 7-Hoja de vida", tipo: "anexo_7" },
        { sheetName: "Anexo 9-Control contratos", tipo: "anexo_9" },
        { sheetName: "Anexo 4-Inventario rep. y acc.", tipo: "anexo_4" },
        { sheetName: "Anexo 6-Orden de serv", tipo: "anexo_6" },
        { sheetName: "Anexo 15-Registro de uso", tipo: "anexo_15" },
        { sheetName: "Anexo 5-Ficha técnica", tipo: "anexo_5" }
      ],
      anexo3Equipos: demoEquipos,
      ...demo
    };
    currentVinculadorMapeos = {};
    (demo.documentosIndividuales || []).forEach(doc => {
      if (doc.matchedEquipoId) currentVinculadorMapeos[doc.id] = doc.matchedEquipoId;
    });
    (demo.documentosMultiEquipo || []).forEach(sheet => {
      (sheet.filas || []).forEach(row => {
        if (row.matchedEquipoId) currentVinculadorMapeos[row.rowId] = row.matchedEquipoId;
      });
    });

    const fName = document.getElementById("vinc-paso1-file-name");
    const fMeta = document.getElementById("vinc-paso1-file-meta");
    if (fName) fName.innerText = "Demostración Institucional Anexos UGEM.xlsx";
    if (fMeta) fMeta.innerText = `${demoEquipos.length} equipos preparados con anexos complementarios listos para el Paso 2.`;
    renderizarPreviewPaso1(demoEquipos);
    mostrarToast(`Muestra institucional cargada: ${demoEquipos.length} equipos listos. Presione "Siguiente".`);
  });

  // Paso 2: Subir archivo adicional complementario
  const inpAdic = document.getElementById("input-archivo-adicional");
  document.getElementById("btn-subir-archivo-adicional")?.addEventListener("click", () => inpAdic?.click());
  inpAdic?.addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (file) {
      procesarArchivoAdicionalEnVinculador(file);
      e.target.value = "";
    }
  });

  // Paso 2: Cargar muestra demo directa en paso 2
  document.getElementById("btn-cargar-demo-vinculador")?.addEventListener("click", () => {
    const demo = generarMuestraDemostrativaAnexos(getEquipos());
    if (!currentVinculadorAnalisis) {
      currentVinculadorAnalisis = {
        nombreArchivo: "Demostración Institucional Anexos UGEM.xlsx",
        hojasDetectadas: [
          { sheetName: "Anexo 7-Hoja de vida", tipo: "anexo_7" },
          { sheetName: "Anexo 9-Control contratos", tipo: "anexo_9" },
          { sheetName: "Anexo 4-Inventario rep. y acc.", tipo: "anexo_4" },
          { sheetName: "Anexo 6-Orden de serv", tipo: "anexo_6" },
          { sheetName: "Anexo 15-Registro de uso", tipo: "anexo_15" },
          { sheetName: "Anexo 5-Ficha técnica", tipo: "anexo_5" }
        ],
        ...demo
      };
    } else {
      currentVinculadorAnalisis.documentosIndividuales = demo.documentosIndividuales;
      currentVinculadorAnalisis.documentosMultiEquipo = demo.documentosMultiEquipo;
    }
    (demo.documentosIndividuales || []).forEach(doc => {
      if (doc.matchedEquipoId) currentVinculadorMapeos[doc.id] = doc.matchedEquipoId;
    });
    (demo.documentosMultiEquipo || []).forEach(sheet => {
      (sheet.filas || []).forEach(row => {
        if (row.matchedEquipoId) currentVinculadorMapeos[row.rowId] = row.matchedEquipoId;
      });
    });
    renderizarAnalisisVinculador();
    mostrarToast("Muestra institucional cargada en el Paso 2.");
  });

  // Paso 2: Conexión de botones individuales "Subir archivo" por cada segmento de Anexo
  const segmentosAnexos = [
    { btnId: "btn-subir-anexo5", inputId: "input-archivo-anexo5", tipo: "anexo_5" },
    { btnId: "btn-subir-anexo7", inputId: "input-archivo-anexo7", tipo: "anexo_7" },
    { btnId: "btn-subir-anexo6", inputId: "input-archivo-anexo6", tipo: "anexo_6" },
    { btnId: "btn-subir-anexo9", inputId: "input-archivo-anexo9", tipo: "anexo_9" },
    { btnId: "btn-subir-anexo4", inputId: "input-archivo-anexo4", tipo: "anexo_4" },
    { btnId: "btn-subir-anexo15", inputId: "input-archivo-anexo15", tipo: "anexo_15" },
    { btnId: "btn-subir-anexo-otros", inputId: "input-archivo-anexo-otros", tipo: "anexo_otros" }
  ];

  segmentosAnexos.forEach(({ btnId, inputId, tipo }) => {
    const btn = document.getElementById(btnId);
    const inp = document.getElementById(inputId);
    if (btn && inp) {
      btn.addEventListener("click", () => inp.click());
      inp.addEventListener("change", async (e) => {
        const files = Array.from(e.target.files || []);
        if (files.length > 0) {
          for (const file of files) {
            await procesarArchivoSegmentoAnexo(file, tipo);
          }
          e.target.value = "";
        }
      });
    }
  });

  // Paso 2: Guardar y vincular al inventario
  document.getElementById("btn-guardar-vinculacion")?.addEventListener("click", async () => {
    const btnGuardar = document.getElementById("btn-guardar-vinculacion");
    const originalBtnHtml = btnGuardar ? btnGuardar.innerHTML : "";

    try {
      let equiposParaImportar = obtenerEquiposActivosVinculador();

      if (!equiposParaImportar || !equiposParaImportar.length) {
        await mostrarModalAlerta({
          tipo: "warning",
          titulo: "Sin Equipos en Inventario",
          subtitulo: "Paso 1 requerido",
          mensaje: "No hay equipos de inventario para importar. Por favor seleccione o suba el inventario técnico en el Paso 1.",
          textoBoton: "Volver al Paso 1"
        });
        await cambiarPasoVinculador(1);
        return;
      }

      // Verificar si hay anexos sin subir
      const vacios = [];
      const docs = currentVinculadorAnalisis?.documentosIndividuales || [];
      const multi = currentVinculadorAnalisis?.documentosMultiEquipo || [];

      const countFichas = docs.filter(d => d.tipo === "anexo_5").length;
      if (countFichas === 0) vacios.push("Anexo 5: Fichas Técnicas Biomédicas");

      const countHojas = docs.filter(d => d.tipo === "anexo_7").length;
      if (countHojas === 0) vacios.push("Anexo 7: Hojas de Vida del Equipo");

      const countOrdenes = docs.filter(d => d.tipo === "anexo_6").length;
      if (countOrdenes === 0) vacios.push("Anexo 6: Órdenes de Servicio Técnico");

      const sheetContratos = multi.find(s => s.tipo === "anexo_9");
      const countContratos = sheetContratos?.filas?.length || 0;
      if (countContratos === 0) vacios.push("Anexo 9: Control de Contratos");

      const sheetRepuestos = multi.find(s => s.tipo === "anexo_4");
      const countRepuestos = sheetRepuestos?.filas?.length || 0;
      if (countRepuestos === 0) vacios.push("Anexo 4: Repuestos y Accesorios");

      const countRegistrosUso = docs.filter(d => d.tipo === "anexo_15").length;
      if (countRegistrosUso === 0) vacios.push("Anexo 15: Registros de Uso");

      // Si hay anexos vacíos, advertir y preguntar confirmación con modal personalizado
      if (vacios.length > 0) {
        const continuar = await mostrarAlertaArchivosFaltantes({
          vacios,
          totalEquipos: equiposParaImportar.length
        });
        if (!continuar) {
          mostrarToast("Operación pausada. Puede subir los documentos complementarios pendientes.");
          return;
        }
      }

      // Activar estado de carga visual en el botón
      if (btnGuardar) {
        btnGuardar.disabled = true;
        btnGuardar.innerHTML = `
          <span style="display: inline-block; width: 14px; height: 14px; border: 2px solid #ffffff; border-top-color: transparent; border-radius: 50%; animation: spin 0.6s linear infinite;"></span>
          <span>Importando y vinculando...</span>
        `;
      }
      mostrarToast("Procesando importación y vinculando anexos...");
      await new Promise(r => setTimeout(r, 60));

      // 1. Guardar formalmente el inventario de equipos (Paso 1) en la base de datos
      const fnImportar = typeof importarLoteEquipos === "function" ? importarLoteEquipos : null;
      const resImp = fnImportar
        ? await fnImportar(equiposParaImportar)
        : { agregados: equiposParaImportar.length, actualizados: 0, total: equiposParaImportar.length, ok: true };

      if (resImp && resImp.ok === false) {
        throw new Error("No se pudo escribir el inventario en el almacenamiento local. No cierre la aplicación.");
      }

      // 2. Vincular los documentos analizados en el Paso 2
      let totalVinc = 0;
      if (currentVinculadorAnalisis) {
        const resVinc = await vincularDocumentosConEquipos(
          getEquipos(),
          currentVinculadorAnalisis,
          currentVinculadorMapeos
        );
        totalVinc = resVinc?.totalVinculaciones || 0;
      }

      await hidratarFotosEquipos();

      // 3. Recargar la tabla principal de inventario y actualizar presupuestos
      cargarInventario();
      actualizarSimulacionPresupuesto();
      actualizarDocumentosDetalleAbierto();

      // 4. Cerrar el modal del vinculador de inmediato para mostrar el inventario actualizado
      cerrarModalVinculador();

      // 5. Notificación de éxito
      await mostrarModalAlerta({
        tipo: "success",
        titulo: "¡Importación Completada!",
        subtitulo: "Inventario técnico y anexos guardados correctamente",
        mensaje: `Se guardaron ${resImp.agregados + resImp.actualizados} equipos en el inventario activo del sistema y se vincularon ${totalVinc} documentos técnicos con cálculo automático de Índice REB y Grupo de Prioridad.`,
        textoBoton: "Aceptar"
      });
    } catch (err) {
      console.error("Error al finalizar importación:", err);
      await mostrarModalAlerta({
        tipo: "danger",
        titulo: "Error al Finalizar Importación",
        subtitulo: "Ocurrió un error al procesar o guardar los datos",
        mensaje: err.message || "Error desconocido al procesar el inventario",
        textoBoton: "Aceptar"
      });
    } finally {
      if (btnGuardar) {
        btnGuardar.disabled = false;
        btnGuardar.innerHTML = originalBtnHtml;
      }
    }
  });
}

function generarHtmlDocumentosVinculados(eq) {
  const docs = eq.documentos_vinculados;
  const tieneHoja = !!docs?.hoja_vida;
  const tieneContratos = Array.isArray(docs?.contratos) && docs.contratos.length > 0;
  const tieneRepuestos = Array.isArray(docs?.repuestos) && docs.repuestos.length > 0;
  const tieneOrdenes = Array.isArray(docs?.ordenes_servicio) && docs.ordenes_servicio.length > 0;
  const tieneRegistrosUso = Array.isArray(docs?.registros_uso) && docs.registros_uso.length > 0;
  const tieneFicha = !!docs?.ficha_tecnica;

  if (!tieneHoja && !tieneContratos && !tieneRepuestos && !tieneOrdenes && !tieneRegistrosUso && !tieneFicha) {
    return `
      <div style="background: #f8fafc; border: 1px dashed #cbd5e1; border-radius: 8px; padding: 14px 16px; text-align: center;">
        <p style="margin: 0 0 8px 0; font-size: 12.5px; color: #64748b;">
          Este equipo aún no cuenta con Hoja de Vida, Contratos o Repuestos vinculados formalmente.
        </p>
        <button type="button" class="btn btn-sm btn-primary" onclick="window.abrirModalVinculadorParaEquipo(${eq.id})" style="display: inline-flex; align-items: center; gap: 5px;">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path>
            <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>
          </svg>
          <span>Abrir Centro de Vinculación</span>
        </button>
      </div>
    `;
  }

  let html = `<div style="display: flex; flex-direction: column; gap: 12px;">`;

  // Resumen de variables REB calculadas
  if (eq.parametros_reb_sugeridos) {
    const s = eq.parametros_reb_sugeridos;
    html += `
      <div style="background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 8px 12px; font-size: 11.5px; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px;">
        <span style="color: #166534; font-weight: 700;" data-tooltip-badge data-tooltip-title="Variables REB Calculadas" data-tooltip="Parámetros obtenidos automáticamente desde los anexos vinculados (Anexo 4, 7 y 9) para alimentar la evaluación REB.">Variables REB Cuantitativas calculadas desde Anexos:</span>
        <div style="display: flex; gap: 10px; flex-wrap: wrap; font-weight: 600; color: #14532d;">
          ${s.ct != null ? `<span data-tooltip-title="Costo Total (CT)" data-tooltip="Suma acumulada de mantenimientos, contratos y repuestos del equipo.">CT: <strong>Bs. ${s.ct.toLocaleString()}</strong></span>` : ''}
          ${s.ndr != null ? `<span data-tooltip-title="Disponibilidad de Repuestos (NDR)" data-tooltip="0 = Repuestos disponibles; 1 = Repuestos discontinuados o sin stock.">NDR: <strong>${s.ndr}</strong></span>` : ''}
          ${s.trh != null ? `<span data-tooltip-title="Tiempo Respuesta (TRh)" data-tooltip="Horas promedio de atención técnica según órdenes de servicio.">TRh: <strong>${s.trh} h</strong></span>` : ''}
          ${s.d != null ? `<span data-tooltip-title="Factor Inactividad (D)" data-tooltip="Porcentaje de tiempo que el equipo permaneció inoperativo por fallas.">Inactividad D: <strong>${(s.d * 100).toFixed(1)}%</strong></span>` : ''}
        </div>
      </div>
    `;
  }

  // Anexo 7: Hoja de Vida
  if (tieneHoja) {
    const hv = docs.hoja_vida;
    const eventos = hv.eventos || [];
    html += `
      <div style="border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; background: #ffffff;">
        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px;">
          <strong style="font-size: 12.5px; color: #0f172a; display: flex; align-items: center; gap: 6px;" data-tooltip-badge data-tooltip-title="Hoja de Vida (Anexo 7)" data-tooltip="Historial cronológico de intervenciones técnicas, fallas y eventos adversos que sustentan los parámetros del REB.">
            <span style="background: #e0e7ff; color: #3730a3; padding: 1px 6px; border-radius: 4px; font-size: 10.5px;">Anexo 7</span>
            Hoja de Vida Oficial (${eventos.length} intervenciones registradas)
          </strong>
          <span style="font-size: 11px; color: #64748b;">${hv.encabezado?.serie ? 'Serie: ' + hv.encabezado.serie : ''}</span>
        </div>
        ${eventos.length ? `
          <table class="doc-events-table">
            <thead>
              <tr>
                <th style="width: 85px;" data-tooltip-title="Fecha del Evento" data-tooltip="Día de ejecución del mantenimiento, calibración o reporte de falla.">Fecha</th>
                <th style="width: 100px;" data-tooltip-title="N° Orden / Registro" data-tooltip="Código de la Orden de Servicio (Anexo 6) o registro interno de intervención.">N° Orden / Reg.</th>
                <th data-tooltip-title="Tipo de Evento" data-tooltip="Naturaleza de la intervención: Mantenimiento Preventivo, Correctivo, Calibración o Evento Adverso.">Evento</th>
                <th data-tooltip-title="Descripción Técnica" data-tooltip="Detalle de la falla encontrada, piezas reemplazadas o trabajo técnico realizado.">Descripción Técnica</th>
                <th style="width: 120px;" data-tooltip-title="Responsable Técnico" data-tooltip="Ingeniero biomédico, técnico o empresa externa encargada de la intervención.">Responsable</th>
              </tr>
            </thead>
            <tbody>
              ${eventos.map(ev => `
                <tr>
                  <td><code>${ev.fecha || '—'}</code></td>
                  <td><strong>${ev.orden_servicio || 'OS-PREV'}</strong></td>
                  <td>${ev.evento || 'Mantenimiento'}</td>
                  <td>${ev.descripcion || '—'}</td>
                  <td>${ev.responsable || 'Ing. Biomédico'}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        ` : '<p style="margin: 0; font-size: 11.5px; color: #64748b;">Plantilla vinculada (sin historial de eventos registrado).</p>'}
      </div>
    `;
  }

  // Anexo 9: Contratos de Mantenimiento
  if (tieneContratos) {
    const contratos = docs.contratos;
    let totalCosto = contratos.reduce((acc, c) => acc + (Number(c.costo_contrato) || 0), 0);
    html += `
      <div style="border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; background: #ffffff;">
        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px;">
          <strong style="font-size: 12.5px; color: #0f172a; display: flex; align-items: center; gap: 6px;" data-tooltip-badge data-tooltip-title="Contratos de Mantenimiento (Anexo 9)" data-tooltip="Servicios tercerizados vinculados al equipo; sus montos forman parte del Costo Total (CT).">
            <span style="background: #ecfdf5; color: #065f46; padding: 1px 6px; border-radius: 4px; font-size: 10.5px;">Anexo 9</span>
            Contratos de Mantenimiento (${contratos.length})
          </strong>
          <span style="font-size: 11.5px; font-weight: 700; color: var(--primary);">Total Contratos: Bs. ${totalCosto.toLocaleString()}</span>
        </div>
        <table class="doc-contracts-table">
          <thead>
            <tr>
              <th data-tooltip-title="Proveedor Técnico" data-tooltip="Empresa o representante autorizado que ejecuta el servicio contractual.">Proveedor</th>
              <th data-tooltip-title="Tipo de Contrato" data-tooltip="Cobertura contratada: Preventivo, Correctivo, Calibración o Todo Costo.">Tipo de Contrato</th>
              <th data-tooltip-title="Periodo Contractual" data-tooltip="Duración o frecuencia de cobertura pactada (Anual, Semestral, etc.).">Periodo</th>
              <th data-tooltip-title="Vencimiento de Garantía" data-tooltip="Fecha límite hasta la cual el servicio o garantía permanece vigente.">Vencimiento Garantía</th>
              <th style="text-align: right;" data-tooltip-title="Costo del Contrato" data-tooltip="Monto en Bolivianos facturado e integrado al Costo Total (CT).">Costo [Bs]</th>
              <th>Archivo</th>
            </tr>
          </thead>
          <tbody>
            ${contratos.map(c => {
              const archivoUrl = typeof c.archivo_url === "string" && /^https:\/\/(?:[a-z0-9-]+\.)?x02\.me\/i\//i.test(c.archivo_url)
                ? c.archivo_url
                : "";
              const archivoLink = archivoUrl
                ? `<a href="${escapeHtml(archivoUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.archivo_nombre || "Abrir archivo")}</a>`
                : "—";
              return `
              <tr>
                <td><strong>${c.proveedor || 'Proveedor'}</strong></td>
                <td>${c.tipo_contrato || 'Preventivo / Correctivo'}</td>
                <td>${c.periodo || 'Anual'}</td>
                <td>${c.vencimiento || '—'}</td>
                <td style="text-align: right; font-weight: 700; color: #0f172a;">Bs. ${(Number(c.costo_contrato) || 0).toLocaleString()}</td>
                <td>${archivoLink}</td>
              </tr>
            `}).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  // Anexo 4: Repuestos y Accesorios
  if (tieneRepuestos) {
    const repuestos = docs.repuestos;
    let totalCostoRep = repuestos.reduce((acc, r) => acc + (Number(r.costo_total) || (Number(r.costo_compra) * Number(r.cantidad)) || 0), 0);
    html += `
      <div style="border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; background: #ffffff;">
        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px;">
          <strong style="font-size: 12.5px; color: #0f172a; display: flex; align-items: center; gap: 6px;" data-tooltip-badge data-tooltip-title="Repuestos y Accesorios (Anexo 4)" data-tooltip="Inventario de refacciones consumidas o asignadas al equipo; su gasto suma al Costo Total (CT).">
            <span style="background: #fef3c7; color: #92400e; padding: 1px 6px; border-radius: 4px; font-size: 10.5px;">Anexo 4</span>
            Repuestos y Accesorios Asignados (${repuestos.length})
          </strong>
          <span style="font-size: 11.5px; font-weight: 700; color: var(--primary);">Total Repuestos: Bs. ${totalCostoRep.toLocaleString()}</span>
        </div>
        <table class="doc-contracts-table">
          <thead>
            <tr>
              <th data-tooltip-title="Repuesto / Accesorio" data-tooltip="Descripción de la pieza, batería, sensor o módulo sustituido.">Repuesto / Accesorio</th>
              <th data-tooltip-title="Número de Parte" data-tooltip="Código técnico de catálogo del fabricante (Part Number) para pedidos.">N° Parte</th>
              <th style="text-align: center;" data-tooltip-title="Cantidad" data-tooltip="Número de unidades utilizadas o asignadas al equipo.">Cantidad</th>
              <th style="text-align: right;" data-tooltip-title="Costo Unitario" data-tooltip="Precio individual por unidad de repuesto en Bolivianos [Bs].">Costo Unit. [Bs]</th>
              <th style="text-align: right;" data-tooltip-title="Costo Total" data-tooltip="Importe total (Cantidad × Costo Unitario) acumulado en mantenimiento.">Total [Bs]</th>
            </tr>
          </thead>
          <tbody>
            ${repuestos.map(r => `
              <tr>
                <td><strong>${r.repuesto || 'Repuesto'}</strong></td>
                <td><code>${r.numero_parte || 'S/N'}</code></td>
                <td style="text-align: center;">${r.cantidad || 1}</td>
                <td style="text-align: right;">Bs. ${(Number(r.costo_compra) || 0).toLocaleString()}</td>
                <td style="text-align: right; font-weight: 700;">Bs. ${(Number(r.costo_total) || (Number(r.costo_compra) * Number(r.cantidad)) || 0).toLocaleString()}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  // Anexo 6: Órdenes de Servicio
  if (tieneOrdenes) {
    const ordenes = docs.ordenes_servicio;
    html += `
      <div style="border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; background: #ffffff;">
        <strong style="font-size: 12.5px; color: #0f172a; display: flex; align-items: center; gap: 6px; margin-bottom: 6px;">
          <span style="background: #fce7f3; color: #9d174d; padding: 1px 6px; border-radius: 4px; font-size: 10.5px;">Anexo 6</span>
          Órdenes de Servicio Técnico (${ordenes.length})
        </strong>
        <div style="display: flex; flex-direction: column; gap: 6px;">
          ${ordenes.map(os => `
            <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px 10px; font-size: 11.5px;">
              <div style="display: flex; justify-content: space-between; font-weight: 600;">
                <span>${os.reporta || 'Servicio Solicitante'}</span>
                <span>${os.horas_reparacion ? os.horas_reparacion + ' horas de servicio' : ''}</span>
              </div>
              <p style="margin: 3px 0 0 0; color: #334155;"><strong>Problema:</strong> ${os.problema || 'Revisión y mantenimiento correctivo'}</p>
              <p style="margin: 2px 0 0 0; color: #64748b;"><strong>Técnico / Responsable:</strong> ${os.tecnico || 'UGEM'}</p>
              ${os.pdfRef ? `
                <div style="margin-top: 6px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                  <span style="font-size: 10.5px; color: #64748b;">${escapeHtml(os.pdfFormatoEtiqueta || (os.origenImportacion === 'pdf' ? 'PDF importado' : ''))}</span>
                  <button type="button" class="btn-ver-pdf" title="Abrir el PDF importado"
                    onclick="window.abrirPdfPorRef('${escapeHtml(os.pdfRef)}', '${escapeHtml(os.pdfNombre || os.archivoOrigen || 'orden.pdf')}')">
                    Ver PDF
                  </button>
                </div>
              ` : ''}
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  // Anexo 15: Registro de Uso
  if (tieneRegistrosUso) {
    const reg = docs.registros_uso;
    html += `
      <div style="border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; background: #ffffff;">
        <strong style="font-size: 12.5px; color: #0f172a; display: flex; align-items: center; gap: 6px; margin-bottom: 6px;">
          <span style="background: #f1f5f9; color: #334155; padding: 1px 6px; border-radius: 4px; font-size: 10.5px;">Anexo 15</span>
          Registro de Uso y Disponibilidad (${reg.length} registros)
        </strong>
        <p style="margin: 0; font-size: 11.5px; color: #475569;">Turnos clínicos registrados conforme a protocolo de monitoreo de inactividad.</p>
      </div>
    `;
  }

  // Anexo 5: Fichas Técnicas (soporta una o múltiples fichas técnicas)
  const fichas = Array.isArray(docs?.fichas_tecnicas) && docs.fichas_tecnicas.length > 0
    ? docs.fichas_tecnicas
    : (docs?.ficha_tecnica ? [docs.ficha_tecnica] : []);

  if (fichas.length > 0) {
    html += `
      <div style="border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; background: #ffffff;">
        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px;">
          <strong style="font-size: 12.5px; color: #0f172a; display: flex; align-items: center; gap: 6px;">
            <span style="background: #eff6ff; color: #1d4ed8; padding: 1px 6px; border-radius: 4px; font-size: 10.5px;">Anexo 5</span>
            Fichas Técnicas Biomédicas (${fichas.length})
          </strong>
          ${fotoDelEquipo(eq) ? `<span style="font-size: 11px; color: #16a34a; font-weight: 600;">✓ Fotografía disponible</span>` : ''}
        </div>
        <div style="display: flex; flex-direction: column; gap: 8px;">
          ${fichas.map((ft, idx) => {
            const esp = ft.especificaciones || {};
            const fotoFt = fotoDelEquipo(eq);
            const tituloFt = ft.tipoTitulo || (fichas.length > 1 ? `Ficha Técnica #${idx + 1}` : 'Ficha Técnica Biomédica');
            return `
              <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px 10px; font-size: 11.5px;">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
                  <strong style="color: #1e293b;">${tituloFt}</strong>
                  ${ft.archivoOrigen ? `<span style="font-size: 10.5px; color: #64748b;">${ft.archivoOrigen}</span>` : ''}
                </div>
                ${fotoFt ? `
                  <div style="margin: 6px 0; display: flex; align-items: center; gap: 10px; padding: 6px 10px; background: #fff1f2; border: 1px solid #fecdd3; border-radius: 6px;">
                    <img src="${fotoFt}" alt="Foto" style="width: 44px; height: 44px; object-fit: cover; border-radius: 6px; border: 1px solid #fda4af; cursor: pointer;" onclick="window.ampliarFotoEquipo('${eq.id}')" title="Clic para ampliar fotografía" />
                    <div>
                      <span style="font-size: 11px; font-weight: 700; color: #980433;">Fotografía oficial extraída de la Ficha Técnica Excel</span>
                      <div style="font-size: 10.5px; color: #64748b;">Haga clic en la miniatura para visualizarla a resolución completa.</div>
                    </div>
                  </div>
                ` : ''}
                <div style="display: flex; gap: 14px; flex-wrap: wrap; font-size: 11px; color: #334155; margin-top: 4px;">
                  ${esp.voltaje ? `<span><strong>Voltaje:</strong> ${esp.voltaje}</span>` : ''}
                  ${esp.potencia ? `<span><strong>Potencia:</strong> ${esp.potencia}</span>` : ''}
                  ${esp.bateria ? `<span><strong>Batería:</strong> ${esp.bateria}</span>` : ''}
                  ${esp.presion_hidraulica ? `<span><strong>Presión:</strong> ${esp.presion_hidraulica}</span>` : ''}
                  ${ft.costo_adquisicion ? `<span><strong>Costo:</strong> Bs. ${Number(ft.costo_adquisicion).toLocaleString()}</span>` : ''}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  html += `</div>`;
  return html;
}

/** Lee uno o varios archivos de imagen y los devuelve comprimidos y únicos. */
async function leerFotosDeArchivos(fileList) {
  const archivos = Array.from(fileList || []).filter(f => f && (f.type || "").startsWith("image/"));
  const fotos = [];
  for (const archivo of archivos) {
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(reader.error || new Error("No se pudo leer la imagen"));
        reader.readAsDataURL(archivo);
      });
      const comprimida = await comprimirImagen(dataUrl);
      if (typeof comprimida === "string" && comprimida.startsWith("data:image/") && !fotos.includes(comprimida)) {
        fotos.push(comprimida);
      }
    } catch (err) {
      console.warn("No se pudo procesar una imagen:", err);
    }
  }
  return fotos;
}

/** Persiste el arreglo completo de fotos respetando el orden (la primera es la principal). */
async function persistirFotosEquipo(eq, fotos, accionAuditoria, mensaje) {
  const antes = fotosDelEquipo(eq);
  const unicas = [];
  fotos.forEach(foto => {
    if (typeof foto === "string" && foto.startsWith("data:image/") && !unicas.includes(foto)) unicas.push(foto);
  });

  const quitadas = antes.filter(f => !unicas.includes(f));
  await borrarFotosQuitadasX02(eq, quitadas);
  eq.fotos = unicas;
  eq.foto = unicas[0] || null;
  delete eq.fotoRef;
  quitarFotosFuera(eq, unicas);
  if (!eq.documentos_vinculados) eq.documentos_vinculados = {};
  if (eq.documentos_vinculados.ficha_tecnica) {
    eq.documentos_vinculados.ficha_tecnica.foto = null;
    delete eq.documentos_vinculados.ficha_tecnica.fotoRef;
  }

  const guardado = await saveEquipo(eq);
  if (!guardado) {
    mostrarToast("No se pudo guardar la fotografía. Verifique el espacio disponible.", "error");
    return false;
  }

  mostrarToast(mensaje);

  await hidratarFotosEquipos();
  verDetalleEquipo(eq.id);
  cargarInventario();
  try { addAuditLog("Fotografías", accionAuditoria, { id: eq.id, nombre: eq.nombre, total: unicas.length }); } catch (_) {}
  return true;
}

window.ampliarFotoEquipo = function(equipoId, indice = 0) {
  const eq = getEquipoById(equipoId);
  const fotos = fotosDelEquipo(eq);
  const idx = Math.max(0, Math.min(fotos.length - 1, Number(indice) || 0));
  const foto = fotos[idx] || fotoDelEquipo(eq);
  if (!foto) {
    mostrarToast("Este equipo no cuenta con fotografía registrada.");
    return;
  }

  let lightbox = document.getElementById("lightbox-foto-equipo");
  if (!lightbox) {
    lightbox = document.createElement("div");
    lightbox.id = "lightbox-foto-equipo";
    lightbox.className = "modal-backdrop";
    lightbox.style.zIndex = "3000";
    lightbox.style.display = "none";
    lightbox.innerHTML = `
      <div style="position: relative; max-width: 90vw; max-height: 90vh; background: #0f172a; border-radius: 12px; padding: 14px; box-shadow: 0 25px 50px -12px rgba(0,0,0,0.5); display: flex; flex-direction: column; align-items: center;">
        <div style="width: 100%; display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; color: white;">
          <strong id="lightbox-titulo-equipo" style="font-size: 14px;">Fotografía del Equipo</strong>
          <button type="button" class="btn btn-sm" id="btn-cerrar-lightbox" style="color: white; background: rgba(255,255,255,0.2); border: none; font-size: 18px; cursor: pointer; padding: 2px 10px; border-radius: 6px;">&times;</button>
        </div>
        <img id="lightbox-img-equipo" src="" alt="Fotografía del Equipo" style="max-width: 85vw; max-height: 80vh; object-fit: contain; border-radius: 8px; display: block;" />
      </div>
    `;
    document.body.appendChild(lightbox);
    lightbox.addEventListener("click", (e) => {
      if (e.target.id === "lightbox-foto-equipo" || e.target.id === "btn-cerrar-lightbox") {
        lightbox.style.display = "none";
      }
    });
  }

  const imgEl = document.getElementById("lightbox-img-equipo");
  const titEl = document.getElementById("lightbox-titulo-equipo");
  if (imgEl) imgEl.src = foto;
  if (titEl) {
    const posicion = fotos.length ? `Foto ${idx + 1}/${fotos.length}${idx === 0 ? ' · Principal' : ''} - ` : '';
    titEl.innerText = `${posicion}${eq.nombre || 'Equipo'} - [${eq.codigo_institucional || eq.codigo_patrimonial || 'S/C'}]`;
  }
  lightbox.style.display = "flex";
};

window.cambiarFotoEquipoManual = async function(equipoId, inputEl) {
  const nuevas = await leerFotosDeArchivos(inputEl?.files);
  if (inputEl) inputEl.value = "";
  if (!nuevas.length) return;
  const eq = getEquipoById(equipoId);
  if (!eq) return;
  const actuales = fotosDelEquipo(eq);
  const finales = [nuevas[0], ...actuales.slice(1)];
  await persistirFotosEquipo(
    eq,
    finales,
    "Foto principal actualizada",
    `✓ Foto principal de "${eq.nombre}" actualizada.`
  );
};

window.agregarFotosEquipo = async function(equipoId, inputEl) {
  const nuevas = await leerFotosDeArchivos(inputEl?.files);
  if (inputEl) inputEl.value = "";
  if (!nuevas.length) return;
  const eq = getEquipoById(equipoId);
  if (!eq) return;
  const finales = [...fotosDelEquipo(eq), ...nuevas];
  const sinPrincipio = finales.length === nuevas.length;
  await persistirFotosEquipo(
    eq,
    finales,
    "Fotografías agregadas",
    sinPrincipio
      ? `✓ Primera fotografía de "${eq.nombre}" registrada como principal.`
      : `✓ ${nuevas.length} fotografía${nuevas.length === 1 ? '' : 's'} agregada${nuevas.length === 1 ? '' : 's'} a "${eq.nombre}".`
  );
};

window.eliminarFotoEquipo = async function(equipoId, indice) {
  const eq = getEquipoById(equipoId);
  if (!eq) return;
  const actuales = fotosDelEquipo(eq);
  const idx = Number(indice);
  if (!Number.isInteger(idx) || idx < 0 || idx >= actuales.length) return;
  if (!window.confirm("¿Eliminar esta fotografía del equipo?")) return;
  const finales = actuales.filter((_, i) => i !== idx);
  await persistirFotosEquipo(
    eq,
    finales,
    "Fotografía eliminada",
    finales.length
      ? `✓ Fotografía eliminada de "${eq.nombre}".`
      : `✓ Se eliminaron todas las fotografías de "${eq.nombre}".`
  );
};

window.abrirPdfPorRef = (ref, nombre) => abrirPdfRef(ref, { nombre });
window.abrirModalVinculadorParaEquipo = abrirModalVinculadorParaEquipo;
window.abrirModalVinculador = abrirModalVinculador;
window.cerrarModalVinculador = cerrarModalVinculador;
window.cambiarPasoVinculador = cambiarPasoVinculador;
window.importarLoteEquipos = importarLoteEquipos;
window.guardarLoteEquipos = guardarLoteEquipos;
window.cargarTodosEquiposInventario = window.cargarTodosEquiposInventario || function() {
  cargarInventario({ soloTabla: true, mantenerVerTodos: true });
};
window.cargarInventario = cargarInventario;

// Navegación por teclado con flechas (agregado)
(function () {
  const TABS = ["tab-inicio", "tab-inventario", "tab-captura-anexos", "tab-calculadora", "tab-informes", "tab-anexos", "tab-control-maestro"];
  document.addEventListener("keydown", (e) => {
    const tag = (document.activeElement?.tagName || "").toLowerCase();
    const typing = tag === "input" || tag === "textarea" || tag === "select" || document.activeElement?.isContentEditable;
    if (typing) return;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const active = TABS.find(t => document.getElementById(t)?.classList.contains("active"));
      const idx = Math.max(0, TABS.indexOf(active));
      const next = e.key === "ArrowRight"
        ? TABS[(idx + 1) % TABS.length]
        : TABS[(idx - 1 + TABS.length) % TABS.length];
      if (typeof window.cambiarPestana === "function") {
        window.cambiarPestana(next);
        e.preventDefault();
      }
    } else if (e.key === "ArrowDown") {
      window.scrollBy({ top: 120, behavior: "smooth" });
      e.preventDefault();
    } else if (e.key === "ArrowUp") {
      window.scrollBy({ top: -120, behavior: "smooth" });
      e.preventDefault();
    }
  });
})();


// ==========================================================================
// ==========================================================================
// ==========================================================================
// ==========================================================================
// SINCRONIZACION EN TIEMPO REAL (SUPABASE)
// ==========================================================================
import("./sync.js").then((sync) => {
  async function refrescarEstadoSync() {
    const st = sync.getSyncStatus();
    const el = document.getElementById("sync-status");
    if (el) {
      const sbStatus = st.ready ? "conectado" : "desconectado";
      el.textContent = `Estado: supabase=${sbStatus}`;
      el.style.color = st.ready ? "#15803d" : "#b45309";
    }
  }

  document.getElementById("btn-sync-activar")?.addEventListener("click", async () => {
    const res = await sync.initSync();
    if (res.ok) {
      await sync.sincronizarTodo();
      mostrarToast("Supabase conectado. Datos sincronizados.", "success");
    } else {
      mostrarToast(res.error || "Error al conectar.", "error");
    }
    refrescarEstadoSync();
  });

  document.getElementById("btn-sync-desactivar")?.addEventListener("click", () => {
    mostrarToast("Para desconectar, recarga la pagina.", "warning");
  });

  // Auto-init on load
  sync.initSync().then(async () => {
    try { await migrarClavesUsuarios(); } catch (_) {}
    refrescarEstadoSync();
  }).catch(() => refrescarEstadoSync());
}).catch(err => console.error("Sync module error:", err));






// ==========================================================================
// CONEXION LAN (servidor local)
// ==========================================================================
document.getElementById("btn-lan-conectar")?.addEventListener("click", async () => {
  const ip = document.getElementById("lan-server-ip")?.value?.trim();
  if (!ip) { mostrarToast("Ingrese la IP del servidor LAN.", "warning"); return; }
  const url = ip.startsWith("http") ? ip : `http://${ip}`;
  try {
    // Verificar que el servidor responde
    const res = await fetch(`${url}/api/storage`, { method: "GET", cache: "no-store" });
    if (!res.ok) throw new Error("Servidor no responde");
    const data = await res.json();
    // Guardar URL del servidor LAN en localStorage
    localStorage.setItem("audimed_lan_server_url", url);
    // Sincronizar datos desde el servidor
    if (data && data.equipos) {
      localStorage.setItem("biomed_reb_equipos", JSON.stringify(data.equipos));
      if (typeof window.invalidarCacheEquipos === "function") window.invalidarCacheEquipos();
    }
    if (data.evaluaciones) localStorage.setItem("biomed_reb_evaluaciones", JSON.stringify(data.evaluaciones));
    if (data.anexos) localStorage.setItem("biomed_reb_anexos", JSON.stringify(data.anexos));
    const st = document.getElementById("lan-status");
    if (st) st.textContent = `LAN: conectado a ${url}`;
    mostrarToast("Conectado al servidor LAN. Datos sincronizados.", "success");
    if (typeof window.cargarInventario === "function") window.cargarInventario({ soloTabla: true });
  } catch (err) {
    const st = document.getElementById("lan-status");
    if (st) st.textContent = `LAN: error de conexion (${err.message})`;
    mostrarToast("No se pudo conectar al servidor LAN.", "error");
  }
});

document.getElementById("btn-lan-desconectar")?.addEventListener("click", () => {
  localStorage.removeItem("audimed_lan_server_url");
  const st = document.getElementById("lan-status");
  if (st) st.textContent = "LAN: desconectado";
  mostrarToast("Desconectado del servidor LAN.", "success");
});

// Auto-conectar al servidor LAN guardado
(async () => {
  const url = localStorage.getItem("audimed_lan_server_url");
  if (url) {
    try {
      const res = await fetch(`${url}/api/storage`, { method: "GET", cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        if (data && data.equipos) {
          localStorage.setItem("biomed_reb_equipos", JSON.stringify(data.equipos));
          if (typeof window.invalidarCacheEquipos === "function") window.invalidarCacheEquipos();
        }
        if (data.evaluaciones) localStorage.setItem("biomed_reb_evaluaciones", JSON.stringify(data.evaluaciones));
        if (data.anexos) localStorage.setItem("biomed_reb_anexos", JSON.stringify(data.anexos));
        const st = document.getElementById("lan-status");
        if (st) st.textContent = `LAN: conectado a ${url}`;
        if (typeof window.cargarInventario === "function") window.cargarInventario({ soloTabla: true });
      }
    } catch (_) {
      const st = document.getElementById("lan-status");
      if (st) st.textContent = "LAN: servidor no disponible";
    }
  }
})();
