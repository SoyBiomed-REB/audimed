/**
 * Motor de Cálculo Cuantitativo REB (Gestión de Equipamiento Médico: Baja - La Paz, 2023)
 * REB = SM + C + VU + R | Prioridades: G1 (>1.0), G2 (0.75-1.0), G3 (0.50-0.75), G4 (<0.50)
 */

import {
  normalizarTexto,
  obtenerNombreCanonico,
  resolverVidaUtilOficial,
  obtenerAntiguedadNumero,
  parsearCostoMoneda
} from "./textUtils.js";

export const CATALOGO_FUNCION = [
  { categoria: "Terapéutico", funcion: "Soporte de vida", puntaje: 10 },
  { categoria: "Terapéutico", funcion: "Cirugía y cuidados intensivos", puntaje: 9 },
  { categoria: "Terapéutico", funcion: "Terapia física y tratamiento", puntaje: 8 },
  { categoria: "Diagnóstico", funcion: "Monitoreo quirúrgico y de cuidados intensivos", puntaje: 7 },
  { categoria: "Diagnóstico", funcion: "Otros equipos para el monitoreo de variables fisiológicas y el diagnóstico", puntaje: 6 },
  { categoria: "Análisis", funcion: "Análisis de laboratorio", puntaje: 5 },
  { categoria: "Análisis", funcion: "Accesorios de laboratorio", puntaje: 4 },
  { categoria: "Análisis", funcion: "Sistemas de cómputo y equipos asociados", puntaje: 3 },
  { categoria: "Varios", funcion: "Equipos relacionados con los pacientes y otros equipos", puntaje: 2 }
];

export const CATALOGO_RIESGO_CLINICO = [
  { descripcion: "Posible muerte del paciente", puntaje: 5 },
  { descripcion: "Posible lesión del paciente o el usuario", puntaje: 4 },
  { descripcion: "Terapia inapropiada o falso diagnóstico", puntaje: 3 },
  { descripcion: "Daños en el equipo", puntaje: 2 },
  { descripcion: "No se detectan riesgos significativos", puntaje: 1 }
];

export const CATALOGO_MANTENIMIENTO = [
  { nivel: 5, descripcion: "Extenso / Significativo (Soporte de vida, calibración periódica crítica)", puntaje: 5, estado: "Valores sintéticos / Estándar Fennigkoh & Smith" },
  { nivel: 4, descripcion: "Superior al promedio (Equipos electromecánicos complejos)", puntaje: 4, estado: "Valores sintéticos / Estándar Fennigkoh & Smith" },
  { nivel: 3, descripcion: "Promedio (Verificación de rutina y calibración normal)", puntaje: 3, estado: "Valores sintéticos / Estándar Fennigkoh & Smith" },
  { nivel: 2, descripcion: "Inferior al promedio (Inspección visual y limpieza periódica)", puntaje: 2, estado: "Valores sintéticos / Estándar Fennigkoh & Smith" },
  { nivel: 1, descripcion: "Mínimo (Inspección visual simple)", puntaje: 1, estado: "Valores sintéticos / Estándar Fennigkoh & Smith" }
];

export const TABLA_PRIORIDAD = [
  { grupo: "G1", nombre: "Grupo 1", descripcion: "Equipo en malas condiciones, reemplazo inmediato.", condicion: "REB > 1", color: "#ef4444", badge_bg: "#fee2e2", badge_color: "#991b1b", plazo: "Inmediato", accion: "Reemplazo urgente, inmediato" },
  { grupo: "G2", nombre: "Grupo 2", descripcion: "Equipo en condiciones regulares, reemplazo en el próximo año a partir de la evaluación.", condicion: "0.75 <= REB <= 1.0", color: "#f97316", badge_bg: "#ffedd5", badge_color: "#9a3412", plazo: "1 año", accion: "Reemplazo en el próximo año a partir de la evaluación, someter a prueba" },
  { grupo: "G3", nombre: "Grupo 3", descripcion: "Equipo en condiciones aceptables, evaluar en 2 años.", condicion: "0.5 <= REB < 0.75", color: "#eab308", badge_bg: "#fef9c3", badge_color: "#854d0e", plazo: "2 años", accion: "Equipo en condiciones aceptables, evaluar en 2 años" },
  { grupo: "G4", nombre: "Grupo 4", descripcion: "Equipo en buenas condiciones operativas, evaluar en 4 años.", condicion: "REB < 0.5", color: "#10b981", badge_bg: "#d1fae5", badge_color: "#065f46", plazo: "4 años", accion: "Equipo en buenas condiciones operativas, evaluar en 4 años" }
];

