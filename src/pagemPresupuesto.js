/**
 * Motor único de escenarios del PAGEM para auditoría (R.M. N° 0129/2026).
 *
 * Este módulo existe para que la pantalla, el informe PDF y los escenarios
 * congelados usen exactamente la misma lógica. Ninguna cifra here se persiste
 * sobre el inventario: un escenario es un borrador auditables hasta que se
 * congela expresamente con identificación, huella de datos y responsable.
 */
import { calcularRebAutomaticoEquipo } from "./calculations.js";
import { extraerAreaEquipo, normalizarTexto, parsearCostoMoneda } from "./textUtils.js";

export const PARAMETROS_PAGEM_POR_DEFECTO = Object.freeze({
  factorReemplazo: 1.15,
  factorInflacion: 1.05,
  tipoCambioUsd: 6.96,
  tasaMantenimiento: 0.05,
  fuenteFactorReemplazo: "",
  fechaTipoCambio: "",
  fuenteFinanciamiento: "Sin definir",
  partidaPresupuestaria: "",
  justificacionRiesgo: "",
  alternativaSeleccionada: "Sin evaluar",
  criterioBajaTabla13: "No documentado",
  informeTecnicoBaja: false,
  responsableParametros: "Unidad de Ingeniería Biomédica"
});

const FUENTES_FINANCIAMIENTO_VALIDAS = [
  "TGN",
  "Coparticipación",
  "IDH",
  "Recursos propios",
  "Cooperación",
  "SUS"
];

const GRUPOS_REPOSICION = ["G1", "G2", "G3"];

export const ETIQUETAS_ADVERTENCIA = Object.freeze({
  SIN_COSTO: "Sin costo documentado; requiere cotización",
  ESTIMADO_SIN_EVALUACION: "Clasificación estimada; sin evaluación técnica guardada",
  SIN_ALTERNATIVA: "Sin análisis de alternativas previo a la compra",
  SIN_BAJA_TABLA13: "Sin criterio de baja / informe técnico de la Tabla 13",
  SIN_FUENTE: "Sin fuente de financiamiento definida",
  SIN_PARTIDA: "Sin partida presupuestaria definida",
  SIN_JUSTIFICACION: "Sin justificación técnica, riesgo ni carga asistencial documentada",
  ALMACEN_SIN_CONFIRMAR: "Ubicación de almacén o activos fijos sin confirmación de uso clínico",
  PARAMETROS_SIN_FUENTE: "Factores económicos sin fuente documentada",
  TIPO_CAMBIO_SIN_FECHA: "Tipo de cambio referencial sin fecha de referencia"
});

function numeroSeguro(valor, fallback, minimo, maximo) {
  const n = Number(valor);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(maximo, Math.max(minimo, n));
}

export function normalizarAreaEscenario(area) {
  return normalizarTexto(area || "Sin área asignada");
}

export function areaCorresponde(areaEquipo, areaFiltro) {
  if (!areaFiltro) return true;
  return normalizarAreaEscenario(areaEquipo) === normalizarAreaEscenario(areaFiltro);
}

export function esAreaNoClinica(area) {
  const a = normalizarAreaEscenario(area);
  return /\balmacen\b|activos fijos|\bdeposito\b|\bbodega\b/.test(a);
}

export function sanitizarParametrosPagem(parametros = {}) {
  const p = { ...PARAMETROS_PAGEM_POR_DEFECTO, ...(parametros || {}) };
  return {
    ...p,
    factorReemplazo: numeroSeguro(p.factorReemplazo, 1.15, 0.01, 10),
    factorInflacion: numeroSeguro(p.factorInflacion, 1.05, 1, 3),
    tipoCambioUsd: numeroSeguro(p.tipoCambioUsd, 6.96, 0, 100),
    tasaMantenimiento: numeroSeguro(p.tasaMantenimiento, 0.05, 0, 1),
    fuenteFactorReemplazo: String(p.fuenteFactorReemplazo || "").trim(),
    fechaTipoCambio: String(p.fechaTipoCambio || "").trim(),
    fuenteFinanciamiento: String(p.fuenteFinanciamiento || "Sin definir").trim() || "Sin definir",
    partidaPresupuestaria: String(p.partidaPresupuestaria || "").trim(),
    justificacionRiesgo: String(p.justificacionRiesgo || "").trim(),
    alternativaSeleccionada: String(p.alternativaSeleccionada || "Sin evaluar").trim() || "Sin evaluar",
    criterioBajaTabla13: String(p.criterioBajaTabla13 || "No documentado").trim() || "No documentado",
    informeTecnicoBaja: !!p.informeTecnicoBaja,
    responsableParametros: String(p.responsableParametros || PARAMETROS_PAGEM_POR_DEFECTO.responsableParametros).trim()
  };
}

