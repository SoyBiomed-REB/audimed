/**
 * Generador de Informes Técnicos Individuales en PDF usando jsPDF y jsPDF-AutoTable
 */
import jsPDF from "jspdf";
import "jspdf-autotable";
import { getEquipoById, getEquipos, getEvaluaciones } from "./storage.js";
import { calcularRebAutomaticoEquipo } from "./calculations.js";
import { parsearCostoMoneda, extraerAreaEquipo } from "./textUtils.js";
import { fotoPrincipalEquipo } from "./fotoStorage.js";
import { calcularEscenarioPagem, ETIQUETAS_ADVERTENCIA } from "./pagemPresupuesto.js";
import { calcularValorDepreciadoEquipo } from "./depreciacion.js";

const jsPDFClass = typeof jsPDF === "function" ? jsPDF : (jsPDF?.jsPDF || jsPDF?.default || jsPDF);

function obtenerEstiloGrupoPDF(grupo) {
  const g = String(grupo || "G4").toUpperCase();
  if (g === "G1") return { rgb: [185, 28, 28], bg: [254, 242, 242], border: [252, 165, 165], plazo: "Inmediato", etiqueta: "URGENTE" };
  if (g === "G2") return { rgb: [194, 65, 12], bg: [255, 247, 237], border: [253, 186, 116], plazo: "Próximo año (1 año)", etiqueta: "PRIORIDAD ALTA" };
  if (g === "G3") return { rgb: [161, 98, 7], bg: [254, 252, 232], border: [253, 224, 71], plazo: "Reevaluación en 2 años", etiqueta: "PRIORIDAD MEDIA" };
  return { rgb: [21, 128, 61], bg: [240, 253, 244], border: [134, 239, 172], plazo: "Reevaluación en 4 años", etiqueta: "ÓPTIMO" };
}

function resolverDatosEvaluacionPDF(eq, evalData) {
  const evalsGuardadas = getEvaluaciones(eq.id) || [];
  const ultimaGuardada = evalsGuardadas.length > 0 ? evalsGuardadas[evalsGuardadas.length - 1] : null;
  const autoReb = calcularRebAutomaticoEquipo(eq);
  const fAuto = autoReb?.factores || {};

  const usarEvalLive = !!(evalData && evalData.reb && evalData.sm && evalData.c && evalData.vu && evalData.r);
  const usarGuardada = !usarEvalLive && !!ultimaGuardada && (
    eq.es_modificado_manual || ultimaGuardada.es_modificado_manual ||
    (ultimaGuardada.sm_resultado != null && ultimaGuardada.vu_resultado != null)
  );

  let smVal, cVal, vuVal, rVal, rebVal, grupo, accion, plazo;
  let ndr, trh, fh, trhRep, ca, ct, dVal, er, ev, feVal, eaVal;

  if (usarEvalLive) {
    smVal = Number(evalData.sm.resultado) || 0;
    cVal = Number(evalData.c.resultado) || 0;
    vuVal = Number(evalData.vu.resultado) || 0;
    rVal = Number(evalData.r.resultado) || 0;
    rebVal = Number(evalData.reb.resultado) || (smVal + cVal + vuVal + rVal);
    grupo = evalData.prioridad?.grupo || eq.grupo_prioridad || "G4";
    accion = evalData.prioridad?.accion || eq.prioridad_accion || "Evaluación periódica";
    plazo = evalData.prioridad?.plazo || obtenerEstiloGrupoPDF(grupo).plazo;

    ndr = Number(evalData.sm.ndr ?? 0);
    trh = Number(evalData.tr?.trh ?? 0);
    fh = Number(evalData.tr?.fh_original ?? 1);
    trhRep = Number(evalData.ti?.trh ?? 0);
    ca = Number(evalData.cs?.ca ?? parsearCostoMoneda(eq.costo_adquisicion)) || 0;
    ct = Number(evalData.cs?.ct ?? 0);
    dVal = Number(evalData.c?.d ?? 0);
    er = Number(evalData.vu?.er ?? 0);
    ev = Number(evalData.vu?.ev ?? eq.vida_util_estimada ?? 10);
    feVal = Number(evalData.fe?.resultado ?? 0);
    eaVal = Number(evalData.ea?.resultado ?? 0);
  } else if (usarGuardada) {
    smVal = Number(ultimaGuardada.sm_resultado) || 0;
    cVal = Number(ultimaGuardada.c_resultado) || 0;
    vuVal = Number(ultimaGuardada.vu_resultado) || 0;
    rVal = Number(ultimaGuardada.r_resultado) || 0;
    rebVal = Number(ultimaGuardada.reb_resultado) || (smVal + cVal + vuVal + rVal);
    grupo = ultimaGuardada.grupo_prioridad || eq.grupo_prioridad || "G4";
    accion = ultimaGuardada.prioridad_accion || eq.prioridad_accion || "Evaluación periódica";
    plazo = obtenerEstiloGrupoPDF(grupo).plazo;

    ndr = Number(ultimaGuardada.ndr ?? 0);
    trh = Number(ultimaGuardada.trh ?? 0);
    fh = Number(ultimaGuardada.fh ?? 1);
    trhRep = Number(ultimaGuardada.trh_rep ?? 0);
    ca = Number(ultimaGuardada.ca ?? parsearCostoMoneda(eq.costo_adquisicion)) || 0;
    ct = Number(ultimaGuardada.ct ?? 0);
    dVal = Number(ultimaGuardada.d_valor ?? 0);
    er = Number(ultimaGuardada.er ?? 0);
    ev = Number(ultimaGuardada.ev ?? eq.vida_util_estimada ?? 10);
    feVal = Number(ultimaGuardada.fe_resultado ?? 0);
    eaVal = Number(ultimaGuardada.ea_resultado ?? 0);
  } else {
    smVal = Number(fAuto.sm) || 0;
    cVal = Number(fAuto.c) || 0;
    vuVal = Number(fAuto.vu) || 0;
    rVal = Number(fAuto.r) || 0;
    rebVal = Math.round((smVal + cVal + vuVal + rVal) * 10000) / 10000;
    grupo = rebVal > 1.0 ? "G1" : (rebVal >= 0.75 ? "G2" : (rebVal >= 0.50 ? "G3" : "G4"));
    accion = autoReb?.prioridad_accion || eq.prioridad_accion || "Evaluación periódica";
    plazo = obtenerEstiloGrupoPDF(grupo).plazo;

    ndr = Number(fAuto.ndr ?? 0);
    trh = Number(eq.parametros_reb_sugeridos?.trh ?? 0);
    fh = Number(eq.parametros_reb_sugeridos?.fh ?? 1);
    trhRep = Number(eq.parametros_reb_sugeridos?.trh_rep ?? 0);
    ca = Number(fAuto.ca ?? parsearCostoMoneda(eq.costo_adquisicion)) || 0;
    ct = Number(fAuto.ct ?? 0);
    dVal = Number(fAuto.d ?? 0.02);
    er = Number(fAuto.er ?? 0);
    ev = Number(fAuto.ev ?? eq.vida_util_estimada ?? 10);
    feVal = Number(fAuto.fe ?? 0);
    eaVal = Number(fAuto.ea ?? 0);
  }

  const esModificado = !!(eq.es_modificado_manual || evalData?.es_modificado_manual || (usarGuardada && ultimaGuardada?.es_modificado_manual));
  const justificacionManual = (evalData?.justificacion_manual || eq.justificacion_manual || ultimaGuardada?.justificacion_manual || "").trim();

  return {
    smVal, cVal, vuVal, rVal, rebVal, grupo, accion, plazo,
    ndr, trh, fh, trhRep, ca, ct, dVal, er, ev, feVal, eaVal,
    esModificado, justificacionManual,
    esEstimado: autoReb?.es_estimado ?? !!eq.es_estimado
  };
}

function listarAnexosRespaldoEquipo(eq) {
  const docs = eq.documentos_vinculados || {};
  const presentes = ["Anexo 3 (Inventario)"];
  if (docs.ficha_tecnica) presentes.push("Anexo 5 (Ficha Técnica)");
  if ((docs.ordenes_servicio || []).length > 0) presentes.push(`Anexo 6 (${docs.ordenes_servicio.length} OT)`);
  if (docs.hoja_vida) presentes.push("Anexo 7 (Hoja de Vida)");
  if ((docs.repuestos || []).length > 0) presentes.push(`Anexo 4 (${docs.repuestos.length} Repuestos)`);
  if ((docs.contratos || []).length > 0) presentes.push(`Anexo 9 (${docs.contratos.length} Contratos)`);
  if ((docs.protocolos || []).length > 0) presentes.push("Anexo 10 (Preventivo)");
  if ((docs.registros_uso || []).length > 0) presentes.push("Anexo 15 (Registro Uso)");
  return presentes;
}