function divFh(num, fh, label) {
  if (fh < 0 || num < 0) throw new Error(`Los tiempos (${label}h / Fh) no pueden ser negativos.`);
  const u = fh === 0 ? 1.0 : fh;
  const adv = fh === 0 ? "El tiempo fuera de funcionamiento registrado es cero. Se utiliza el valor 1 en el denominador conforme a la metodología del documento." : null;
  const res = num / u;
  return { trh: num, fh_original: fh, fh_utilizado: u, resultado: res, advertencia: adv, formula: `${label} = ${num} / ${u} = ${res.toFixed(4)}` };
}

export function calcularTr(trh, fh) { return divFh(trh, fh, "TR"); }
export function calcularTi(trhRep, fh) { return divFh(trhRep, fh, "TI"); }

export function calcularSm(ndr, tr, ti) {
  if (ndr !== 0 && ndr !== 1) throw new Error("NDR debe ser 0 (disponible) o 1 (no disponible).");
  const prod = tr * ti;
  const res = ndr + prod;
  return { ndr, tr, ti, producto_tr_ti: prod, resultado: res, formula: `SM = ${ndr} + (${tr.toFixed(4)} × ${ti.toFixed(4)}) = ${res.toFixed(4)}` };
}

export function calcularCs(ct, ca, componentes = {}) {
  if (ca <= 0) throw new Error("El costo de adquisición (CA) debe ser mayor a cero para calcular CS.");
  if (ct < 0) throw new Error("El total de costos (CT) no puede ser negativo.");
  const res = ct / ca;
  return { ct, ca, componentes, resultado: res, formula: `CS = ${ct.toFixed(2)} / ${ca.toFixed(2)} = ${res.toFixed(4)}` };
}

export function calcularC(cs, d) {
  if (d < 0) throw new Error("La disponibilidad (D) no puede ser negativa.");
  const adv = d > 1 ? "La disponibilidad D ingresada es mayor a 1; verifique si ingresó un porcentaje en vez de proporción." : null;
  const res = cs * d;
  return { cs, d, resultado: res, advertencia: adv, formula: `C = ${cs.toFixed(4)} × ${d.toFixed(4)} = ${res.toFixed(4)}` };
}

export function calcularVu(er, ev, vuManual = null) {
  if (vuManual != null && !isNaN(vuManual)) {
    return { er, ev, resultado: Number(vuManual), metodo: "Valor documentado / manual validado", formula: `VU = ${Number(vuManual).toFixed(4)} (Asignado manualmente)` };
  }
  if (ev <= 0 || er < 0) throw new Error("La vida útil estimada (EV) debe ser > 0 y la antigüedad (ER) >= 0.");
  const res = er / ev;
  return { er, ev, resultado: res, metodo: "Relación Antigüedad / Esperanza de Vida (Slide 18)", formula: `VU = ${er} / ${ev} = ${res.toFixed(4)}` };
}

export function calcularFe(funcion, riesgo, mantenimiento) {
  if (Math.min(funcion, riesgo, mantenimiento) < 0) throw new Error("Los puntajes de función, riesgo y mantenimiento deben ser positivos.");
  const s = funcion + riesgo + mantenimiento;
  const res = s / 100.0;
  return { funcion, riesgo, mantenimiento, suma: s, resultado: res, formula: `FE = (${funcion} + ${riesgo} + ${mantenimiento}) / 100 = ${s} / 100 = ${res.toFixed(4)}` };
}

export function calcularEa(eaCuadro = null, eae = null, eat = null) {
  if (eae != null && eat != null && eae !== "" && eat !== "") {
    const eaeNum = parseFloat(eae);
    const eatNum = parseFloat(eat);
    const u = eatNum === 0 ? 1.0 : eatNum;
    const adv = eatNum === 0 ? "El total de eventos adversos (EaT) es 0; se utiliza 1 en el denominador según la metodología del documento." : null;
    const res = eaeNum / u;
    return { eae: eaeNum, eat_original: eatNum, eat_utilizado: u, resultado: res, metodo: "Relación Eae / EaT (Slide 15 y 18)", advertencia: adv, formula: `EA = ${eaeNum} / ${u} = ${res.toFixed(4)}` };
  }
  if (eaCuadro !== null && eaCuadro !== undefined && eaCuadro !== "" && !isNaN(Number(eaCuadro))) {
    const val = Number(eaCuadro);
    return { ea_cuadro: val, resultado: val, metodo: "Cuadro 5 - Riesgo de uso clínico directo", formula: `EA = ${val.toFixed(4)}` };
  }
  return { ea_cuadro: 0, resultado: 0, metodo: "Sin eventos adversos registrados", formula: "EA = 0.0000" };
}