function indiceEvaluaciones(evaluaciones = []) {
  const mapa = new Map();
  (Array.isArray(evaluaciones) ? evaluaciones : []).forEach(ev => {
    if (!ev) return;
    const id = ev.equipo_id ?? ev.equipoId ?? ev.id_equipo;
    if (id == null) return;
    const clave = String(id);
    const anterior = mapa.get(clave);
    if (!anterior || String(ev.fecha_evaluacion || "") >= String(anterior.fecha_evaluacion || "")) {
      mapa.set(clave, ev);
    }
  });
  return mapa;
}

function grupoValido(grupo) {
  return GRUPOS_REPOSICION.includes(grupo) || grupo === "G4";
}

export function clasificarEquipoParaPagem(eq, evaluacion = null) {
  const auto = calcularRebAutomaticoEquipo(eq) || {};
  const rebAuto = Number.isFinite(Number(auto.reb_resultado)) ? Number(auto.reb_resultado) : 0;
  const grupoAuto = grupoValido(auto.grupo_prioridad) ? auto.grupo_prioridad : "G4";

  const rebEval = Number(evaluacion?.reb_resultado);
  const evalValida = Number.isFinite(rebEval) && grupoValido(evaluacion?.grupo_prioridad);

  if (evalValida) {
    return {
      reb: rebEval,
      grupo: evaluacion.grupo_prioridad,
      base: "Oficial guardada",
      esEstimado: false,
      origen: `Evaluación del ${evaluacion.fecha_evaluacion || "sin fecha"}`
    };
  }

  if (eq?.es_modificado_manual && grupoValido(eq.grupo_prioridad) && Number.isFinite(Number(eq.reb_resultado))) {
    return {
      reb: Number(eq.reb_resultado),
      grupo: eq.grupo_prioridad,
      base: "Ajuste manual registrado",
      esEstimado: eq.es_estimado !== false,
      origen: "Ajuste manual del evaluador"
    };
  }

  return {
    reb: rebAuto,
    grupo: grupoAuto,
    base: "Estimada automáticamente",
    esEstimado: auto.es_estimado !== false,
    origen: auto.docEstado?.completo ? "Cálculo automático con documentación" : "Cálculo automático con documentación incompleta"
  };
}

/** Dictamen patrimonial guardado en el expediente del equipo, nunca aprobación automática. */
function normalizarDictamenEquipo(dictamen) {
  const d = dictamen && typeof dictamen === "object" ? dictamen : {};
  const criterio = String(d.criterioBajaTabla13 || "No documentado").trim() || "No documentado";
  const alternativa = String(d.alternativa || d.alternativaSeleccionada || "Sin evaluar").trim() || "Sin evaluar";
  const justificacion = String(d.justificacion || d.justificacion_manual || "").trim();
  const informeTecnico = d.informeTecnico != null ? !!d.informeTecnico : !!d.informeTecnicoBaja;
  const registrado = !!(d.id || d.fecha || criterio !== "No documentado" || alternativa !== "Sin evaluar" || justificacion || informeTecnico);
  const completo = registrado && criterio !== "No documentado" && alternativa !== "Sin evaluar" &&
    informeTecnico && justificacion.length >= 10;

  return {
    criterio,
    alternativa,
    justificacion,
    informeTecnico,
    registrado,
    completo,
    fecha: String(d.fecha || ""),
    evaluador: String(d.evaluador || "")
  };
}

