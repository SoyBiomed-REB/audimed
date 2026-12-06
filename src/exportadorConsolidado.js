/**
 * Exportador de la MATRIZ CONSOLIDADA del inventario con formato normativo.
 *
 * SheetJS (edición community) no escribe estilos al generar XLSX, por lo que
 * este módulo construye el paquete OpenXML directamente con fflate. Así se
 * conservan: fuentes, colores institucionales, bordes, anchos de columna,
 * congelación de cabeceras, autofiltro, formatos numéricos y configuración
 * de impresión (A4 apaisado, ajustar a una página de ancho, pie con páginas).
 *
 * Contenido normativo según R.M. N° 0129/2026 / NORMA_GESTION_EQUIPOS_MEDICOS_586.pdf:
 *  - Tabla 12: Inventario Técnico de Equipos Médicos (Anexo 3).
 *  - Numeral 3.2.10 y Tabla 13: criterios de baja y renovación tecnológica.
 *  - Tabla de prioridades REB (G1 > 1.0, G2 0.75-1.0, G3 0.50-0.75, G4 < 0.50).
 */
import * as fflate from "fflate";
import { descargarLibroOficial } from "./exportadorOficial.js";
import {
  normalizarFechaISO,
  obtenerAnoFabricacionNumero,
  obtenerAntiguedadNumero
} from "./textUtils.js";

const MIME_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const NS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships";

const MARON = "FF980433";
const MARON_OSCURO = "FF6B0230";
const GRIS_TEXTO = "FF1F2937";
const GRIS_BORDE = "FFD1D5DB";