export function calcularR(ea, fe) {
  const res = ea + fe;
  return { ea, fe, resultado: res, formula: `R = ${ea.toFixed(4)} + ${fe.toFixed(4)} = ${res.toFixed(4)}` };
}

export function calcularReb(sm, c, vu, r) {
  const reb = sm + c + vu + r;
  const p = reb > 1.0 ? TABLA_PRIORIDAD[0] : (reb >= 0.75 ? TABLA_PRIORIDAD[1] : (reb >= 0.50 ? TABLA_PRIORIDAD[2] : TABLA_PRIORIDAD[3]));
  return { sm, c, vu, r, resultado: reb, prioridad: p, formula: `REB = ${sm.toFixed(4)} + ${c.toFixed(4)} + ${vu.toFixed(4)} + ${r.toFixed(4)} = ${reb.toFixed(4)}` };
}

export function evaluacionGlobalTce(t, cEval, e, version = "producto") {
  const isP = version === "producto";
  const b = isP ? (0.45 * t) * (0.30 * cEval) * (0.25 * e) : (0.45 * t) + (0.30 * cEval) + (0.25 * e);
  const op = isP ? "×" : "+";
  const desc = isP ? "Versión literal del PDF (Producto de factores ponderados)" : "Versión suma ponderada lineal";
  return { t, c: cEval, e, version, descripcion_version: desc, resultado: b, formula: `B = (0.45 × ${t}) ${op} (0.30 × ${cEval}) ${op} (0.25 × ${e}) = ${b.toFixed(4)}` };
}

export function evaluarEquipoCompleto(p) {
  const adv = [];
  const parseVal = (v, def) => (v !== undefined && v !== null && v !== "" && !isNaN(Number(v))) ? parseFloat(v) : def;

  const tr = calcularTr(parseVal(p.trh, 0), parseVal(p.fh, 0));
  const ti = calcularTi(parseVal(p.trh_rep, 0), parseVal(p.fh, 0));
  [tr, ti].forEach(ci => { if (ci.advertencia) adv.push(ci.advertencia); });

  const sm = calcularSm(parseInt(parseVal(p.ndr, 0), 10), tr.resultado, ti.resultado);
  const cs = calcularCs(parseVal(p.ct, 0), parseVal(p.ca, 1), p.costos_desglosados);
  const dVal = parseVal(p.d, 0);
  const c = calcularC(cs.resultado, dVal);
  if (c.advertencia) adv.push(c.advertencia);

  const vu = calcularVu(parseVal(p.er, 0), parseVal(p.ev, 10), p.vu_manual != null && p.vu_manual !== "" ? parseFloat(p.vu_manual) : null);
  const fe = calcularFe(parseVal(p.funcion_pts, 2), parseVal(p.riesgo_pts, 1), parseVal(p.mantenimiento_pts, 3));
  
  const ea = (p.eae != null && p.eat != null && p.eae !== "" && p.eat !== "") 
    ? calcularEa(null, parseFloat(p.eae), parseFloat(p.eat)) 
    : calcularEa(parseVal(p.ea_cuadro, 0));
  if (ea.advertencia) adv.push(ea.advertencia);

  const r = calcularR(ea.resultado, fe.resultado);
  const reb = calcularReb(sm.resultado, c.resultado, vu.resultado, r.resultado);
  const tce = (p.t_pts != null && p.c_pts != null && p.e_pts != null) ? evaluacionGlobalTce(parseFloat(p.t_pts), parseFloat(p.c_pts), parseFloat(p.e_pts), p.tce_version || "producto") : null;

  const ndrVal = parseInt(parseVal(p.ndr, 0), 10);
  const desarrollo = `REB = [NDR + (TR × TI)] + (CS × D) + VU + (EA + FE)\n` +
    `REB = [${ndrVal} + (${tr.resultado.toFixed(4)} × ${ti.resultado.toFixed(4)})] + ` +
    `(${cs.resultado.toFixed(4)} × ${dVal.toFixed(4)}) + ${vu.resultado.toFixed(4)} + ` +
    `(${ea.resultado.toFixed(4)} + ${fe.resultado.toFixed(4)})\n` +
    `REB = ${sm.resultado.toFixed(4)} + ${c.resultado.toFixed(4)} + ${vu.resultado.toFixed(4)} + ${r.resultado.toFixed(4)} = ${reb.resultado.toFixed(4)}`;

  return {
    equipo_id: p.equipo_id,
    nombre_equipo: p.nombre_equipo || "",
    codigo_institucional: p.codigo_institucional || "",
    sm, tr, ti, cs, c, vu, fe, ea, r, reb, tce,
    advertencias: adv,
    prioridad: reb.prioridad,
    desarrollo_completo: desarrollo
  };
}