function banderasEquipo({ eq, clasificacion, parametros, area, dictamen }) {
  const banderas = [];
  const costo = parsearCostoMoneda(eq.costo_adquisicion);

  if (!(costo > 0)) banderas.push("SIN_COSTO");
  if (clasificacion.esEstimado || clasificacion.base === "Estimada automáticamente") {
    banderas.push("ESTIMADO_SIN_EVALUACION");
  }

  // El dictamen por equipo prevalece sobre el parámetro global del escenario.
  // Si no existe, PAGEM conserva el valor global como línea base de auditoría.
  const alternativaEfectiva = dictamen?.registrado ? dictamen.alternativa : parametros.alternativaSeleccionada;
  const criterioEfectivo = dictamen?.registrado ? dictamen.criterio : parametros.criterioBajaTabla13;
  const informeEfectivo = dictamen?.registrado ? dictamen.informeTecnico : parametros.informeTecnicoBaja;
  const justificacionEfectiva = dictamen?.registrado && dictamen.justificacion
    ? dictamen.justificacion
    : parametros.justificacionRiesgo;

  const alternativa = normalizarTexto(alternativaEfectiva);
  const alternativaEvaluada = alternativa && !/^sin evaluar$|^no documentado$/.test(alternativa);
  if (!alternativaEvaluada) banderas.push("SIN_ALTERNATIVA");

  const esReposicion = /equipo nuevo|reposicion|reemplazo/.test(alternativa);
  const criterio = normalizarTexto(criterioEfectivo);
  const bajaDocumentada = criterio && criterio !== "no documentado" && informeEfectivo;
  if (esReposicion && !bajaDocumentada) banderas.push("SIN_BAJA_TABLA13");

  const fuenteValida = parametros.fuenteFinanciamiento !== "Sin definir" &&
    (FUENTES_FINANCIAMIENTO_VALIDAS.some(f => normalizarTexto(f) === normalizarTexto(parametros.fuenteFinanciamiento)) ||
      parametros.fuenteFinanciamiento.length > 3);
  if (!fuenteValida) banderas.push("SIN_FUENTE");
  if (!parametros.partidaPresupuestaria) banderas.push("SIN_PARTIDA");
  if (!justificacionEfectiva) banderas.push("SIN_JUSTIFICACION");
  if (!parametros.fuenteFactorReemplazo) banderas.push("PARAMETROS_SIN_FUENTE");
  if (parametros.tipoCambioUsd > 0 && !parametros.fechaTipoCambio) banderas.push("TIPO_CAMBIO_SIN_FECHA");
  if (esAreaNoClinica(area)) banderas.push("ALMACEN_SIN_CONFIRMAR");

  return banderas;
}

function datosVaciaGrupo() {
  return { cantidad: 0, monto: 0, cantidadApta: 0, montoApto: 0 };
}

function nuevaArea(area) {
  return {
    area,
    esNoClinica: esAreaNoClinica(area),
    equipos: 0,
    oficiales: 0,
    estimados: 0,
    G1: datosVaciaGrupo(),
    G2: datosVaciaGrupo(),
    G3: datosVaciaGrupo(),
    G4: datosVaciaGrupo(),
    mantenimiento: 0,
    totalReposicion: 0,
    totalPagem: 0,
    cantidadApta: 0,
    montoApto: 0,
    cantidadNoApta: 0
  };
}

function acumularArea(areaObj, fila) {
  areaObj.equipos++;
  if (fila.base === "Oficial guardada") areaObj.oficiales++;
  else areaObj.estimados++;
  const g = areaObj[fila.grupo] || areaObj.G4;
  g.cantidad++;
  g.monto += fila.montoReposicion;
  if (fila.aptoParaReposicion) {
    g.cantidadApta++;
    g.montoApto += fila.montoReposicion;
  }
  areaObj.mantenimiento += fila.montoMantenimiento;
  areaObj.totalReposicion += fila.montoReposicion;
  areaObj.totalPagem += fila.montoReposicion + fila.montoMantenimiento;
  if (fila.grupo !== "G4") {
    if (fila.aptoParaReposicion) {
      areaObj.cantidadApta++;
      areaObj.montoApto += fila.montoReposicion;
    } else {
      areaObj.cantidadNoApta++;
    }
  }
}