function escaparXml(valor) {
  return String(valor)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function colNombre(indice) {
  let n = indice + 1;
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function texto(valor) {
  if (valor == null) return "";
  return String(valor);
}

function numero(valor, defecto = 0) {
  const n = Number(valor);
  return Number.isFinite(n) ? n : defecto;
}

function porcentaje(valor, total) {
  return total > 0 ? `${((valor / total) * 100).toFixed(1)}%` : "0.0%";
}

// ---------------------------------------------------------------------------
// Tabla de estilos
// ---------------------------------------------------------------------------

const FORMATOS_NUMERO = [
  { id: 164, code: "#,##0.00" },
  { id: 165, code: "#,##0" },
  { id: 166, code: "0.0000" },
  { id: 167, code: "0.0%" }
];
const NF = { MONEDA: 164, ENTERO: 165, REB: 166, PORCENTAJE: 167 };

const FUENTES = [
  { sz: 11, color: GRIS_TEXTO },                                   // 0 normal
  { sz: 16, bold: true, color: "FFFFFFFF" },                       // 1 título
  { sz: 11, bold: true, color: MARON },                            // 2 subtítulo / sección
  { sz: 10, bold: true, color: "FFFFFFFF" },                       // 3 cabecera de tabla
  { sz: 11, bold: true, color: GRIS_TEXTO },                       // 4 negrita
  { sz: 9, italic: true, color: "FF6B7280" },                      // 5 nota
  { sz: 10, color: GRIS_TEXTO },                                   // 6Compacta
  { sz: 12, bold: true, color: "FFFFFFFF" }                        // 7 destacado
];
const F = { NORMAL: 0, TITULO: 1, SECCION: 2, CABECERA: 3, NEGRITA: 4, NOTA: 5, COMPACTA: 6, DESTACADO: 7 };

const RELLENOS = [
  { tipo: "none" },
  { tipo: "gray125" },
  { color: MARON },                    // 2 institucional
  { color: "FFFDF2F8" },               // 3 marón claro
  { color: "FFF3F4F6" },               // 4 gris claro (filas alternas)
  { color: "FFFFFFFF" },               // 5 blanco
  { color: "FFFEE2E2" },               // 6 G1
  { color: "FFFFEDD5" },               // 7 G2
  { color: "FFFEF9C3" },               // 8 G3
  { color: "FFD1FAE5" },               // 9 G4
  { color: MARON_OSCURO },             // 10 marón oscuro
  { color: "FFE0F2FE" }                // 11 azul informativo
];
const R = {
  MARON: 2, MARON_CLARO: 3, GRIS: 4, BLANCO: 5,
  G1: 6, G2: 7, G3: 8, G4: 9, MARON_OSCURO: 10, AZUL: 11
};

const BORDES = [
  { none: true },
  { style: "thin", color: GRIS_BORDE },
  { style: "medium", color: MARON }
];
const B = { NINGUNO: 0, FINO: 1, MEDIO: 2 };

const ESTILOS = [
  // Portada / títulos
  { nombre: "titulo", f: F.TITULO, r: R.MARON, b: B.NINGUNO, al: "center" },
  { nombre: "subtitulo", f: F.COMPACTA, r: R.MARON_OSCURO, b: B.NINGUNO, al: "center" },
  { nombre: "seccion", f: F.SECCION, r: R.MARON_CLARO, b: B.MEDIO, al: "left" },
  { nombre: "nota", f: F.NOTA, r: R.BLANCO, b: B.NINGUNO, al: "left", wrap: true },
  { nombre: "etiqueta", f: F.NEGRITA, r: R.GRIS, b: B.FINO, al: "left" },
  { nombre: "valor", f: F.NORMAL, r: R.BLANCO, b: B.FINO, al: "left" },
  { nombre: "destacado", f: F.DESTACADO, r: R.MARON, b: B.FINO, al: "center" },
  // Tablas
  { nombre: "cabecera", f: F.CABECERA, r: R.MARON, b: B.FINO, al: "center", wrap: true },
  { nombre: "texto", f: F.NORMAL, r: R.BLANCO, b: B.FINO, al: "left", valign: "center" },
  { nombre: "textoAlt", f: F.NORMAL, r: R.GRIS, b: B.FINO, al: "left", valign: "center" },
  { nombre: "centro", f: F.NORMAL, r: R.BLANCO, b: B.FINO, al: "center" },
  { nombre: "centroAlt", f: F.NORMAL, r: R.GRIS, b: B.FINO, al: "center" },
  { nombre: "moneda", f: F.NORMAL, r: R.BLANCO, b: B.FINO, al: "right", nf: NF.MONEDA },
  { nombre: "monedaAlt", f: F.NORMAL, r: R.GRIS, b: B.FINO, al: "right", nf: NF.MONEDA },
  { nombre: "entero", f: F.NORMAL, r: R.BLANCO, b: B.FINO, al: "right", nf: NF.ENTERO },
  { nombre: "enteroAlt", f: F.NORMAL, r: R.GRIS, b: B.FINO, al: "right", nf: NF.ENTERO },
  { nombre: "reb", f: F.NEGRITA, r: R.BLANCO, b: B.FINO, al: "center", nf: NF.REB },
  { nombre: "rebAlt", f: F.NEGRITA, r: R.GRIS, b: B.FINO, al: "center", nf: NF.REB },
  { nombre: "porcentaje", f: F.NORMAL, r: R.BLANCO, b: B.FINO, al: "center", nf: NF.PORCENTAJE },
  { nombre: "porcentajeAlt", f: F.NORMAL, r: R.GRIS, b: B.FINO, al: "center", nf: NF.PORCENTAJE },
  { nombre: "g1", f: F.NEGRITA, r: R.G1, b: B.FINO, al: "center" },
  { nombre: "g2", f: F.NEGRITA, r: R.G2, b: B.FINO, al: "center" },
  { nombre: "g3", f: F.NEGRITA, r: R.G3, b: B.FINO, al: "center" },
  { nombre: "g4", f: F.NEGRITA, r: R.G4, b: B.FINO, al: "center" },
  { nombre: "total", f: F.NEGRITA, r: R.MARON_CLARO, b: B.MEDIO, al: "left" },
  { nombre: "totalCentro", f: F.NEGRITA, r: R.MARON_CLARO, b: B.MEDIO, al: "center" },
  { nombre: "totalEntero", f: F.NEGRITA, r: R.MARON_CLARO, b: B.MEDIO, al: "right", nf: NF.ENTERO },
  { nombre: "alerta", f: F.NEGRITA, r: R.G1, b: B.FINO, al: "left", wrap: true },
  { nombre: "atencion", f: F.NEGRITA, r: R.G3, b: B.FINO, al: "left", wrap: true },
  { nombre: "correcto", f: F.NORMAL, r: R.G4, b: B.FINO, al: "left", wrap: true },
  { nombre: "info", f: F.NORMAL, r: R.AZUL, b: B.FINO, al: "left", wrap: true }
];
const S = Object.fromEntries(ESTILOS.map((e, i) => [e.nombre, i]));

function construirStylesXml() {
  const numFmts = FORMATOS_NUMERO
    .map(f => `<numFmt numFmtId="${f.id}" formatCode="${escaparXml(f.code)}"/>`).join("");

  const fonts = FUENTES.map(f => {
    let s = "<font>";
    if (f.bold) s += "<b/>";
    if (f.italic) s += "<i/>";
    s += `<sz val="${f.sz}"/><color rgb="${f.color}"/><name val="Calibri"/><family val="2"/>`;
    return s + "</font>";
  }).join("");

  const fills = RELLENOS.map(r => r.tipo === "none"
    ? '<fill><patternFill patternType="none"/></fill>'
    : r.tipo === "gray125"
      ? '<fill><patternFill patternType="gray125"/></fill>'
      : `<fill><patternFill patternType="solid"><fgColor rgb="${r.color}"/><bgColor indexed="64"/></patternFill></fill>`
  ).join("");

  const borders = BORDES.map(b => {
    if (b.none) return "<border><left/><right/><top/><bottom/><diagonal/></border>";
    const xmlLado = (nom) => `<${nom} style="${b.style}"><color rgb="${b.color}"/></${nom}>`;
    return `<border>${xmlLado("left")}${xmlLado("right")}${xmlLado("top")}${xmlLado("bottom")}<diagonal/></border>`;
  }).join("");

  const xfs = ESTILOS.map(e => {
    const align = `<alignment horizontal="${e.al}" vertical="${e.valign || "center"}"${e.wrap ? ' wrapText="1"' : ""}/>`;
    return `<xf numFmtId="${e.nf || 0}" fontId="${e.f}" fillId="${e.r}" borderId="${e.b}" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"${e.nf ? ' applyNumberFormat="1"' : ""}>${align}</xf>`;
  }).join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="${NS_MAIN}">
<numFmts count="${FORMATOS_NUMERO.length}">${numFmts}</numFmts>
<fonts count="${FUENTES.length}">${fonts}</fonts>
<fills count="${RELLENOS.length}">${fills}</fills>
<borders count="${BORDES.length}">${borders}</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${ESTILOS.length}">${xfs}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
<dxfs count="0"/>
<tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/>
</styleSheet>`;
}

// ---------------------------------------------------------------------------
// Construcción de hojas
// ---------------------------------------------------------------------------

function celdaTexto(ref, valor, estilo) {
  const v = texto(valor);
  if (v === "") return `<c r="${ref}" s="${estilo}"/>`;
  return `<c r="${ref}" s="${estilo}" t="inlineStr"><is><t xml:space="preserve">${escaparXml(v)}</t></is></c>`;
}

function celdaNumero(ref, valor, estilo) {
  const n = numero(valor);
  return `<c r="${ref}" s="${estilo}"><v>${n}</v></c>`;
}

/** celdas: [{ ref, valor, estilo, tipo }] */
function filaXml(num, celdas, alto) {
  const c = celdas.map(cel => cel.tipo === "n"
    ? celdaNumero(cel.ref, cel.valor, cel.estilo)
    : celdaTexto(cel.ref, cel.valor, cel.estilo)).join("");
  const h = alto ? ` ht="${alto}" customHeight="1"` : "";
  return `<row r="${num}"${h}>${c}</row>`;
}

function construirHojaXml({ filas, anchos = [], merges = [], congelar = null, autofiltro = null,
  impresion = true, orientacion = "landscape", ultimaCol = 1 }) {
  const cols = anchos.length
    ? `<cols>${anchos.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`
    : "";
  const pane = congelar
    ? `<pane xSplit="${congelar.x || 0}" ySplit="${congelar.y || 0}" topLeftCell="${congelar.celda}" activePane="bottomRight" state="frozen"/>`
    : "";
  const mergesXml = merges.length
    ? `<mergeCells count="${merges.length}">${merges.map(m => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>`
    : "";
  const auto = autofiltro ? `<autoFilter ref="${autofiltro}"/>` : "";
  const ultimaFila = filas.length
    ? Number(/<row r="(\d+)"/.exec(filas[filas.length - 1])?.[1] || 1)
    : 1;
  const dimension = `A1:${colNombre(ultimaCol - 1)}${ultimaFila}`;

  const impresionXml = impresion
    ? `<printOptions horizontalCentered="1" gridLines="0"/>` +
      `<pageMargins left="0.25" right="0.25" top="0.55" bottom="0.55" header="0.25" footer="0.25"/>` +
      `<pageSetup paperSize="9" orientation="${orientacion}" fitToWidth="1" fitToHeight="0" horizontalDpi="300" verticalDpi="300"/>` +
      `<headerFooter><oddHeader>&amp;C&amp;BMatriz Consolidada REB - R.M. N° 0129/2026</oddHeader>` +
      `<oddFooter>&amp;LUGEM - Gestión de Equipos Médicos&amp;RHoja &amp;P de &amp;N</oddFooter></headerFooter>`
    : "";

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">
<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
<dimension ref="${dimension}"/>
<sheetViews><sheetView showGridLines="0" workbookViewId="0">${pane}</sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
${cols}
<sheetData>${filas.join("")}</sheetData>
${auto}
${mergesXml}
${impresionXml}
</worksheet>`;
}

// ---------------------------------------------------------------------------
// Evaluación de criterios de baja (Tabla 13)
// ---------------------------------------------------------------------------

const RE_OBS = /discontinuad|fuera de producci|fin de producci|end of life|obsolesc|sin repuesto|no hay repuesto|repuesto certificado|no cumple.*(?:est[áa]ndar|norma|seguridad)/i;
const RE_FALLA = /no operativo|inoperativo|falla cr[ií]tica|falla grave|daño grave|compromete la seguridad|no puede ser reparado|irreparable/i;
const RE_SINIESTRO = /robo|p[ée]rdida|siniestro|incendio|inundaci[oó]n|daño por agua|hurto/i;
const RE_INADECUADO = /desuso|no cumple.*necesidad|necesidad.*no cumple|insuficiente|obsoleto para|ya no se usa/i;
const RE_REPARACION = /reparaci[oó]n|correctivo|mantenimiento|repuesto|falla|aver[ií]a/i;

/**
 * Evalúa los seis criterios de baja de la Tabla 13 de la R.M. N° 0129/2026.
 * Devuelve "SÍ", "NO" o "SIN EVIDENCIA" por criterio, la evidencia y el dictamen.
 * Reglas transparentes: se basa en los campos registrados y en los anexos
 * vinculados (Anexo 6 órdenes de servicio y Anexo 7 hoja de vida).
 */
export function evaluarCriteriosBajaMedica(eq, auto = null) {
  const docs = eq?.documentos_vinculados || {};
  const eventos = Array.isArray(docs.hoja_vida?.eventos) ? docs.hoja_vida.eventos : [];
  const ordenes = Array.isArray(docs.ordenes_servicio) ? docs.ordenes_servicio
    : (Array.isArray(docs.ordenes) ? docs.ordenes : []);
  const repuestos = Array.isArray(docs.repuestos) ? docs.repuestos : [];
  const contratos = Array.isArray(docs.contratos) ? docs.contratos : [];

  const notas = texto([
    eq?.notas, eq?.observaciones, eq?.necesidad_clinica, eq?.estado_garantia,
    eq?.motivo_baja, eq?.diagnostico_tecnico
  ].filter(Boolean).join(" "));
  const estadoOp = texto(eq?.estado_operativo);
  const estadoUso = texto(eq?.estado_uso);
  const txtEventos = eventos.map(e => texto([e.evento, e.descripcion, e.observaciones].filter(Boolean).join(" "))).join(" ");
  const txtOrdenes = ordenes.map(o => texto([o.problema, o.descripcion, o.observaciones].filter(Boolean).join(" "))).join(" ");
  const txtTodo = `${notas} ${txtEventos} ${txtOrdenes}`;

  // 1. Obsolescencia tecnológica
  let obs = "SIN EVIDENCIA";
  const obsEvidencias = [];
  if (RE_OBS.test(txtTodo)) {
    obs = "SÍ";
    const m = RE_OBS.exec(txtTodo);
    obsEvidencias.push(`Declaración: "${m[0]}"`);
  } else if (!docs.ficha_tecnica && (!docs.fichas_tecnicas || docs.fichas_tecnicas.length === 0)) {
    obsEvidencias.push("Sin ficha técnica del fabricante vinculada (Anexo 5)");
  }

  // 2. Falla crítica
  let falla = "NO";
  const fallaEvidencias = [];
  if (RE_FALLA.test(estadoOp) || RE_FALLA.test(txtTodo)) {
    falla = "SÍ";
    const m = RE_FALLA.test(estadoOp) ? RE_FALLA.exec(estadoOp) : RE_FALLA.exec(txtTodo);
    fallaEvidencias.push(`Evidencia: "${m[0]}"`);
    if (estadoOp) fallaEvidencias.push(`Estado operativo: ${estadoOp}`);
  }

  // 3. Alto costo de reparación / mantenimiento (>= 50% del valor de reposición)
  const ca = Math.max(1, numero(eq?.costo_adquisicion, 1));
  const valorReposicionDeclarado = numero(eq?.valor_reposicion, 0) > 0;
  const valorReposicion = valorReposicionDeclarado
    ? Math.max(1, numero(eq.valor_reposicion))
    : ca; // Sin valor de reposicion registrado se usa el costo de adquisicion como referencia.
  let ct = numero(eq?.parametros_reb_sugeridos?.ct);
  if (!ct) {
    ct = 0;
    contratos.forEach(c => { ct += numero(c.costo_contrato ?? c.costo ?? c.monto); });
    repuestos.forEach(r => {
      const cant = numero(r.cantidad, 1);
      const cu = numero(r.costo_compra ?? r.costo_unitario);
      const total = numero(r.costo_total);
      ct += total > 0 ? total : cant * cu;
    });
  }
  if (!ct && auto?.factores) {
    const er = numero(auto.factores.er, 1);
    ct = er * 0.05 * ca; // estimación metodológica ~5% anual
  }
  const pctReparacion = ct / valorReposicion;
  const ordenesFalla = ordenes.filter(o => RE_REPARACION.test(texto([o.problema, o.descripcion, o.observaciones].join(" ")))).length;
  let costo = "NO";
  const costoEvidencias = [];
  if (pctReparacion >= 0.5) {
    costo = "SÍ";
    costoEvidencias.push(`Mantenimiento/reparación ${(pctReparacion * 100).toFixed(1)}% del valor de reposición (≥ 50%)`);
  } else if (ordenesFalla >= 3) {
    costo = "SÍ";
    costoEvidencias.push(`${ordenesFalla} órdenes de servicio por fallas (suspensiones reiteradas)`);
  } else {
    costoEvidencias.push(`Mantenimiento estimado ${(pctReparacion * 100).toFixed(1)}% del valor de reposición`);
  }
  if (valorReposicionDeclarado) {
    costoEvidencias.push("Valor de reposición declarado en el registro");
  } else {
    costoEvidencias.push("Valor de reposición no registrado: se usa el costo de adquisición como referencia");
  }

  // 4. Fin de la vida útil
  const er = numero(eq?.antiguedad_er, numero(auto?.factores?.er, 0));
  const ev = numero(eq?.vida_util_estimada, 10);
  let finVida = "NO";
  const finEvidencias = [];
  if (er > ev) {
    finVida = "SÍ";
    finEvidencias.push(`Antigüedad ${er} años > vida útil ${ev} años`);
  } else if (/evaluaci[oó]n.*no favorable|desempeño.*desfavorable|no favorable/i.test(txtTodo)) {
    finVida = "SÍ";
    finEvidencias.push("Evaluación de desempeño y seguridad no favorable");
  }

  // 5. Pérdida, robo o daño por siniestro
  let siniestro = "SIN EVIDENCIA";
  const siniestroEvidencias = [];
  if (RE_SINIESTRO.test(txtTodo)) {
    siniestro = "SÍ";
    siniestroEvidencias.push(`Declaración: "${RE_SINIESTRO.exec(txtTodo)[0]}" (requiere documentación legal)`);
  }

  // 6. Inadecuación funcional
  let inadecuado = "NO";
  const inadecuadoEvidencias = [];
  if (RE_INADECUADO.test(estadoUso) || RE_INADECUADO.test(notas)) {
    inadecuado = "SÍ";
    const m = RE_INADECUADO.test(estadoUso) ? RE_INADECUADO.exec(estadoUso) : RE_INADECUADO.exec(notas);
    inadecuadoEvidencias.push(`Evidencia: "${m[0]}"`);
  }

  const criterios = { obs, falla, costo, finVida, siniestro, inadecuado };
  const cantidadSi = Object.values(criterios).filter(v => v === "SÍ").length;

  let dictamen;
  if (falla === "SÍ" || siniestro === "SÍ") {
    dictamen = "BAJA INMEDIATA (Tabla 13)";
  } else if (cantidadSi >= 2) {
    dictamen = "BAJA RECOMENDADA (Tabla 13)";
  } else if (cantidadSi === 1) {
    dictamen = "EVALUAR BAJA - Informe Técnico UGEM";
  } else if (eq?.grupo_prioridad === "G1" || auto?.grupo_prioridad === "G1") {
    dictamen = "REEMPLAZO URGENTE REB - Justificar Tabla 13";
  } else {
    dictamen = "MANTENER EN SERVICIO";
  }

  const evidencias = [
    obsEvidencias.length ? `Obsolescencia: ${obsEvidencias.join("; ")}` : "",
    fallaEvidencias.length ? `Falla: ${fallaEvidencias.join("; ")}` : "",
    costoEvidencias.length ? `Costo: ${costoEvidencias.join("; ")}` : "",
    finEvidencias.length ? `Vida útil: ${finEvidencias.join("; ")}` : "",
    siniestroEvidencias.length ? `Siniestro: ${siniestroEvidencias.join("; ")}` : "",
    inadecuadoEvidencias.length ? `Funcional: ${inadecuadoEvidencias.join("; ")}` : ""
  ].filter(Boolean).join(" | ");

  return {
    ...criterios,
    cantidadSi,
    dictamen,
    evidencias: evidencias || "Sin evidencia documental registrada; requiere inspección técnica UGEM (numeral 3.2.10).",
    requiereInforme: dictamen === "MANTENER EN SERVICIO" ? "NO" : "SÍ",
    valorReposicion,
    valorReposicionDeclarado,
    pctReparacion
  };
}

// ---------------------------------------------------------------------------
// Armado de las hojas
// ---------------------------------------------------------------------------

function filaDatos(num, valores, estilos, altura) {
  return filaXml(num, valores.map((valor, i) => ({
    ref: `${colNombre(i)}${num}`,
    valor,
    estilo: estilos[i],
    tipo: typeof valor === "number" ? "n" : "t"
  })), altura);
}

function hojaPortada({ total, grupo, area, fecha, baja }) {
  const ancho = 14;
  const ultimaCol = colNombre(ancho - 1);
  const FIL = [];
  const merges = [];
  let fila = 1;

  const push = (valor, estilo, altura = 22) => {
    merges.push(`A${fila}:${ultimaCol}${fila}`);
    FIL.push(filaXml(fila, [{ ref: `A${fila}`, valor, estilo }], altura));
    fila++;
  };
  const salto = () => push("", S.nota, 8);
  const par = (etiqueta, valor) => {
    merges.push(`B${fila}:${ultimaCol}${fila}`);
    FIL.push(filaXml(fila, [
      { ref: `A${fila}`, valor: etiqueta, estilo: S.etiqueta },
      { ref: `B${fila}`, valor, estilo: S.valor }
    ], 20));
    fila++;
  };
  const tabla = (headers, datos, alturaHeader = 30, alturaFila = 32) => {
    FIL.push(filaXml(fila, headers.map((h, i) => ({
      ref: `${colNombre(i)}${fila}`, valor: h, estilo: S.cabecera
    })), alturaHeader));
    fila++;
    datos.forEach(dato => {
      FIL.push(filaXml(fila, dato.map((celda, c) => {
        const valor = Array.isArray(celda) ? celda[0] : celda;
        const estilo = Array.isArray(celda) ? celda[1] : (c === 0 ? S.etiqueta : S.valor);
        return { ref: `${colNombre(c)}${fila}`, valor, estilo };
      }), alturaFila));
      fila++;
    });
  };
  const lista = (datos) => {
    datos.forEach(([etiqueta, valor]) => {
      merges.push(`B${fila}:${ultimaCol}${fila}`);
      FIL.push(filaXml(fila, [
        { ref: `A${fila}`, valor: etiqueta, estilo: S.etiqueta },
        { ref: `B${fila}`, valor, estilo: S.valor }
      ], 24));
      fila++;
    });
  };

  push("MATRIZ CONSOLIDADA DE GESTIÓN DE EQUIPOS MÉDICOS", S.titulo, 34);
  push("R.M. N° 0129/2026 · Norma Nacional de Gestión de Equipos Médicos", S.subtitulo, 22);
  salto();

  push("I. INFORMACIÓN GENERAL", S.seccion, 24);
  par("Unidad", "Unidad de Gestión de Equipos Médicos (UGEM)");
  par("Fecha de emisión", fecha);
  par("Alcance - Área", area || "Todas las áreas hospitalarias");
  par("Alcance - Grupo", grupo || "Todos los grupos (G1 a G4)");
  par("Equipos evaluados", `${total} equipo${total === 1 ? "" : "s"}`);
  par("Base normativa", "Tabla 12 (Anexo 3, Inventario Técnico), numeral 3.2.10 y Tabla 13 (Criterios de baja)");
  salto();

  push("II. CRITERIOS DE BAJA MÉDICA - TABLA 13 (NUMERAL 3.2.10)", S.seccion, 24);
  tabla(
    ["Criterio", "Detalle normativo", "Regla aplicada en esta matriz"],
    [
      ["Obsolescencia tecnológica", "Fabricante discontinuado; sin repuestos certificados; ya no cumple estándares actuales de seguridad o efectividad.", "Declaración en anexos/notas o ausencia de ficha técnica (Anexo 5)."],
      ["Falla crítica", "No reparable según fabricante; daño grave o falla que compromete la seguridad del paciente y del personal.", "Estado 'C: No operativo' o evidencia en órdenes de servicio / hoja de vida."],
      ["Alto costo de reparación o mantenimiento", "Reparación ≥ 50% del valor de reposición; frecuencia de fallas con costos excesivos o suspensiones reiteradas.", "Costo acumulado (contratos + repuestos o estimación) ÷ valor de reposición; ≥ 3 órdenes por fallas."],
      ["Fin de la vida útil", "Sobrepasó la vida útil recomendada; evaluación de desempeño y seguridad no favorable.", "Antigüedad (ER) mayor a la vida útil (EV) registrada."],
      ["Pérdida, robo o daño por siniestro", "Con documentación legal correspondiente.", "Declaración en notas o anexos; requiere respaldo legal."],
      ["Inadecuación funcional", "El equipo ya no cumple las necesidades clínicas actuales del servicio.", "Estado de uso '2: Operativo en desuso' o declaración de necesidad insatisfecha."]
    ]
  );
  salto();

  push("III. RESPONSABLES DEL PROCESO DE BAJA (NUMERAL 3.2.10)", S.seccion, 24);
  lista([
    ["UGEM", "Evaluación técnica, inspección y emisión del Informe Técnico que justifica la baja."],
    ["Adm. y Finanzas (Activos Fijos)", "Baja en inventario administrativo y resguardo de activos."],
    ["Dirección del establecimiento", "Autorización de la baja y designación del espacio de custodia."],
    ["MAE", "Validación de la baja y definición de la disposición final conforme al DS0181."]
  ]);
  salto();

  push("IV. GRUPOS DE PRIORIDAD REB", S.seccion, 24);
  tabla(
    ["Grupo", "Criterio REB", "Acción recomendada", "Plazo"],
    [
      [["G1", S.g1], "REB > 1.0", "Reemplazo urgente, inmediato", "Inmediato"],
      [["G2", S.g2], "0.75 <= REB <= 1.0", "Reemplazo en el próximo año, someter a prueba", "1 año"],
      [["G3", S.g3], "0.50 <= REB < 0.75", "Condiciones aceptables, evaluar en 2 años", "2 años"],
      [["G4", S.g4], "REB < 0.50", "Buenas condiciones operativas, evaluar en 4 años", "4 años"]
    ],
    26, 22
  );
  salto();

  push("V. EJECUCIÓN ADMINISTRATIVA Y RENOVACIÓN TECNOLÓGICA", S.seccion, 24);
  lista([
    ["Retiro de servicio", "Retirar físicamente el equipo, identificarlo y etiquetarlo para evitar su uso indebido."],
    ["Baja administrativa", "Derivar el Informe Técnico a Dirección y Activos Fijos para la baja en inventarios."],
    ["Custodia", "Mantener custodia segura hasta la disposición final que defina la MAE (DS0181)."],
    ["Renovación", "Incluir la recomendación en la Matriz Institucional de Necesidades y en el PAGEM."],
    ["Continuidad", "Gestionar acciones provisionales para asegurar el servicio mientras se obtiene el reemplazo."]
  ]);
  salto();

  push(`NOTA 1: ${baja.conSi} equipo(s) presentan al menos un criterio de baja. Los criterios marcados como "SIN EVIDENCIA" requieren inspección técnica y documentación de soporte conforme al numeral 3.2.10.`, S.nota, 40);
  push("NOTA 2: Cuando no existe valor de reposición registrado, se usa el costo de adquisición como referencia para aplicar el umbral del 50%; el Informe Técnico UGEM debe validar dicho valor.", S.nota, 38);
  push("NOTA 3: La recomendación de baja es técnica y no sustituye la autorización de la Dirección ni la validación de la MAE.", S.nota, 24);

  const anchos = Array.from({ length: ancho }, (_, i) => i === 0 ? 34 : i === 1 ? 60 : i === 2 ? 55 : 14);
  return {
    xml: construirHojaXml({ filas: FIL, anchos, merges, impresion: true, orientacion: "portrait", ultimaCol: ancho }),
    rango: `A1:${ultimaCol}${fila - 1}`
  };
}

function hojaInventario({ equipos, evaluaciones }) {
  const headers = [
    "No.", "Cód. Institucional", "Cód. Biomédico", "Empresa Proveedora", "Nombre del Equipo",
    "Marca", "Modelo", "N° de Serie", "País de Fabricación", "Estado de Funcionamiento",
    "Estado de Uso", "Motivo (estado 2 / baja)", "Servicio / Ubicación", "Fecha de Recepción", "Costo de Compra (Bs)",
    "Año de Fabricación", "Antigüedad ER (años)", "Vida Útil EV (años)", "SM", "C", "VU", "R",
    "REB Final", "Grupo", "Acción Recomendada", "Estado de Cálculo", "Criterios Tabla 13 (SÍ)",
    "Dictamen de Baja", "Requiere Informe Técnico", "Evidencia / Justificación", "Observaciones"
  ];

  const filas = [];
  filas.push(filaXml(1, [{ ref: "A1", valor: "INVENTARIO CONSOLIDADO DE EQUIPOS MÉDICOS", estilo: S.titulo }], 30));
  filas.push(filaXml(2, [{ ref: "A2", valor: "Anexo 3 (Tabla 12) + Evaluación REB y Criterios de Baja (Tabla 13) - R.M. N° 0129/2026", estilo: S.subtitulo }], 20));
  filas.push(filaXml(4, headers.map((h, i) => ({
    ref: `${colNombre(i)}4`, valor: h, estilo: S.cabecera
  })), 42));

  equipos.forEach((eq, idx) => {
    const r = idx + 5;
    const evalBaja = evaluaciones[idx];
    const auto = eq._autoCalc;
    const f = auto?.factores || {};
    const alt = idx % 2 === 1;
    const estTexto = alt ? S.textoAlt : S.texto;
    const estCentro = alt ? S.centroAlt : S.centro;
    const estEntero = alt ? S.enteroAlt : S.entero;
    const estMoneda = alt ? S.monedaAlt : S.moneda;
    const estReb = alt ? S.rebAlt : S.reb;
    const grp = auto?.grupo_prioridad || eq.grupo_prioridad || "N/A";
    const estGrupo = ({ G1: S.g1, G2: S.g2, G3: S.g3, G4: S.g4 })[grp] || estCentro;
    const reb = eq.es_modificado_manual ? eq.reb_resultado : (auto?.reb_resultado ?? eq.reb_resultado);
    const dictamen = evalBaja.dictamen;
    const estadoUso = texto(eq.estado_uso);
    const motivo = texto(eq.motivo_baja || eq.motivo_desuso ||
      (estadoUso.includes("desuso") ? "Operativo en desuso (Tabla 13: inadecuación funcional)" : ""));
    const estDictamen = dictamen.startsWith("BAJA") ? S.alerta
      : dictamen.startsWith("EVALUAR") || dictamen.startsWith("REEMPLAZO") ? S.atencion
        : S.correcto;
    const valores = [
      idx + 1,
      eq.codigo_institucional || eq.codigo_patrimonial || "",
      eq.codigo_biomedico || "",
      eq.proveedor_mantenimiento || "",
      eq.nombre || "",
      eq.fabricante || "",
      eq.modelo || "",
      eq.serie || "",
      eq.pais_fabricacion || "",
      eq.estado_operativo || "",
      estadoUso,
      motivo,
      eq.servicio_clinico || eq.ubicacion || "",
      normalizarFechaISO(eq.fecha_recepcion || eq.fecha_adquisicion, { modoFecha: true }),
      numero(eq.costo_adquisicion),
      obtenerAnoFabricacionNumero(eq),
      obtenerAntiguedadNumero(eq),
      numero(eq.vida_util_estimada, 10),
      numero((f.sm ?? 0).toFixed(4)),
      numero((f.c ?? 0).toFixed(4)),
      numero((f.vu ?? 0).toFixed(4)),
      numero((f.r ?? 0).toFixed(4)),
      reb != null ? numero(numero(reb).toFixed(4)) : "",
      grp,
      auto?.prioridad_accion || eq.prioridad_accion || "",
      eq.es_modificado_manual ? "Ajuste manual UGEM" : (auto?.es_estimado ? "Estimado (documentación pendiente)" : "Validado"),
      evalBaja.cantidadSi,
      dictamen,
      evalBaja.requiereInforme,
      evalBaja.evidencias,
      eq.notas || ""
    ];
    const estilos = [
      estCentro, estTexto, estTexto, estTexto, estTexto, estTexto, estTexto, estTexto,
      estCentro, estTexto, estCentro, estTexto, estTexto, estTexto, estCentro, estMoneda,
      estEntero, estEntero, estEntero, estReb, estReb, estReb, estReb, estReb, estGrupo,
      estTexto, estCentro, estEntero, estDictamen, estCentro, estTexto, estTexto
    ];
    filas.push(filaDatos(r, valores, estilos));
  });

  const anchos = [6, 21, 18, 22, 32, 16, 16, 18, 16, 30, 22, 34, 28, 18, 18, 15, 16, 16, 10, 10, 10, 10, 12, 9, 38, 30, 14, 34, 16, 60, 32];
  const ultima = 4 + equipos.length;
  return {
    xml: construirHojaXml({
      filas, anchos,
      congelar: { y: 4, celda: "A5" },
      autofiltro: `A4:AE${ultima}`,
      impresion: true, orientacion: "landscape", ultimaCol: 31
    }),
    rango: `A1:AE${Math.max(ultima, 4)}`
  };
}

function hojaBaja({ equipos, evaluaciones }) {
  const headers = [
    "No.", "Cód. Institucional", "Equipo", "Servicio / Ubicación", "REB", "Grupo",
    "1. Obsolescencia tecnológica", "2. Falla crítica", "3. Alto costo reparación (≥50%)",
    "4. Fin de vida útil", "5. Pérdida/robo/siniestro", "6. Inadecuación funcional",
    "Total criterios SÍ", "Dictamen según Tabla 13", "Evidencia / Justificación técnica",
    "Responsable de la evaluación", "Acción administrativa posterior"
  ];

  const filas = [];
  filas.push(filaXml(1, [{ ref: "A1", valor: "EVALUACIÓN DE BAJA MÉDICA - TABLA 13 R.M. N° 0129/2026", estilo: S.titulo }], 30));
  filas.push(filaXml(2, [{ ref: "A2", valor: "Numeral 3.2.10 'Baja y Renovación Tecnológica'. La recomendación es técnica; requiere Informe Técnico UGEM, autorización de Dirección y validación de MAE.", estilo: S.subtitulo }], 26));
  filas.push(filaXml(4, headers.map((h, i) => ({
    ref: `${colNombre(i)}4`, valor: h, estilo: S.cabecera
  })), 48));

  equipos.forEach((eq, idx) => {
    const r = idx + 5;
    const b = evaluaciones[idx];
    const auto = eq._autoCalc;
    const alt = idx % 2 === 1;
    const base = alt ? S.centroAlt : S.centro;
    const txt = alt ? S.textoAlt : S.texto;
    const crit = (v) => v === "SÍ" ? S.alerta : (v === "NO" ? S.correcto : S.info);
    const reb = auto?.reb_resultado ?? eq.reb_resultado;
    const dictEst = b.dictamen.startsWith("BAJA") ? S.alerta
      : b.dictamen.startsWith("EVALUAR") || b.dictamen.startsWith("REEMPLAZO") ? S.atencion : S.correcto;
    const valores = [
      idx + 1,
      eq.codigo_institucional || eq.codigo_patrimonial || "",
      eq.nombre || "",
      eq.servicio_clinico || eq.ubicacion || "",
      reb != null ? numero(numero(reb).toFixed(4)) : "",
      auto?.grupo_prioridad || eq.grupo_prioridad || "",
      b.obs, b.falla, b.costo, b.finVida, b.siniestro, b.inadecuado,
      b.cantidadSi, b.dictamen, b.evidencias,
      "UGEM - Ingeniería Biomédica",
      b.requiereInforme === "SÍ" ? "Informe Técnico → Dirección → Activos Fijos → MAE" : "Ninguna (seguimiento ordinario)"
    ];
    const estilos = [
      base, txt, txt, txt, alt ? S.rebAlt : S.reb,
      ({ G1: S.g1, G2: S.g2, G3: S.g3, G4: S.g4 })[auto?.grupo_prioridad || eq.grupo_prioridad] || base,
      crit(b.obs), crit(b.falla), crit(b.costo), crit(b.finVida), crit(b.siniestro), crit(b.inadecuado),
      alt ? S.enteroAlt : S.entero, dictEst, txt, txt, txt
    ];
    filas.push(filaDatos(r, valores, estilos));
  });

  const anchos = [6, 21, 32, 28, 11, 9, 24, 19, 26, 19, 24, 24, 14, 40, 66, 28, 48];
  const ultima = 4 + equipos.length;
  return {
    xml: construirHojaXml({
      filas, anchos,
      congelar: { x: 3, y: 4, celda: "D5" },
      autofiltro: `A4:Q${ultima}`,
      impresion: true, orientacion: "landscape", ultimaCol: 17
    }),
    rango: `A1:Q${Math.max(ultima, 4)}`
  };
}

function hojaResumen({ equipos, evaluaciones, counts, area, grupo }) {
  const ancho = 10;
  const total = equipos.length;
  const filas = [];
  const merges = [];
  const push = (fila, valor, estilo, hasta = ancho, altura = 22) => {
    if (hasta > 1) merges.push(`A${fila}:${colNombre(hasta - 1)}${fila}`);
    filas.push(filaXml(fila, [{ ref: `A${fila}`, valor, estilo }], altura));
  };
  const tabla = (filaInicio, headers, filasDatos) => {
    filas.push(filaXml(filaInicio, headers.map((h, i) => ({
      ref: `${colNombre(i)}${filaInicio}`, valor: h, estilo: S.cabecera
    })), 30));
    filasDatos.forEach((f, i) => {
      filas.push(filaXml(filaInicio + 1 + i, f.map((valor, c) => ({
        ref: `${colNombre(c)}${filaInicio + 1 + i}`,
        valor,
        estilo: typeof valor === "number" ? S.entero : S.valor,
        tipo: typeof valor === "number" ? "n" : "t"
      })), 22));
    });
  };

  push(1, "RESUMEN ESTADÍSTICO Y PRIORIDADES", S.titulo, ancho, 30);
  push(2, `Alcance: ${area || "Todas las áreas"} ${grupo ? `| Grupo ${grupo}` : ""} | ${equipos.length} equipos evaluados`, S.subtitulo, ancho, 22);

  push(4, "I. DISTRIBUCIÓN POR GRUPO DE PRIORIDAD REB", S.seccion, ancho, 24);
  tabla(5,
    ["Grupo", "Criterio REB", "Descripción metodológica", "Equipos", "% del total", "Acción"],
    [
      ["G1", "REB > 1.0", "Reemplazo urgente, inmediato", counts.G1, porcentaje(counts.G1, total), "Inmediato"],
      ["G2", "0.75 <= REB <= 1.0", "Reemplazo en el próximo año", counts.G2, porcentaje(counts.G2, total), "1 año"],
      ["G3", "0.50 <= REB < 0.75", "Condiciones aceptables", counts.G3, porcentaje(counts.G3, total), "2 años"],
      ["G4", "REB < 0.50", "Buenas condiciones operativas", counts.G4, porcentaje(counts.G4, total), "4 años"],
      ["TOTAL", "-", "Muestra evaluada", total, total > 0 ? "100.0%" : "0.0%", "-"]
    ]);

  push(12, "II. RECOMENDACIONES DE BAJA SEGÚN TABLA 13", S.seccion, ancho, 24);
  const dict = {};
  evaluaciones.forEach(b => { dict[b.dictamen] = (dict[b.dictamen] || 0) + 1; });
  tabla(13, ["Dictamen técnico", "Equipos", "% del total", "Trámite"],
    Object.entries(dict).sort((a, b) => b[1] - a[1]).map(([k, v]) => [
      k, v, porcentaje(v, total),
      k.startsWith("MANTENER") ? "Seguimiento ordinario" : "Informe Técnico UGEM"
    ]));

  const filaCriterios = 15 + Object.keys(dict).length;
  push(filaCriterios, "III. CRITERIOS DE BAJA CON EVIDENCIA POSITIVA", S.seccion, ancho, 24);
  const nombresCriterios = [
    ["obs", "Obsolescencia tecnológica"],
    ["falla", "Falla crítica"],
    ["costo", "Alto costo de reparación / mantenimiento"],
    ["finVida", "Fin de la vida útil"],
    ["siniestro", "Pérdida, robo o daño por siniestro"],
    ["inadecuado", "Inadecuación funcional"]
  ];
  tabla(filaCriterios + 1, ["Criterio (Tabla 13)", "Equipos con SÍ", "% del total"],
    nombresCriterios.map(([k, nom]) => {
      const n = evaluaciones.filter(b => b[k] === "SÍ").length;
      return [nom, n, porcentaje(n, total)];
    }));

  const filaAreas = filaCriterios + 10;
  push(filaAreas, "IV. DISTRIBUCIÓN POR ÁREA HOSPITALARIA", S.seccion, ancho, 24);
  const areas = {};
  equipos.forEach((eq, i) => {
    const a = eq.servicio_clinico || eq.ubicacion || "Sin área asignada";
    if (!areas[a]) areas[a] = { total: 0, baja: 0 };
    areas[a].total++;
    if (evaluaciones[i].cantidadSi > 0) areas[a].baja++;
  });
  const areasOrdenadas = Object.entries(areas)
    .sort((a, b) => b[1].total - a[1].total)
    .slice(0, 40);
  tabla(filaAreas + 1, ["Área / Servicio", "Equipos", "Con criterios de baja", "%"],
    areasOrdenadas.map(([a, v]) => [
      a, v.total, v.baja, porcentaje(v.baja, v.total)
    ]));

  const ultimaFila = filaAreas + 1 + areasOrdenadas.length;
  const anchos = Array.from({ length: ancho }, (_, i) => i === 0 ? 46 : i === 1 ? 24 : i === 2 ? 42 : 20);
  return {
    xml: construirHojaXml({ filas, anchos, merges, impresion: true, orientacion: "landscape", ultimaCol: ancho }),
    rango: `A1:${colNombre(ancho - 1)}${ultimaFila}`
  };
}

// ---------------------------------------------------------------------------
// Armado del paquete XLSX
// ---------------------------------------------------------------------------

function construirWorkbookXml(nombres, rangos = []) {
  const hojas = nombres.map((n, i) => {
    const nombre = `'${n.replace(/'/g, "''")}'`;
    const areas = rangos[i]
      ? `<definedName name="_xlnm.Print_Area" localSheetId="${i}">${nombre}!${rangos[i]}</definedName>`
      : "";
    const titulos = (i === 1 || i === 2)
      ? `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${nombre}!$1:$4</definedName>`
      : "";
    return areas + titulos;
  }).join("");
  const definedNames = hojas ? `<definedNames>${hojas}</definedNames>` : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">
<workbookPr date1904="false"/>
<sheets>${nombres.map((n, i) => `<sheet name="${escaparXml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets>
${definedNames}
<calcPr calcId="0"/>
</workbook>`;
}

function construirWorkbookRels(nombres) {
  const hojas = nombres.map((_, i) =>
    `<Relationship Id="rId${i + 1}" Type="${NS_REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("");
  const n = nombres.length;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${NS_PKG_REL}">
${hojas}
<Relationship Id="rId${n + 1}" Type="${NS_REL}/styles" Target="styles.xml"/>
</Relationships>`;
}

function construirContentTypes(nombres) {
  const base = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  const hojas = nombres.map((_, i) =>
    `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${base}.worksheet+xml"/>`).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="${base}.sheet.main+xml"/>
${hojas}
<Override PartName="/xl/styles.xml" ContentType="${base}.styles+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;
}

function construirCore(fecha) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:title>Matriz Consolidada de Gestión de Equipos Médicos - R.M. N° 0129/2026</dc:title>
<dc:subject>Inventario técnico, evaluación REB y criterios de baja (Tabla 13)</dc:subject>
<dc:creator>UGEM - Sistema BIOMED-REB</dc:creator>
<cp:lastModifiedBy>UGEM - Sistema BIOMED-REB</cp:lastModifiedBy>
<dcterms:created xsi:type="dcterms:W3CDTF">${fecha}</dcterms:created>
<dcterms:modified xsi:type="dcterms:W3CDTF">${fecha}</dcterms:modified>
</cp:coreProperties>`;
}

function construirApp(nombres) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">
<Application>BIOMED-REB - Matriz Consolidada R.M. N° 0129/2026</Application>
<DocSecurity>0</DocSecurity>
<ScaleCrop>false</ScaleCrop>
<HeadingPairs><vt:vector size="2" baseType="variant"><vt:variant><vt:lpstr>Hojas de cálculo</vt:lpstr></vt:variant><vt:variant><vt:i4>${nombres.length}</vt:i4></vt:variant></vt:vector></HeadingPairs>
<TitlesOfParts><vt:vector size="${nombres.length}" baseType="lpstr">${nombres.map(n => `<vt:lpstr>${escaparXml(n)}</vt:lpstr>`).join("")}</vt:vector></TitlesOfParts>
<Company>Universidad del Valle</Company>
</Properties>`;
}

const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${NS_PKG_REL}">
<Relationship Id="rId1" Type="${NS_REL}/officeDocument" Target="xl/workbook.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="${NS_REL}/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

/**
 * Construye los bytes del libro consolidado con formato normativo.
 * @param {Object} opciones
 * @param {Array} opciones.equipos Equipos ya filtrados (con _autoCalc opcional).
 * @param {string} opciones.grupo Etiqueta del filtro de grupo.
 * @param {string} opciones.area Etiqueta del filtro de área.
 * @returns {Uint8Array}
 */
export function construirConsolidadoOficial({ equipos = [], grupo = "", area = "" } = {}) {
  const ahora = new Date();
  const fecha = ahora.toISOString().slice(0, 19);
  const fechaLegible = normalizarFechaISO(ahora, { modoFecha: true }) ||
    ahora.toISOString().slice(0, 10);

  const evaluaciones = equipos.map(eq => evaluarCriteriosBajaMedica(eq, eq._autoCalc));
  const counts = { G1: 0, G2: 0, G3: 0, G4: 0 };
  equipos.forEach(eq => {
    const g = eq._autoCalc?.grupo_prioridad || eq.grupo_prioridad;
    if (counts[g] !== undefined) counts[g]++;
  });
  const baja = { conSi: evaluaciones.filter(b => b.cantidadSi > 0).length };

  const nombres = ["Portada y Criterios", "Inventario Consolidado", "Evaluación Baja Médica", "Resumen Estadístico"];
  const hojas = [
    hojaPortada({ total: equipos.length, grupo, area, fecha: fechaLegible, baja }),
    hojaInventario({ equipos, evaluaciones }),
    hojaBaja({ equipos, evaluaciones }),
    hojaResumen({ equipos, evaluaciones, counts, area, grupo })
  ];

  const rangos = hojas.map(h => h.rango);
  const unz = {
    "[Content_Types].xml": fflate.strToU8(construirContentTypes(nombres)),
    "_rels/.rels": fflate.strToU8(rootRels),
    "docProps/core.xml": fflate.strToU8(construirCore(fecha)),
    "docProps/app.xml": fflate.strToU8(construirApp(nombres)),
    "xl/workbook.xml": fflate.strToU8(construirWorkbookXml(nombres, rangos)),
    "xl/_rels/workbook.xml.rels": fflate.strToU8(construirWorkbookRels(nombres)),
    "xl/styles.xml": fflate.strToU8(construirStylesXml())
  };
  hojas.forEach((hoja, i) => {
    unz[`xl/worksheets/sheet${i + 1}.xml`] = fflate.strToU8(hoja.xml);
  });

  return fflate.zipSync(unz, { level: 6 });
}

/** Genera y descarga el consolidado normativo. Devuelve el número de equipos exportados. */
export function descargarConsolidadoOficial({ equipos = [], grupo = "", area = "", nombreArchivo = "" } = {}) {
  const bytes = construirConsolidadoOficial({ equipos, grupo, area });
  const ahora = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
  const tag = nombreArchivo || `Consolidado_REB_RM0129${grupo ? `_${grupo}` : ""}${area ? `_${area.replace(/[^a-zA-Z0-9]+/g, "_").slice(0, 24)}` : ""}_${ahora}.xlsx`;
  descargarLibroOficial(bytes, tag.endsWith(".xlsx") ? tag : `${tag}.xlsx`);
  return equipos.length;
}