/**
 * Determina puntajes clínicos estándar (Función, Riesgo, Mantenimiento)
 * según el tipo de equipo biomédico conforme a Fennigkoh & Smith y UGEM.
 */
export function determinarPuntajesClinicosPorEquipo(nombre) {
  const norm = normalizarTexto(nombre || "");
  const canon = obtenerNombreCanonico(nombre || "");
  const texto = `${norm} ${normalizarTexto(canon)}`.toLowerCase();

  // 1. Soporte de vida / Cuidados intensivos críticos / Anestesia (Función: 10, Riesgo: 5, Mantenimiento: 5)
  if (/ventilador|anestesia|desfibrilador|cardiodesfibrilador|marcapaso|oxigenad|incubadora|bomba.*infusi|respirador|hemodialisis|dialisis/i.test(texto)) {
    return { funcion: 10, riesgo: 5, mantenimiento: 5, categoria: "Soporte de Vida / Crítico" };
  }

  // 2. Cirugía / Quirófano / Terapia intensiva (Función: 9, Riesgo: 4, Mantenimiento: 4)
  if (/mesa.*quir|electrobistur|electrocauterio|bisturi.*armonico|lampara.*cialitica|aspirador.*quirurg|succionador|unidad.*electroquir|dermatom|craneotomo|torre.*laparo/i.test(texto)) {
    return { funcion: 9, riesgo: 4, mantenimiento: 4, categoria: "Cirugía y Cuidados Intensivos" };
  }

  // 3. Terapia física y tratamiento especializado (Función: 8, Riesgo: 3, Mantenimiento: 3)
  if (/laser|radioterapia|ultrasonido.*terap|fisioterapia|onda.*choque|bano.*maria|diatermia|magnetoterapia|fototerapia|electrogimnasia/i.test(texto)) {
    return { funcion: 8, riesgo: 3, mantenimiento: 3, categoria: "Terapia Física y Tratamiento" };
  }

  // 4. Monitoreo quirúrgico y de cuidados intensivos (Función: 7, Riesgo: 4, Mantenimiento: 3)
  if (/monitor.*signos|monitor.*multiparam|multiparametrico|capnografo|oximetro|pulsioximetro|monitor.*fetal|electroencefalo/i.test(texto)) {
    return { funcion: 7, riesgo: 4, mantenimiento: 3, categoria: "Monitoreo Fisiológico Crítico" };
  }

  // 5. Diagnóstico y Monitoreo fisiológico general (Función: 6, Riesgo: 3, Mantenimiento: 3)
  if (/electrocardio|ecografo|ecocardi|ecografia|rayos.*x|mamograf|densitometr|tomograf|resonador|fluoroscop|endoscop|colonoscop|broncoscop|audiometr|espirometr|holter/i.test(texto)) {
    return { funcion: 6, riesgo: 3, mantenimiento: 3, categoria: "Diagnóstico y Monitoreo" };
  }

  // 6. Análisis de laboratorio / Esterilización (Función: 5, Riesgo: 3, Mantenimiento: 3)
  if (/autoclave|esterilizador|centrifuga|microscopio|espectrofotometr|analizador|quimica.*sanguinea|hemograma|microtomo|bano.*serolog|estufa.*laboratorio/i.test(texto)) {
    return { funcion: 5, riesgo: 3, mantenimiento: 3, categoria: "Análisis y Esterilización" };
  }

  // 7. Accesorios y Equipos de Apoyo Clínico (Función: 4, Riesgo: 2, Mantenimiento: 2)
  if (/refrigerador.*banco|congelador.*vacunas|agitador|pipeta|destilador|campana.*flujo|sillon.*dental|unidad.*dental|compresor.*dental/i.test(texto)) {
    return { funcion: 4, riesgo: 2, mantenimiento: 2, categoria: "Apoyo Clínico y Laboratorio" };
  }

  // 8. Mobiliario clínico, camillas y examen (Función: 2, Riesgo: 1, Mantenimiento: 2)
  if (/cama.*clinica|cama.*electrica|camilla|sillon.*parto|lampara.*examen|negatoscopio|balanza|estadiometro|tallimetro|mesa.*mayo|porta.*suero|otoscopio|oftalmoscopio|tensio/i.test(texto)) {
    return { funcion: 2, riesgo: 1, mantenimiento: 2, categoria: "Mobiliario y Equipos Básicos" };
  }

  // 9. Por defecto si no coincide con los anteriores
  return { funcion: 6, riesgo: 3, mantenimiento: 3, categoria: "Equipamiento Médico General" };
}