export function generarInformeIndividualPDF(equipoId, evalData = null, evaluador = null) {
  const eq = getEquipoById(equipoId);
  if (!eq) throw new Error(`Equipo con ID ${equipoId} no encontrado.`);

  const d = resolverDatosEvaluacionPDF(eq, evalData);
  const depreciacion = calcularValorDepreciadoEquipo(eq);
  const estiloGrp = obtenerEstiloGrupoPDF(d.grupo);

  const doc = new jsPDFClass({
    orientation: "portrait",
    unit: "mm",
    format: "letter"
  });

  const pageW = 215.9;
  const pageH = 279.4;
  const marginX = 14;
  const contentW = pageW - marginX * 2; // 187.9 mm

  const ahora = new Date();
  const fechaStr = ahora.toLocaleDateString("es-BO", { day: "2-digit", month: "2-digit", year: "numeric" });
  const horaStr = ahora.toLocaleTimeString("es-BO", { hour: "2-digit", minute: "2-digit" });
  const codEq = eq.codigo_institucional || eq.codigo_patrimonial || `EQ-${eq.id}`;
  const codLimpio = String(codEq).replace(/[^a-zA-Z0-9-]/g, "").slice(0, 14) || "EQUIPO";
  const numInforme = `INF-REB-${ahora.toISOString().slice(0, 10).replace(/-/g, "")}-${codLimpio}`;

  // Franja institucional superior guindo BIOMED-REB
  doc.setFillColor(125, 6, 43);
  doc.rect(0, 0, pageW, 3, "F");

  // Logo oficial del hospital
  try {
    doc.addImage(LOGO_HOSPITAL_NINO_BASE64, "JPEG", marginX, 6.5, 11.5, 17.5);
  } catch (err) {
    console.warn("No se pudo insertar el logo del hospital en el informe:", err);
  }

  // Encabezado institucional
  doc.setTextColor(17, 24, 39);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.text("HOSPITAL DEL NIÑO \"DR. OVIDIO ALIAGA URÍA\"", marginX + 15, 11.5);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.8);
  doc.setTextColor(75, 85, 99);
  doc.text("UNIDAD DE GESTIÓN DE EQUIPAMIENTO MÉDICO (UGEM) — INGENIERÍA BIOMÉDICA", marginX + 15, 15.8);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(125, 6, 43);
  doc.text("INFORME TÉCNICO DE EVALUACIÓN Y DECISIÓN DE REEMPLAZO (REB)", marginX + 15, 21.5);

  // Bloque compacto de metadatos a la derecha
  doc.setFillColor(248, 249, 250);
  doc.setDrawColor(215, 220, 226);
  doc.setLineWidth(0.25);
  doc.rect(pageW - marginX - 50, 6.5, 50, 17.5, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.8);
  doc.setTextColor(107, 114, 128);
  doc.text("N° DE INFORME", pageW - marginX - 47.5, 10.3);
  doc.setFont("courier", "bold");
  doc.setFontSize(7);
  doc.setTextColor(17, 24, 39);
  doc.text(numInforme.slice(0, 26), pageW - marginX - 47.5, 13.8);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.8);
  doc.setTextColor(75, 85, 99);
  doc.text(`Fecha: ${fechaStr} ${horaStr}`, pageW - marginX - 47.5, 18.0);
  doc.text("Normativa: R.M. N° 0129/2026 / UGEM", pageW - marginX - 47.5, 21.6);

  doc.setDrawColor(125, 6, 43);
  doc.setLineWidth(0.5);
  doc.line(marginX, 26.5, pageW - marginX, 26.5);

  // ========================================================================
  // 1. IDENTIFICACIÓN DEL EQUIPO Y FOTOGRAFÍA (SI EXISTE)
  // ========================================================================
  let currentY = 32;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(125, 6, 43);
  doc.text("1. IDENTIFICACIÓN TÉCNICA DEL EQUIPO BIOMÉDICO", marginX, currentY);
  doc.setTextColor(20, 20, 20);

  const fotoSrc = fotoPrincipalEquipo(eq);
  const tieneFotoValida = typeof fotoSrc === "string" && fotoSrc.startsWith("data:image/");
  const areaEq = extraerAreaEquipo(eq) || eq.servicio_clinico || eq.ubicacion || "General";
  const costoReposEst = d.ca > 0 ? Math.round(d.ca * 1.15) : 0;
  const anexosRespaldo = listarAnexosRespaldoEquipo(eq);

  const idTableData = [
    ["Nombre del Equipo:", eq.nombre || "N/A", "Cód. Institucional:", codEq],
    ["Marca / Fabricante:", eq.fabricante || "N/D", "Modelo / Serie:", `${eq.modelo || "N/D"} / ${eq.serie || "S/N"}`],
    ["Área / Servicio:", areaEq, "Ubicación Física:", eq.ubicacion || "General"],
    ["Año / Antigüedad:", `${eq.ano_fabricacion || "N/D"} (${d.er} años)`, "Vida Útil (EV):", `${d.ev} años`],
    ["Costo Compra (CA):", d.ca > 0 ? `Bs. ${Math.round(d.ca).toLocaleString("es-BO")}` : "N/D", "Reposición Est. (+15%):", costoReposEst > 0 ? `Bs. ${costoReposEst.toLocaleString("es-BO")}` : "N/D"],
    ["Estado Operativo:", eq.estado_operativo || "Operativo", "Origen Evaluación:", d.esModificado ? "MODIFICACIÓN MANUAL" : (d.esEstimado ? "Cálculo Preliminar" : "Cálculo Oficial UGEM")]
  ];

  if (d.esModificado && d.justificacionManual) {
    idTableData.push([
      "Justificación Técnica:",
      { content: d.justificacionManual, colSpan: 3 }
    ]);
  }

  const tablaIdWidth = tieneFotoValida ? contentW - 43 : contentW;
  const colLblW = tieneFotoValida ? 32 : 38;
  const colValW = (tablaIdWidth - colLblW * 2) / 2;

  doc.autoTable({
    startY: currentY + 2.5,
    margin: { left: marginX, right: tieneFotoValida ? marginX + 43 : marginX },
    tableWidth: tablaIdWidth,
    body: idTableData,
    theme: "grid",
    styles: { font: "helvetica", fontSize: 7.8, cellPadding: 1.8, textColor: [30, 30, 30], lineColor: [215, 220, 226], lineWidth: 0.2 },
    columnStyles: {
      0: { fontStyle: "bold", fillColor: [248, 249, 250], cellWidth: colLblW },
      1: { cellWidth: colValW },
      2: { fontStyle: "bold", fillColor: [248, 249, 250], cellWidth: colLblW },
      3: { cellWidth: colValW }
    }
  });

  const tablaIdFinY = doc.lastAutoTable.finalY;

  // Renderizar fotografía en el marco derecho si existe
  if (tieneFotoValida) {
    const boxX = marginX + tablaIdWidth + 3;
    const boxY = currentY + 2.5;
    const boxW = 40;
    const boxH = Math.max(34, tablaIdFinY - boxY);
    doc.setFillColor(250, 250, 251);
    doc.setDrawColor(205, 210, 218);
    doc.setLineWidth(0.25);
    doc.rect(boxX, boxY, boxW, boxH, "FD");
    try {
      const fmt = fotoSrc.includes("image/png") ? "PNG" : (fotoSrc.includes("image/webp") ? "WEBP" : "JPEG");
      doc.addImage(fotoSrc, fmt, boxX + 2, boxY + 2, boxW - 4, boxH - 8);
    } catch (_) {
      doc.setFont("helvetica", "italic");
      doc.setFontSize(7);
      doc.setTextColor(120, 120, 120);
      doc.text("Fotografía no", boxX + boxW / 2, boxY + boxH / 2 - 2, { align: "center" });
      doc.text("compatible", boxX + boxW / 2, boxY + boxH / 2 + 2, { align: "center" });
    }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.5);
    doc.setTextColor(107, 114, 128);
    doc.text("REGISTRO FOTOGRÁFICO", boxX + boxW / 2, boxY + boxH - 2, { align: "center" });
  }

  currentY = tablaIdFinY + 5;

  // Depreciación referencial complementaria. No se integra a CA ni al cálculo REB.
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text("INFORMACIÓN PATRIMONIAL COMPLEMENTARIA — NO INTERVIENE EN REB", marginX, currentY + 2);
  currentY += 4;
  const monedaPDF = valor => valor == null
    ? "N/D"
    : `Bs. ${Number(valor).toLocaleString("es-BO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const fechaBaseDep = depreciacion.fechaBase
    ? `${depreciacion.fuente}: ${depreciacion.fechaBase}`
    : depreciacion.fuente;
  const fechaCalculoDep = new Date().toLocaleDateString("es-BO");
  const notaDep = `Estimación lineal con coeficiente de ${(depreciacion.tasa * 100).toFixed(2)}% anual para equipos e instalaciones, referida al ${fechaCalculoDep}. Base: ${fechaBaseDep}. El mínimo mostrado es Bs. 1 cuando existe CA positivo. No equivale a valor de mercado ni tasación.`;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.7);
  doc.setTextColor(100, 116, 139);
  const lineasNotaDep = doc.splitTextToSize(notaDep, contentW);
  doc.text(lineasNotaDep, marginX, currentY + 2.5);
  currentY += lineasNotaDep.length * 3 + 3;
  doc.autoTable({
    startY: currentY,
    margin: { left: marginX, right: marginX },
    tableWidth: contentW,
    head: [["Indicador patrimonial", "Valor estimado"]],
    body: [
      ["Costo de adquisición original (CA; sin cambios)", monedaPDF(depreciacion.costo > 0 ? depreciacion.costo : null)],
      ["Depreciación anual referencial", monedaPDF(depreciacion.costo > 0 ? depreciacion.depreciacionAnual : null)],
      ["Años completos considerados", depreciacion.anios == null ? "N/D" : `${depreciacion.anios} año(s)`],
      ["Depreciación acumulada estimada", monedaPDF(depreciacion.depreciacionAcumulada)],
      [`Valor neto estimado al ${fechaCalculoDep}`, monedaPDF(depreciacion.valor)]
    ],
    theme: "grid",
    styles: { font: "helvetica", fontSize: 7, cellPadding: 1.5, textColor: [51, 65, 85], lineColor: [215, 220, 226], lineWidth: 0.2 },
    headStyles: { fillColor: [241, 245, 249], textColor: [51, 65, 85], fontStyle: "bold" },
    columnStyles: { 0: { cellWidth: contentW * 0.62 }, 1: { cellWidth: contentW * 0.38, halign: "right" } }
  });
  currentY = doc.lastAutoTable.finalY + 5;

  // Aviso de auditoría si fue calibrado manualmente
  if (d.esModificado) {
    doc.setFillColor(253, 242, 245);
    doc.setDrawColor(239, 197, 209);
    doc.setLineWidth(0.3);
    doc.rect(marginX, currentY, contentW, 6.5, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(125, 6, 43);
    doc.text("AVISO DE AUDITORÍA: PARÁMETROS REB CALIBRADOS MANUALMENTE POR EL EVALUADOR", pageW / 2, currentY + 4.3, { align: "center" });
    currentY += 9.5;
  }

  // ========================================================================
  // 2. CALIFICACIÓN FINAL, ESCALA VISUAL Y DESGLOSE CON VALORES REALES
  // ========================================================================
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(125, 6, 43);
  doc.text("2. EVALUACIÓN CUANTITATIVA REB Y ESCALA DE PRIORIDAD", marginX, currentY);
  currentY += 3;

  // Panel resumen visual (Izquierda: REB + Grupo | Derecha: Escala vectorial G4 -> G1)
  const cardH = 22;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(203, 210, 217);
  doc.setLineWidth(0.3);
  doc.rect(marginX, currentY, contentW, cardH, "FD");

  // Franja de color lateral según grupo
  doc.setFillColor(...estiloGrp.rgb);
  doc.rect(marginX, currentY, 2.5, cardH, "F");

  // Puntaje REB principal
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.setTextColor(107, 114, 128);
  doc.text("ÍNDICE REB FINAL", marginX + 6, currentY + 5.2);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.setTextColor(...estiloGrp.rgb);
  doc.text(d.rebVal.toFixed(4), marginX + 6, currentY + 13);

  // Badge del grupo
  doc.setFillColor(...estiloGrp.bg);
  doc.setDrawColor(...estiloGrp.border);
  doc.rect(marginX + 6, currentY + 15.2, 34, 4.8, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.setTextColor(...estiloGrp.rgb);
  doc.text(`${d.grupo} — ${estiloGrp.etiqueta}`, marginX + 23, currentY + 18.5, { align: "center" });

  // Acción recomendada en el centro
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.setTextColor(107, 114, 128);
  doc.text("DICTAMEN Y PLAZO NORMATIVO", marginX + 46, currentY + 5.2);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(17, 24, 39);
  const accionLines = doc.splitTextToSize(`${d.accion}`, 66);
  doc.text(accionLines.slice(0, 2), marginX + 46, currentY + 10.2);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(75, 85, 99);
  doc.text(`Plazo sugerido: ${d.plazo}`, marginX + 46, currentY + 18.8);

  // Escala vectorial G4 -> G3 -> G2 -> G1 a la derecha
  const scX = marginX + 116;
  const scY = currentY + 8.5;
  const scW = 66;
  const scH = 5.5;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.8);
  doc.setTextColor(107, 114, 128);
  doc.text("POSICIÓN EN ESCALA UGEM (0.00 a 1.50+)", scX, currentY + 5.2);

  // 4 zonas calibradas (0.50 = 33.3%, 0.75 = 50%, 1.00 = 66.7%)
  const zones = [
    { w: scW * (0.50 / 1.50), fill: [220, 252, 231], txt: [21, 128, 61], lbl: "G4" },
    { w: scW * (0.25 / 1.50), fill: [254, 249, 195], txt: [161, 98, 7], lbl: "G3" },
    { w: scW * (0.25 / 1.50), fill: [255, 237, 213], txt: [194, 65, 12], lbl: "G2" },
    { w: scW * (0.50 / 1.50), fill: [254, 226, 226], txt: [185, 28, 28], lbl: "G1" }
  ];
  let zx = scX;
  zones.forEach(z => {
    doc.setFillColor(...z.fill);
    doc.setDrawColor(210, 214, 220);
    doc.setLineWidth(0.15);
    doc.rect(zx, scY, z.w, scH, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.5);
    doc.setTextColor(...z.txt);
    doc.text(z.lbl, zx + z.w / 2, scY + 3.9, { align: "center" });
    zx += z.w;
  });

  // Marcador vertical exacto del puntaje REB
  const ratioPos = Math.max(0, Math.min(1, d.rebVal / 1.5));
  const markX = scX + ratioPos * scW;
  doc.setFillColor(17, 24, 39);
  doc.rect(markX - 0.6, scY - 1.5, 1.2, scH + 3, "F");

  // Etiquetas de cortes
  doc.setFont("courier", "normal");
  doc.setFontSize(6.2);
  doc.setTextColor(107, 114, 128);
  doc.text("0.00", scX, scY + 9.2);
  doc.text("0.50", scX + scW * 0.333, scY + 9.2, { align: "center" });
  doc.text("0.75", scX + scW * 0.50, scY + 9.2, { align: "center" });
  doc.text("1.00", scX + scW * 0.667, scY + 9.2, { align: "center" });
  doc.text("1.50+", scX + scW, scY + 9.2, { align: "right" });

  currentY += cardH + 5;

  // Tabla detallada de los 4 componentes con datos reales y peso porcentual
  const sumaRamas = Math.max(0.0001, d.smVal + d.cVal + d.vuVal + d.rVal);
  const pesoPct = (v) => `${((Math.max(0, v) / sumaRamas) * 100).toFixed(1)}%`;
  const csPct = d.ca > 0 ? ((d.ct / d.ca) * 100).toFixed(1) : "0.0";

  const compData = [
    [
      "Soporte Mantenimiento (SM)",
      `NDR=${d.ndr} (${d.ndr === 1 ? "Sin repuestos" : "En plaza"}) | TRh=${d.trh}h, Fh=${d.fh}h, Trh=${d.trhRep}h`,
      "NDR + (TR × TI)",
      d.smVal.toFixed(4),
      pesoPct(d.smVal)
    ],
    [
      "Costos Operativos (C)",
      `CA=Bs. ${Math.round(d.ca).toLocaleString("es-BO")} | CT=Bs. ${Math.round(d.ct).toLocaleString("es-BO")} (${csPct}%) | D=${d.dVal.toFixed(2)}`,
      "(CT / CA) × D",
      d.cVal.toFixed(4),
      pesoPct(d.cVal)
    ],
    [
      "Vida Útil (VU)",
      `Edad real ER=${d.er} años | Esperanza técnica EV=${d.ev} años`,
      "ER / EV",
      d.vuVal.toFixed(4),
      pesoPct(d.vuVal)
    ],
    [
      "Riesgo Clínico (R)",
      `Factor Fennigkoh FE=${d.feVal.toFixed(4)} | Eventos Adversos EA=${d.eaVal.toFixed(2)}`,
      "EA + FE",
      d.rVal.toFixed(4),
      pesoPct(d.rVal)
    ],
    [
      "TOTAL ÍNDICE REB",
      `Sustitución: ${d.smVal.toFixed(4)} + ${d.cVal.toFixed(4)} + ${d.vuVal.toFixed(4)} + ${d.rVal.toFixed(4)}`,
      "SM + C + VU + R",
      d.rebVal.toFixed(4),
      "100.0%"
    ]
  ];

  doc.autoTable({
    startY: currentY,
    margin: { left: marginX, right: marginX },
    head: [["Componente REB", "Valores Reales Evaluados", "Ecuación", "Subtotal", "% Peso"]],
    body: compData,
    theme: "grid",
    headStyles: { fillColor: [31, 41, 55], textColor: [255, 255, 255], fontStyle: "bold", fontSize: 7.8 },
    styles: { font: "helvetica", fontSize: 7.6, cellPadding: 2, textColor: [30, 30, 30], lineColor: [215, 220, 226], lineWidth: 0.2 },
    columnStyles: {
      0: { fontStyle: "bold", cellWidth: 42 },
      1: { cellWidth: 74 },
      2: { font: "courier", fontSize: 7.2, cellWidth: 29 },
      3: { fontStyle: "bold", halign: "right", cellWidth: 23 },
      4: { halign: "right", cellWidth: 20 }
    },
    didParseCell: (data) => {
      if (data.section === "body" && data.row.index === 4) {
        data.cell.styles.fillColor = [253, 242, 245];
        data.cell.styles.textColor = [125, 6, 43];
        data.cell.styles.fontStyle = "bold";
      }
    }
  });

  currentY = doc.lastAutoTable.finalY + 6;

  // ========================================================================
  // 3. CAUSALES NORMATIVAS Y TRAZABILIDAD DOCUMENTAL (UGEM / NB-SABS)
  // ========================================================================
  if (currentY > 220) {
    doc.addPage();
    currentY = 18;
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(125, 6, 43);
  doc.text("3. CAUSALES NORMATIVAS DETECTADAS Y TRAZABILIDAD DOCUMENTAL", marginX, currentY);
  currentY += 2.5;

  const causales = [];
  const ratioCosto = d.ca > 0 ? (d.ct / d.ca) : 0;
  if (ratioCosto >= 0.5) causales.push(`Causal Económica NB-SABS: El gasto acumulado de mantenimiento equivale al ${(ratioCosto * 100).toFixed(1)}% del valor de compra (>= 50%).`);
  if (d.ndr === 1) causales.push("Obsolescencia de Soporte (NDR = 1): Repuestos descontinuados o sin disponibilidad técnica en plaza.");
  if (d.ev > 0 && d.er >= d.ev) causales.push(`Vida Útil Técnica Superada: Antigüedad real (${d.er} años) iguala o excede la esperanza normativa (${d.ev} años).`);
  if (d.eaVal > 0) causales.push(`Alerta de Tecnovigilancia: Se registran eventos adversos clínicos asociados (EA = ${d.eaVal.toFixed(2)}).`);

  const resumenCausales = causales.length > 0
    ? causales.join("\n")
    : "No se activaron causales críticas automáticas de baja forzada (CT/CA < 50%, repuestos disponibles y sin incidentes críticos).";

  const resumenTrazabilidad = anexosRespaldo.length > 1
    ? `Respaldado por: ${anexosRespaldo.join(" • ")}`
    : "Respaldado por Anexo 3 (Inventario). Evaluación preliminar pendiente de vinculación de anexos históricos complementarios.";

  doc.autoTable({
    startY: currentY,
    margin: { left: marginX, right: marginX },
    body: [
      ["Causales Normativas:", resumenCausales],
      ["Anexos de Respaldo:", resumenTrazabilidad]
    ],
    theme: "grid",
    styles: { font: "helvetica", fontSize: 7.7, cellPadding: 2.2, textColor: [30, 30, 30], lineColor: [215, 220, 226], lineWidth: 0.2 },
    columnStyles: {
      0: { fontStyle: "bold", fillColor: [248, 249, 250], cellWidth: 38 },
      1: { cellWidth: contentW - 38 }
    }
  });

  currentY = doc.lastAutoTable.finalY + 6;

  // ========================================================================
  // 4. CONCLUSIÓN TÉCNICA Y RECOMENDACIÓN DIFERENCIADA POR GRUPO
  // ========================================================================
  let conclTexto = "";
  const costoTxt = costoReposEst > 0 ? ` con una inversión referencial de reposición estimada en Bs. ${costoReposEst.toLocaleString("es-BO")}` : "";

  if (d.grupo === "G1") {
    conclTexto = `El equipo "${eq.nombre || "evaluado"}" obtiene un índice REB = ${d.rebVal.toFixed(4)}, clasificándose en Grupo 1 (Prioridad Urgente). Se recomienda iniciar el trámite formal de baja patrimonial técnica y gestionar su reemplazo inmediato en la gestión vigente${costoTxt}, dado que presenta obsolescencia crítica, alto riesgo operativo o costos antieconómicos de sostenimiento.`;
  } else if (d.grupo === "G2") {
    conclTexto = `El equipo "${eq.nombre || "evaluado"}" obtiene un índice REB = ${d.rebVal.toFixed(4)}, clasificándose en Grupo 2 (Prioridad Alta). Se recomienda mantener vigilancia metrológica estricta e incorporar su reposición en el Programa Operativo Anual (POA) de la próxima gestión${costoTxt}, conforme a la planificación multianual de renovación tecnológica.`;
  } else if (d.grupo === "G3") {
    conclTexto = `El equipo "${eq.nombre || "evaluado"}" obtiene un índice REB = ${d.rebVal.toFixed(4)}, ubicándose en Grupo 3 (Condiciones Aceptables). El dispositivo mantiene estabilidad funcional para continuar en servicio clínico bajo el cronograma de mantenimiento preventivo programado (Anexo 10), recomendándose una nueva evaluación cuantitativa REB en un plazo de 2 años.`;
  } else {
    conclTexto = `El equipo "${eq.nombre || "evaluado"}" obtiene un índice REB = ${d.rebVal.toFixed(4)}, ubicándose en Grupo 4 (Buenas Condiciones Operativas). No requiere reemplazo ni baja patrimonial; se recomienda conservar las rutinas de cuidado diario (Anexo 11) y mantenimiento preventivo periódico, con próxima reevaluación programada en 4 años.`;
  }

  if (d.esModificado) {
    conclTexto += ` Nota de auditoría: los parámetros fueron calibrados manualmente por el evaluador${d.justificacionManual ? ` (${d.justificacionManual})` : ""}.`;
  }

  const splitConcl = doc.splitTextToSize(conclTexto, contentW - 6);
  const conclBoxH = splitConcl.length * 4.1 + 7;

  if (currentY + conclBoxH + 34 > pageH - 16) {
    doc.addPage();
    currentY = 18;
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(125, 6, 43);
  doc.text("4. CONCLUSIÓN TÉCNICA Y RECOMENDACIÓN OFICIAL", marginX, currentY);
  currentY += 2.8;

  doc.setFillColor(248, 249, 250);
  doc.setDrawColor(215, 220, 226);
  doc.setLineWidth(0.25);
  doc.rect(marginX, currentY, contentW, conclBoxH, "FD");
  doc.setFillColor(125, 6, 43);
  doc.rect(marginX, currentY, 2, conclBoxH, "F");

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.2);
  doc.setTextColor(30, 30, 30);
  doc.text(splitConcl, marginX + 5, currentY + 5);

  currentY += conclBoxH + 8;

  // ========================================================================
  // 5. FIRMAS Y APROBACIONES OFICIALES (ANTI-CORTE DE PÁGINA)
  // ========================================================================
  if (currentY > pageH - 38) {
    doc.addPage();
    currentY = 24;
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(125, 6, 43);
  doc.text("5. FIRMAS Y APROBACIONES OFICIALES", marginX, currentY);

  const signLineY = currentY + 17;
  const colW = 56;
  const xs = [marginX, marginX + 66, marginX + 132];
  doc.setDrawColor(100, 100, 100);
  doc.setLineWidth(0.35);
  xs.forEach(x => doc.line(x, signLineY, x + colW, signLineY));

  const firmaEvaluador = evaluador || "Ing. Biomédico Evaluador";
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.8);
  doc.setTextColor(17, 24, 39);
  doc.text(firmaEvaluador.slice(0, 34), xs[0] + colW / 2, signLineY + 4, { align: "center" });
  doc.text("Jefe de Servicio Clínico", xs[1] + colW / 2, signLineY + 4, { align: "center" });
  doc.text("Director Administrativo", xs[2] + colW / 2, signLineY + 4, { align: "center" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.2);
  doc.setTextColor(107, 114, 128);
  doc.text("Unidad de Gestión UGEM", xs[0] + colW / 2, signLineY + 7.8, { align: "center" });
  doc.text("Área Usuaria Solicitante", xs[1] + colW / 2, signLineY + 7.8, { align: "center" });
  doc.text("Comité de Bajas y Reemplazo", xs[2] + colW / 2, signLineY + 7.8, { align: "center" });

  // Pie de página oficial con numeración en todas las páginas
  const totalPages = doc.internal.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(220, 224, 230);
    doc.setLineWidth(0.25);
    doc.line(marginX, pageH - 12, pageW - marginX, pageH - 12);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(107, 114, 128);
    doc.text("BIOMED-REB — Hospital del Niño (R.M. N° 0129/2026 / UGEM)", marginX, pageH - 8);
    doc.text(numInforme, pageW / 2, pageH - 8, { align: "center" });
    doc.text(`Página ${p} de ${totalPages}`, pageW - marginX, pageH - 8, { align: "right" });
  }

  const fileName = `Informe_REB_${codLimpio}_${ahora.toISOString().slice(0, 10)}.pdf`;
  doc.save(fileName);
  return { fileName, numInforme, rebVal: d.rebVal, grupo: d.grupo };
}

export const LOGO_HOSPITAL_NINO_BASE64 = "data:image/jpeg;base64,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";

/**
 * Renderiza un talonario (medio pliego) de la Orden de Trabajo técnica oficial
 * exactamente conforme a la plantilla del Hospital del Niño "Dr. Ovidio Aliaga Uría"
 */
export function renderTalonarioOrdenTrabajo(doc, offsetX, data) {
  // Transforma coordenadas del PDF original (0,0 en esquina inferior izquierda) a jsPDF (0,0 en esquina superior izquierda)
  const toY = (y_raw) => 612 - y_raw;
  const toX = (x_raw) => x_raw + offsetX;

  // 1. Logo oficial del Hospital del Niño "Dr. Ovidio Aliaga Uría"
  const logoW = 49.5;
  const logoH = 76.59;
  const logoX = toX(24.75);
  const logoY = toY(512.13 + 76.59);
  try {
    doc.addImage(LOGO_HOSPITAL_NINO_BASE64, "JPEG", logoX, logoY, logoW, logoH);
  } catch (_) {}

  // 2. Encabezado institucional
  doc.setFont("times", "bold");
  doc.setFontSize(14.5);
  doc.setTextColor(0, 0, 0);
  doc.text("HOSPITAL DEL NIÑO", toX(90), toY(566.94));

  doc.setFont("times", "bold");
  doc.setFontSize(11.5);
  doc.text('"Dr. OVIDIO ALIAGA URÍA"', toX(86.5), toY(551.93));

  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text("ORDEN DE TRABAJO", toX(89.25), toY(527.15));

  // 3. Recuadro de Fecha (esquina superior derecha del encabezado)
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.9);
  const fechaBoxX = toX(241.12);
  const fechaBoxY = toY(524.52);
  const fechaBoxW = 373.88 - 241.12;
  const fechaBoxH = 524.52 - 506.5;
  doc.rect(fechaBoxX, fechaBoxY, fechaBoxW, fechaBoxH);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.8);
  doc.setTextColor(0, 0, 0);
  doc.text("FECHA:", toX(246), toY(512.13));

  // Valor de Fecha en Azul Marino (#0f2d8c)
  doc.setFont("courier", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(15, 45, 140);
  doc.text(String(data.fecha || "").trim(), toX(274.5), toY(512.6));

  // 4. Contorno principal de la tabla
  const mainX = toX(23.62);
  const mainW = 373.5 - 23.62;
  const mainTopY = toY(501.99);
  const mainBotY = toY(107.76);
  const mainH = mainBotY - mainTopY;
  doc.rect(mainX, mainTopY, mainW, mainH);

  // Líneas divisorias horizontales
  const hLines = [464.44, 450.18, 353.31, 339.79, 287.23, 273.71, 170.08, 155.82];
  hLines.forEach(y_raw => {
    doc.line(mainX, toY(y_raw), mainX + mainW, toY(y_raw));
  });

  // Líneas divisorias verticales
  doc.line(toX(275.25), toY(464.44), toX(275.25), toY(353.31)); // divide Datos del Equipo y Servicio
  doc.line(toX(198.38), toY(353.31), toX(198.38), toY(287.23)); // divide Unidad Solicitante y Administración

  // 5. Títulos de secciones en la tabla principal
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.35);
  doc.setTextColor(0, 0, 0);
  doc.text("DATOS DEL EQUIPO", toX(99.75), toY(455.06));
  doc.text("SERVICIO", toX(304.5), toY(455.06));
  doc.text("UNIDAD SOLICITANTE", toX(63), toY(343.17));
  doc.text("ADMINISTRACIÓN", toX(245.25), toY(343.17));
  doc.text("REPORTE", toX(180.75), toY(277.09));
  doc.text("OBSERVACIÓN", toX(166.5), toY(159.95));

  // Helper para líneas punteadas grises
  const drawDottedLine = (x1_raw, x2_raw, y_raw) => {
    const y = toY(y_raw);
    const x1 = toX(x1_raw);
    const x2 = toX(x2_raw);
    doc.saveGraphicsState();
    doc.setDrawColor(90, 90, 90);
    doc.setLineWidth(0.6);
    doc.setLineDashPattern([0.75, 1.5], 0);
    doc.line(x1, y, x2, y);
    doc.restoreGraphicsState();
  };

  // Sección 1: Unidad Solicitante & Requerimiento
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.9);
  doc.setTextColor(0, 0, 0);
  doc.text("UNIDAD SOLICITANTE:", toX(30), toY(487.35));
  doc.text("REQUERIMIENTO:", toX(30), toY(473.08));

  drawDottedLine(110.62, 364.88, 486.97);
  drawDottedLine(106.12, 364.88, 472.7);

  // Valores en Azul Marino
  doc.setFont("courier", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(15, 45, 140);
  doc.text(String(data.unidad_solicitante || "NEONATOLOGIA").toUpperCase(), toX(112), toY(488.5));
  doc.text(String(data.requerimiento || "REVISION").toUpperCase(), toX(108), toY(474.2));

  // Sección 2: Datos del Equipo
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.9);
  doc.setTextColor(0, 0, 0);
  doc.text("DESCRIPCIÓN:", toX(30), toY(434.03));
  doc.text("MARCA:", toX(30), toY(420.52));
  doc.text("MODELO:", toX(30), toY(406.25));
  doc.text("N° DE SERIE:", toX(30), toY(392.73));
  doc.text("N° DE INVENTARIO:", toX(30), toY(378.46));
  doc.text("UBICACIÓN:", toX(30), toY(364.2));

  drawDottedLine(81.38, 269.62, 433.66);
  drawDottedLine(76.12, 269.62, 419.39);
  drawDottedLine(76.12, 269.62, 405.5);
  drawDottedLine(76.88, 269.62, 391.6);
  drawDottedLine(99.38, 269.62, 377.34);
  drawDottedLine(75.38, 269.62, 363.45);

  // Valores del equipo biomédico
  doc.setFont("courier", "bold");
  doc.setTextColor(15, 45, 140);

  // Descripción / Nombre del equipo (ajuste automático de escala)
  const nomStr = String(data.nombre || "EQUIPO BIOMÉDICO").toUpperCase();
  const nomSize = nomStr.length > 32 ? 7.2 : (nomStr.length > 24 ? 8.2 : 9.5);
  doc.setFontSize(nomSize);
  doc.text(nomStr, toX(83), toY(434.8));

  doc.setFontSize(10.5);
  doc.text(String(data.marca || "N/D").toUpperCase(), toX(78), toY(419.8));
  doc.text(String(data.modelo || "S/M").toUpperCase(), toX(78), toY(406.2));
  doc.text(String(data.serie || "S/S").toUpperCase(), toX(78), toY(392));
  doc.text(String(data.codigo_inventario || "S/C").toUpperCase(), toX(101), toY(377.7));

  const ubiStr = String(data.ubicacion || "HOSPITAL").toUpperCase();
  const ubiSize = ubiStr.length > 28 ? 8.0 : 10;
  doc.setFontSize(ubiSize);
  doc.text(ubiStr, toX(76), toY(364.2));

  // Sección 2.b: Columna SERVICIO (checkboxes circulares con marcado concéntrico)
  const serviciosDef = [
    { key: "preventivo", label: "PREVENTIVO", y_text: 434.78, y_circle: 437.41 },
    { key: "correctivo", label: "CORRECTIVO", y_text: 420.52, y_circle: 423.52 },
    { key: "instalacion", label: "INSTALACIÓN", y_text: 407.0, y_circle: 409.63 },
    { key: "pruebas", label: "PRUEBAS", y_text: 392.73, y_circle: 395.36 },
    { key: "revision", label: "REVISIÓN", y_text: 379.21, y_circle: 381.09 },
    { key: "otro", label: "OTRO", y_text: 364.95, y_circle: 366.82 }
  ];

  const serviciosActivos = new Set(
    (data.servicios || ["pruebas", "revision"]).map(s => String(s).toLowerCase().trim())
  );

  serviciosDef.forEach(s => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.9);
    doc.setTextColor(0, 0, 0);
    doc.text(s.label, toX(283.5), toY(s.y_text));

    const cx = toX(350.62);
    const cy = toY(s.y_circle);
    const r = 5.25;

    // Círculo exterior
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.9);
    doc.circle(cx, cy, r, "S");

    // Relleno interior si está marcado
    if (serviciosActivos.has(s.key)) {
      doc.setFillColor(15, 45, 140);
      doc.circle(cx, cy, 3.35, "F");
    }
  });

  // Sección 3: Unidad Solicitante / Administración
  doc.setFont("courier", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(15, 45, 140);
  doc.text(String(data.unidad_solicitante || "NEONATOLOGIA").toUpperCase(), toX(26.25), toY(327.4));

  // Sección 4: REPORTE TÉCNICO
  const reporteLineas = [
    { prefix: "Descripción del problema: ", val: data.reporte_problema || "" },
    { prefix: "Diagnóstico: ", val: data.reporte_diagnostico || "" },
    { prefix: "Trabajo realizado: ", val: data.reporte_trabajo || "" },
    { prefix: "Repuestos utilizados: ", val: data.reporte_repuestos || "" },
    { prefix: "Pruebas y resultado: ", val: data.reporte_pruebas || "" }
  ];

  doc.setFont("courier", "bold");
  doc.setFontSize(8.3);
  doc.setTextColor(15, 45, 140);

  let currentRepY = toY(262.1);
  const repLineStep = 9.7;
  const maxRepW = 340;

  reporteLineas.forEach(item => {
    if (!item.val) return;
    const fullText = item.prefix + item.val;
    const splitLines = doc.splitTextToSize(fullText, maxRepW);
    splitLines.forEach(lineText => {
      if (currentRepY <= toY(172)) {
        doc.text(lineText, toX(26.25), currentRepY);
        currentRepY += repLineStep;
      }
    });
  });

  // Sección 5: OBSERVACIÓN
  if (data.observaciones) {
    doc.setFont("courier", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(15, 45, 140);
    const splitObs = doc.splitTextToSize(String(data.observaciones).toUpperCase(), 340);
    let obsY = toY(144.2);
    splitObs.forEach(oLine => {
      if (obsY <= toY(112)) {
        doc.text(oLine, toX(26.25), obsY);
        obsY += 12;
      }
    });
  }

  // Sección 6: Cuadro inferior de firmas oficiales
  const sigX = toX(23.62);
  const sigW = 373.5 - 23.62;
  const sigTopY = toY(104);
  const sigBotY = toY(21.4);
  const sigH = sigBotY - sigTopY;
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.9);
  doc.rect(sigX, sigTopY, sigW, sigH);

  doc.line(sigX, toY(90.49), sigX + sigW, toY(90.49));
  doc.line(toX(198.38), toY(104), toX(198.38), toY(21.4));

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.35);
  doc.setTextColor(0, 0, 0);
  doc.text("RESPONSABLE DE SERVICIO", toX(56.25), toY(93.87));
  doc.text("NOMBRE Y FIRMA DE LA UNIDAD", toX(207.75), toY(93.87));

  doc.setFont("courier", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(15, 45, 140);
  doc.text(String(data.unidad_solicitante || "NEONATOLOGIA").toUpperCase(), toX(201), toY(78.06));

  // Pie de página institucional
  doc.setFont("helvetica", "normal");
  doc.setFontSize(5.5);
  doc.setTextColor(115, 115, 115);
  const nowStr = data.fecha_generacion || new Date().toLocaleString("es-BO");
  const footerText = `Generado el ${nowStr} por ${data.generador || "ELECTROMEDICINA"}`;
  doc.text(footerText, toX(23.62), toY(9));
}

/**
 * Genera el documento PDF oficial de Orden de Trabajo (formato horizontal de dos talonarios)
 * para un equipo biomédico, utilizando datos existentes o parámetros personalizados.
 */
export function generarOrdenDeTrabajoPDF(equipoId, opcionesCustom = {}) {
  const eq = typeof equipoId === "object" && equipoId !== null ? equipoId : getEquipoById(equipoId);
  if (!eq) throw new Error(`Equipo con ID ${equipoId} no encontrado.`);

  // 1. Identificar si tiene Órdenes de Servicio vinculadas (Anexo 6)
  const ordenes = Array.isArray(eq.documentos_vinculados?.ordenes_servicio) ? eq.documentos_vinculados.ordenes_servicio : [];
  let ordenRef = null;
  if (opcionesCustom.ordenId) {
    ordenRef = ordenes.find(o => String(o.id || o.numero_orden) === String(opcionesCustom.ordenId));
  }
  if (!ordenRef && ordenes.length > 0) {
    ordenRef = ordenes[ordenes.length - 1]; // tomar la orden más reciente por defecto
  }

  // 2. Extraer o componer fecha oficial (DD/MM/AAAA)
  const fechaHoy = new Date();
  const dStr = String(fechaHoy.getDate()).padStart(2, "0");
  const mStr = String(fechaHoy.getMonth() + 1).padStart(2, "0");
  const aStr = String(fechaHoy.getFullYear());
  const hStr = String(fechaHoy.getHours()).padStart(2, "0");
  const minStr = String(fechaHoy.getMinutes()).padStart(2, "0");
  const fechaDefecto = `${dStr}/${mStr}/${aStr}`;
  const horaDefecto = `${hStr}:${minStr}`;

  let fechaVal = opcionesCustom.fecha || "";
  if (!fechaVal && ordenRef?.fecha) {
    const rawF = String(ordenRef.fecha).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(rawF)) {
      const parts = rawF.split("-");
      fechaVal = `${parts[2]}/${parts[1]}/${parts[0]}`;
    } else {
      fechaVal = rawF;
    }
  }
  if (!fechaVal) fechaVal = fechaDefecto;

  // 3. Unidad solicitante
  let unidadSol = opcionesCustom.unidad_solicitante ||
    (ordenRef?.solicitante || ordenRef?.servicio_solicitante || "") ||
    eq.servicio_clinico ||
    "";
  if (!unidadSol || unidadSol === "General" || unidadSol === "Hospital Central") {
    if (eq.ubicacion && eq.ubicacion !== "Hospital Central") {
      unidadSol = eq.ubicacion.replace(/^P(?:\d+|B)\s*-\s*/i, "").trim();
    }
  }
  if (!unidadSol) unidadSol = "NEONATOLOGIA";

  // 4. Requerimiento
  const reqVal = opcionesCustom.requerimiento ||
    (ordenRef?.tipo_mantenimiento ? String(ordenRef.tipo_mantenimiento).toUpperCase() : "REVISION");

  // 5. Ubicación
  let ubiVal = opcionesCustom.ubicacion || eq.ubicacion || "";
  if (!ubiVal || ubiVal === "Hospital Central") {
    ubiVal = `${unidadSol}, PISO 1`;
  }

  // 6. Tipos de servicio seleccionados
  let serviciosVal = opcionesCustom.servicios;
  if (!serviciosVal || !Array.isArray(serviciosVal) || serviciosVal.length === 0) {
    const tLower = (reqVal || "").toLowerCase();
    if (tLower.includes("prev")) serviciosVal = ["preventivo", "pruebas"];
    else if (tLower.includes("corr")) serviciosVal = ["correctivo", "pruebas"];
    else if (tLower.includes("inst")) serviciosVal = ["instalacion", "pruebas"];
    else serviciosVal = ["pruebas", "revision"];
  }

  // 7. Textos técnicos del reporte
  const codInv = eq.codigo_institucional || eq.codigo_patrimonial || "HN-1489";
  const nomEq = (eq.nombre || "EQUIPO BIOMÉDICO").toUpperCase();

  const reporteProblema = opcionesCustom.reporte_problema ||
    ordenRef?.descripcion_problema ||
    ordenRef?.problema ||
    `LA ${nomEq} REQUERÍA UNA REVISIÓN TÉCNICA PARA SU USO EN EL ÁREA DE ${unidadSol.toUpperCase()} TRAS UN TIEMPO DE ESTAR EN DESUSO`;

  const reporteDiag = opcionesCustom.reporte_diagnostico ||
    ordenRef?.diagnostico ||
    `CON LA INSPECCIÓN VISUAL SE IDENTIFICÓ ESTADO GENERAL DEL EQUIPO Y ACCESORIOS REQUIRIENDO MANTENIMIENTO PREVENTIVO Y VERIFICACIÓN METROLÓGICA`;

  const reporteTrabajo = opcionesCustom.reporte_trabajo ||
    ordenRef?.trabajo_realizado ||
    `LIMPIEZA GENERAL, MANTENIMIENTO PREVENTIVO, AJUSTE DE CONEXIONES Y VERIFICACIÓN DE PARÁMETROS OPERATIVOS`;

  const reporteRepuestos = opcionesCustom.reporte_repuestos ||
    ordenRef?.repuestos ||
    ordenRef?.repuestos_utilizados ||
    `NINGUNO`;

  const reportePruebas = opcionesCustom.reporte_pruebas ||
    ordenRef?.pruebas ||
    ordenRef?.resultado ||
    `PRUEBA DE OPERATIVIDAD Y SEGURIDAD EXITOSA`;

  const obsVal = opcionesCustom.observaciones !== undefined ? opcionesCustom.observaciones :
    (ordenRef?.observaciones || `EQUIPO EN CONDICIONES OPERATIVAS PARA SU USO EN ${unidadSol.toUpperCase()}`);

  const fechaGen = opcionesCustom.fecha_generacion || `${fechaDefecto} ${horaDefecto}`;
  const generador = opcionesCustom.generador || "ELECTROMEDICINA";

  const dataVoucher = {
    fecha: fechaVal,
    unidad_solicitante: unidadSol,
    requerimiento: reqVal,
    nombre: eq.nombre || "EQUIPO BIOMÉDICO",
    marca: (eq.fabricante && eq.fabricante !== "N/D") ? eq.fabricante : (ordenRef?.marca || "N/D"),
    modelo: (eq.modelo && eq.modelo !== "S/M") ? eq.modelo : (ordenRef?.modelo || "S/M"),
    serie: (eq.serie && eq.serie !== "S/S") ? eq.serie : (ordenRef?.serie || "S/S"),
    codigo_inventario: codInv,
    ubicacion: ubiVal,
    servicios: serviciosVal,
    reporte_problema: reporteProblema,
    reporte_diagnostico: reporteDiag,
    reporte_trabajo: reporteTrabajo,
    reporte_repuestos: reporteRepuestos,
    reporte_pruebas: reportePruebas,
    observaciones: obsVal,
    fecha_generacion: fechaGen,
    generador: generador
  };

  // Crear documento horizontal (Letter landscape en pt: 792 x 612)
  const doc = new jsPDFClass({
    orientation: "landscape",
    unit: "pt",
    format: [792, 612]
  });

  // Talonario Izquierdo (Original)
  renderTalonarioOrdenTrabajo(doc, 0, dataVoucher);

  // Talonario Derecho (Duplicado exacto, desplazado 396 pt = ancho mitad de página)
  renderTalonarioOrdenTrabajo(doc, 396, dataVoucher);

  const cleanCod = String(codInv).replace(/[^a-zA-Z0-9_\-]/g, "_");
  const fileName = `Orden_Trabajo_${cleanCod}_${fechaHoy.toISOString().slice(0, 10)}.pdf`;

  if (opcionesCustom.guardar !== false) {
    doc.save(fileName);
  }

  return { doc, fileName, data: dataVoucher };
}

/**
 * Dictamen PDF de un escenario del PAGEM. Usa el mismo motor que la pantalla;
 * si recibe un escenario congelado, reproduce la evidencia de ese registro.
 */
export function generarInformeEjecutivoPresupuestoPDF(opciones = {}) {
  const cfg = opciones || {};
  const registro = cfg.escenarioCongelado || null;
  const escenario = registro?.escenario || calcularEscenarioPagem({
    equipos: getEquipos(),
    evaluaciones: getEvaluaciones(),
    parametros: cfg.parametros || {},
    area: cfg.area || ""
  });

  const t = escenario.totales;
  const p = escenario.parametros;
  const evaluador = cfg.evaluador || p.responsableParametros || "Unidad de Ingeniería Biomédica";
  const usdActivo = p.tipoCambioUsd > 0;
  const fmtBs = (v) => `Bs. ${Math.round(v).toLocaleString("es-BO")}`;
  const fmtUsd = (v) => usdActivo ? `$us ${Math.round(v / p.tipoCambioUsd).toLocaleString("en-US")}` : "—";
  const fechaStr = new Date().toLocaleDateString("es-BO", { day: "2-digit", month: "2-digit", year: "numeric" });
  const idEscenario = registro?.id || "BORRADOR-SIN-CONGELAR";
  const estadoEscenario = registro ? "REGISTRO CONGELADO — SIN APROBACIÓN AUTOMÁTICA" : "BORRADOR NO OFICIAL";

  const doc = new jsPDFClass({ orientation: "portrait", unit: "mm", format: "letter" });

  try {
    doc.addImage(LOGO_HOSPITAL_NINO_BASE64, "JPEG", 14, 8, 12, 18.5);
  } catch (_) {}

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.text("HOSPITAL DEL NIÑO \"DR. OVIDIO ALIAGA URÍA\"", 114, 12.5, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.text("UNIDAD DE GESTIÓN DE EQUIPAMIENTO MÉDICO (UGEM) — INGENIERÍA BIOMÉDICA", 114, 17, { align: "center" });

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(125, 6, 43);
  doc.text("DICTAMEN DE CONSISTENCIA DEL ESCENARIO DEL PAGEM (R.M. N° 0129/2026)", 114, 23, { align: "center" });
  doc.setTextColor(20, 20, 20);

  doc.setLineWidth(0.5);
  doc.setDrawColor(125, 6, 43);
  doc.line(14, 27.5, 202, 27.5);
  doc.setDrawColor(180, 180, 180);

  doc.autoTable({
    startY: 31,
    body: [
      ["ID del escenario:", idEscenario, "Estado:", estadoEscenario],
      ["Alcance:", escenario.area ? `Área: ${escenario.area}` : "Hospital completo", "Fecha de emisión:", fechaStr],
      ["Equipos del alcance:", String(t.equipos), "Responsable:", evaluador],
      ["Base de clasificación:", `${t.oficiales} oficiales / ${t.estimados} estimados`, "Huella de datos:", registro?.hashDatos || "Escenario no congelado"],
      ["Factor reemplazo:", `${p.factorReemplazo.toFixed(2)}x`, "Inflación anual:", `${p.factorInflacion.toFixed(2)}x`],
      ["Origen de factores:", p.fuenteFactorReemplazo || "NO DOCUMENTADO", "Tipo de cambio:", usdActivo ? `${p.tipoCambioUsd.toFixed(2)} Bs/$us (${p.fechaTipoCambio || "sin fecha"})` : "No aplica"],
      ["Fuente financiamiento:", p.fuenteFinanciamiento, "Partida POA/PAC:", p.partidaPresupuestaria || "NO DEFINIDA"],
      ["Justificación / riesgo:", p.justificacionRiesgo || "NO DOCUMENTADA", "Carga asistencial:", p.justificacionRiesgo ? "Declarada en el escenario" : "NO DOCUMENTADA"],
      ["Alternativa analizada:", p.alternativaSeleccionada, "Baja Tabla 13:", `${p.criterioBajaTabla13}${p.informeTecnicoBaja ? " / informe sí" : " / sin informe"}`]
    ],
    theme: "grid",
    styles: { font: "helvetica", fontSize: 7.5, cellPadding: 1.8, textColor: [30, 30, 30] },
    columnStyles: {
      0: { fontStyle: "bold", fillColor: [248, 249, 250], cellWidth: 34 },
      1: { cellWidth: 58 },
      2: { fontStyle: "bold", fillColor: [248, 249, 250], cellWidth: 32 },
      3: { cellWidth: 64 }
    }
  });

  const pctRep = (v) => t.totalReposicion > 0 ? `${((v / t.totalReposicion) * 100).toFixed(1)}%` : "0.0%";
  let curY = doc.lastAutoTable.finalY + 6;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(125, 6, 43);
  doc.text("1. PROGRAMACIÓN FINANCIERA POR COMPONENTE Y PLAZO REB", 14, curY);
  doc.setTextColor(20, 20, 20);

  doc.autoTable({
    startY: curY + 3,
    head: [["Componente / plazo", "Criterio", "Eq.", "Monto Bs.", usdActivo ? "Eq. USD" : "Ref.", "% reposición", "Monto apto Bs."]],
    body: [
      ["G1 — Reemplazo inmediato", "REB > 1.0", String(t.G1.cantidad), fmtBs(t.G1.monto), fmtUsd(t.G1.monto), pctRep(t.G1.monto), fmtBs(t.G1.montoApto)],
      ["G2 — Reemplazo año 1", "0.75 ≤ REB ≤ 1.0", String(t.G2.cantidad), fmtBs(t.G2.monto), fmtUsd(t.G2.monto), pctRep(t.G2.monto), fmtBs(t.G2.montoApto)],
      ["G3 — Reevaluación año 2", "0.50 ≤ REB < 0.75", String(t.G3.cantidad), fmtBs(t.G3.monto), fmtUsd(t.G3.monto), pctRep(t.G3.monto), fmtBs(t.G3.montoApto)],
      ["G4 — Seguimiento", "REB < 0.50", String(t.G4.cantidad), "—", "—", "—", "—"],
      ["Mantenimiento anual PAGEM", "5% valor de compra", String(t.equipos), fmtBs(t.mantenimiento), fmtUsd(t.mantenimiento), "—", "Componente separado"],
      ["TOTAL REPOSICIÓN G1–G3", "Plan multianual", String(t.G1.cantidad + t.G2.cantidad + t.G3.cantidad), fmtBs(t.totalReposicion), fmtUsd(t.totalReposicion), "100.0%", fmtBs(t.aptos.monto)],
      ["TOTAL PROGRAMACIÓN PAGEM", "Reposición + mantenimiento", String(t.equipos), fmtBs(t.totalPagem), fmtUsd(t.totalPagem), "—", fmtBs(t.aptos.monto + t.mantenimiento)]
    ],
    theme: "grid",
    headStyles: { fillColor: [125, 6, 43], textColor: [255, 255, 255], fontStyle: "bold", fontSize: 7 },
    styles: { font: "helvetica", fontSize: 7, cellPadding: 1.8 },
    columnStyles: {
      2: { halign: "right", cellWidth: 11 },
      3: { halign: "right" },
      4: { halign: "right" },
      5: { halign: "right" },
      6: { halign: "right" }
    },
    didParseCell: (data) => {
      if (data.section === "body" && data.row.index >= 5) {
        data.cell.styles.fillColor = [248, 249, 250];
        data.cell.styles.fontStyle = "bold";
      }
    }
  });

  curY = doc.lastAutoTable.finalY + 7;
  if (curY > 225) { doc.addPage(); curY = 18; }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(125, 6, 43);
  doc.text("2. DICTAMEN DE EVIDENCIA NORMATIVA", 14, curY);
  doc.setTextColor(20, 20, 20);

  doc.autoTable({
    startY: curY + 3,
    head: [["Verificación", "Resultado", "Interpretación"]],
    body: [
      ["Evaluaciones técnicas guardadas", String(t.oficiales), "Base oficial documentada"],
      ["Clasificaciones estimadas", String(t.estimados), "No sustituyen evaluación técnica"],
      ["Equipos sin costo documentado", String(t.sinCosto), "Requieren cotización; no se inventó Bs. 10.000"],
      ["Almacén / activos fijos", String(t.areasNoClinicas), "Requieren confirmar uso clínico"],
      ["Aptos para dictamen de reposición", `${t.aptos.cantidad} — ${fmtBs(t.aptos.monto)}`, "Solo estos pueden proponerse para aprobación"],
      ["Requieren evidencia antes de comprar", `${t.noAptos.cantidad} — ${fmtBs(t.noAptos.monto)}`, "No incluidos en el monto apto"]
    ],
    theme: "grid",
    headStyles: { fillColor: [31, 41, 55], textColor: [255, 255, 255], fontStyle: "bold", fontSize: 7.5 },
    styles: { font: "helvetica", fontSize: 7.5, cellPadding: 2 }
  });

  if (escenario.advertencias.length) {
    doc.autoTable({
      startY: doc.lastAutoTable.finalY + 3,
      head: [["Advertencia", "Equipos", "Monto involucrado"]],
      body: escenario.advertencias.map(av => [
        ETIQUETAS_ADVERTENCIA[av.codigo] || av.etiqueta || av.codigo,
        String(av.equipos),
        fmtBs(av.monto)
      ]),
      theme: "grid",
      headStyles: { fillColor: [194, 65, 12], textColor: [255, 255, 255], fontStyle: "bold", fontSize: 7 },
      styles: { font: "helvetica", fontSize: 7, cellPadding: 1.8 }
    });
  }

  curY = doc.lastAutoTable.finalY + 7;
  if (curY > 225) { doc.addPage(); curY = 18; }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(125, 6, 43);
  doc.text("3. DESGLOSE DEL PAGEM POR ÁREA HOSPITALARIA (TODAS LAS ÁREAS)", 14, curY);
  doc.setTextColor(20, 20, 20);

  const areas = escenario.areasHospital;
  const totalHospital = areas.reduce((acc, a) => acc + a.totalPagem, 0) || 1;
  doc.autoTable({
    startY: curY + 3,
    head: [["Área / servicio", "Eq.", "G1", "G2", "G3", "Mantenimiento", "Total PAGEM", "% hospital"]],
    body: areas.length ? areas.map(a => [
      a.area.slice(0, 44),
      String(a.equipos),
      fmtBs(a.G1.monto),
      fmtBs(a.G2.monto),
      fmtBs(a.G3.monto),
      fmtBs(a.mantenimiento),
      fmtBs(a.totalPagem),
      `${((a.totalPagem / totalHospital) * 100).toFixed(1)}%`
    ]) : [["Sin equipos", "0", "Bs. 0", "Bs. 0", "Bs. 0", "Bs. 0", "Bs. 0", "0.0%"]],
    theme: "grid",
    headStyles: { fillColor: [31, 41, 55], textColor: [255, 255, 255], fontStyle: "bold", fontSize: 6.8 },
    styles: { font: "helvetica", fontSize: 6.8, cellPadding: 1.5 },
    columnStyles: {
      1: { halign: "right", cellWidth: 10 },
      7: { halign: "right", cellWidth: 15 }
    }
  });

  const criticos = escenario.detalle
    .filter(f => f.grupo === "G1")
    .sort((a, b) => (b.reb * 100000 + b.montoReposicion / 1000) - (a.reb * 100000 + a.montoReposicion / 1000))
    .slice(0, 25);

  if (criticos.length) {
    curY = doc.lastAutoTable.finalY + 7;
    if (curY > 225) { doc.addPage(); curY = 18; }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(125, 6, 43);
    doc.text(`4. EQUIPOS G1 PRIORITARIOS (Top ${criticos.length} de ${t.G1.cantidad}; REB y costo)`, 14, curY);
    doc.setTextColor(20, 20, 20);

    doc.autoTable({
      startY: curY + 3,
      head: [["Cód.", "Equipo", "Área", "Base", "REB", "Estado", "Reposición"]],
      body: criticos.map(f => [
        f.codigo || "S/C",
        `${f.nombre}${f.fabricante ? ` (${f.fabricante})` : ""}`.slice(0, 38),
        f.area.slice(0, 22),
        f.base === "Oficial guardada" ? "Oficial" : "Estimada",
        Number(f.reb || 0).toFixed(3),
        f.estado === "Apto para dictamen" ? "Apto" : "Requiere evidencia",
        fmtBs(f.montoReposicion)
      ]),
      theme: "grid",
      headStyles: { fillColor: [185, 28, 28], textColor: [255, 255, 255], fontStyle: "bold", fontSize: 7 },
      styles: { font: "helvetica", fontSize: 7, cellPadding: 1.6 },
      columnStyles: {
        0: { cellWidth: 23 },
        4: { halign: "right", cellWidth: 13 },
        6: { halign: "right", cellWidth: 24 }
      }
    });
  }

  let signY = doc.lastAutoTable.finalY + 20;
  if (signY > 248) { doc.addPage(); signY = 34; }
  doc.setDrawColor(90, 90, 90);
  doc.setLineWidth(0.35);
  const firmas = [
    { x1: 20, x2: 96, cx: 58, titulo: "UGEM / INGENIERÍA BIOMÉDICA", texto: evaluador },
    { x1: 114, x2: 190, cx: 152, titulo: "SERVICIO CLÍNICO SOLICITANTE", texto: "Conformidad con la necesidad asistencial" },
    { x1: 20, x2: 96, cx: 58, titulo: "ADMINISTRACIÓN / FINANZAS", texto: "Partida, fuente y disponibilidad presupuestaria" },
    { x1: 114, x2: 190, cx: 152, titulo: "DIRECCIÓN DEL ESTABLECIMIENTO", texto: "Aprobación institucional del PAGEM" }
  ];
  firmas.forEach((f, i) => {
    const y = signY + Math.floor(i / 2) * 28;
    doc.line(f.x1, y, f.x2, y);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.text(f.titulo, f.cx, y + 4, { align: "center" });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.text(f.texto.slice(0, 48), f.cx, y + 8, { align: "center" });
  });

  doc.setFont("helvetica", "italic");
  doc.setFontSize(7);
  doc.setTextColor(110, 110, 110);
  doc.text(`Escenario ${idEscenario}. Este documento registra consistencia de planificación; no autoriza compras por sí solo.`, 14, 281);

  const areaSlug = escenario.area ? `_${escenario.area.replace(/[^a-zA-Z0-9]+/g, "_").slice(0, 22)}` : "_Hospital";
  const sufijoId = registro ? `_${idEscenario}` : "";
  const fileName = `Dictamen_PAGEM${areaSlug}${sufijoId}_${new Date().toISOString().slice(0, 10)}.pdf`;
  doc.save(fileName);
  return {
    fileName,
    totalEquipos: t.equipos,
    totalBs: t.totalPagem,
    escenarioId: idEscenario,
    hashDatos: registro?.hashDatos || null
  };
}