function construirDetalleEquipo(eq, evaluacionesPorEquipo, parametros) {
  const area = extraerAreaEquipo(eq) || "Sin área asignada";
  const evaluacion = evaluacionesPorEquipo.get(String(eq.id)) || null;
  const clasificacion = clasificarEquipoParaPagem(eq, evaluacion);
  const costo = parsearCostoMoneda(eq.costo_adquisicion);
  const costoValido = costo > 0 ? costo : 0;
  const cEst = costoValido * parametros.factorReemplazo;

  const montoReposicion = clasificacion.grupo === "G1"
    ? cEst
    : clasificacion.grupo === "G2"
      ? cEst * parametros.factorInflacion
      : clasificacion.grupo === "G3"
        ? cEst * (parametros.factorInflacion ** 2)
        : 0;
  const montoMantenimiento = costoValido * parametros.tasaMantenimiento;
  const dictamen = normalizarDictamenEquipo(eq?.dictamen_patrimonial);
  const banderas = banderasEquipo({ eq, clasificacion, parametros, area, dictamen });

  const alternativaEfectiva = dictamen.registrado ? dictamen.alternativa : parametros.alternativaSeleccionada;
  const criterioEfectivo = dictamen.registrado ? dictamen.criterio : parametros.criterioBajaTabla13;
  const informeEfectivo = dictamen.registrado ? dictamen.informeTecnico : parametros.informeTecnicoBaja;
  const justificacionEfectiva = dictamen.registrado && dictamen.justificacion
    ? dictamen.justificacion
    : parametros.justificacionRiesgo;

  const esReposicion = GRUPOS_REPOSICION.includes(clasificacion.grupo);
  const aptoParaReposicion = esReposicion && banderas.length === 0;
  const estado = !esReposicion
    ? (costoValido > 0 ? "Mantenimiento programable" : "Requiere evidencia")
    : (aptoParaReposicion
      ? (dictamen.registrado ? "Dictamen técnico registrado; pendiente de aprobación" : "Apto para dictamen")
      : "Requiere evidencia");

  return {
    id: eq.id,
    codigo: eq.codigo_institucional || eq.codigo_patrimonial || "S/C",
    nombre: eq.nombre || "Equipo sin nombre",
    fabricante: eq.fabricante || "",
    area,
    grupo: clasificacion.grupo,
    reb: clasificacion.reb,
    base: clasificacion.base,
    origen: clasificacion.origen,
    esEstimado: clasificacion.esEstimado,
    costo: costoValido,
    montoReposicion,
    montoMantenimiento,
    banderas,
    aptoParaReposicion,
    estado,
    dictamenRegistrado: dictamen.registrado,
    dictamenCompleto: dictamen.completo,
    dictamenFecha: dictamen.fecha,
    dictamenEvaluador: dictamen.evaluador,
    dictamenEstado: dictamen.registrado
      ? (dictamen.completo ? "Registrado; pendiente de aprobación" : "Registro incompleto")
      : "Sin dictamen por equipo",
    criterioBajaTabla13: criterioEfectivo,
    informeTecnicoBaja: informeEfectivo,
    alternativaSeleccionada: alternativaEfectiva,
    fuenteFinanciamiento: parametros.fuenteFinanciamiento,
    partidaPresupuestaria: parametros.partidaPresupuestaria,
    justificacionRiesgo: justificacionEfectiva
  };
}

function agruparAreas(detalle) {
  const mapa = new Map();
  detalle.forEach(fila => {
    if (!mapa.has(fila.area)) mapa.set(fila.area, nuevaArea(fila.area));
    acumularArea(mapa.get(fila.area), fila);
  });
  return Array.from(mapa.values()).sort((a, b) => b.totalPagem - a.totalPagem || a.area.localeCompare(b.area, "es"));
}

function resumirTotales(detalle) {
  const totales = {
    equipos: detalle.length,
    oficiales: 0,
    estimados: 0,
    sinCosto: 0,
    areasNoClinicas: 0,
    G1: datosVaciaGrupo(),
    G2: datosVaciaGrupo(),
    G3: datosVaciaGrupo(),
    G4: datosVaciaGrupo(),
    mantenimiento: 0,
    totalReposicion: 0,
    totalPagem: 0,
    aptos: { cantidad: 0, monto: 0 },
    noAptos: { cantidad: 0, monto: 0 }
  };

  detalle.forEach(fila => {
    if (fila.base === "Oficial guardada") totales.oficiales++;
    else totales.estimados++;
    if (fila.banderas.includes("SIN_COSTO")) totales.sinCosto++;
    if (fila.banderas.includes("ALMACEN_SIN_CONFIRMAR")) totales.areasNoClinicas++;

    const g = totales[fila.grupo] || totales.G4;
    g.cantidad++;
    g.monto += fila.montoReposicion;
    if (fila.aptoParaReposicion) {
      g.cantidadApta++;
      g.montoApto += fila.montoReposicion;
    }

    totales.mantenimiento += fila.montoMantenimiento;
    totales.totalReposicion += fila.montoReposicion;
    totales.totalPagem += fila.montoReposicion + fila.montoMantenimiento;

    if (fila.grupo !== "G4") {
      if (fila.aptoParaReposicion) {
        totales.aptos.cantidad++;
        totales.aptos.monto += fila.montoReposicion;
      } else {
        totales.noAptos.cantidad++;
        totales.noAptos.monto += fila.montoReposicion;
      }
    }
  });

  return totales;
}