/**
 * Verifica si el equipo cuenta con documentación técnica completa (Anexos UGEM)
 * o si le falta documentación.
 */
export function verificarEstadoDocumentacion(eq) {
  if (!eq) return { completo: false, tiposPresentes: 0, faltantes: [] };
  const docs = eq.documentos_vinculados || {};

  const tieneFicha = !!docs.ficha_tecnica || (Array.isArray(docs.fichas_tecnicas) && docs.fichas_tecnicas.length > 0);
  const tieneHoja = !!docs.hoja_vida;
  const tieneOrdenes = Array.isArray(docs.ordenes_servicio) && docs.ordenes_servicio.length > 0;
  const tieneContratos = Array.isArray(docs.contratos) && docs.contratos.length > 0;
  const tieneRepuestos = Array.isArray(docs.repuestos) && docs.repuestos.length > 0;
  const tieneRegistrosUso = Array.isArray(docs.registros_uso) && docs.registros_uso.length > 0;

  const faltantes = [];
  if (!tieneFicha) faltantes.push("Ficha Técnica (Anexo 5)");
  if (!tieneHoja) faltantes.push("Hoja de Vida (Anexo 7)");
  if (!tieneOrdenes) faltantes.push("Órdenes de Servicio (Anexo 6)");
  if (!tieneContratos && !tieneRepuestos) faltantes.push("Contratos / Repuestos (Anexo 9 / 4)");
  if (!tieneRegistrosUso) faltantes.push("Registro de Uso (Anexo 15)");

  const tiposPresentes = 5 - faltantes.length;

  // Un equipo tiene documentación completa si cuenta con Ficha Técnica, Hoja de Vida y respaldo de soporte
  // o si tiene al menos 3 categorías de anexos vinculadas
  const completo = (tieneFicha && tieneHoja && (tieneOrdenes || tieneContratos || tieneRepuestos || tieneRegistrosUso)) || tiposPresentes >= 3;

  return {
    completo,
    tiposPresentes,
    faltantes,
    tieneFicha,
    tieneHoja,
    tieneOrdenes,
    tieneContratos,
    tieneRepuestos,
    tieneRegistrosUso
  };
}

/**
 * Calcula automáticamente el Índice REB y asigna el Grupo de Prioridad (G1, G2, G3, G4)
 * para cualquier equipo médico del catálogo, determinando si el resultado es estimado
 * por falta de documentación o si la documentación está completa.
 */