function resumirAdvertencias(detalle) {
  const mapa = new Map();
  detalle.forEach(fila => {
    fila.banderas.forEach(codigo => {
      if (!mapa.has(codigo)) {
        mapa.set(codigo, { codigo, etiqueta: ETIQUETAS_ADVERTENCIA[codigo] || codigo, equipos: 0, monto: 0 });
      }
      const av = mapa.get(codigo);
      av.equipos++;
      av.monto += fila.grupo === "G4" ? fila.montoMantenimiento : fila.montoReposicion;
    });
  });
  return Array.from(mapa.values()).sort((a, b) => b.equipos - a.equipos);
}

/**
 * Calcula un escenario completo. Nunca modifica los equipos ni los guarda.
 */
export function calcularEscenarioPagem({ equipos = [], evaluaciones = [], parametros = {}, area = "" } = {}) {
  const params = sanitizarParametrosPagem(parametros);
  const evaluacionesPorEquipo = indiceEvaluaciones(evaluaciones);
  const detalleHospital = (Array.isArray(equipos) ? equipos : [])
    .map(eq => construirDetalleEquipo(eq, evaluacionesPorEquipo, params));

  const detalle = area
    ? detalleHospital.filter(fila => areaCorresponde(fila.area, area))
    : detalleHospital;

  return {
    area: area || "",
    parametros: params,
    detalle,
    areasHospital: agruparAreas(detalleHospital),
    areasAlcance: area ? agruparAreas(detalle) : null,
    totales: resumirTotales(detalle),
    advertencias: resumirAdvertencias(detalle),
    esBorrador: true
  };
}

/** Huella determinista del inventario y los parámetros usados en un escenario. */
export function calcularHashEscenario(escenario) {
  const serie = JSON.stringify({
    parametros: escenario?.parametros || {},
    detalle: (escenario?.detalle || []).map(f => [
      f.id, f.area, f.grupo, Math.round(f.costo * 100), Math.round(f.montoReposicion * 100), f.base,
      f.dictamenEstado, f.criterioBajaTabla13, f.alternativaSeleccionada,
      f.justificacionRiesgo, f.banderas.join("|")
    ])
  });
  let hash = 2166136261;
  for (let i = 0; i < serie.length; i++) {
    hash ^= serie.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0").toUpperCase();
}

export function generarIdEscenario(fechaISO = new Date().toISOString().slice(0, 10), secuencia = 1) {
  const fecha = String(fechaISO).slice(0, 10).replace(/-/g, "");
  return `ESC-${fecha}-${String(Math.max(1, Number(secuencia) || 1)).padStart(4, "0")}`;
}

/**
 * Congela un escenario para auditoría. No cambia el estado de aprobación:
 * deja constancia de qué se evaluó, con qué datos y bajo qué responsable.
 */
export function crearRegistroEscenario(escenario, { evaluador = "", notas = "", secuencia = 1, id = null } = {}) {
  const ahora = new Date();
  const fechaISO = ahora.toISOString().slice(0, 10);
  return {
    id: id || generarIdEscenario(fechaISO, secuencia),
    fechaISO,
    fechaHoraISO: ahora.toISOString(),
    evaluador,
    notas: String(notas || "").trim(),
    hashDatos: calcularHashEscenario(escenario),
    estado: "Congelado sin aprobación automática",
    resumen: {
      area: escenario.area || "Hospital completo",
      equipos: escenario.totales.equipos,
      oficiales: escenario.totales.oficiales,
      estimados: escenario.totales.estimados,
      reposicion: escenario.totales.totalReposicion,
      mantenimiento: escenario.totales.mantenimiento,
      pagem: escenario.totales.totalPagem,
      aptos: escenario.totales.aptos.cantidad,
      noAptos: escenario.totales.noAptos.cantidad
    },
    escenario
  };
}