export function calcularRebAutomaticoEquipo(eq) {
  if (!eq) return null;

  // 1. Estado de documentación del equipo
  const docEstado = verificarEstadoDocumentacion(eq);
  const esEstimado = !docEstado.completo;

  // 2. Antigüedad (ER) y Vida Útil (EV)
  const er = Math.max(0.5, obtenerAntiguedadNumero(eq) || 1);
  const ev = Math.max(1, Number(eq.vida_util_estimada) || resolverVidaUtilOficial(eq.nombre) || 10);
  const vuObj = calcularVu(er, ev);
  const vuVal = vuObj.resultado;

  // 3. Factores Clínicos (Función, Riesgo, Mantenimiento -> FE)
  const ptsClinicos = determinarPuntajesClinicosPorEquipo(eq.nombre);
  const feVal = calcularFe(ptsClinicos.funcion, ptsClinicos.riesgo, ptsClinicos.mantenimiento).resultado;

  // 4. Eventos Adversos (EA)
  let eaVal = 0;
  if (eq.documentos_vinculados?.hoja_vida?.eventos) {
    const evts = eq.documentos_vinculados.hoja_vida.eventos;
    if (evts.length > 0) {
      const advs = evts.filter(e => /falla|grave|accidente|adverso|critico/i.test(e.descripcion || e.evento || ""));
      eaVal = advs.length / evts.length;
    }
  }
  const rVal = eaVal + feVal;

  // 5. Costos (C = CS * D)
  const ca = Math.max(100, parsearCostoMoneda(eq.costo_adquisicion) || 10000);
  let ct = 0;
  if (eq.parametros_reb_sugeridos?.ct != null) {
    ct = Number(eq.parametros_reb_sugeridos.ct);
  } else if (docEstado.tieneContratos || docEstado.tieneRepuestos) {
    let sumCt = 0;
    (eq.documentos_vinculados?.contratos || []).forEach(c => { sumCt += (Number(c.costo_contrato) || 0); });
    (eq.documentos_vinculados?.repuestos || []).forEach(r => {
      const cant = Number(r.cantidad) || 1;
      const cu = Number(r.costo_compra) || 0;
      const cTot = Number(r.costo_total) || 0;
      sumCt += (cTot > 0 ? cTot : (cant * cu));
    });
    ct = sumCt;
  } else {
    // Estimación metodológica de mantenimiento preventivo y correctivo acumulado: ~5% anual
    ct = er * (0.05 * ca);
  }
  const csVal = ct / ca;

  // Inactividad D
  let dVal = 0.02;
  const estadoOp = (eq.estado_operativo || "").toLowerCase();
  if (eq.parametros_reb_sugeridos?.d != null) {
    dVal = Number(eq.parametros_reb_sugeridos.d);
  } else if (estadoOp.startsWith("c") || estadoOp.includes("inoperativo") || estadoOp.includes("baja")) {
    dVal = 0.35;
  } else if (estadoOp.startsWith("b") || estadoOp.includes("mantenimiento") || estadoOp.includes("regular")) {
    dVal = 0.12;
  } else {
    dVal = 0.02;
  }
  const cVal = csVal * dVal;

  // 6. Soporte y Mantenibilidad (SM = NDR + (TR * TI))
  let ndrVal = 0;
  if (eq.parametros_reb_sugeridos?.ndr != null) {
    ndrVal = Number(eq.parametros_reb_sugeridos.ndr);
  } else if (estadoOp.startsWith("c") || estadoOp.includes("inoperativo")) {
    ndrVal = 1;
  } else {
    ndrVal = 0;
  }

  let trTiProd = 0.02;
  if (eq.parametros_reb_sugeridos?.trh != null && eq.parametros_reb_sugeridos?.fh) {
    const tr = Number(eq.parametros_reb_sugeridos.trh) / Number(eq.parametros_reb_sugeridos.fh);
    const ti = (Number(eq.parametros_reb_sugeridos.trh_rep) || Number(eq.parametros_reb_sugeridos.trh)) / Number(eq.parametros_reb_sugeridos.fh);
    trTiProd = tr * ti;
  } else if (estadoOp.startsWith("c")) {
    trTiProd = 0.25;
  } else if (estadoOp.startsWith("b")) {
    trTiProd = 0.08;
  } else {
    trTiProd = 0.02;
  }
  const smVal = ndrVal + trTiProd;

  // 7. Cálculo REB Final
  let rebCalculado = smVal + cVal + vuVal + rVal;

  // Si el equipo ya cuenta con una evaluación técnica previa explícita en su registro, respetarla
  if (eq.reb_resultado != null && !isNaN(Number(eq.reb_resultado)) && eq.grupo_prioridad && eq.grupo_prioridad !== "N/A" && !eq.es_estimado_auto) {
    rebCalculado = Number(eq.reb_resultado);
  }

  rebCalculado = Math.round(rebCalculado * 10000) / 10000;

  // Asignar Grupo Prioridad conforme a la normativa oficial REB
  const prioridadObj = rebCalculado > 1.0 ? TABLA_PRIORIDAD[0]
    : (rebCalculado >= 0.75 ? TABLA_PRIORIDAD[1]
    : (rebCalculado >= 0.50 ? TABLA_PRIORIDAD[2]
    : TABLA_PRIORIDAD[3]));

  return {
    reb_resultado: rebCalculado,
    grupo_prioridad: prioridadObj.grupo,
    prioridad_nombre: prioridadObj.nombre,
    prioridad_accion: prioridadObj.accion,
    prioridad_color: prioridadObj.color,
    badge_bg: prioridadObj.badge_bg,
    badge_color: prioridadObj.badge_color,
    es_estimado: esEstimado,
    docEstado,
    factores: {
      sm: smVal,
      c: cVal,
      vu: vuVal,
      r: rVal,
      er, ev, ca, ct, d: dVal, ndr: ndrVal,
      fe: feVal,
      ea: eaVal
    }
  };
}
