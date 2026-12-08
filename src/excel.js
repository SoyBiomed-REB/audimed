/**
 * Gestor de Hojas Excel y Exportación/Importación con SheetJS (XLSX)
 */
import * as XLSX from "xlsx";
import * as fflate from "fflate";
import {
  construirLibroOficial,
  descargarLibroOficial,
  celdasDeWorksheetVirtual
} from "./exportadorOficial.js";
import { renderizarAnexoOficialHtml } from "./visorOficial.js";
import { descargarConsolidadoOficial } from "./exportadorConsolidado.js";
import { getEquipos, getAnexos, importarLoteEquipos, guardarLoteEquipos, saveEquipo, guardarVinculacionEquipo } from "./storage.js";
import { calcularRebAutomaticoEquipo } from "./calculations.js";
import { calcularValorDepreciadoEquipo } from "./depreciacion.js";
import { fotoPrincipalEquipo } from "./fotoStorage.js";
import {
  normalizarTexto,
  parsearCostoMoneda,
  parsearAnoYAntiguedad,
  obtenerAntiguedadNumero,
  obtenerAnoFabricacionNumero,
  resolverVidaUtilOficial,
  obtenerNombreCanonico,
  coincideBusqueda,
  extraerAreaEquipo,
  normalizarFechaISO
} from "./textUtils.js";

function uint8ArrayToBase64(u8) {
  let binary = "";
  const len = u8.byteLength;
  const chunkSize = 16384;
  for (let i = 0; i < len; i += chunkSize) {
    binary += String.fromCharCode.apply(null, u8.subarray(i, Math.min(i + chunkSize, len)));
  }
  return btoa(binary);
}

/**
 * Los importadores antiguos guardaron algunos documentos vinculados como
 * objeto suelto. Se aceptan ambos formatos sin alterar la plantilla oficial.
 */
function listaDocumentos(valor) {
  if (Array.isArray(valor)) return valor.filter(Boolean);
  if (valor && typeof valor === "object") return [valor];
  return [];
}

/**
 * Extrae todas las imágenes incrustadas dentro del archivo Excel (.xlsx)
 * y las asocia a sus respectivas hojas mediante el análisis de relaciones OpenXML.
 */
export function extraerImagenesDeLibroExcel(arrayBuffer) {
  const imagenesPorHoja = {};
  const todasLasImagenes = [];
  try {
    const unzipped = fflate.unzipSync(new Uint8Array(arrayBuffer));
    const decoder = new TextDecoder("utf-8");

    const mediaFiles = {};
    Object.keys(unzipped).forEach(path => {
      const pLower = path.toLowerCase();
      if (pLower.startsWith("xl/media/") || pLower.includes("/media/") || /\.(png|jpe?g|webp|bmp|gif|svg)$/i.test(pLower)) {
        const u8 = unzipped[path];
        if (u8 && u8.length > 0) {
          let mime = "image/png";
          if (pLower.endsWith(".jpg") || pLower.endsWith(".jpeg")) mime = "image/jpeg";
          else if (pLower.endsWith(".gif")) mime = "image/gif";
          else if (pLower.endsWith(".webp")) mime = "image/webp";
          else if (pLower.endsWith(".bmp")) mime = "image/bmp";
          else if (pLower.endsWith(".svg")) mime = "image/svg+xml";

          const baseName = path.split("/").pop();
          const dataUrl = `data:${mime};base64,${uint8ArrayToBase64(u8)}`;
          mediaFiles[path] = dataUrl;
          mediaFiles[baseName] = dataUrl;
          todasLasImagenes.push(dataUrl);
        }
      }
    });

    if (todasLasImagenes.length === 0) {
      return { imagenesPorHoja: {}, todasLasImagenes: [] };
    }

    const wbXmlPath = Object.keys(unzipped).find(k => k.toLowerCase() === "xl/workbook.xml");
    const wbRelsPath = Object.keys(unzipped).find(k => k.toLowerCase() === "xl/_rels/workbook.xml.rels");

    const rIdToSheetName = {};
    const sheetFileToSheetName = {};

    if (wbXmlPath && unzipped[wbXmlPath]) {
      const wbXml = decoder.decode(unzipped[wbXmlPath]);
      const sheetRegex = /<sheet[^>]+name="([^"]+)"[^>]+(?:r:id|id)="([^"]+)"/gi;
      let m;
      while ((m = sheetRegex.exec(wbXml)) !== null) {
        rIdToSheetName[m[2]] = m[1];
      }
      const sheetRegexInv = /<sheet[^>]+(?:r:id|id)="([^"]+)"[^>]+name="([^"]+)"/gi;
      while ((m = sheetRegexInv.exec(wbXml)) !== null) {
        rIdToSheetName[m[1]] = m[2];
      }
    }

    if (wbRelsPath && unzipped[wbRelsPath]) {
      const wbRels = decoder.decode(unzipped[wbRelsPath]);
      const relRegex = /<Relationship[^>]+Id="([^"]+)"[^>]+Target="([^"]+)"/gi;
      let m;
      while ((m = relRegex.exec(wbRels)) !== null) {
        const rId = m[1];
        let target = m[2];
        const sheetName = rIdToSheetName[rId];
        if (sheetName) {
          target = target.replace(/^\/?(xl\/)?/, "xl/");
          sheetFileToSheetName[target] = sheetName;
          sheetFileToSheetName[target.split("/").pop()] = sheetName;
        }
      }
    }

    const drawingToSheetName = {};
    Object.keys(unzipped).forEach(path => {
      const pLower = path.toLowerCase();
      if (pLower.includes("worksheets/_rels/") && pLower.endsWith(".xml.rels")) {
        const sheetXmlBase = path.split("/").pop().replace(".rels", "");
        const sheetName = sheetFileToSheetName[sheetXmlBase] || sheetFileToSheetName["xl/worksheets/" + sheetXmlBase];

        const relsContent = decoder.decode(unzipped[path]);
        const drawRegex = /<Relationship[^>]+Type="[^"]*drawing"[^>]+Target="([^"]+)"/gi;
        let dm;
        while ((dm = drawRegex.exec(relsContent)) !== null) {
          const drawTarget = dm[1].split("/").pop();
          if (sheetName) {
            drawingToSheetName[drawTarget] = sheetName;
          }
        }
      }
    });

    const drawingRels = {};
    Object.keys(unzipped).forEach(path => {
      const pLower = path.toLowerCase();
      if (pLower.includes("drawings/_rels/") && pLower.endsWith(".xml.rels")) {
        const drawBase = path.split("/").pop().replace(".rels", "");
        drawingRels[drawBase] = {};
        const sheetName = drawingToSheetName[drawBase];

        const relsContent = decoder.decode(unzipped[path]);
        const imgRegex = /<Relationship[^>]+Id="([^"]+)"[^>]+(?:Type="[^"]*image"[^>]+)?Target="([^"]+)"/gi;
        let im;
        while ((im = imgRegex.exec(relsContent)) !== null) {
          const rId = im[1];
          const mediaBase = im[2].split("/").pop();
          const dataUrl = mediaFiles[mediaBase];
          if (dataUrl) {
            drawingRels[drawBase][rId] = dataUrl;
            if (sheetName) {
              if (!imagenesPorHoja[sheetName]) imagenesPorHoja[sheetName] = [];
              if (!imagenesPorHoja[sheetName].includes(dataUrl)) {
                imagenesPorHoja[sheetName].push(dataUrl);
              }
            }
          }
        }
      }
    });

    const imagenesPorFila = {};
    Object.keys(unzipped).forEach(path => {
      const pLower = path.toLowerCase();
      if (pLower.startsWith("xl/drawings/") && pLower.endsWith(".xml") && !pLower.includes("_rels/")) {
        const drawBase = path.split("/").pop();
        const sheetName = drawingToSheetName[drawBase];
        if (!sheetName || !drawingRels[drawBase]) return;

        if (!imagenesPorFila[sheetName]) imagenesPorFila[sheetName] = {};

        const drawContent = decoder.decode(unzipped[path]);
        const anchorRegex = /<xdr:(?:twoCellAnchor|oneCellAnchor)[^>]*>([\s\S]*?)<\/xdr:(?:twoCellAnchor|oneCellAnchor)>/gi;
        let am;
        while ((am = anchorRegex.exec(drawContent)) !== null) {
          const block = am[1];
          const rowMatch = /<xdr:from>[\s\S]*?<xdr:row>(\d+)<\/xdr:row>/i.exec(block);
          const blipMatch = /<a:blip[^>]+(?:r:embed|embed)="([^"]+)"/i.exec(block);
          if (rowMatch && blipMatch) {
            const rowIndex = parseInt(rowMatch[1], 10);
            const rId = blipMatch[1];
            const dataUrl = drawingRels[drawBase][rId];
            if (dataUrl) {
              imagenesPorFila[sheetName][rowIndex] = dataUrl;
            }
          }
        }
      }
    });

    // Soporte para imágenes de celda (Modern Excel 365)
    const cellImagesRelsPath = Object.keys(unzipped).find(k => k.toLowerCase() === "xl/_rels/cellimages.xml.rels");
    if (cellImagesRelsPath && unzipped[cellImagesRelsPath]) {
      const cRels = decoder.decode(unzipped[cellImagesRelsPath]);
      const imgReg = /<Relationship[^>]+Id="([^"]+)"[^>]+Target="([^"]+)"/gi;
      let m;
      while ((m = imgReg.exec(cRels)) !== null) {
        const mediaBase = m[2].split("/").pop();
        if (mediaFiles[mediaBase]) {
          const u = mediaFiles[mediaBase];
          if (!todasLasImagenes.includes(u)) todasLasImagenes.push(u);
        }
      }
    }

    // Fallback: si no se asociaron imágenes por relaciones exactas o el libro tiene hojas de Ficha Técnica
    if (Object.keys(imagenesPorHoja).length === 0 && todasLasImagenes.length > 0) {
      const sheetNames = Object.values(rIdToSheetName);
      const sheetFicha = sheetNames.find(s => identificarTipoAnexo(s) === "anexo_5" || /ficha/i.test(s));
      if (sheetFicha) {
        imagenesPorHoja[sheetFicha] = [...todasLasImagenes];
      } else if (sheetNames.length === 1) {
        imagenesPorHoja[sheetNames[0]] = [...todasLasImagenes];
      }
    }

    return { imagenesPorHoja, imagenesPorFila, todasLasImagenes };
  } catch (err) {
    console.warn("extraerImagenesDeLibroExcel error:", err);
    return { imagenesPorHoja: {}, imagenesPorFila: {}, todasLasImagenes: [] };
  }
}

/**
 * Exporta la matriz consolidada del inventario con el formato normativo R.M. N° 0129/2026:
 * portada con criterios de baja (Tabla 13), inventario oficial (Anexo 3 / Tabla 12),
 * evaluación de baja por equipo y resumen estadístico.
 *
 * El libro se construye en OpenXML puro para conservar estilos, anchos, autofiltro
 * y configuración de impresión (SheetJS community no escribe estilos).
 */
export function exportarMatrizConsolidadaExcel(opciones = {}) {
  const { grupo = "", area = "", sufijoArchivo = "" } = opciones || {};
  let equipos = getEquipos();

  if (area) {
    equipos = equipos.filter(eq => (extraerAreaEquipo(eq) || "Sin área asignada") === area);
  }
  if (grupo) {
    equipos = equipos.filter(eq => (eq.grupo_prioridad || "") === grupo);
  }

  // Copia ligera: el cálculo automático se usa solo para el reporte y no se persiste.
  const equiposParaReporte = equipos.map(eq => ({
    ...eq,
    _autoCalc: calcularRebAutomaticoEquipo(eq)
  }));

  const nombreArchivo = sufijoArchivo
    ? `Consolidado_REB_${sufijoArchivo}.xlsx`
    : "";

  return descargarConsolidadoOficial({
    equipos: equiposParaReporte,
    grupo,
    area,
    nombreArchivo
  });
}

/** Exportación patrimonial separada: no modifica los valores ni las fórmulas REB. */
export function exportarResumenDepreciacionExcel() {
  const equipos = getEquipos();
  const fechaCalculo = new Date();
  const fechaArchivo = fechaCalculo.toISOString().slice(0, 10);
  const filas = [
    ["RESUMEN PATRIMONIAL COMPLEMENTARIO — DEPRECIACIÓN REFERENCIAL"],
    ["Referencia", "D.S. 24051 — Equipos e instalaciones: 12,50% anual"],
    ["Fecha de cálculo", fechaCalculo.toLocaleDateString("es-BO")],
    ["Nota", "Estimación lineal. No altera CA ni interviene en las fórmulas REB; no equivale a valor de mercado o tasación. Mínimo Bs. 1 con CA positivo."],
    [],
    ["Código institucional", "Equipo", "Área / Servicio", "CA original (Bs)", "Coeficiente anual", "Depreciación anual estimada (Bs)", "Base de fecha", "Fecha base", "Años completos", "Depreciación acumulada estimada (Bs)", "Valor neto estimado al cálculo (Bs)"]
  ];

  equipos.forEach(eq => {
    const dep = calcularValorDepreciadoEquipo(eq, fechaCalculo);
    filas.push([
      eq.codigo_institucional || eq.codigo_patrimonial || eq.codigo_biomedico || eq.codigo || "",
      eq.nombre || "",
      extraerAreaEquipo(eq) || eq.servicio_clinico || eq.ubicacion || "",
      dep.costo > 0 ? dep.costo : "",
      dep.tasa,
      dep.costo > 0 ? dep.depreciacionAnual : "",
      dep.fuente || "",
      dep.fechaBase || "",
      dep.anios == null ? "" : dep.anios,
      dep.depreciacionAcumulada == null ? "" : dep.depreciacionAcumulada,
      dep.valor == null ? "" : dep.valor
    ]);
  });

  const hoja = XLSX.utils.aoa_to_sheet(filas);
  hoja["!cols"] = [
    { wch: 22 }, { wch: 38 }, { wch: 32 }, { wch: 18 }, { wch: 18 },
    { wch: 30 }, { wch: 32 }, { wch: 16 }, { wch: 16 }, { wch: 34 }, { wch: 35 }
  ];
  const filaCabecera = 5; // índice cero-based; la hoja tiene 5 filas introductorias
  for (let r = filaCabecera + 1; r < filas.length; r++) {
    for (const c of [3, 5, 9, 10]) {
      const celda = hoja[XLSX.utils.encode_cell({ r, c })];
      if (celda && typeof celda.v === "number") celda.z = '"Bs. "#,##0.00';
    }
    const tasa = hoja[XLSX.utils.encode_cell({ r, c: 4 })];
    if (tasa) tasa.z = "0.00%";
  }
  if (equipos.length) {
    hoja["!autofilter"] = { ref: `A${filaCabecera + 1}:K${filas.length}` };
  }
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, hoja, "Depreciación referencial");
  XLSX.writeFile(libro, `Resumen_Depreciacion_Activos_Fijos_${fechaArchivo}.xlsx`);
  return equipos.length;
}

export function exportarAnexo3Excel() {
  const equipos = getEquipos();
  const fecha = new Date().toISOString().slice(0, 10);
  const meta = MAPA_HOJAS_OFICIALES.anexo_3;
  const celdas = celdasDelAnexoOficial("anexo_3", equipos, equipos[0] || null);
  const bytes = construirLibroOficial({ [meta.sheet]: celdas }, { soloHoja: meta.sheet });
  descargarLibroOficial(bytes, `Anexo_3_Inventario_Tecnico_Oficial_${fecha}.xlsx`);
  return { nombre: meta.titulo };
}

export async function leerArchivoExcel(file) {
  return new Promise((resolve, reject) => {
    if (!file) {
      return reject(new Error("No se proporcionó ningún archivo para leer."));
    }
    if (file.name && file.name.startsWith("~$")) {
      return reject(new Error(`"${file.name}" es un archivo temporal de bloqueo de Excel. Por favor cierre Excel o elija el archivo original (.xlsx).`));
    }
    if (file.size === 0) {
      return reject(new Error(`El archivo "${file.name}" está vacío (0 bytes).`));
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const buffer = e.target.result;
        let wb;
        try {
          wb = XLSX.read(new Uint8Array(buffer), { type: "array", cellDates: true });
        } catch (readErr) {
          try {
            wb = XLSX.read(buffer, { type: "binary", cellDates: true });
          } catch (_) {
            throw readErr;
          }
        }

        const sheetList = wb?.SheetNames || wb?.sheetNames || (wb?.Sheets ? Object.keys(wb.Sheets) : []);
        if (!wb || !sheetList || !sheetList.length) {
          throw new Error(`El libro Excel "${file.name}" no contiene hojas de cálculo legibles.`);
        }
        wb.SheetNames = sheetList;

        // Extraer imágenes y asociarlas a las hojas
        let imagenesInfo = { imagenesPorHoja: {}, todasLasImagenes: [] };
        try {
          imagenesInfo = extraerImagenesDeLibroExcel(buffer);
        } catch (_) {}
        wb._imagenesPorHoja = imagenesInfo.imagenesPorHoja;
        wb._imagenesPorFila = imagenesInfo.imagenesPorFila || {};
        wb._todasLasImagenes = imagenesInfo.todasLasImagenes;

        const hojas = {};
        const tablasHtml = {};
        sheetList.forEach(name => {
          const ws = wb.Sheets[name];
          if (ws) {
            hojas[name] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });
            tablasHtml[name] = XLSX.utils.sheet_to_html(ws);
          }
        });
        resolve({
          sheetNames: sheetList,
          SheetNames: sheetList,
          Sheets: wb.Sheets,
          hojas,
          tablasHtml,
          workbook: wb,
          imagenesPorHoja: imagenesInfo.imagenesPorHoja,
          imagenesPorFila: imagenesInfo.imagenesPorFila || {},
          todasLasImagenes: imagenesInfo.todasLasImagenes
        });
      } catch (err) {
        reject(err);
      }
    };
    reader.onerror = () => reject(new Error(`No se pudo leer el archivo "${file.name}" desde el disco.`));
    reader.readAsArrayBuffer(file);
  });
}

/** Convierte filas de una planilla importada en el mapa de celdas del exportador. */
function mapaDeFilas(filas) {
  const celdas = {};
  (filas || []).forEach((fila, i) => {
    if (!Array.isArray(fila)) return;
    fila.forEach((valor, j) => {
      if (valor === null || valor === undefined || valor === "") return;
      celdas[XLSX.utils.encode_cell({ r: i, c: j })] = {
        v: valor instanceof Date ? normalizarFechaISO(valor, { modoFecha: true }) : valor,
        t: valor instanceof Date ? "d" : (typeof valor === "number" ? "n" : "s")
      };
    });
  });
  return celdas;
}

export function exportarHojaActivaExcel(nombreHoja, filas, claveAnexo = null, equipo = null) {
  const fecha = new Date().toISOString().slice(0, 10);

  // Si la hoja visible corresponde a un anexo oficial, se exporta sobre la
  // plantilla normativa original con los mismos datos que muestra el visor.
  const meta = claveAnexo ? MAPA_HOJAS_OFICIALES[claveAnexo] : null;
  if (meta) {
    const equipos = getEquipos();
    const eqResuelto = equipo
      || (claveAnexo === "anexo_5" ? equipoDeFilasAnexo5(filas) : null)
      || equipos[0]
      || null;
    const celdas = celdasDelAnexoOficial(claveAnexo, equipos, eqResuelto);
    const foto = claveAnexo === "anexo_5" ? fotoDelEquipo(eqResuelto) : null;
    const bytes = construirLibroOficial(
      { [meta.sheet]: celdas },
      {
        soloHoja: meta.sheet,
        preservarDistribucion: true,
        imagenes: foto ? { [meta.sheet]: foto } : {}
      }
    );
    descargarLibroOficial(bytes, `${meta.slug}_${fecha}.xlsx`);
    return;
  }

  if (!filas || !filas.length) return;
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(filas);
  const safeName = (nombreHoja || "Hoja_Exportada").replace(/[:\\/?*\[\]]/g, "_").slice(0, 31);
  XLSX.utils.book_append_sheet(wb, ws, safeName);
  XLSX.writeFile(wb, `${safeName}_${fecha}.xlsx`);
}

function construirFilasAnexo3EnVivo(equipos) {
  const headers = [
    "Nº", "CÓDIGO INSTITUCIONAL", "EMPRESA PROVEEDORA", "NOMBRE DE EQUIPO", "MARCA",
    "MODELO", "Nº DE SERIE", "PAÍS DE FABRICACIÓN", "ESTADO DE FUNCIONAMIENTO",
    "ESTADO DE USO", "UBICACIÓN", "COSTO DE COMPRA", "AÑO DE FABRICACIÓN", "TIEMPO DE VIDA ÚTIL"
  ];
  const rows = equipos.map((eq, idx) => [
    idx + 1,
    eq.codigo_institucional || eq.codigo_patrimonial || "",
    eq.fabricante || "",
    eq.nombre || "",
    eq.fabricante || "",
    eq.modelo || "",
    eq.serie || "",
    eq.pais_fabricacion || "",
    eq.estado_operativo || "A: Operativo",
    eq.estado_uso || "1: Operativo en uso",
    eq.ubicacion || "",
    parsearCostoMoneda(eq.costo_adquisicion),
    obtenerAnoFabricacionNumero(eq),
    eq.vida_util_estimada || 10
  ]);
  return [headers, ...rows];
}

function construirFilasIndicadoresAnexo8(equipos) {
  const total = equipos.length;
  const opCount = equipos.filter(e => !String(e.estado_operativo || "").toUpperCase().match(/C:|INOPER|BAJA|MALO/)).length;
  const g1 = equipos.filter(e => e.grupo_prioridad === "G1").length;
  const g2 = equipos.filter(e => e.grupo_prioridad === "G2").length;
  const g3 = equipos.filter(e => e.grupo_prioridad === "G3").length;
  const g4 = equipos.filter(e => e.grupo_prioridad === "G4").length;
  const conAnexos = equipos.filter(e => e.documentos_vinculados && (
    e.documentos_vinculados.ficha_tecnica ||
    e.documentos_vinculados.hoja_vida ||
    (e.documentos_vinculados.contratos || []).length > 0 ||
    (e.documentos_vinculados.repuestos || []).length > 0 ||
    (e.documentos_vinculados.ordenes_servicio || []).length > 0
  )).length;
  const invTotal = equipos.reduce((acc, e) => acc + parsearCostoMoneda(e.costo_adquisicion), 0);
  const avgEdad = total > 0
    ? (equipos.reduce((acc, e) => acc + obtenerAntiguedadNumero(e), 0) / total).toFixed(1)
    : "0.0";
  const pct = (n) => total > 0 ? `${((n / total) * 100).toFixed(1)}%` : "0.0%";

  return [
    ["ANEXO 8 — INDICADORES DE GESTIÓN DE EQUIPAMIENTO MÉDICO (R.M. N° 0129/2026 / UGEM)"],
    ["Fecha de corte:", new Date().toLocaleDateString("es-BO"), "Hospital:", "Hospital del Niño / UGEM"],
    [],
    ["Indicador", "Valor Actual", "Proporción / Referencia", "Observación Normativa"],
    ["Total de equipos biomédicos registrados", total, "100.0%", "Inventario Técnico (Anexo 3)"],
    ["Equipos en condición operativa", opCount, pct(opCount), "Disponibilidad clínica del parque"],
    ["Equipos Grupo 1 (Reemplazo urgente REB > 1.0)", g1, pct(g1), "Prioridad inmediata de reposición"],
    ["Equipos Grupo 2 (Reemplazo a 1 año)", g2, pct(g2), "Incluir en presupuesto anual"],
    ["Equipos Grupo 3 (Condiciones aceptables — 2 años)", g3, pct(g3), "Mantenimiento preventivo programado"],
    ["Equipos Grupo 4 (Buenas condiciones — 4 años)", g4, pct(g4), "Parque tecnológico óptimo"],
    ["Equipos con anexos técnicos vinculados", conAnexos, pct(conAnexos), "Trazabilidad documental UGEM"],
    ["Antigüedad promedio del parque (años)", Number(avgEdad), "ER promedio", "Respecto al año de fabricación"],
    ["Valor patrimonial acumulado CA (Bs.)", Math.round(invTotal), "Bolivianos", "Base de valoración de inventario"]
  ];
}

function setCelda(ws, ref, val, tipo) {
  if (!ws) return;
  if (val === null || val === undefined) val = "";
  const esFecha = tipo === "fecha" || tipo === "d" || val instanceof Date;
  const v = esFecha ? normalizarFechaISO(val, { modoFecha: true }) : val;
  const t = esFecha ? "d" : (tipo || (typeof val === "number" ? "n" : "s"));
  ws[ref] = { v, t };
}

function actualizarRangoHoja(ws) {
  if (!ws) return;
  const keys = Object.keys(ws).filter(k => !k.startsWith("!"));
  let minR = Infinity, maxR = -1, minC = Infinity, maxC = -1;
  keys.forEach(k => {
    const d = XLSX.utils.decode_cell(k);
    if (d.r < minR) minR = d.r;
    if (d.r > maxR) maxR = d.r;
    if (d.c < minC) minC = d.c;
    if (d.c > maxC) maxC = d.c;
  });
  if (maxR >= 0) {
    ws["!ref"] = XLSX.utils.encode_range({ s: { r: minR, c: minC }, e: { r: maxR, c: maxC } });
  }
}

/** Mapa clave de anexo -> nombre exacto de hoja del libro normativo. */
export const MAPA_HOJAS_OFICIALES = {
  anexo_3: { sheet: "Anexo 3-Inventario técnico", titulo: "Anexo 3 — Inventario Técnico", slug: "ANEXO_3_INVENTARIO_TECNICO" },
  anexo_4: { sheet: "Anexo 4-Inventario rep. y acc.", titulo: "Anexo 4 — Repuestos y Accesorios", slug: "ANEXO_4_REPUESTOS_ACCESORIOS" },
  anexo_5: { sheet: "Anexo 5-Ficha técnica", titulo: "Anexo 5 — Ficha Técnica", slug: "ANEXO_5_FICHA_TECNICA" },
  anexo_6: { sheet: "Anexo 6-Orden de serv", titulo: "Anexo 6 — Orden de Servicio", slug: "ANEXO_6_ORDEN_SERVICIO" },
  anexo_7: { sheet: "Anexo 7-Hoja de vida", titulo: "Anexo 7 — Hoja de Vida", slug: "ANEXO_7_HOJA_VIDA" },
  anexo_8: { sheet: "Anexo 8-Indicadores", titulo: "Anexo 8 — Indicadores de Gestión", slug: "ANEXO_8_INDICADORES_GESTION" },
  anexo_9: { sheet: "Anexo 9-Control contratos", titulo: "Anexo 9 — Control de Contratos", slug: "ANEXO_9_CONTROL_CONTRATOS" },
  anexo_10: { sheet: "Anexo 10-Prot. Preventivo", titulo: "Anexo 10 — Protocolo Preventivo", slug: "ANEXO_10_PROTOCOLO_PREVENTIVO" },
  anexo_11: { sheet: "Anexo 11-Prot. Cuid diario", titulo: "Anexo 11 — Protocolo de Cuidado Diario", slug: "ANEXO_11_CUIDADO_DIARIO" },
  anexo_15: { sheet: "Anexo 15-Registro de uso", titulo: "Anexo 15 — Registro de Uso", slug: "ANEXO_15_REGISTRO_USO" }
};

/** Localiza el equipo de una ficha importada buscando sus identificadores en las filas. */
function equipoDeFilasAnexo5(filas) {
  const texto = (filas || []).flat().map(v => String(v ?? "")).join(" ").toLowerCase();
  if (!texto.trim()) return null;
  return getEquipos().find(eq => {
    return [eq.codigo_institucional, eq.codigo_patrimonial, eq.serie, eq.nombre]
      .filter(Boolean)
      .map(v => String(v).trim().toLowerCase())
      .some(v => v.length >= 4 && texto.includes(v));
  }) || null;
}

/**
 * Devuelve la fotografía del equipo desde cualquiera de las ubicaciones en que
 * la aplicación la persiste (campo directo o documento vinculado).
 */
export function fotoDelEquipo(equipo) {
  return fotoPrincipalEquipo(equipo);
}

/**
 * Ejecuta el llenador correspondiente sobre un "worksheet virtual" y devuelve
 * el mapa de celdas que se inyectará en el XML original de la plantilla.
 */
export function celdasDelAnexoOficial(claveAnexo, equipos, equipoActivo, opciones = {}) {
  const ws = {};
  switch (claveAnexo) {
    case "anexo_3": rellenarHojaOficialAnexo3(ws, equipos); break;
    case "anexo_4": rellenarHojaOficialAnexo4(ws, equipos); break;
    case "anexo_5": rellenarHojaOficialAnexo5(ws, equipoActivo); break;
    case "anexo_6": rellenarHojaOficialAnexo6(ws, equipoActivo, opciones); break;
    case "anexo_7": rellenarHojaOficialAnexo7(ws, equipoActivo); break;
    case "anexo_8": rellenarHojaOficialAnexo8(ws, equipos); break;
    case "anexo_9": rellenarHojaOficialAnexo9(ws, equipos); break;
    case "anexo_10": rellenarHojaOficialAnexo10(ws, equipoActivo); break;
    case "anexo_11": rellenarHojaOficialAnexo11(ws, equipoActivo); break;
    case "anexo_15": rellenarHojaOficialAnexo15(ws, equipoActivo); break;
    default: break;
  }
  return celdasDeWorksheetVirtual(ws);
}

function rellenarHojaOficialAnexo5(ws, equipo) {
  if (!ws || !equipo) return;
  const docs = equipo.documentos_vinculados || {};
  const ft = docs.ficha_tecnica || {};
  const area = extraerAreaEquipo(equipo) || equipo.servicio_clinico || equipo.ubicacion || "Hospitalario";
  const cod = equipo.codigo_institucional || equipo.codigo_patrimonial || String(equipo.id || "");
  const anoFab = obtenerAnoFabricacionNumero(equipo);
  const antig = obtenerAntiguedadNumero(equipo);
  const vidaUtil = Number(equipo.vida_util_estimada) || resolverVidaUtilOficial(equipo.nombre) || 10;
  const costo = parsearCostoMoneda(equipo.costo_adquisicion);

  // Hospital & versión
  setCelda(ws, "E7", "HOSPITAL UNIVERSITARIO UNIVALLE");
  setCelda(ws, "N7", "1.0");
  setCelda(ws, "N8", normalizarFechaISO(new Date(), { modoFecha: true }));

  // Información general y técnica
  setCelda(ws, "E10", equipo.nombre || "Equipo Médico");
  setCelda(ws, "N10", equipo.organismo_financiador || "Recursos Propios Hospitalarios");
  setCelda(ws, "E11", equipo.pais_fabricacion || ft.pais || "No especificado");
  setCelda(ws, "N11", equipo.modalidad_adquisicion || "Compra Directa Institucional");
  setCelda(ws, "E12", equipo.fabricante || "N/D");
  setCelda(ws, "N12", normalizarFechaISO(
    equipo.fecha_instalacion || equipo.fecha_adquisicion || equipo.fecha_recepcion,
    { modoFecha: true }
  ) || "Verificar en archivo");
  setCelda(ws, "E13", equipo.modelo || "N/D");
  setCelda(ws, "N13", area);
  setCelda(ws, "E14", equipo.serie || "S/N");
  setCelda(ws, "N14", costo, "n");
  setCelda(ws, "E15", cod);
  // La plantilla aplica formato de moneda a esta celda: escribir el año como
  // número lo convertiría en un valor monetario. Como texto se muestra íntegro.
  setCelda(ws, "N15", anoFab ? String(anoFab) : "N/D");
  setCelda(ws, "E16", equipo.estado_garantia || (antig > 1 ? "Expirada" : "Vigente"));
  setCelda(ws, "N16", vidaUtil, "n");

  // Especificaciones técnicas
  setCelda(ws, "D18", ft.voltaje || "220 V");
  setCelda(ws, "J18", ft.potencia || "Standard");
  setCelda(ws, "D19", ft.corriente || "Standard");
  setCelda(ws, "J19", ft.frecuencia || "50 / 60 Hz");
  setCelda(ws, "D20", ft.bateria || "Alimentación eléctrica red AC / Batería interna");
  setCelda(ws, "C23", ft.accesorios || "Cables de poder, sensores, conectores y accesorios estándar");

  // Existencia de información técnica & frecuencias
  setCelda(ws, "F26", "X"); // Manual de operación SI
  setCelda(ws, "F27", "X"); // Manual técnico SI
  setCelda(ws, "K26", "X"); // Frecuencia de uso diario
  
  // Frecuencia de mantenimiento según grupo REB
  const grupo = (equipo.grupo_prioridad || "").toUpperCase();
  if (grupo === "G1") setCelda(ws, "O27", "X"); // Cuatrimestral
  else if (grupo === "G2") setCelda(ws, "O28", "X"); // Semestral
  else setCelda(ws, "O29", "X"); // Anual

  // Proveedor
  setCelda(ws, "E31", equipo.empresa_proveedora || equipo.fabricante || "Proveedor / Fabricante Autorizado");
  setCelda(ws, "N31", ft.telefono || "N/D");
  setCelda(ws, "E32", ft.contacto || "Servicio Técnico Oficial");
  setCelda(ws, "N32", ft.email || "soporte.tecnico@equiposmedicos.com");
  setCelda(ws, "E33", ft.direccion || "Av. América / Sede Central");
  setCelda(ws, "N33", ft.web || "www.soporte-biomedico.com");

  // Observaciones y firmas
  const rebStr = equipo.reb_resultado != null ? Number(equipo.reb_resultado).toFixed(4) : "—";
  setCelda(ws, "B35", `Índice REB: ${rebStr} | Clasificación: ${equipo.grupo_prioridad || "G1"}. Decisión técnica: ${equipo.prioridad_accion || "Evaluación continua"}. ${equipo.observaciones || ""}`);
  setCelda(ws, "B37", "Ing. Biomédico Responsable UGEM");
  setCelda(ws, "G37", "Jefatura de Mantenimiento Hospitalario");
  setCelda(ws, "N37", "Dirección Administrativa Hospitalaria");
}

function rellenarHojaOficialAnexo6(ws, equipo, opciones = {}) {
  if (!ws || !equipo) return;
  const docs = equipo.documentos_vinculados || {};
  const ordenes = listaDocumentos(docs.ordenes_servicio);
  const ordenId = opciones.ordenId || opciones.registroId;
  const otActiva = (ordenId
    ? ordenes.find(o => String(o.id || o._registroId || o.numero_orden || o.numero) === String(ordenId))
    : null) || ordenes[0] || {};
  const area = extraerAreaEquipo(equipo) || equipo.servicio_clinico || equipo.ubicacion || "Hospitalario";
  const cod = equipo.codigo_institucional || equipo.codigo_patrimonial || String(equipo.id || "");
  const fechaHoy = normalizarFechaISO(new Date(), { modoFecha: true });

  const numOt = otActiva.numero || `OT-${cod || "001"}`;
  setCelda(ws, "J8", `Nº ${numOt}`);
  setCelda(ws, "B10", `      UBICACIÓN: ${area.padEnd(35, " ")} FECHA: ${fechaHoy}   HORA: 08:30`);
  setCelda(ws, "B12", `      NOMBRE DE QUIEN REPORTA: Personal de Turno / Operador Clínico — Servicio de ${area}`);
  setCelda(ws, "B14", `      NOMBRE DEL EQUIPO: ${equipo.nombre || ""}       MARCA: ${equipo.fabricante || "N/D"}`);
  setCelda(ws, "B16", `      MODELO: ${equipo.modelo || "N/D"}       SERIE: ${equipo.serie || "S/N"}       CÓDIGO: ${cod}`);
  setCelda(ws, "B18", `      DESCRIPCIÓN DEL PROBLEMA: ${otActiva.descripcion || otActiva.diagnostico || "Solicitud de inspección técnica reglamentaria / Mantenimiento correctivo / Verificación de operatividad UGEM."}`);
  
  // Registro del servicio (datos de la versión capturada cuando existe)
  const fechaServicio = normalizarFechaISO(otActiva.fecha || fechaHoy, { modoFecha: true });
  const resuelto = /no resuelto|pendiente/i.test(otActiva.estado || "") ? false : true;
  const tipoIntervencion = String(otActiva.tipo_mantenimiento || otActiva.tipo || "").toLowerCase();
  const predictivo = /prevent|calibr/i.test(tipoIntervencion);
  setCelda(ws, "B23", `      NOMBRE DEL TÉCNICO/INGENIERO: ${otActiva.tecnico || "Ing. Biomédico Responsable UGEM"}      FECHA: ${fechaServicio}   HORA: 09:15`);
  setCelda(ws, "B25", `      TIPO DE INTERVENCIÓN:    INTERVENCIÓN MENOR [${predictivo ? " " : "X"}]    MTTO PREDICTIVO [${predictivo ? "X" : " "}]   MTTO CORRECTIVO [${predictivo ? " " : "X"}]`);
  setCelda(ws, "B26", `      DESCRIPCIÓN DE TRABAJO REALIZADO: ${otActiva.trabajo_realizado || "Inspección física inicial, verificación de parámetros de calibración y seguridad según R.M. N° 0129/2026."}`);
  setCelda(ws, "B27", `      ${otActiva.pruebas || "Ajuste de conexiones eléctricas, comprobación de alarmas y prueba de funcionamiento con conformidad."} Repuestos: ${otActiva.repuestos || otActiva.repuestos_utilizados || "NINGUNO"}.`);
  setCelda(ws, "B28", `      ¿SE RESOLVIÓ EL PROBLEMA?     SÍ [${resuelto ? "X" : " "}]          NO [${resuelto ? " " : "X"}]`);
  setCelda(ws, "B34", `      ¿CUÁL FUE EL COSTO DE INTERVENCIÓN EN BOLIVIANOS? ${Number(otActiva.costo || 0).toFixed(2)} (Intervención técnica interna UGEM)`);
  setCelda(ws, "B35", `      OBSERVACIONES: ${otActiva.observaciones || "Equipo operativo apto para uso clínico."} Clasificación REB: ${equipo.grupo_prioridad || "G1"}.`);
}

function rellenarHojaOficialAnexo7(ws, equipo) {
  if (!ws || !equipo) return;
  const docs = equipo.documentos_vinculados || {};
  const hv = docs.hoja_vida || {};
  const eventos = Array.isArray(hv.eventos) && hv.eventos.length ? hv.eventos : (
    listaDocumentos(docs.ordenes_servicio).length ? listaDocumentos(docs.ordenes_servicio).map(o => ({
      fecha: o.fecha,
      orden: o.numero,
      tipo: o.tipo || "Mantenimiento Correctivo",
      descripcion: o.descripcion || o.diagnostico,
      responsable: o.responsable || "UGEM",
      observaciones: o.estado || "Conforme"
    })) : []
  );

  const area = extraerAreaEquipo(equipo) || equipo.servicio_clinico || equipo.ubicacion || "General";
  const cod = equipo.codigo_institucional || equipo.codigo_patrimonial || String(equipo.id || "");

  setCelda(ws, "C4", `NOMBRE DEL EQUIPO: ${equipo.nombre || ""}`);
  setCelda(ws, "G4", `MARCA: ${equipo.fabricante || "N/D"}`);
  setCelda(ws, "G6", `MODELO: ${equipo.modelo || "N/D"}`);
  setCelda(ws, "C8", `UBICACIÓN: ${area}`);
  setCelda(ws, "G8", `SERIE: ${equipo.serie || "S/N"}`);

  const lista = eventos.length ? eventos : [
    {
      fecha: normalizarFechaISO(
        equipo.fecha_instalacion || equipo.fecha_adquisicion || equipo.fecha_recepcion,
        { modoFecha: true }
      ) || "2018-05-10",
      orden: `ING-${cod}`,
      tipo: "Instalación / Puesta en Marcha",
      descripcion: "Recepción técnica, inventariación patrimonial y prueba de aceptación clínica conforme.",
      responsable: "Ingeniería Biomédica",
      observaciones: "Operativo"
    },
    {
      fecha: normalizarFechaISO(new Date(), { modoFecha: true }),
      orden: `EVAL-REB`,
      tipo: "Evaluación Técnica REB",
      descripcion: `Evaluación integral según R.M. N° 0129/2026. Índice REB: ${equipo.reb_resultado != null ? Number(equipo.reb_resultado).toFixed(4) : "—"}. Prioridad: ${equipo.grupo_prioridad || "G1"}.`,
      responsable: "UGEM",
      observaciones: equipo.prioridad_accion || "Revisión periódica"
    }
  ];

  lista.slice(0, 12).forEach((ev, idx) => {
    const row = 12 + idx;
    setCelda(ws, `B${row}`, normalizarFechaISO(ev.fecha, { modoFecha: true }) || ev.fecha || "");
    setCelda(ws, `C${row}`, ev.orden || ev.numero || `OT-${idx + 1}`);
    setCelda(ws, `D${row}`, ev.tipo || "Intervención");
    setCelda(ws, `F${row}`, ev.descripcion || "");
    setCelda(ws, `G${row}`, ev.responsable || "UGEM");
    setCelda(ws, `H${row}`, ev.observaciones || "Conforme");
  });
}

function rellenarHojaOficialAnexo10(ws, equipo) {
  if (!ws || !equipo) return;
  const area = extraerAreaEquipo(equipo) || equipo.servicio_clinico || equipo.ubicacion || "General";
  const protocolos = listaDocumentos(equipo.documentos_vinculados?.protocolos);
  const preventivo = protocolos[protocolos.length - 1] || {};
  setCelda(ws, "C4", `NOMBRE DEL EQUIPO: ${equipo.nombre || ""}`);
  setCelda(ws, "D4", `MARCA: ${equipo.fabricante || "N/D"}`);
  setCelda(ws, "D6", `MODELO: ${equipo.modelo || "N/D"}`);
  setCelda(ws, "C10", `UBICACIÓN: ${area}`);
  setCelda(ws, "D10", `SERIE: ${equipo.serie || "S/N"}`);

  // Fila del cronograma anual (fila 7)
  setCelda(ws, "G7", equipo.nombre || "Equipo Médico");
  setCelda(ws, "H7", equipo.fabricante || "");
  setCelda(ws, "I7", equipo.modelo || "");
  setCelda(ws, "J7", equipo.serie || "");

  // Marcar meses programados según grupo REB
  const grupo = (equipo.grupo_prioridad || "").toUpperCase();
  if (grupo === "G1") {
    setCelda(ws, "T7", "X"); // MAR
    setCelda(ws, "AJ7", "X"); // JUL
    setCelda(ws, "AZ7", "X"); // NOV
  } else if (grupo === "G2") {
    setCelda(ws, "X7", "X"); // ABR
    setCelda(ws, "AV7", "X"); // OCT
  } else {
    setCelda(ws, "AF7", "X"); // JUN
  }

  // Ficha inferior de registro de preventivo
  setCelda(ws, "C34", `NOMBRE DEL EQUIPO: ${equipo.nombre || ""}`);
  setCelda(ws, "D34", `MARCA: ${equipo.fabricante || "N/D"}`);
  setCelda(ws, "C36", `FECHA: ${normalizarFechaISO(preventivo.fecha || new Date(), { modoFecha: true })}`);
  setCelda(ws, "D36", `MODELO: ${equipo.modelo || "N/D"}`);
  setCelda(ws, "C39", `UBICACIÓN: ${area}`);
  setCelda(ws, "D39", `SERIE: ${equipo.serie || "S/N"}`);

  // Filas 41 y 42 están vacías en la plantilla oficial: se usan para volcar
  // la versión capturada sin alterar títulos, combinaciones ni leyendas.
  if (preventivo.tipo || preventivo.responsable) {
    setCelda(ws, "C41", `${preventivo.tipo || "Mantenimiento Preventivo"} — Responsable: ${preventivo.responsable || "UGEM"} — Resultado: ${preventivo.resultado || "Conforme"}`);
  }
  if (preventivo.verificaciones || preventivo.observaciones || preventivo.proxima_fecha) {
    setCelda(ws, "C42", `Verificaciones: ${preventivo.verificaciones || "N/D"}. Próxima visita: ${preventivo.proxima_fecha || "N/D"}. ${preventivo.observaciones || ""}`.trim());
  }
}

function rellenarHojaOficialAnexo11(ws, equipo) {
  if (!ws || !equipo) return;
  const area = extraerAreaEquipo(equipo) || equipo.servicio_clinico || equipo.ubicacion || "General";
  setCelda(ws, "C4", `NOMBRE DEL EQUIPO: ${equipo.nombre || ""}`);
  setCelda(ws, "D4", `MARCA: ${equipo.fabricante || "N/D"}`);
  setCelda(ws, "D6", `MODELO: ${equipo.modelo || "N/D"}`);
  setCelda(ws, "C9", `UBICACIÓN: ${area}`);
  setCelda(ws, "D9", `SERIE: ${equipo.serie || "S/N"}`);

  setCelda(ws, "G4", `NOMBRE DEL EQUIPO: ${equipo.nombre || ""}`);
  setCelda(ws, "U4", `MARCA: ${equipo.fabricante || "N/D"}`);
  setCelda(ws, "U6", `MODELO: ${equipo.modelo || "N/D"}`);
  setCelda(ws, "G9", `UBICACIÓN: ${area}`);
  setCelda(ws, "U9", `SERIE: ${equipo.serie || "S/N"}`);
}

function rellenarHojaOficialAnexo15(ws, equipo) {
  if (!ws || !equipo) return;
  const area = extraerAreaEquipo(equipo) || equipo.servicio_clinico || equipo.ubicacion || "General";
  setCelda(ws, "A4", `NOMBRE DEL EQUIPO: ${equipo.nombre || ""}`);
  setCelda(ws, "H4", `MARCA: ${equipo.fabricante || "N/D"}`);
  setCelda(ws, "H6", `MODELO: ${equipo.modelo || "N/D"}`);
  setCelda(ws, "A8", `UBICACIÓN: ${area}`);
  setCelda(ws, "H8", `SERIE: ${equipo.serie || "S/N"}`);

  const registros = listaDocumentos(equipo.documentos_vinculados?.registros_uso);
  const registro = registros[registros.length - 1] || {};
  const fechaHoy = normalizarFechaISO(registro.fecha || new Date(), { modoFecha: true });
  setCelda(ws, "A12", fechaHoy);
  setCelda(ws, "B12", registro.turno === "Tarde" ? "12:00" : registro.turno === "Noche" ? "18:00" : "08:00");
  setCelda(ws, "C12", "X");
  setCelda(ws, "E12", registro.turno === "Tarde" ? "20:00" : registro.turno === "Noche" ? "06:00" : "16:00");
  setCelda(ws, "F12", "X");
  setCelda(ws, "H12", registro.descripcion || "Uso regular en servicio clínico. Sin incidentes ni anomalías.");
  setCelda(ws, "I12", registro.operador || "Personal de Turno");
  setCelda(ws, "J12", registro.estado || (registro.incidentes && registro.incidentes !== "Ninguno" ? `Incidente ${registro.incidentes}` : "Conforme"));
}

function rellenarHojaOficialAnexo3(ws, listaEquipos) {
  if (!ws || !Array.isArray(listaEquipos) || !listaEquipos.length) return;
  listaEquipos.forEach((eq, idx) => {
    const row = 5 + idx;
    const cod = eq.codigo_institucional || eq.codigo_patrimonial || String(eq.id || "");
    const area = extraerAreaEquipo(eq) || eq.servicio_clinico || eq.ubicacion || "General";
    const anoFab = obtenerAnoFabricacionNumero(eq);
    const vidaUtil = Number(eq.vida_util_estimada) || 10;
    const costo = parsearCostoMoneda(eq.costo_adquisicion);

    let estOp = "A: Operativo";
    const rawOp = (eq.estado_operativo || "").toUpperCase();
    if (rawOp.startsWith("B") || rawOp.includes("CORRECTIVO")) estOp = "B: No operativo, necesita mantenimiento correctivo";
    else if (rawOp.startsWith("C") || rawOp.includes("BAJA")) estOp = "C: No operativo, requiere baja";

    let estUso = "1: Operativo en uso";
    const rawUso = (eq.estado_uso || "").toUpperCase();
    if (rawUso.startsWith("2") || rawUso.includes("DESUSO")) estUso = "2: Operativo en desuso";

    setCelda(ws, `B${row}`, idx + 1, "n");
    setCelda(ws, `C${row}`, cod);
    setCelda(ws, `D${row}`, eq.empresa_proveedora || eq.fabricante || "N/D");
    setCelda(ws, `E${row}`, eq.nombre || "");
    setCelda(ws, `F${row}`, eq.fabricante || "N/D");
    setCelda(ws, `G${row}`, eq.modelo || "N/D");
    setCelda(ws, `H${row}`, eq.serie || "S/N");
    setCelda(ws, `J${row}`, eq.pais_fabricacion || "N/D");
    setCelda(ws, `K${row}`, estOp);
    setCelda(ws, `L${row}`, estUso);
    setCelda(ws, `M${row}`, estUso.includes("desuso") ? (eq.motivo_desuso || "Reemplazo pendiente") : "");
    setCelda(ws, `N${row}`, area);
    setCelda(ws, `O${row}`, normalizarFechaISO(
      eq.fecha_recepcion || eq.fecha_instalacion || eq.fecha_adquisicion,
      { modoFecha: true }
    ), "fecha");
    setCelda(ws, `P${row}`, costo, "n");
    // Q4 dice "AÑO DE FABRICACIÓN" pero la plantilla le aplica formato de fecha;
    // si se escribe como número, Excel muestra una fecha inventada. Como texto
    // se conserva el estilo oficial y se muestra el año correcto.
    setCelda(ws, `Q${row}`, anoFab ? String(anoFab) : "");
    setCelda(ws, `R${row}`, vidaUtil, "n");
  });

  // Las notas al pie NO se regeneran: el exportador conserva las filas
  // originales de la norma (con sus estilos 510-518 y combinaciones) y solo
  // las desplaza hacia abajo cuando el número de equipos excede la muestra.
  actualizarRangoHoja(ws);
}

function rellenarHojaOficialAnexo4(ws, listaEquipos) {
  if (!ws) return;
  const repuestos = [];
  (listaEquipos || []).forEach(eq => {
    const cod = eq.codigo_institucional || eq.codigo_patrimonial || "";
    listaDocumentos(eq.documentos_vinculados?.repuestos).forEach(r => {
      repuestos.push({
        proveedor: r.proveedor || eq.fabricante || "N/D",
        nombre: r.nombre || r.descripcion || "Repuesto / Accesorio",
        equipoAsociado: `${cod} — ${eq.nombre || ""}`,
        descripcion: r.descripcion || "Repuesto original",
        parte: r.parte || r.codigo || "S/P",
        marca: r.marca || eq.fabricante || "N/D",
        modelo: r.modelo || eq.modelo || "N/D",
        unidad: r.unidad || "Pza",
        cantidad: Number(r.cantidad) || 1,
        recepcion: r.fecha_recepcion || new Date().toISOString().slice(0, 10),
        vencimiento: r.fecha_vencimiento || "N/A",
        costo: Number(r.costo_compra) || 0,
        anoFab: r.ano_fabricacion || new Date().getFullYear()
      });
    });
  });

  const filas = repuestos.length ? repuestos : [
    {
      proveedor: "Proveedor Autorizado",
      nombre: "Filtro bacteriológico / Batería de respaldo",
      equipoAsociado: "General — Equipos Críticos",
      descripcion: "Repuesto crítico para mantenimiento preventivo",
      parte: "REP-001",
      marca: "Original",
      modelo: "Standard",
      unidad: "Pza",
      cantidad: 5,
      recepcion: normalizarFechaISO(new Date(), { modoFecha: true }),
      vencimiento: "2028-12-31",
      costo: 350,
      anoFab: 2024
    }
  ];

  filas.forEach((r, idx) => {
    const row = 5 + idx;
    setCelda(ws, `A${row}`, idx + 1, "n");
    setCelda(ws, `B${row}`, r.proveedor);
    setCelda(ws, `C${row}`, r.nombre);
    setCelda(ws, `D${row}`, r.equipoAsociado);
    setCelda(ws, `E${row}`, r.descripcion);
    setCelda(ws, `F${row}`, r.parte);
    setCelda(ws, `G${row}`, r.marca);
    setCelda(ws, `H${row}`, r.modelo);
    setCelda(ws, `I${row}`, r.unidad);
    setCelda(ws, `J${row}`, r.cantidad, "n");
    setCelda(ws, `K${row}`, normalizarFechaISO(r.recepcion, { modoFecha: true }), "fecha");
    const vencimientoISO = normalizarFechaISO(r.vencimiento, { modoFecha: true });
    if (vencimientoISO) setCelda(ws, `L${row}`, vencimientoISO, "fecha");
    else setCelda(ws, `L${row}`, r.vencimiento);
    setCelda(ws, `M${row}`, r.costo, "n");
    // Igual que en Anexo 3: la celda de año tiene formato de fecha en la plantilla.
    setCelda(ws, `N${row}`, r.anoFab ? String(r.anoFab) : "");
  });

  // La nota oficial al pie se conserva desde la plantilla original.
  actualizarRangoHoja(ws);
}

function rellenarHojaOficialAnexo9(ws, listaEquipos) {
  if (!ws) return;
  const contratos = [];
  (listaEquipos || []).forEach(eq => {
    const cod = eq.codigo_institucional || eq.codigo_patrimonial || "";
    listaDocumentos(eq.documentos_vinculados?.contratos).forEach(c => {
      contratos.push({
        codigo: cod,
        proveedor: c.empresa || c.proveedor || eq.fabricante || "Empresa Especializada",
        contacto: c.contacto || c.telefono || "777-12345",
        equipo: eq.nombre || "",
        marca: eq.fabricante || "",
        modelo: eq.modelo || "",
        serie: eq.serie || "",
        pais: eq.pais_fabricacion || "N/D",
        ubicacion: extraerAreaEquipo(eq) || eq.ubicacion || "",
        garantia: c.fin_garantia || "Expirada",
        periodo: `${c.fecha_inicio || "2026-01-01"} al ${c.fecha_fin || "2026-12-31"}`,
        tipo: c.tipo_contrato || "Mantenimiento Preventivo y Correctivo Integral",
        costo: Number(c.costo_contrato) || 0,
        observaciones: c.estado || "Vigente"
      });
    });
  });

  const filas = contratos.length ? contratos : [
    {
      codigo: "HOSP-CONTRATO-01",
      proveedor: "Servicio Técnico Oficial Representante",
      contacto: "444-98765",
      equipo: "Equipamiento de Soporte de Vida (UCI / Quirófanos)",
      marca: "Multimarca",
      modelo: "Varios",
      serie: "S/S",
      pais: "Internacional",
      ubicacion: "Áreas Críticas",
      garantia: "Vigente",
      periodo: "Anual 2026",
      tipo: "Mantenimiento Preventivo Especializado",
      costo: 35000,
      observaciones: "Contrato activo con visitas trimestrales programadas"
    }
  ];

  filas.forEach((c, idx) => {
    const row = 5 + idx;
    setCelda(ws, `A${row}`, idx + 1, "n");
    setCelda(ws, `B${row}`, c.codigo);
    setCelda(ws, `C${row}`, c.proveedor);
    setCelda(ws, `D${row}`, c.contacto);
    setCelda(ws, `E${row}`, c.equipo);
    setCelda(ws, `F${row}`, c.marca);
    setCelda(ws, `G${row}`, c.modelo);
    setCelda(ws, `H${row}`, c.serie);
    setCelda(ws, `I${row}`, c.pais);
    setCelda(ws, `J${row}`, c.ubicacion);
    setCelda(ws, `K${row}`, c.garantia);
    setCelda(ws, `L${row}`, c.periodo);
    setCelda(ws, `M${row}`, c.tipo);
    setCelda(ws, `N${row}`, c.costo, "n");
    setCelda(ws, `O${row}`, c.observaciones);
  });

  // La nota oficial al pie se conserva desde la plantilla original.
  actualizarRangoHoja(ws);
}

function rellenarHojaOficialAnexo8(ws, listaEquipos) {
  if (!ws) return;
  // Anexo 8 mantiene las 14 fichas técnicas oficiales ministeriales de indicadores UGEM
}

/**
 * Genera el HTML de previsualización de un anexo oficial usando EXACTAMENTE
 * los mismos datos y el mismo XML que se emplean al exportar a Excel.
 */
export function htmlPrevisualizacionAnexo(claveAnexo, equipo = null) {
  const meta = MAPA_HOJAS_OFICIALES[claveAnexo];
  if (!meta) return "";
  const equipos = getEquipos();
  const eqActivo = equipo || equipos[0] || null;
  const celdas = celdasDelAnexoOficial(claveAnexo, equipos, eqActivo);
  const foto = claveAnexo === "anexo_5" ? fotoDelEquipo(eqActivo) : null;
  return renderizarAnexoOficialHtml(
    { [meta.sheet]: celdas },
    meta.sheet,
    { imagenes: foto ? { [meta.sheet]: foto } : {} }
  );
}

/**
 * Exporta un Anexo oficial de la Norma Nacional R.M. N° 0129/2026 en Excel,
 * idéntico al formato oficial de la norma (con celdas combinadas, títulos ministeriales y leyendas),
 * prellenado con los datos reales del hospital o del equipo seleccionado.
 */
export function exportarAnexoNormativoExcel(claveAnexo, equipo = null, opciones = {}) {
  if (claveAnexo === "anexo_3") return exportarAnexo3Excel();

  const equipos = getEquipos();
  const fecha = new Date().toISOString().slice(0, 10);
  const eqActivo = equipo || equipos[0] || null;
  const codSlug = eqActivo
    ? `_${String(eqActivo.codigo_institucional || eqActivo.codigo_patrimonial || eqActivo.id).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 20)}`
    : "";

  const meta = MAPA_HOJAS_OFICIALES[claveAnexo];
  if (!meta) {
    throw new Error(`Clave de anexo no reconocida: ${claveAnexo}`);
  }

  const celdas = celdasDelAnexoOficial(claveAnexo, equipos, eqActivo, opciones);
  const foto = claveAnexo === "anexo_5" ? fotoDelEquipo(eqActivo) : null;
  const bytes = construirLibroOficial(
    { [meta.sheet]: celdas },
    { soloHoja: meta.sheet, imagenes: foto ? { [meta.sheet]: foto } : {} }
  );
  const esPorEquipo = ["anexo_5", "anexo_6", "anexo_7", "anexo_10", "anexo_11", "anexo_15"].includes(claveAnexo);
  descargarLibroOficial(bytes, `${meta.slug}${esPorEquipo ? codSlug : ""}_${fecha}.xlsx`);
  return { nombre: meta.titulo };
}

/**
 * Exporta el Libro Completo de los 10 Anexos Oficiales R.M. N° 0129/2026 en un solo archivo Excel,
 * conservando byte a byte el diseño ministerial: estilos, tema, combinaciones, anchos y
 * áreas de impresión. Solo se sustituyen los valores de las celdas prellenadas.
 */
export function exportarLibroCompletoAnexosExcel(equipoSeleccionado = null) {
  const equipos = getEquipos();
  const fecha = new Date().toISOString().slice(0, 10);
  const eqActivo = equipoSeleccionado || equipos[0] || null;
  const codSlug = eqActivo
    ? `_${String(eqActivo.codigo_institucional || eqActivo.codigo_patrimonial || eqActivo.id).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 20)}`
    : "";

  const celdasPorHoja = {};
  Object.keys(MAPA_HOJAS_OFICIALES).forEach(clave => {
    const meta = MAPA_HOJAS_OFICIALES[clave];
    celdasPorHoja[meta.sheet] = celdasDelAnexoOficial(clave, equipos, eqActivo);
  });

  const fotoAnexo5 = fotoDelEquipo(eqActivo);
  const bytes = construirLibroOficial(celdasPorHoja, {
    hojaActiva: eqActivo ? MAPA_HOJAS_OFICIALES.anexo_5.sheet : null,
    imagenes: fotoAnexo5 ? { [MAPA_HOJAS_OFICIALES.anexo_5.sheet]: fotoAnexo5 } : {}
  });
  descargarLibroOficial(bytes, `LIBRO_OFICIAL_ANEXOS_RM0129${codSlug}_${fecha}.xlsx`);
  return Object.keys(MAPA_HOJAS_OFICIALES).length;
}

/**
 * Extrae denominación limpia, marca, modelo, serie y país desde descripciones combinadas
 * típicas de inventarios contables / Activos Fijos (VSIAF / SIAF), sin afectar nombres simples.
 */
export function extraerDatosDeDescripcionCombinada(textoRaw) {
  const texto = String(textoRaw || "").replace(/\s+/g, " ").trim();
  if (!texto) return { nombre: "", marca: "", modelo: "", serie: "", pais: "" };

  const tagRegex = /(?:^|[\s.;,])(MARCA|MODELO|MOD\.?|SERIE(?:\s*(?:NO\.?|N[°º]\.?|NUM\.?))?|S\/N|N\/S|PROCEDENCIA|PROC\.?|MADE\s+IN|ORIGEN|PA[IÍ]S(?:\s+DE\s+FABRICACI[OÓ]N)?|COLOR|VOLTAJE|FRECUENCIA|POTENCIA|CORRIENTE|CAPACIDAD|CAP\.?|COMPONENTES?|ACCESORIOS?|BATER[IÍ]A|OBSERVACIONES?|PESO|MEDIDAS?|A[ÑN]O(?:\s+\d{4})?|CON\s+(?:ACCESORIOS|BASE|CARRO|CARRITO|MANOMETRO|MANGO|PEDAL|CUERO|\d+\s+RUEDAS|RUEDAS))\b(?:\s*[:.])?/gi;

  const matches = [];
  let m;
  while ((m = tagRegex.exec(texto)) !== null) {
    const fullMatch = m[0];
    const leadSep = /^[\s.;,]/.test(fullMatch) ? 1 : 0;
    const kwStart = m.index + leadSep;
    const valStart = m.index + fullMatch.length;
    const rawKw = m[1].toUpperCase().replace(/\s+/g, " ").trim();
    let kind = "stop";
    if (rawKw.startsWith("MARCA")) kind = "marca";
    else if (rawKw.startsWith("MODELO") || rawKw.startsWith("MOD")) kind = "modelo";
    else if (rawKw.startsWith("SERIE") || rawKw === "S/N" || rawKw === "N/S") kind = "serie";
    else if (rawKw.startsWith("PROCEDENCIA") || rawKw.startsWith("PROC") || rawKw.startsWith("MADE") || rawKw === "ORIGEN" || rawKw.startsWith("PA")) kind = "pais";
    else if (rawKw.startsWith("CON ")) kind = "con_stop";
    matches.push({ kind, kwStart, valStart, rawKw });
  }

  let nombre = texto;
  let marca = "";
  let modelo = "";
  let serie = "";
  let pais = "";

  const firstSpecOrCore = matches.find(x => x.kind !== "con_stop");
  if (firstSpecOrCore) {
    nombre = texto.slice(0, firstSpecOrCore.kwStart).replace(/[:;,\-\s]+$/, "").trim();
  }

  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i];
    if (cur.kind === "stop" || cur.kind === "con_stop") continue;
    const nextStart = i + 1 < matches.length ? matches[i + 1].kwStart : texto.length;
    let val = texto.slice(cur.valStart, nextStart).replace(/^[\s:.\-]+/, "").replace(/[\s.;,]+$/, "").trim();
    val = val.replace(/\s+\bCON$/i, "").trim();

    if (cur.kind === "marca" && !marca && val) {
      val = val
        .replace(/\s+\bCON\s+(?:BASE|CARRO|CARRITO|ACCESORIOS|MANOMETRO|MANGO|PEDAL|CUERO|\d+\s+RUEDAS|RUEDAS).*$/i, "")
        .replace(/\s+(?:19\d{2}|20\d{2})(?:-(?:19\d{2}|20\d{2}))?.*$/, "")
        .replace(/\s+\b(?:DE\s+\d+\s*(?:LTS?|KG|ML|M3|CUERPOS?)|PLEGABLE|CODIGO\s+\w+).*$/i, "")
        .trim();
      marca = val;
    } else if (cur.kind === "modelo" && !modelo && val) {
      modelo = val;
    } else if (cur.kind === "serie" && !serie && val) {
      serie = val;
    } else if (cur.kind === "pais" && !pais && val) {
      pais = val;
    }
  }

  // Marca entre comillas cuando no existe palabra clave MARCA (ej: TUBO DE OXIGENO "PRAXAIR")
  if (!marca) {
    const searchSrc = nombre || texto;
    const quoteMatch = searchSrc.match(/"([^"]{2,35})"/);
    if (quoteMatch) {
      marca = quoteMatch[1].trim();
      if (nombre) {
        nombre = nombre.replace(quoteMatch[0], " ").replace(/\s+/g, " ").trim();
      }
    }
  }

  if (nombre) {
    nombre = nombre.replace(/^[\s\-:]+/, "").replace(/[\s,;:\-]+$/, "").trim();
  }
  if (!nombre) nombre = texto;

  return { nombre, marca, modelo, serie, pais };
}

/**
 * Analizador técnico unificado para hojas de inventario biomédico (Anexo 3 o matriz propia).
 * Identifica dinámicamente columnas de Código Institucional, Nombre, Marca, Modelo,
 * Serie, Costo de Compra, Antigüedad y Vida Útil sin importar el orden o mayúsculas.
 */
export function parsearHojaInventarioTecnico(ws, sheetName = "Inventario", imagenesFila = {}, imagenesHoja = []) {
  if (!ws) return [];
  const rowsRaw = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "", raw: true });
  const rowsFormatted = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "", raw: false });
  if (!rowsFormatted || rowsFormatted.length < 2) return [];

  // Excluir columnas de correlativo / número de fila (N°, Item, ID simple)
  const rxCorrelativo = /^(\bn\b|\bno\b|\bn°\b|\bnº\b|\bitem\b|\b#\b|\bid\b|\bcorrelativo\b)$/i;

  // Patrones de búsqueda con tolerancia a tildes, mayúsculas y espacios
  const patrones = [
    {
      field: "codigo_institucional",
      rx: [
        /cod.*institucional/,
        /\binstitucional\b/,
        /cod.*patrimonial/,
        /\bpatrimonial\b/,
        /activo.*fijo/,
        /cod.*biomedico/,
        /codigo.*equipo/,
        /\bcodigo\b/
      ]
    },
    {
      field: "nombre",
      rx: [
        /nombre.*equipo/,
        /denominacion.*equipo/,
        /descripcion.*equipo/,
        /nombre/,
        /denominacion/,
        /descripcion/,
        /\bdescrip\w*\b/,
        /\bdetalle\b/,
        /\bglosa\b/,
        /\bequipo\b/
      ]
    },
    {
      field: "marca",
      rx: [
        /\bmarca\b/,
        /\bfabricante\b/
      ]
    },
    {
      field: "proveedor",
      rx: [
        /empresa.*proveedora/,
        /\bproveedor\b/
      ]
    },
    {
      field: "modelo",
      rx: [
        /\bmodelo\b/,
        /\bmod\b/,
        /\bmod\./
      ]
    },
    {
      field: "serie",
      rx: [
        /n.*serie/,
        /num.*serie/,
        /no.*serie/,
        /nro.*serie/,
        /\bserie\b/,
        /\bserial\b/,
        /s\/n/,
        /\bsn\b/,
        /n\/s/
      ]
    },
    {
      field: "costo_adquisicion",
      rx: [
        /costo.*compra/,
        /costo.*adquisicion/,
        /precio.*compra/,
        /costo.*total/,
        /costo.*\(bs\)/,
        /costo.*\[bs\]/,
        /\bcosto\b/,
        /\bprecio\b/,
        /valor.*compra/,
        /valor.*adquisicion/,
        /\bvalor\b/,
        /\bmonto\b/,
        /\bimporte\b/,
        /\bca\b/
      ]
    },
    {
      field: "ubicacion",
      rx: [
        /\bnomofic\b/,
        /nom.*ofic/,
        /\bubicacion\b/,
        /\boficina\b/,
        /\bsala\b/,
        /\barea\b/,
        /\bambiente\b/,
        /servicio.*clinico/,
        /\bservicio\b/,
        /\bdepartamento\b/
      ]
    },
    {
      field: "estado_operativo",
      rx: [
        /estado.*funcionamiento/,
        /\bfuncionamiento\b/,
        /estado.*operativo/,
        /\bcondicion\b/
      ]
    },
    {
      field: "estado_uso",
      rx: [
        /estado.*uso/,
        /\buso\b/
      ]
    },
    {
      field: "ano_fabricacion",
      rx: [
        /ano.*fabricacion/,
        /anio.*fabricacion/,
        /año.*fabricacion/,
        /\bano\b/,
        /\banio\b/,
        /\byear\b/
      ]
    },
    {
      field: "fecha_recepcion",
      rx: [
        /fecha.*recepcion/,
        /fecha.*adquisicion/,
        /fecha.*compra/,
        /\brecepcion\b/,
        /\bfecha\b/
      ]
    },
    {
      field: "vida_util_estimada",
      rx: [
        /tiempo.*vida.*util/,
        /vida.*util/,
        /\bvidautil\b/,
        /\bvida\b/
      ]
    },
    {
      field: "antiguedad_er",
      rx: [
        /antiguedad.*er/,
        /antiguedad/,
        /antigüedad.*er/,
        /antigüedad/,
        /\bedad\b/,
        /tiempo.*uso/,
        /\ber\b/
      ]
    },
    {
      field: "pais_fabricacion",
      rx: [
        /pais.*fabricacion/,
        /\bpais\b/
      ]
    }
  ];

  // Escanear las primeras 25 filas para detectar la fila de encabezados con mayor puntuación
  let bestHeaderIdx = -1;
  let bestColMap = {};
  let maxScore = 0;

  for (let r = 0; r < Math.min(25, rowsFormatted.length); r++) {
    const row = rowsFormatted[r];
    if (!Array.isArray(row)) continue;
    const tempMap = {};
    let score = 0;

    row.forEach((cell, idx) => {
      const txt = normalizarTexto(cell);
      if (!txt) return;
      if (/^\d+$/.test(txt) && txt.length < 3) return; // descartar números de ítem

      for (const p of patrones) {
        if (tempMap[p.field] === undefined) {
          if (p.field === "codigo_institucional" && rxCorrelativo.test(txt)) {
            continue;
          }
          if (p.rx.some(rx => rx.test(txt))) {
            tempMap[p.field] = idx;
            if (p.field === "codigo_institucional" || p.field === "nombre") score += 3;
            else if (p.field === "serie" || p.field === "costo_adquisicion") score += 2;
            else score += 1;
            break;
          }
        }
      }
    });

    if (score > maxScore && (tempMap.codigo_institucional !== undefined || tempMap.nombre !== undefined)) {
      maxScore = score;
      bestHeaderIdx = r;
      bestColMap = tempMap;
    }
  }

  if (bestHeaderIdx === -1) {
    for (let r = 0; r < Math.min(15, rowsFormatted.length); r++) {
      const row = rowsFormatted[r];
      if (!Array.isArray(row)) continue;
      const rowStr = normalizarTexto(row.join(" "));
      if (rowStr.includes("codigo") || rowStr.includes("nombre") || rowStr.includes("equipo")) {
        bestHeaderIdx = r;
        break;
      }
    }
    if (bestHeaderIdx === -1) return [];
  }

  const colMap = bestColMap;
  const headerRow = rowsFormatted[bestHeaderIdx] || [];

  // Si no se asignó código institucional pero alguna columna contiene "institucional" o "codigo"
  if (colMap.codigo_institucional === undefined) {
    headerRow.forEach((cell, idx) => {
      const t = normalizarTexto(cell);
      if (t.includes("codigo") || t.includes("cod") || t.includes("institucional") || t.includes("patrimonial")) {
        colMap.codigo_institucional = idx;
      }
    });
    if (colMap.codigo_institucional === undefined && colMap.nombre !== 1 && headerRow[1]) {
      colMap.codigo_institucional = 1;
    }
  }

  // Detectar columnas auxiliares típicas de inventarios contables / Activos Fijos (VSIAF / SIAF)
  const auxCols = {};
  headerRow.forEach((cell, idx) => {
    const t = normalizarTexto(cell);
    if (/^(codcont|cod_?cont)$/.test(t)) auxCols.codcont = idx;
    else if (/^(codaux|cod_?aux)$/.test(t)) auxCols.codaux = idx;
    else if (/^(depacu|dep_?acu|depreciacion)$/.test(t)) auxCols.depacu = idx;
    else if (/^mes$/.test(t)) auxCols.mes = idx;
    else if (/^dia$/.test(t)) auxCols.dia = idx;
    else if (/^(codofic_a|codofic|cod_?ofic)$/.test(t)) auxCols.codofic = idx;
    else if (/^vidautil$/.test(t)) auxCols.vidautil = idx;
    else if (/^(nomofic|nom_?ofic)$/.test(t)) auxCols.nomofic = idx;
    else if (/^servicio.*clinico$/.test(t)) auxCols.servicio_clinico = idx;
  });

  const esFormatoActivoFijo = (
    Object.keys(auxCols).length >= 2 ||
    (colMap.codigo_institucional !== undefined && (auxCols.nomofic !== undefined || auxCols.vidautil !== undefined || auxCols.depacu !== undefined))
  );

  // Si la columna de descripción/nombre no tiene texto de encabezado (ej. cabecera vacía "" en Activos Fijos),
  // localizar la columna no mapeada con mayor contenido descriptivo textual en las primeras filas de datos.
  if (colMap.nombre === undefined) {
    const usedCols = new Set([
      ...Object.values(colMap).filter(v => v !== undefined),
      ...Object.values(auxCols).filter(v => v !== undefined)
    ]);
    const sliceSample = rowsFormatted.slice(bestHeaderIdx + 1, Math.min(rowsFormatted.length, bestHeaderIdx + 25));
    const maxColsSample = Math.max(headerRow.length, ...sliceSample.map(r => (Array.isArray(r) ? r.length : 0)), 0);
    let bestTextCol = -1;
    let bestAvgLen = 0;

    for (let c = 0; c < maxColsSample; c++) {
      if (usedCols.has(c)) continue;
      const hNorm = normalizarTexto(headerRow[c]);
      if (rxCorrelativo.test(hNorm)) continue;

      let totalLen = 0;
      let textHits = 0;
      let samples = 0;
      for (const sRow of sliceSample) {
        const val = Array.isArray(sRow) ? String(sRow[c] ?? "").trim() : "";
        if (!val) continue;
        samples++;
        if (/[a-zA-ZáéíóúñÁÉÍÓÚÑ]{3,}/.test(val)) {
          textHits++;
          totalLen += val.length;
        }
      }
      if (samples > 0 && textHits >= Math.ceil(samples * 0.5)) {
        const avgLen = totalLen / textHits;
        if (avgLen > bestAvgLen && avgLen >= 10) {
          bestAvgLen = avgLen;
          bestTextCol = c;
        }
      }
    }

    if (bestTextCol !== -1) {
      colMap.nombre = bestTextCol;
      auxCols.descripcionCombinada = true;
    }
  }

  // Solo usar posiciones fijas de respaldo del Anexo 3 cuando la planilla realmente corresponde al formato Anexo 3
  const usarFallbackAnexo3 = !esFormatoActivoFijo && headerRow.length >= 13 && (colMap.codigo_institucional === undefined || colMap.codigo_institucional === 1);

  const colMarca = colMap.marca !== undefined ? colMap.marca : colMap.proveedor;

  const equiposParsed = [];
  for (let r = bestHeaderIdx + 1; r < rowsFormatted.length; r++) {
    const rowFmt = rowsFormatted[r];
    const rowRaw = rowsRaw[r] || [];
    if (!Array.isArray(rowFmt) || !rowFmt.length) continue;

    const getRaw = (colIdx) => (colIdx !== undefined && rowRaw[colIdx] !== undefined ? rowRaw[colIdx] : null);
    const getFmt = (colIdx) => (colIdx !== undefined && rowFmt[colIdx] !== undefined ? String(rowFmt[colIdx]).trim() : "");

    // Extraer Código Institucional (respeta número o texto original sin inventar códigos falsos)
    let rawCod = "";
    if (colMap.codigo_institucional !== undefined) {
      const valF = getFmt(colMap.codigo_institucional);
      const valR = getRaw(colMap.codigo_institucional);
      rawCod = valF || (valR != null ? String(valR).trim() : "");
    }
    if (!rawCod && usarFallbackAnexo3 && colMap.codigo_institucional === undefined && rowFmt[1]) {
      rawCod = String(rowFmt[1]).trim();
    }

    // Extraer Nombre / Descripción cruda
    let rawNom = "";
    if (colMap.nombre !== undefined) {
      rawNom = getFmt(colMap.nombre) || (getRaw(colMap.nombre) != null ? String(getRaw(colMap.nombre)).trim() : "");
    }
    if (!rawNom && usarFallbackAnexo3 && colMap.nombre === undefined && rowFmt[3]) {
      rawNom = String(rowFmt[3]).trim();
    }

    if (!rawNom && !rawCod) continue;

    // Descartar filas de formularios vacíos (etiquetas con ":" o líneas punteadas/casillas)
    const esPlaceholder = (s) => /^[.\u2026_\-\s□☐]+$/.test(String(s || "").trim());
    const codEsEtiqueta = rawCod && (esEtiqueta(rawCod) || /[:：]$/.test(rawCod));
    const nomEsEtiqueta = rawNom && rawNom.length < 45 && esEtiqueta(rawNom);
    if (
      ((!rawNom || esPlaceholder(rawNom)) && (!rawCod || codEsEtiqueta || esPlaceholder(rawCod))) ||
      (codEsEtiqueta && (!rawNom || nomEsEtiqueta || esPlaceholder(rawNom))) ||
      (!rawCod && nomEsEtiqueta)
    ) {
      continue;
    }

    // Descartar notas al pie, encabezados duplicados y leyendas de pie de formulario
    // (sin descartar medidas con "*" como "0.34*0.8*0.50 MTS" en descripciones de equipos)
    const primeraCelda = String(rowFmt.find(v => String(v || "").trim() !== "") || "").trim();
    const textoFilaCompleta = normalizarTexto(rowFmt.join(" ") + " " + rowRaw.join(" "));
    if (
      /^\*/.test(primeraCelda) ||
      /^\*/.test(rawNom) ||
      textoFilaCompleta.includes("estados de funcionamiento") ||
      textoFilaCompleta.includes("estados de uso") ||
      textoFilaCompleta.includes("formatos propuestos") ||
      textoFilaCompleta.includes("minimos necesarios") ||
      textoFilaCompleta.includes("nota:") ||
      textoFilaCompleta.includes("leyenda:")
    ) {
      continue;
    }

    const nomNorm = normalizarTexto(rawNom);
    const opcionesEstado = [
      "a: operativo", "b: no operativo", "c: no operativo",
      "1: operativo en uso", "2: operativo en desuso",
      "necesita mantenimiento correctivo", "requiere baja",
      "operativo en desuso", "operativo en uso"
    ];
    if (opcionesEstado.some(op => nomNorm === op || nomNorm.startsWith(op))) {
      continue;
    }

    // Si es inventario contable / descripción combinada (o faltan columnas dedicadas),
    // desglosar nombre, marca, modelo, serie y procedencia desde la descripción
    const debeDesglosarDesc =
      esFormatoActivoFijo ||
      auxCols.descripcionCombinada ||
      (colMarca === undefined && colMap.modelo === undefined && colMap.serie === undefined &&
        /\b(?:MARCA|MODELO|MOD\.?|SERIE|S\/N|PROCEDENCIA)\b/i.test(rawNom));

    let nombreFinal = rawNom || "Equipo";
    let parsedDesc = null;
    if (debeDesglosarDesc && rawNom) {
      parsedDesc = extraerDatosDeDescripcionCombinada(rawNom);
      if (parsedDesc.nombre) {
        nombreFinal = parsedDesc.nombre;
      }
    }

    // Extraer Serie
    let serie = "";
    if (colMap.serie !== undefined) {
      const sF = getFmt(colMap.serie);
      const sR = getRaw(colMap.serie);
      serie = sF || (sR != null ? String(sR).trim() : "");
    }
    if (!serie && usarFallbackAnexo3 && rowFmt[6]) serie = String(rowFmt[6]).trim();
    if (!serie && parsedDesc?.serie) serie = parsedDesc.serie;
    if (!serie || ["-", "—", "n/d", "s/n", "n/s"].includes(serie.toLowerCase())) serie = "S/S";

    // Extraer Costo de Compra
    let costo = 0;
    if (colMap.costo_adquisicion !== undefined) {
      costo = parsearCostoMoneda(getRaw(colMap.costo_adquisicion), getFmt(colMap.costo_adquisicion));
    }
    if (costo === 0 && usarFallbackAnexo3 && rowRaw[14] !== undefined) {
      costo = parsearCostoMoneda(rowRaw[14], rowFmt[14]);
    }

    // Extraer Marca
    let marca = "";
    if (colMarca !== undefined) {
      marca = getFmt(colMarca) || (getRaw(colMarca) != null ? String(getRaw(colMarca)).trim() : "");
    }
    if (!marca && usarFallbackAnexo3 && rowFmt[4]) marca = String(rowFmt[4]).trim();
    if (!marca && parsedDesc?.marca) marca = parsedDesc.marca;
    if (!marca) marca = "N/D";

    // Extraer Modelo
    let modelo = "";
    if (colMap.modelo !== undefined) {
      modelo = getFmt(colMap.modelo) || (getRaw(colMap.modelo) != null ? String(getRaw(colMap.modelo)).trim() : "");
    }
    if (!modelo && usarFallbackAnexo3 && rowFmt[5]) modelo = String(rowFmt[5]).trim();
    if (!modelo && parsedDesc?.modelo) modelo = parsedDesc.modelo;
    if (!modelo) modelo = "S/M";

    // Extraer Ubicación y derivar Servicio Clínico
    let ubicacion = "";
    if (colMap.ubicacion !== undefined) {
      ubicacion = getFmt(colMap.ubicacion) || (getRaw(colMap.ubicacion) != null ? String(getRaw(colMap.ubicacion)).trim() : "");
    }
    if (!ubicacion && usarFallbackAnexo3 && rowFmt[12]) ubicacion = String(rowFmt[12]).trim();
    if (!ubicacion) ubicacion = "Hospital Central";

    let servicioClinico = auxCols.servicio_clinico !== undefined ? getFmt(auxCols.servicio_clinico) : "";
    if (!servicioClinico) {
      if (ubicacion && ubicacion !== "Hospital Central") {
        servicioClinico = ubicacion.replace(/^P(?:\d+|B)\s*-\s*/i, "").trim() || ubicacion;
      } else {
        servicioClinico = "General";
      }
    }

    // Extraer Año de Fabricación, Antigüedad y Fecha de Adquisición (incluyendo columnas mes/ano/dia)
    const rawAnoVal = colMap.ano_fabricacion !== undefined
      ? (getRaw(colMap.ano_fabricacion) ?? getFmt(colMap.ano_fabricacion))
      : (usarFallbackAnexo3 ? rowFmt[15] : null);
    const rawAntVal = colMap.antiguedad_er !== undefined ? (getRaw(colMap.antiguedad_er) ?? getFmt(colMap.antiguedad_er)) : null;

    let fechaAdquisicion = "";
    if (auxCols.mes !== undefined || auxCols.dia !== undefined) {
      const yNum = parseInt(String(rawAnoVal || "").trim(), 10);
      const mNum = parseInt(auxCols.mes !== undefined ? getFmt(auxCols.mes) : "", 10);
      const dNum = parseInt(auxCols.dia !== undefined ? getFmt(auxCols.dia) : "", 10);
      if (!isNaN(yNum) && yNum >= 1900 && yNum <= 2100 && !isNaN(mNum) && mNum >= 1 && mNum <= 12) {
        const dSafe = (!isNaN(dNum) && dNum >= 1 && dNum <= 31) ? dNum : 1;
        fechaAdquisicion = `${yNum}-${String(mNum).padStart(2, "0")}-${String(dSafe).padStart(2, "0")}`;
      }
    }

    const rawRecVal = colMap.fecha_recepcion !== undefined
      ? (getRaw(colMap.fecha_recepcion) ?? getFmt(colMap.fecha_recepcion))
      : (fechaAdquisicion || (usarFallbackAnexo3 ? rowFmt[13] : null));

    // Normalizar cualquier fecha (Date, serial de Excel o texto) a ISO antes
    // de calcular la antigüedad y antes de persistirla.
    const fechaRecepcionISO = normalizarFechaISO(rawRecVal, { modoFecha: true });
    if (!fechaAdquisicion && fechaRecepcionISO) fechaAdquisicion = fechaRecepcionISO;

    const { anoFabricacion, antiguedad } = parsearAnoYAntiguedad(rawAnoVal, rawAntVal, fechaRecepcionISO || rawRecVal);

    // Vida útil estimada (si viene en 0 o vacía, aplicar catálogo oficial según nombre del equipo)
    let vidaUtil = null;
    if (colMap.vida_util_estimada !== undefined) {
      const rawVida = getRaw(colMap.vida_util_estimada);
      if (typeof rawVida === "number" && !isNaN(rawVida) && rawVida > 0) {
        vidaUtil = rawVida;
      } else {
        const vidaStr = getFmt(colMap.vida_util_estimada).replace(/[^0-9.]/g, "");
        if (vidaStr && !isNaN(parseFloat(vidaStr)) && parseFloat(vidaStr) > 0) {
          vidaUtil = parseFloat(vidaStr);
        }
      }
    }
    if (!vidaUtil && usarFallbackAnexo3 && rowFmt[16]) {
      const num16 = Number(String(rowFmt[16]).replace(/[^0-9.]/g, ""));
      if (!isNaN(num16) && num16 > 0) vidaUtil = num16;
    }
    if (!vidaUtil) {
      vidaUtil = resolverVidaUtilOficial(nombreFinal) || 10;
    }

    const estadoOperativo = colMap.estado_operativo !== undefined
      ? (getFmt(colMap.estado_operativo) || "A: Operativo")
      : (usarFallbackAnexo3 && rowFmt[9] ? rowFmt[9] : "A: Operativo");
    const estadoUso = colMap.estado_uso !== undefined
      ? (getFmt(colMap.estado_uso) || "1: Operativo en uso")
      : (usarFallbackAnexo3 && rowFmt[10] ? rowFmt[10] : "1: Operativo en uso");

    let paisFabricacion = colMap.pais_fabricacion !== undefined
      ? getFmt(colMap.pais_fabricacion)
      : (usarFallbackAnexo3 ? (rowFmt[8] || "") : "");
    if (!paisFabricacion && parsedDesc?.pais) {
      paisFabricacion = parsedDesc.pais;
    }
    if (["n/d", "-", "—"].includes(paisFabricacion.toLowerCase())) {
      paisFabricacion = "";
    }

    // Extraer fotografía del equipo asociada a esta fila si existe en el archivo
    let fotoEquipo = null;
    if (imagenesFila && imagenesFila[r] !== undefined) {
      fotoEquipo = imagenesFila[r];
    } else if (imagenesFila && imagenesFila[r - 1] !== undefined) {
      fotoEquipo = imagenesFila[r - 1];
    } else if (imagenesFila && imagenesFila[r + 1] !== undefined) {
      fotoEquipo = imagenesFila[r + 1];
    }

    const eqObj = {
      id: equiposParsed.length + 1,
      codigo_patrimonial: rawCod || "S/C",
      codigo_institucional: rawCod || "S/C",
      codigo_biomedico: colMap.codigo_biomedico !== undefined ? getFmt(colMap.codigo_biomedico) : "",
      nombre: nombreFinal,
      fabricante: marca,
      modelo: modelo,
      serie: serie,
      servicio_clinico: servicioClinico,
      ubicacion: ubicacion,
      costo_adquisicion: costo,
      ano_fabricacion: anoFabricacion,
      antiguedad_er: antiguedad,
      vida_util_estimada: vidaUtil,
      estado_operativo: estadoOperativo,
      estado_uso: estadoUso,
      pais_fabricacion: paisFabricacion,
      foto: fotoEquipo
    };
    if (fechaAdquisicion) {
      eqObj.fecha_adquisicion = fechaAdquisicion;
    }
    if (fechaRecepcionISO) {
      eqObj.fecha_recepcion = fechaRecepcionISO;
      if (!eqObj.fecha_instalacion) eqObj.fecha_instalacion = fechaRecepcionISO;
    }

    equiposParsed.push(eqObj);
  }

  // Si no se asignó foto por fila pero hay 1 imagen y 1 solo equipo en la hoja:
  if (equiposParsed.length === 1 && !equiposParsed[0].foto && imagenesHoja && imagenesHoja.length > 0) {
    equiposParsed[0].foto = imagenesHoja[0];
  }

  return equiposParsed;
}

/**
 * Lee un archivo Excel (Anexo 3 o Matriz de Inventario), detecta las columnas
 * automáticamente y devuelve o registra los equipos según opciones.guardar.
 */
export async function importarInventarioDesdeExcel(file, opciones = { guardar: true }) {
  if (!file) throw new Error("No se ha seleccionado ningún archivo.");

  const { workbook } = await leerArchivoExcel(file);
  const sheetNames = workbook.SheetNames;
  if (!sheetNames || !sheetNames.length) throw new Error("El archivo Excel no contiene hojas de cálculo.");

  // 1. Buscar la hoja de Anexo 3 o Inventario prioritariamente
  let targetSheetName = sheetNames.find(name => {
    const norm = normalizarTexto(name);
    return /anexo.*3|inventario|equipos/.test(norm);
  });

  if (!targetSheetName) {
    targetSheetName = sheetNames[0];
  }

  const ws = workbook.Sheets[targetSheetName];
  const imgsHoja = (workbook._imagenesPorHoja && workbook._imagenesPorHoja[targetSheetName]) || (workbook._todasLasImagenes || []);
  const imgsFila = (workbook._imagenesPorFila && workbook._imagenesPorFila[targetSheetName]) || {};
  let equiposParsed = parsearHojaInventarioTecnico(ws, targetSheetName, imgsFila, imgsHoja);

  const tieneHojaAnexo3 = sheetNames.some(s => identificarTipoAnexo(s) === "anexo_3");
  if ((!equiposParsed || equiposParsed.length === 0) && !tieneHojaAnexo3) {
    for (const sName of sheetNames) {
      if (sName === targetSheetName) continue;
      if (identificarTipoAnexo(sName) !== "otro") continue;
      const sImgsHoja = (workbook._imagenesPorHoja && workbook._imagenesPorHoja[sName]) || (workbook._todasLasImagenes || []);
      const sImgsFila = (workbook._imagenesPorFila && workbook._imagenesPorFila[sName]) || {};
      const parsed = parsearHojaInventarioTecnico(workbook.Sheets[sName], sName, sImgsFila, sImgsHoja);
      if (parsed && parsed.length > 0) {
        equiposParsed = parsed;
        targetSheetName = sName;
        break;
      }
    }
  }

  if (!equiposParsed || !equiposParsed.length) {
    return {
      sheetName: targetSheetName,
      equiposParsed: [],
      equipos: [],
      totalProcesados: 0,
      agregados: 0,
      actualizados: 0
    };
  }

  if (opciones.guardar === false) {
    return {
      sheetName: targetSheetName,
      equiposParsed,
      equipos: equiposParsed,
      totalProcesados: equiposParsed.length,
      agregados: 0,
      actualizados: 0
    };
  }

  const fnImportar = typeof importarLoteEquipos === "function" ? importarLoteEquipos : null;
  const resultado = fnImportar
    ? await fnImportar(equiposParsed)
    : { agregados: equiposParsed.length, actualizados: 0, total: equiposParsed.length, ok: true };
  return {
    sheetName: targetSheetName,
    equiposParsed,
    equipos: equiposParsed,
    totalProcesados: equiposParsed.length,
    agregados: resultado?.agregados || 0,
    actualizados: resultado?.actualizados || 0,
    totalEnInventario: resultado?.total || equiposParsed.length,
    ok: resultado?.ok !== false
  };
}

/* ==========================================================================
   MOTOR DE VINCULACIÓN MULTI-DOCUMENTAL Y GESTIÓN DE ANEXOS UGEM
   ========================================================================== */

function limpiarTexto(val) {
  if (val == null) return "";
  return String(val).trim();
}

function limpiarDots(val) {
  return limpiarTexto(val).replace(/[.…_]/g, "").trim();
}

function esEtiqueta(str) {
  const s = limpiarTexto(str);
  if (/[:：]$/.test(s)) return true;
  if (/^(nombre|marca|modelo|serie|ubicaci|c[oó]d|fecha|hora|n[°o]|responsable|evento|estado)[:：]/i.test(s)) return true;
  const n = normalizarTexto(s);
  const labels = [
    "nombre del equipo", "nombre de equipo", "equipo", "marca", "modelo", "serie",
    "numero de serie", "n° de serie", "nro de serie", "codigo", "codigo institucional",
    "codigo patrimonial", "codigo biomedico", "ubicacion", "fecha de recepcion",
    "fecha de creacion", "precio de compra", "costo de compra", "organismo financiador",
    "modalidad de adquisicion", "ano de fabricacion", "tiempo de vida util",
    "especificaciones tecnicas", "voltaje", "potencia", "corriente", "frecuencia",
    "bateria", "proveedor", "observaciones", "solicitud de servicio", "orden de servicio",
    "hoja de vida", "protocolo", "registro de uso"
  ];
  return labels.some(l => n === l || n.startsWith(l + ":") || n.startsWith(l + " :"));
}

function buscarValorEnCeldaOAdyacente(rows, regex) {
  for (let r = 0; r < Math.min(35, rows.length); r++) {
    const row = rows[r];
    if (!Array.isArray(row)) continue;
    for (let c = 0; c < row.length; c++) {
      const cell = limpiarTexto(row[c]);
      const norm = normalizarTexto(cell);
      if (regex.test(norm)) {
        // 1. Si la celda contiene ":" y luego el valor (ej: "Nombre del Equipo: Autoclave")
        const parts = cell.split(/[:：]/);
        if (parts.length > 1) {
          const val = limpiarDots(parts.slice(1).join(":"));
          if (val && !esEtiqueta(val)) return val;
        }

        // 2. Buscar a la derecha en la misma fila sin límite rígido de columnas
        for (let nc = c + 1; nc < row.length; nc++) {
          const ncell = limpiarDots(row[nc]);
          if (ncell) {
            if (esEtiqueta(ncell)) break;
            return ncell;
          }
        }

        // 3. Si no se encontró a la derecha, buscar en la fila de abajo (r+1, c..c+3)
        if (r + 1 < rows.length && Array.isArray(rows[r + 1])) {
          for (let dc = c; dc <= Math.min(rows[r + 1].length - 1, c + 3); dc++) {
            const bcell = limpiarDots(rows[r + 1][dc]);
            if (bcell && !esEtiqueta(bcell)) {
              return bcell;
            }
          }
        }
      }
    }
  }
  return "";
}

export function identificarTipoAnexo(sheetName) {
  const norm = normalizarTexto(sheetName || "");
  if (/anexo\s*15\b|registro.*uso/i.test(norm)) return "anexo_15";
  if (/anexo\s*11\b|diario|cuidado.*diario/i.test(norm)) return "anexo_11";
  if (/anexo\s*10\b|preventivo|cronograma/i.test(norm)) return "anexo_10";
  if (/anexo\s*9\b|contrato|control.*contrato/i.test(norm)) return "anexo_9";
  if (/anexo\s*8\b|indicador/i.test(norm)) return "anexo_8";
  if (/anexo\s*7\b|hoja.*vida/i.test(norm)) return "anexo_7";
  if (/anexo\s*6\b|orden.*serv/i.test(norm)) return "anexo_6";
  if (/anexo\s*5\b|ficha.*t[eé]c/i.test(norm)) return "anexo_5";
  if (/anexo\s*4\b|rep.*acc|repuesto/i.test(norm)) return "anexo_4";
  if (/anexo\s*3\b|inventario.*t[eé]c|inventario|equipo.*m[eé]dico.*total|activos?\s*fijos?/i.test(norm)) return "anexo_3";
  if (/anexo\s*1\b|dimensionamiento|requerimiento/i.test(norm)) return "anexo_1";
  return "otro";
}

/**
 * Busca el equipo del inventario que mejor coincide con un documento o registro
 */
export function buscarMejorCoincidenciaEquipo(item, listaEquipos) {
  if (!listaEquipos || !listaEquipos.length || !item) return null;

  // Extraer posibles textos de búsqueda (inspeccionando también item.encabezado si es un documento)
  const enc = (item && typeof item === "object" && item.encabezado) ? item.encabezado : {};
  const codRaw = item.codigo || item.codigo_institucional || item.codigo_patrimonial || item.cod || enc.codigo || enc.codigo_institucional || enc.codigo_patrimonial || "";
  const serRaw = item.serie || item.numero_serie || enc.serie || enc.numero_serie || "";
  const nomRaw = item.nombre || item.nombre_equipo || item.equipo || item.equipo_asociado || enc.nombre || enc.equipo || "";
  const marcaRaw = item.marca || item.fabricante || enc.marca || enc.fabricante || "";
  const modeloRaw = item.modelo || enc.modelo || "";
  const repuestoRaw = item.repuesto || item.descripcion || "";

  const cod = normalizarTexto(codRaw);
  const ser = normalizarTexto(serRaw);
  const nom = normalizarTexto(nomRaw);
  const marca = normalizarTexto(marcaRaw);
  const modelo = normalizarTexto(modeloRaw);

  // 1. Coincidencia por Código Institucional / Patrimonial / Biomédico
  // IMPORTANTE: Sólo evaluar el código (no mezclar el nombre aquí para evitar falsos positivos)
  const codigosValidos = [cod].filter(c => c && !["s/c", "n/d", "-", "s/s", "na", "null", "sin codigo", "sin serie"].includes(c));
  for (const c of codigosValidos) {
    if (c.length >= 2) {
      const cClean = c.replace(/^0+/, "");
      // Coincidencia exacta de código (normalizado y sin ceros a la izquierda)
      const eqCodExacto = listaEquipos.find(e => {
        const eInst = normalizarTexto(e.codigo_institucional);
        const ePat = normalizarTexto(e.codigo_patrimonial);
        const eBio = normalizarTexto(e.codigo_biomedico);
        return (eInst && (eInst === c || (cClean && eInst.replace(/^0+/, "") === cClean))) ||
               (ePat && (ePat === c || (cClean && ePat.replace(/^0+/, "") === cClean))) ||
               (eBio && (eBio === c || (cClean && eBio.replace(/^0+/, "") === cClean)));
      });
      if (eqCodExacto) return { equipo: eqCodExacto, criterio: "Código Institucional", confianza: "alta" };

      // Coincidencia si el código está contenido (ej: "[EQ-01] Mesa" o "Mesa (EQ-01)")
      const eqCodContenido = listaEquipos.find(e => {
        const eInst = normalizarTexto(e.codigo_institucional);
        const ePat = normalizarTexto(e.codigo_patrimonial);
        return (eInst && eInst.length >= 3 && (c.includes(eInst) || eInst.includes(c))) ||
               (ePat && ePat.length >= 3 && (c.includes(ePat) || ePat.includes(c)));
      });
      if (eqCodContenido) return { equipo: eqCodContenido, criterio: "Código en Descripción", confianza: "alta" };
    }
  }

  // 2. Coincidencia por Número de Serie exacto (excluyendo genéricos)
  const seriesGenericas = ["s/s", "s/n", "n/d", "-", "none", "sin serie", "na", "null", "undefined"];
  if (ser && !seriesGenericas.includes(ser) && ser.length >= 3) {
    const eqSer = listaEquipos.find(e => {
      const eSer = normalizarTexto(e.serie);
      if (!eSer || seriesGenericas.includes(eSer)) return false;
      if (eSer === ser || ser.includes(eSer) || eSer.includes(ser)) return true;
      const cleanA = eSer.replace(/[\s\-_/.]/g, "");
      const cleanB = ser.replace(/[\s\-_/.]/g, "");
      return cleanA.length >= 3 && cleanA === cleanB;
    });
    if (eqSer) return { equipo: eqSer, criterio: "Número de Serie", confianza: "alta" };
  }

  // 3. Coincidencia por Nombre
  if (nom && nom.length >= 3) {
    // 3.1 Nombre exacto
    const eqNomExacto = listaEquipos.find(e => normalizarTexto(e.nombre) === nom);
    if (eqNomExacto) return { equipo: eqNomExacto, criterio: "Nombre Exacto", confianza: "alta" };

    // 3.2 Nombre Canónico (ej: 'mesa quirurgica', 'autoclave', 'monitor de signos vitales')
    const canonNom = obtenerNombreCanonico(nom);
    const eqCanon = listaEquipos.find(e => obtenerNombreCanonico(e.nombre) === canonNom);
    if (eqCanon) return { equipo: eqCanon, criterio: "Nombre Canónico", confianza: "media" };

    // 3.3 Contención de nombre (un nombre incluye al otro)
    const eqCont = listaEquipos.find(e => {
      const eNom = normalizarTexto(e.nombre);
      return eNom && (eNom.includes(nom) || nom.includes(eNom));
    });
    if (eqCont) return { equipo: eqCont, criterio: "Similitud de Nombre", confianza: "media" };

    // 3.4 Búsqueda difusa de términos
    const eqSim = listaEquipos.find(e => coincideBusqueda(e.nombre, nom) || coincideBusqueda(nom, e.nombre));
    if (eqSim) return { equipo: eqSim, criterio: "Coincidencia de Término", confianza: "baja" };
  }

  // 4. Coincidencia por Marca + Modelo combinados
  if (marca && modelo && marca.length >= 2 && modelo.length >= 2) {
    const eqMarcaMod = listaEquipos.find(e => {
      const em = normalizarTexto(e.fabricante || e.marca);
      const emo = normalizarTexto(e.modelo);
      return (em.includes(marca) || marca.includes(em)) && (emo.includes(modelo) || modelo.includes(emo));
    });
    if (eqMarcaMod) return { equipo: eqMarcaMod, criterio: "Marca y Modelo", confianza: "media" };
  }

  // 5. Coincidencia por Modelo
  if (modelo && modelo.length >= 3 && !["s/m", "n/d", "na", "standard", "generico"].includes(modelo)) {
    const eqMod = listaEquipos.find(e => {
      const emo = normalizarTexto(e.modelo);
      return emo && emo.length >= 3 && (emo === modelo || emo.includes(modelo) || modelo.includes(emo));
    });
    if (eqMod) return { equipo: eqMod, criterio: "Modelo", confianza: "baja" };
  }

  // 6. Fallback especial para repuestos: buscar si el nombre del repuesto o su descripción menciona algún equipo
  const textoRepuesto = `${repuestoRaw} ${item.descripcion || ""}`.trim();
  if (textoRepuesto && textoRepuesto.length >= 4) {
    const repNorm = normalizarTexto(textoRepuesto);
    const eqRep = listaEquipos.find(e => {
      const eNom = normalizarTexto(e.nombre);
      const canon = obtenerNombreCanonico(e.nombre);
      const eInst = normalizarTexto(e.codigo_institucional);
      const ePat = normalizarTexto(e.codigo_patrimonial);
      return (eNom.length >= 4 && repNorm.includes(eNom)) ||
             (canon.length >= 4 && repNorm.includes(canon)) ||
             (eInst && eInst.length >= 3 && repNorm.includes(eInst)) ||
             (ePat && ePat.length >= 3 && repNorm.includes(ePat));
    });
    if (eqRep) return { equipo: eqRep, criterio: "Mención en Repuesto/Descripción", confianza: "media" };
  }

  return null;
}

/**
 * Extrae contratos de mantenimiento de Anexo 9
 */
export function extraerContratosAnexo9(rowsFormatted, rowsRaw, sheetName, listaEquipos = []) {
  if (!rowsFormatted || rowsFormatted.length < 3) return { filas: [] };

  // Detectar cabecera de contratos con puntuación de coincidencias
  let bestHeader = -1;
  let bestScore = 0;
  let colMap = {};

  for (let r = 0; r < Math.min(15, rowsFormatted.length); r++) {
    const row = rowsFormatted[r];
    if (!Array.isArray(row) || row.filter(c => c !== "").length < 3) continue;
    const curMap = {};
    let score = 0;
    row.forEach((cell, idx) => {
      const txt = normalizarTexto(cell);
      if (!txt) return;
      if (/cod.*(inst|patr|bio)?|codigo/i.test(txt)) { curMap.codigo = idx; score += 2; }
      else if (/proveedor|empresa/i.test(txt)) { curMap.proveedor = idx; score++; }
      else if (/nombre.*equipo|^equipo/i.test(txt)) { curMap.equipo = idx; score += 2; }
      else if (/^marca/i.test(txt)) { curMap.marca = idx; }
      else if (/^modelo/i.test(txt)) { curMap.modelo = idx; }
      else if (/serie/i.test(txt)) { curMap.serie = idx; score++; }
      else if (/vencimiento|garantia/i.test(txt)) { curMap.vencimiento = idx; score++; }
      else if (/periodo/i.test(txt)) { curMap.periodo = idx; score++; }
      else if (/tipo.*contrato/i.test(txt)) { curMap.tipo_contrato = idx; score++; }
      else if (/costo|precio|importe/i.test(txt)) { curMap.costo = idx; score += 2; }
      else if (/observacion/i.test(txt)) { curMap.observaciones = idx; }
    });
    if (score > bestScore) {
      bestScore = score;
      bestHeader = r;
      colMap = curMap;
    }
  }

  const contratos = [];
  const startRow = bestHeader !== -1 ? bestHeader + 1 : 3;

  for (let r = startRow; r < rowsFormatted.length; r++) {
    const rowFmt = rowsFormatted[r] || [];
    const rowRaw = rowsRaw ? rowsRaw[r] || [] : [];
    if (!Array.isArray(rowFmt) || !rowFmt.some(c => c !== "")) continue;

    const fullText = normalizarTexto(rowFmt.join(" "));
    if (fullText.includes("nota:") || fullText.includes("formatos propuestos")) continue;

    const getFmt = (col) => col !== undefined && rowFmt[col] !== undefined ? limpiarTexto(rowFmt[col]) : "";
    const getRaw = (col) => col !== undefined && rowRaw[col] !== undefined ? rowRaw[col] : null;

    const cod = getFmt(colMap.codigo);
    const nom = getFmt(colMap.equipo);
    const ser = getFmt(colMap.serie);
    const prov = getFmt(colMap.proveedor);

    if (!cod && !nom && !ser && !prov) continue;

    const rawCosto = colMap.costo !== undefined ? getRaw(colMap.costo) : null;
    const fmtCosto = colMap.costo !== undefined ? getFmt(colMap.costo) : "";
    const costo = parsearCostoMoneda(rawCosto, fmtCosto);

    const item = {
      rowId: `anx9-${r}`,
      codigo: cod,
      equipo: nom || "Equipo Biomédico",
      marca: getFmt(colMap.marca),
      modelo: getFmt(colMap.modelo),
      serie: ser,
      proveedor: prov || "Proveedor Especializado",
      vencimiento: getFmt(colMap.vencimiento),
      periodo: getFmt(colMap.periodo) || "Anual",
      tipo_contrato: getFmt(colMap.tipo_contrato) || "Mantenimiento Preventivo / Correctivo",
      costo_contrato: costo,
      observaciones: getFmt(colMap.observaciones)
    };

    const match = buscarMejorCoincidenciaEquipo({
      codigo: cod,
      nombre: nom,
      serie: ser,
      marca: getFmt(colMap.marca),
      modelo: getFmt(colMap.modelo)
    }, listaEquipos);

    item.matchedEquipoId = match?.equipo?.id || null;
    item.matchedCriterio = match?.criterio || null;

    contratos.push(item);
  }

  return { filas: contratos };
}

/**
 * Extrae repuestos y accesorios de Anexo 4
 */
export function extraerRepuestosAnexo4(rowsFormatted, rowsRaw, sheetName, listaEquipos = []) {
  if (!rowsFormatted || rowsFormatted.length < 3) return { filas: [] };

  let bestHeader = -1;
  let bestScore = 0;
  let colMap = {};

  for (let r = 0; r < Math.min(15, rowsFormatted.length); r++) {
    const row = rowsFormatted[r];
    if (!Array.isArray(row) || row.filter(c => c !== "").length < 3) continue;
    const curMap = {};
    let score = 0;
    row.forEach((cell, idx) => {
      const txt = normalizarTexto(cell);
      if (!txt) return;

      // 1. Descartar columna de numeración (no confundir 'item' o 'n°' con nombre de repuesto)
      if (/^(n[o°º\.]*|item|nro|num|no)$/i.test(txt)) {
        curMap.item_num = idx;
      }
      else if (/proveedor|empresa/i.test(txt)) {
        curMap.proveedor = idx; score++;
      }
      else if (/numero.*parte|n[o°º\.]*.*parte|nro.*parte|num.*parte|p\/n|ref/i.test(txt)) {
        curMap.parte = idx; score += 2;
      }
      else if (/nombre.*(repuesto|accesorio|pieza|componente)|denominaci[oó]n|^(repuesto|accesorio|pieza|componente|material|articulo)$|(repuesto|accesorio).*descripci/i.test(txt)) {
        curMap.repuesto = idx; score += 3;
      }
      else if (/descripci[oó]n|detalle/i.test(txt)) {
        curMap.descripcion = idx; score += 2;
        if (curMap.repuesto === undefined) curMap.repuesto = idx;
      }
      else if (/equipo.*(asociado|destino|corresponde|al que)|nombre.*equipo|^equipo$|maquinaria|m[aá]quina|activo.*fijo/i.test(txt)) {
        curMap.equipo_asociado = idx; score += 3;
      }
      else if (/c[oó]d.*(inst|patr|bio|eq)?|c[oó]digo/i.test(txt)) {
        curMap.codigo = idx; score += 2;
      }
      else if (/serie/i.test(txt) && !/parte/i.test(txt)) {
        curMap.serie = idx; score += 2;
      }
      else if (/cantidad|cant\b|unidades|qty/i.test(txt)) {
        curMap.cantidad = idx; score++;
      }
      else if (/costo.*tot|total.*costo|precio.*tot|total.*bs|monto.*tot|importe.*tot/i.test(txt)) {
        curMap.costo_total = idx; score += 3;
      }
      else if (/costo.*unit|precio.*unit|p\.u\.|p\/u|c\.u\.|c\/u|unitario/i.test(txt)) {
        curMap.costo_unitario = idx; score += 3;
      }
      else if (/costo|precio|importe|valor|monto/i.test(txt)) {
        if (curMap.costo === undefined) { curMap.costo = idx; score += 2; }
      }
      else if (/marca|fabricante/i.test(txt)) {
        curMap.marca = idx;
      }
      else if (/modelo/i.test(txt)) {
        curMap.modelo = idx;
      }
      else if (/vencimiento/i.test(txt)) {
        curMap.vencimiento = idx;
      }
      else if (/recepcion|ingreso|fecha/i.test(txt)) {
        curMap.recepcion = idx;
      }
    });

    if (score > bestScore) {
      bestScore = score;
      bestHeader = r;
      colMap = curMap;
    }
  }

  const repuestos = [];
  const startRow = bestHeader !== -1 ? bestHeader + 1 : 3;

  for (let r = startRow; r < rowsFormatted.length; r++) {
    const rowFmt = rowsFormatted[r] || [];
    const rowRaw = rowsRaw ? rowsRaw[r] || [] : [];
    if (!Array.isArray(rowFmt) || !rowFmt.some(c => c !== "")) continue;

    const fullText = normalizarTexto(rowFmt.join(" "));
    if (fullText.includes("nota:") || fullText.includes("formatos propuestos")) continue;

    const getFmt = (col) => col !== undefined && rowFmt[col] !== undefined ? limpiarTexto(rowFmt[col]) : "";
    const getRaw = (col) => col !== undefined && rowRaw[col] !== undefined ? rowRaw[col] : null;

    let repNom = getFmt(colMap.repuesto) || getFmt(colMap.descripcion);
    let eqAsoc = getFmt(colMap.equipo_asociado);
    const codEq = getFmt(colMap.codigo);
    const serEq = getFmt(colMap.serie);

    // Heurística de fallback si repNom quedó vacío
    if (!repNom) {
      for (let c = 0; c < rowFmt.length; c++) {
        if (c === colMap.item_num || c === colMap.equipo_asociado || c === colMap.cantidad || c === colMap.costo || c === colMap.costo_unitario || c === colMap.costo_total) continue;
        const val = limpiarTexto(rowFmt[c]);
        if (val && isNaN(Number(val)) && val.length >= 3) {
          repNom = val;
          break;
        }
      }
    }

    if (!repNom && !eqAsoc && !codEq) continue;

    const cantRaw = colMap.cantidad !== undefined ? (getRaw(colMap.cantidad) || getFmt(colMap.cantidad)) : 1;
    const cantNum = Number(cantRaw);
    const cant = !isNaN(cantNum) && cantNum > 0 ? cantNum : 1;

    // Parseo inteligente de costos: unitario vs total
    const rawCostoTot = colMap.costo_total !== undefined ? getRaw(colMap.costo_total) : null;
    const fmtCostoTot = colMap.costo_total !== undefined ? getFmt(colMap.costo_total) : "";
    const parsedTotal = parsearCostoMoneda(rawCostoTot, fmtCostoTot);

    const rawCostoUnit = (colMap.costo_unitario !== undefined ? getRaw(colMap.costo_unitario) : null) || (colMap.costo !== undefined ? getRaw(colMap.costo) : null);
    const fmtCostoUnit = (colMap.costo_unitario !== undefined ? getFmt(colMap.costo_unitario) : "") || (colMap.costo !== undefined ? getFmt(colMap.costo) : "");
    const parsedUnit = parsearCostoMoneda(rawCostoUnit, fmtCostoUnit);

    let costoCompra = 0;
    let costoTotal = 0;

    if (parsedUnit > 0) {
      costoCompra = parsedUnit;
      costoTotal = parsedTotal > 0 ? parsedTotal : (cant * parsedUnit);
    } else if (parsedTotal > 0) {
      costoTotal = parsedTotal;
      costoCompra = cant > 0 ? (parsedTotal / cant) : parsedTotal;
    }

    const item = {
      rowId: `anx4-${r}`,
      repuesto: repNom || "Repuesto / Accesorio",
      descripcion: getFmt(colMap.descripcion),
      equipo_asociado: eqAsoc || "Equipo Biomédico",
      codigo_equipo: codEq,
      serie_equipo: serEq,
      numero_parte: getFmt(colMap.parte),
      marca: getFmt(colMap.marca),
      modelo: getFmt(colMap.modelo),
      cantidad: cant,
      costo_compra: costoCompra,
      costo_total: costoTotal,
      proveedor: getFmt(colMap.proveedor),
      fecha_recepcion: getFmt(colMap.recepcion),
      fecha_vencimiento: getFmt(colMap.vencimiento)
    };

    // Buscar coincidencia por nombre de equipo, código, etc.
    const match = buscarMejorCoincidenciaEquipo({
      nombre: eqAsoc,
      codigo: codEq || eqAsoc,
      serie: serEq,
      repuesto: repNom,
      descripcion: getFmt(colMap.descripcion),
      marca: getFmt(colMap.marca),
      modelo: getFmt(colMap.modelo)
    }, listaEquipos);

    item.matchedEquipoId = match?.equipo?.id || null;
    item.matchedCriterio = match?.criterio || null;

    repuestos.push(item);
  }

  return { filas: repuestos };
}

/**
 * Extrae cronograma preventivo de Anexo 10
 */
export function extraerCronogramaAnexo10(rowsFormatted, rowsRaw, sheetName, listaEquipos = []) {
  const filas = [];
  if (!rowsFormatted || rowsFormatted.length < 5) return { filas };

  for (let r = 5; r < rowsFormatted.length; r++) {
    const row = rowsFormatted[r];
    if (!Array.isArray(row)) continue;
    const eqNom = limpiarTexto(row[5]);
    const ser = limpiarTexto(row[8]);
    if (!eqNom && !ser) continue;
    if (normalizarTexto(eqNom).includes("equipo 1") || normalizarTexto(eqNom).includes("nota:")) continue;

    const item = {
      rowId: `anx10-${r}`,
      equipo: eqNom || "Equipo Biomédico",
      marca: limpiarTexto(row[6]),
      modelo: limpiarTexto(row[7]),
      serie: ser,
      estado: limpiarTexto(row[9]) || "Programado"
    };

    const match = buscarMejorCoincidenciaEquipo(item, listaEquipos);
    item.matchedEquipoId = match?.equipo?.id || null;
    filas.push(item);
  }

  return { filas };
}

/**
 * Extrae Hoja de Vida individual de Anexo 7
 */
export function extraerHojaVidaAnexo7(rowsFormatted, rowsRaw, sheetName, listaEquipos = []) {
  const nom = buscarValorEnCeldaOAdyacente(rowsFormatted, /nombre.*equipo/);
  const marca = buscarValorEnCeldaOAdyacente(rowsFormatted, /marca/);
  const modelo = buscarValorEnCeldaOAdyacente(rowsFormatted, /modelo/);
  const serie = buscarValorEnCeldaOAdyacente(rowsFormatted, /serie/);
  const ubicacion = buscarValorEnCeldaOAdyacente(rowsFormatted, /ubicaci[oó]n/);

  const eventos = [];
  // Parsear eventos desde la fila 11
  for (let r = 11; r < rowsFormatted.length; r++) {
    const row = rowsFormatted[r];
    if (!Array.isArray(row)) continue;
    const f = limpiarTexto(row[0]);
    const os = limpiarTexto(row[1]);
    const ev = limpiarTexto(row[2]);
    const desc = limpiarTexto(row[4] || row[3]);
    const resp = limpiarTexto(row[5]);
    const obs = limpiarTexto(row[6]);

    if (!f && !os && !ev && !desc) continue;
    eventos.push({
      fecha: f || new Date().toISOString().slice(0, 10),
      orden_servicio: os || "OS-PREV",
      evento: ev || "Mantenimiento Técnico",
      descripcion: desc || "Inspección y verificación funcional",
      responsable: resp || "Ing. Biomédico",
      observaciones: obs || "Operativo"
    });
  }

  const header = { nombre: nom, marca, modelo, serie, ubicacion };
  const match = buscarMejorCoincidenciaEquipo(header, listaEquipos);

  return {
    id: `doc-anexo7-${Date.now()}`,
    tipo: "anexo_7",
    tipoTitulo: "Anexo 7: Hoja de Vida del Equipo",
    sheetName,
    esIndividual: true,
    encabezado: header,
    eventos,
    matchedEquipoId: match?.equipo?.id || null,
    matchedCriterio: match?.criterio || null
  };
}

/**
 * Extrae Orden de Servicio individual de Anexo 6
 */
export function extraerOrdenServicioAnexo6(rowsFormatted, rowsRaw, sheetName, listaEquipos = []) {
  const nom = buscarValorEnCeldaOAdyacente(rowsFormatted, /nombre.*equipo/);
  const marca = buscarValorEnCeldaOAdyacente(rowsFormatted, /marca/);
  const modelo = buscarValorEnCeldaOAdyacente(rowsFormatted, /modelo/);
  const serie = buscarValorEnCeldaOAdyacente(rowsFormatted, /serie/);
  const ubicacion = buscarValorEnCeldaOAdyacente(rowsFormatted, /ubicaci[oó]n/);
  const reporta = buscarValorEnCeldaOAdyacente(rowsFormatted, /reporta/);
  const problema = buscarValorEnCeldaOAdyacente(rowsFormatted, /problema/);
  const tecnico = buscarValorEnCeldaOAdyacente(rowsFormatted, /t[eé]cnico|ingeniero/);

  const header = { nombre: nom, marca, modelo, serie, ubicacion };
  const match = buscarMejorCoincidenciaEquipo(header, listaEquipos);

  return {
    id: `doc-anexo6-${Date.now()}`,
    tipo: "anexo_6",
    tipoTitulo: "Anexo 6: Orden de Servicio Técnico",
    sheetName,
    esIndividual: true,
    encabezado: header,
    reporta: reporta || "Servicio Solicitante",
    problema: problema || "Revisión técnica correctiva",
    tecnico: tecnico || "Ing. Biomédico / Técnico UGEM",
    horas_reparacion: 4.0,
    matchedEquipoId: match?.equipo?.id || null,
    matchedCriterio: match?.criterio || null
  };
}

/**
 * Extrae Fichas Técnicas estructuradas en formato tabular (múltiples equipos por fila)
 */
export function extraerFichasTecnicasTabulares(rowsFormatted, rowsRaw, sheetName, listaEquipos = [], nombreArchivo = "") {
  if (!rowsFormatted || rowsFormatted.length < 3) return [];

  let bestHeader = -1;
  let bestScore = 0;
  let colMap = {};

  for (let r = 0; r < Math.min(15, rowsFormatted.length); r++) {
    const row = rowsFormatted[r];
    if (!Array.isArray(row) || row.filter(c => c !== "").length < 3) continue;
    const curMap = {};
    let score = 0;
    row.forEach((cell, idx) => {
      const txt = normalizarTexto(cell);
      if (!txt) return;
      if (/cod.*(inst|patr|bio)?|codigo/i.test(txt)) { curMap.codigo = idx; score += 2; }
      else if (/nombre.*equipo|^equipo\b|denominaci[oó]n|articulo/i.test(txt)) { curMap.nombre = idx; score += 2; }
      else if (/^marca\b|fabricante/i.test(txt)) { curMap.marca = idx; score++; }
      else if (/^modelo\b/i.test(txt)) { curMap.modelo = idx; score++; }
      else if (/serie|s\/n/i.test(txt)) { curMap.serie = idx; score += 2; }
      else if (/voltaje/i.test(txt)) { curMap.voltaje = idx; score += 2; }
      else if (/potencia/i.test(txt)) { curMap.potencia = idx; score += 2; }
      else if (/bater[ií]a/i.test(txt)) { curMap.bateria = idx; score += 2; }
      else if (/ubicaci[oó]n|servicio/i.test(txt)) { curMap.ubicacion = idx; score++; }
      else if (/costo|precio/i.test(txt)) { curMap.costo = idx; score++; }
      else if (/ano.*fabricaci/i.test(txt)) { curMap.ano_fabricacion = idx; score++; }
      else if (/vida.*[uú]til/i.test(txt)) { curMap.vida_util = idx; score++; }
    });

    if (score >= 4 && (curMap.nombre !== undefined || curMap.codigo !== undefined) && score > bestScore) {
      bestScore = score;
      bestHeader = r;
      colMap = curMap;
    }
  }

  if (bestHeader === -1 || bestScore < 4) return [];

  const fichas = [];
  const getFmt = (row, col) => (col !== undefined && row && row[col] !== undefined ? limpiarTexto(row[col]) : "");
  const getRaw = (row, col) => (col !== undefined && row && row[col] !== undefined ? row[col] : null);

  for (let r = bestHeader + 1; r < rowsFormatted.length; r++) {
    const rowFmt = rowsFormatted[r] || [];
    const rowRaw = rowsRaw ? rowsRaw[r] || [] : [];
    if (!Array.isArray(rowFmt) || !rowFmt.some(c => c !== "")) continue;

    const fullText = normalizarTexto(rowFmt.join(" "));
    if (fullText.includes("nota:") || fullText.includes("formatos propuestos")) continue;

    const cod = getFmt(rowFmt, colMap.codigo);
    const nom = getFmt(rowFmt, colMap.nombre);
    const ser = getFmt(rowFmt, colMap.serie);
    const marca = getFmt(rowFmt, colMap.marca);
    const modelo = getFmt(rowFmt, colMap.modelo);
    const ubi = getFmt(rowFmt, colMap.ubicacion);
    const volt = getFmt(rowFmt, colMap.voltaje);
    const pot = getFmt(rowFmt, colMap.potencia);
    const bat = getFmt(rowFmt, colMap.bateria);
    const rawCost = getRaw(rowRaw, colMap.costo);
    const cost = parsearCostoMoneda(rawCost, getFmt(rowFmt, colMap.costo));

    if (!cod && !nom && !ser) continue;

    const header = { nombre: nom, marca, modelo, serie: ser || "S/S", codigo: cod || "S/C", ubicacion: ubi };
    const match = buscarMejorCoincidenciaEquipo(header, listaEquipos);

    fichas.push({
      id: `doc-anexo5-tab-${sheetName}-${r}`,
      tipo: "anexo_5",
      tipoTitulo: `Anexo 5: Ficha Técnica - ${nom || cod || ('Equipo #' + r)}`,
      sheetName,
      archivoOrigen: nombreArchivo,
      esIndividual: true,
      encabezado: header,
      costo_adquisicion: cost > 0 ? cost : null,
      especificaciones: {
        voltaje: volt || "220 VAC",
        potencia: pot || "Adecuada según fabricante",
        bateria: bat || "Batería de respaldo operativo"
      },
      matchedEquipoId: match?.equipo?.id || null,
      matchedCriterio: match?.criterio || null
    });
  }

  return fichas;
}

/**
 * Extrae Ficha Técnica individual de Anexo 5 con soporte para fotografía del equipo
 */
export function extraerFichaTecnicaAnexo5(rowsFormatted, rowsRaw, sheetName, listaEquipos = [], nombreArchivo = "", imagenes = []) {
  const nom = buscarValorEnCeldaOAdyacente(rowsFormatted, /nombre.*equipo|^equipo\b|denominaci[oó]n|descripci[oó]n.*equipo/i);
  const marca = buscarValorEnCeldaOAdyacente(rowsFormatted, /^marca\b|fabricante/i);
  const modelo = buscarValorEnCeldaOAdyacente(rowsFormatted, /^modelo\b/i);
  const serie = buscarValorEnCeldaOAdyacente(rowsFormatted, /n[o°uú].*serie|serie|s\/n/i);
  const codigo = buscarValorEnCeldaOAdyacente(rowsFormatted, /c[oó]d(igo)?(\s*(inst|patr|bio))?/i);
  const ubicacion = buscarValorEnCeldaOAdyacente(rowsFormatted, /ubicaci[oó]n|servicio/i);
  const voltaje = buscarValorEnCeldaOAdyacente(rowsFormatted, /voltaje/i);
  const potencia = buscarValorEnCeldaOAdyacente(rowsFormatted, /potencia/i);
  const bateria = buscarValorEnCeldaOAdyacente(rowsFormatted, /bater[ií]a/i);
  const costo = buscarValorEnCeldaOAdyacente(rowsFormatted, /precio.*compra|costo.*compra/i);
  const anoFab = buscarValorEnCeldaOAdyacente(rowsFormatted, /a[ñn]o.*fabricaci[oó]n/i);
  const vidaUtil = buscarValorEnCeldaOAdyacente(rowsFormatted, /vida.*[uú]til/i);
  const proveedor = buscarValorEnCeldaOAdyacente(rowsFormatted, /proveedor/i);

  const header = { nombre: nom, marca, modelo, serie, codigo, ubicacion };

  // 1. Coincidencia directa por campos extraídos
  let match = buscarMejorCoincidenciaEquipo(header, listaEquipos);

  // 2. Si no hubo match, probar con el nombre de la hoja
  if (!match && sheetName) {
    match = buscarMejorCoincidenciaEquipo({ codigo: sheetName, nombre: sheetName, serie: sheetName }, listaEquipos);
  }

  // 3. Si no hubo match, probar con el nombre del archivo
  if (!match && nombreArchivo) {
    const baseName = nombreArchivo.replace(/\.[^/.]+$/, "");
    match = buscarMejorCoincidenciaEquipo({ codigo: baseName, nombre: baseName, serie: baseName }, listaEquipos);
  }

  if (match?.equipo) {
    if (!header.nombre) header.nombre = match.equipo.nombre;
    if (!header.codigo) header.codigo = match.equipo.codigo_institucional || match.equipo.codigo_patrimonial;
    if (!header.serie || header.serie === "S/S") header.serie = match.equipo.serie;
    if (!header.marca || header.marca === "N/D") header.marca = match.equipo.fabricante;
    if (!header.modelo || header.modelo === "S/M") header.modelo = match.equipo.modelo;
  }

  const costNum = parsearCostoMoneda(costo);

  // Procesar fotografía del equipo: seleccionar la imagen de mayor tamaño/resolución
  let foto = null;
  const fotos = Array.isArray(imagenes) ? [...imagenes] : [];
  if (fotos.length > 0) {
    fotos.sort((a, b) => (b?.length || 0) - (a?.length || 0));
    foto = fotos[0];
  }

  return {
    id: `doc-anexo5-${sheetName}-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    tipo: "anexo_5",
    tipoTitulo: `Anexo 5: Ficha Técnica ${header.nombre ? '- ' + header.nombre : (sheetName || '')}`,
    sheetName,
    archivoOrigen: nombreArchivo,
    esIndividual: true,
    encabezado: header,
    foto,
    fotos: foto ? [foto] : [],
    costo_adquisicion: costNum > 0 ? costNum : null,
    ano_fabricacion: anoFab || null,
    vida_util: vidaUtil || null,
    proveedor: proveedor || null,
    especificaciones: {
      voltaje: voltaje || "220 VAC",
      potencia: potencia || "Adecuada según fabricante",
      bateria: bateria || "Batería de respaldo operativo"
    },
    matchedEquipoId: match?.equipo?.id || null,
    matchedCriterio: match?.criterio || null
  };
}

/**
 * Extrae Registro de Uso individual de Anexo 15
 */
export function extraerRegistroUsoAnexo15(rowsFormatted, rowsRaw, sheetName, listaEquipos = []) {
  const nom = buscarValorEnCeldaOAdyacente(rowsFormatted, /nombre.*equipo/);
  const marca = buscarValorEnCeldaOAdyacente(rowsFormatted, /marca/);
  const modelo = buscarValorEnCeldaOAdyacente(rowsFormatted, /modelo/);
  const serie = buscarValorEnCeldaOAdyacente(rowsFormatted, /serie/);
  const ubicacion = buscarValorEnCeldaOAdyacente(rowsFormatted, /ubicaci[oó]n/);

  const registros = [];
  for (let r = 10; r < rowsFormatted.length; r++) {
    const row = rowsFormatted[r];
    if (!Array.isArray(row)) continue;
    const f = limpiarTexto(row[0]);
    const hi = limpiarTexto(row[1]);
    const ei = limpiarTexto(row[2]);
    const hf = limpiarTexto(row[4]);
    const ef = limpiarTexto(row[5]);
    const obs = limpiarTexto(row[7]);
    const usr = limpiarTexto(row[8]);

    if (!f && !hi && !ei) continue;
    registros.push({
      fecha: f,
      hora_inicio: hi,
      estado_inicial: ei || "O",
      hora_final: hf,
      estado_final: ef || "O",
      observaciones: obs,
      usuario: usr
    });
  }

  const header = { nombre: nom, marca, modelo, serie, ubicacion };
  const match = buscarMejorCoincidenciaEquipo(header, listaEquipos);

  return {
    id: `doc-anexo15-${Date.now()}`,
    tipo: "anexo_15",
    tipoTitulo: "Anexo 15: Registro de Uso de Equipo",
    sheetName,
    esIndividual: true,
    encabezado: header,
    registros,
    matchedEquipoId: match?.equipo?.id || null,
    matchedCriterio: match?.criterio || null
  };
}

/**
 * Extrae documentos de un archivo Excel asignándolo específicamente a un tipo de Anexo.
 * Soporta libros individuales donde el usuario sube un anexo puntual en su propio segmento.
 */
export function extraerDocumentoDesdeArchivoEspecifico(workbook, nombreArchivo, tipoAnexo, listaEquipos = []) {
  const wb = workbook?.workbook || workbook;
  const sheetList = wb?.SheetNames || wb?.sheetNames || (wb?.Sheets ? Object.keys(wb.Sheets || {}) : []) || (workbook?.SheetNames || workbook?.sheetNames || []);
  if (!wb || !sheetList || !sheetList.length) {
    throw new Error(`El archivo Excel "${nombreArchivo || 'subido'}" no contiene hojas de cálculo legibles.`);
  }
  wb.SheetNames = sheetList;

  // Buscar hoja que coincida con el tipo o usar la primera hoja del libro
  let sheetName = sheetList.find(s => identificarTipoAnexo(s) === tipoAnexo);
  if (!sheetName) {
    sheetName = sheetList[0];
  }

  const ws = wb.Sheets[sheetName];
  const rowsFmt = ws ? XLSX.utils.sheet_to_json(ws, { header: 1, defval: "", raw: false }) : [];
  const rowsRaw = ws ? XLSX.utils.sheet_to_json(ws, { header: 1, defval: "", raw: true }) : [];

  let resultado = null;

  switch (tipoAnexo) {
    case "anexo_5": {
      const doc = extraerFichaTecnicaAnexo5(rowsFmt, rowsRaw, sheetName, listaEquipos);
      const docs = [];
      // Buscar todas las hojas que coincidan con anexo 5 o usar todas las hojas si se subió en este segmento
      let targetSheets = wb.SheetNames.filter(s => identificarTipoAnexo(s) === "anexo_5");
      if (!targetSheets.length) {
        targetSheets = wb.SheetNames;
      }

      targetSheets.forEach(sName => {
        const targetWs = wb.Sheets[sName];
        if (!targetWs) return;
        const rFmt = XLSX.utils.sheet_to_json(targetWs, { header: 1, defval: "", raw: false });
        const rRaw = XLSX.utils.sheet_to_json(targetWs, { header: 1, defval: "", raw: true });
        if (!rFmt || !rFmt.length) return;

        const imgsHoja = (wb._imagenesPorHoja && wb._imagenesPorHoja[sName])
          ? wb._imagenesPorHoja[sName]
          : (workbook?.imagenesPorHoja && workbook.imagenesPorHoja[sName]
              ? workbook.imagenesPorHoja[sName]
              : (wb._todasLasImagenes || workbook?.todasLasImagenes || []));

        // 1. Probar extracción tabular (múltiples equipos por fila)
        const tabulares = extraerFichasTecnicasTabulares(rFmt, rRaw, sName, listaEquipos, nombreArchivo);
        if (tabulares && tabulares.length > 0) {
          docs.push(...tabulares);
        } else {
          // 2. Extracción de formulario individual con foto del equipo
          const doc = extraerFichaTecnicaAnexo5(rFmt, rRaw, sName, listaEquipos, nombreArchivo, imgsHoja);
          if (doc.encabezado.nombre || doc.encabezado.codigo || doc.encabezado.serie || doc.matchedEquipoId || doc.foto) {
            docs.push(doc);
          }
        }
      });

      if (!docs.length && wb.SheetNames.length) {
        const sName = wb.SheetNames[0];
        const targetWs = wb.Sheets[sName];
        const rFmt = XLSX.utils.sheet_to_json(targetWs, { header: 1, defval: "", raw: false });
        const rRaw = XLSX.utils.sheet_to_json(targetWs, { header: 1, defval: "", raw: true });
        const imgsHoja = (wb._imagenesPorHoja && wb._imagenesPorHoja[sName])
          ? wb._imagenesPorHoja[sName]
          : (wb._todasLasImagenes || workbook?.todasLasImagenes || []);
        docs.push(extraerFichaTecnicaAnexo5(rFmt, rRaw, sName, listaEquipos, nombreArchivo, imgsHoja));
      }

      resultado = {
        tipo: "anexo_5",
        tipoDoc: "individual",
        tipoTitulo: "Anexo 5: Ficha Técnica Biomédica",
        sheetName: targetSheets[0] || sheetName,
        doc: docs[0] || null,
        docs: docs,
        documentoIndividual: docs[0] || null,
        documentosIndividuales: docs,
        hojaDetectada: { sheetName: targetSheets[0] || sheetName, tipo: "anexo_5" }
      };
      break;
    }
    case "anexo_6": {
      const doc = extraerOrdenServicioAnexo6(rowsFmt, rowsRaw, sheetName, listaEquipos);
      const docs = [];
      let targetSheets = wb.SheetNames.filter(s => identificarTipoAnexo(s) === "anexo_6");
      if (!targetSheets.length) targetSheets = wb.SheetNames;

      targetSheets.forEach(sName => {
        const targetWs = wb.Sheets[sName];
        if (!targetWs) return;
        const rFmt = XLSX.utils.sheet_to_json(targetWs, { header: 1, defval: "", raw: false });
        const rRaw = XLSX.utils.sheet_to_json(targetWs, { header: 1, defval: "", raw: true });
        if (!rFmt || !rFmt.length) return;
        const doc = extraerOrdenServicioAnexo6(rFmt, rRaw, sName, listaEquipos);
        doc.archivoOrigen = nombreArchivo;
        docs.push(doc);
      });

      resultado = {
        tipo: "anexo_6",
        tipoDoc: "individual",
        tipoTitulo: "Anexo 6: Órdenes de Trabajo y Servicio",
        sheetName: targetSheets[0] || sheetName,
        doc: docs[0] || null,
        docs: docs,
        documentoIndividual: docs[0] || null,
        documentosIndividuales: docs,
        hojaDetectada: { sheetName: targetSheets[0] || sheetName, tipo: "anexo_6" }
      };
      break;
    }
    case "anexo_7": {
      const doc = extraerHojaVidaAnexo7(rowsFmt, rowsRaw, sheetName, listaEquipos);
      const docs = [];
      let targetSheets = wb.SheetNames.filter(s => identificarTipoAnexo(s) === "anexo_7");
      if (!targetSheets.length) targetSheets = wb.SheetNames;

      targetSheets.forEach(sName => {
        const targetWs = wb.Sheets[sName];
        if (!targetWs) return;
        const rFmt = XLSX.utils.sheet_to_json(targetWs, { header: 1, defval: "", raw: false });
        const rRaw = XLSX.utils.sheet_to_json(targetWs, { header: 1, defval: "", raw: true });
        if (!rFmt || !rFmt.length) return;
        const doc = extraerHojaVidaAnexo7(rFmt, rRaw, sName, listaEquipos);
        doc.archivoOrigen = nombreArchivo;
        docs.push(doc);
      });

      resultado = {
        tipo: "anexo_7",
        tipoDoc: "individual",
        tipoTitulo: "Anexo 7: Hoja de Vida del Equipo",
        sheetName: targetSheets[0] || sheetName,
        doc: docs[0] || null,
        docs: docs,
        documentoIndividual: docs[0] || null,
        documentosIndividuales: docs,
        hojaDetectada: { sheetName: targetSheets[0] || sheetName, tipo: "anexo_7" }
      };
      break;
    }
    case "anexo_15": {
      const doc = extraerRegistroUsoAnexo15(rowsFmt, rowsRaw, sheetName, listaEquipos);
      const docs = [];
      let targetSheets = wb.SheetNames.filter(s => identificarTipoAnexo(s) === "anexo_15");
      if (!targetSheets.length) targetSheets = wb.SheetNames;

      targetSheets.forEach(sName => {
        const targetWs = wb.Sheets[sName];
        if (!targetWs) return;
        const rFmt = XLSX.utils.sheet_to_json(targetWs, { header: 1, defval: "", raw: false });
        const rRaw = XLSX.utils.sheet_to_json(targetWs, { header: 1, defval: "", raw: true });
        if (!rFmt || !rFmt.length) return;
        const doc = extraerRegistroUsoAnexo15(rFmt, rRaw, sName, listaEquipos);
        doc.archivoOrigen = nombreArchivo;
        docs.push(doc);
      });

      resultado = {
        tipo: "anexo_15",
        tipoDoc: "individual",
        tipoTitulo: "Anexo 15: Registro de Uso",
        sheetName: targetSheets[0] || sheetName,
        doc: docs[0] || null,
        docs: docs,
        documentoIndividual: docs[0] || null,
        documentosIndividuales: docs,
        hojaDetectada: { sheetName: targetSheets[0] || sheetName, tipo: "anexo_15" }
      };
      break;
    }
    case "anexo_9": {
      const multi = extraerContratosAnexo9(rowsFmt, rowsRaw, sheetName, listaEquipos);
      const sheet = {
        id: `multi-anexo9-${Date.now()}`,
        tipo: "anexo_9",
        tipoTitulo: "Anexo 9: Control de Contratos de Mantenimiento",
        sheetName,
        archivoOrigen: nombreArchivo,
        esMultiEquipo: true,
        filas: multi.filas
      };
      resultado = {
        tipo: "anexo_9",
        tipoDoc: "multi",
        tipoTitulo: sheet.tipoTitulo,
        sheetName,
        sheet,
        documentoMultiEquipo: sheet,
        hojaDetectada: { sheetName, tipo: "anexo_9" }
      };
      break;
    }
    case "anexo_4": {
      const multi = extraerRepuestosAnexo4(rowsFmt, rowsRaw, sheetName, listaEquipos);
      const sheet = {
        id: `multi-anexo4-${Date.now()}`,
        tipo: "anexo_4",
        tipoTitulo: "Anexo 4: Inventario de Repuestos y Accesorios",
        sheetName,
        archivoOrigen: nombreArchivo,
        esMultiEquipo: true,
        filas: multi.filas
      };
      resultado = {
        tipo: "anexo_4",
        tipoDoc: "multi",
        tipoTitulo: sheet.tipoTitulo,
        sheetName,
        sheet,
        documentoMultiEquipo: sheet,
        hojaDetectada: { sheetName, tipo: "anexo_4" }
      };
      break;
    }
    case "anexo_10":
    case "anexo_otros": {
      const multi = extraerCronogramaAnexo10(rowsFmt, rowsRaw, sheetName, listaEquipos);
      const sheet = {
        id: `multi-anexo10-${Date.now()}`,
        tipo: "anexo_10",
        tipoTitulo: "Anexo 10: Protocolo de Mantenimiento Preventivo",
        sheetName,
        archivoOrigen: nombreArchivo,
        esMultiEquipo: true,
        filas: multi.filas
      };
      resultado = {
        tipo: "anexo_10",
        tipoDoc: "multi",
        tipoTitulo: sheet.tipoTitulo,
        sheetName,
        sheet,
        documentoMultiEquipo: sheet,
        hojaDetectada: { sheetName, tipo: "anexo_10" }
      };
      break;
    }
    case "anexo_3": {
      const imgsHoja = (wb._imagenesPorHoja && wb._imagenesPorHoja[sheetName]) || (wb._todasLasImagenes || []);
      const imgsFila = (wb._imagenesPorFila && wb._imagenesPorFila[sheetName]) || {};
      const parsed = parsearHojaInventarioTecnico(ws, sheetName, imgsFila, imgsHoja);
      resultado = {
        tipo: "anexo_3",
        tipoDoc: "multi",
        tipoTitulo: "Anexo 3: Inventario Técnico",
        sheetName,
        equipos: parsed,
        equiposParsed: parsed,
        hojaDetectada: { sheetName, tipo: "anexo_3" }
      };
      break;
    }
    default: {
      resultado = { tipo: "auto", analisis: analizarLibroCompletoAnexos(wb, nombreArchivo, listaEquipos) };
      break;
    }
  }

  // Si el libro contiene múltiples hojas oficiales, analizar el libro completo para aprovechar todas las hojas
  if (wb.SheetNames.length > 1) {
    try {
      resultado.analisisCompleto = analizarLibroCompletoAnexos(wb, nombreArchivo, listaEquipos);
    } catch (_) {}
  }

  return resultado;
}

/**
 * Valida y analiza la compatibilidad del archivo Excel antes de importarlo a un segmento
 * Detecta discrepancias de contenido (ej: subir Anexo 4 en segmento de Anexo 5)
 */
export function validarYAnalizarArchivoSegmento(workbook, fileName, tipoEsperado) {
  const wb = workbook?.workbook || workbook;
  const sheetList = wb?.SheetNames || wb?.sheetNames || (wb?.Sheets ? Object.keys(wb.Sheets || {}) : []);
  if (!wb || !sheetList || !sheetList.length) {
    return {
      compatible: false,
      esDiscrepancia: false,
      motivo: "El libro Excel no contiene hojas de cálculo legibles."
    };
  }

  const nombresBonitos = {
    anexo_3: "Anexo 3: Inventario Técnico",
    anexo_4: "Anexo 4: Repuestos y Accesorios",
    anexo_5: "Anexo 5: Fichas Técnicas Biomédicas",
    anexo_6: "Anexo 6: Órdenes de Servicio Técnico",
    anexo_7: "Anexo 7: Hojas de Vida del Equipo",
    anexo_9: "Anexo 9: Control de Contratos de Mantenimiento",
    anexo_10: "Anexo 10: Protocolos de Mantenimiento",
    anexo_15: "Anexo 15: Registros de Uso"
  };

  if (!tipoEsperado || tipoEsperado === "auto") {
    return { compatible: true, esDiscrepancia: false, tipoDetectado: "auto" };
  }

  let contenidoTotal = "";
  const tiposPorHoja = [];

  sheetList.forEach(sName => {
    const ws = wb.Sheets[sName];
    if (!ws) return;
    const tHoja = identificarTipoAnexo(sName);
    if (tHoja !== "otro") {
      tiposPorHoja.push(tHoja);
    }
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "", raw: false });
    const topRows = rows.slice(0, 15);
    topRows.forEach(r => {
      if (Array.isArray(r)) {
        contenidoTotal += " " + normalizarTexto(r.join(" "));
      }
    });
  });

  const textoAnalisis = (normalizarTexto(fileName || "") + " " + contenidoTotal).toLowerCase();

  const puntuaciones = {
    anexo_3: 0,
    anexo_4: 0,
    anexo_5: 0,
    anexo_6: 0,
    anexo_7: 0,
    anexo_9: 0,
    anexo_10: 0,
    anexo_15: 0
  };

  tiposPorHoja.forEach(t => {
    if (puntuaciones[t] !== undefined) puntuaciones[t] += 6;
  });

  if (/anexo\s*3\b|inventario\s*t[eé]c|c[oó]digo institucional.*estado.*uso|\bcodigo\b.*\b(?:vidautil|codcont|codaux|nomofic|depacu)\b|\bnomofic\b.*\bcosto\b/i.test(textoAnalisis)) puntuaciones.anexo_3 += 5;
  if (/anexo\s*4\b|repuesto|accesorio|n[o°].*parte|rep.*acc/i.test(textoAnalisis)) puntuaciones.anexo_4 += 5;
  if (/anexo\s*5\b|ficha\s*t[eé]cnica|especificaciones\s*t[eé]cnicas|voltaje.*potencia/i.test(textoAnalisis)) puntuaciones.anexo_5 += 5;
  if (/anexo\s*6\b|orden\s*de\s*servicio|solicitud\s*de\s*servicio|problema\s*reportado|trabajo\s*realizado/i.test(textoAnalisis)) puntuaciones.anexo_6 += 5;
  if (/anexo\s*7\b|hoja\s*de\s*vida|historial\s*de\s*mantenimiento|intervenciones/i.test(textoAnalisis)) puntuaciones.anexo_7 += 5;
  if (/anexo\s*9\b|control.*contrato|p[oó]liza.*mantenimiento|empresa\s*proveedora.*vigencia/i.test(textoAnalisis)) puntuaciones.anexo_9 += 5;
  if (/anexo\s*10\b|cronograma.*preventivo|protocolo.*preventivo/i.test(textoAnalisis)) puntuaciones.anexo_10 += 5;
  if (/anexo\s*15\b|registro.*uso|horas.*uso.*turno|hora.*inicio.*hora.*fin/i.test(textoAnalisis)) puntuaciones.anexo_15 += 5;

  let mejorTipo = null;
  let maxScore = 0;
  for (const [t, s] of Object.entries(puntuaciones)) {
    if (s > maxScore) {
      maxScore = s;
      mejorTipo = t;
    }
  }

  if (mejorTipo && mejorTipo !== tipoEsperado && maxScore >= 5 && (puntuaciones[tipoEsperado] || 0) < maxScore) {
    return {
      compatible: true,
      esDiscrepancia: true,
      tipoDetectado: mejorTipo,
      tipoEsperado: tipoEsperado,
      nombreDetectado: nombresBonitos[mejorTipo] || mejorTipo,
      nombreEsperado: nombresBonitos[tipoEsperado] || tipoEsperado,
      motivo: `El contenido analizado coincide con "${nombresBonitos[mejorTipo]}" en lugar de "${nombresBonitos[tipoEsperado]}".`
    };
  }

  return {
    compatible: true,
    esDiscrepancia: false,
    tipoDetectado: tipoEsperado,
    tipoEsperado: tipoEsperado,
    nombreEsperado: nombresBonitos[tipoEsperado] || tipoEsperado
  };
}

/**
 * Analiza un libro Excel completo detectando todas las hojas de anexos oficiales
 * y estructurando documentos individuales y multi-equipo para vinculación
 */
export function analizarLibroCompletoAnexos(workbook, nombreArchivo, listaEquiposExistentes = []) {
  const wb = workbook?.workbook || workbook;
  const sheetList = wb?.SheetNames || wb?.sheetNames || (wb?.Sheets ? Object.keys(wb.Sheets || {}) : []) || (workbook?.SheetNames || workbook?.sheetNames || []);
  if (!wb || !sheetList || !sheetList.length) {
    throw new Error(`El libro Excel "${nombreArchivo || 'subido'}" no contiene hojas de cálculo legibles.`);
  }
  wb.SheetNames = sheetList;

  const hojasDetectadas = [];
  let anexo3Equipos = [];
  const documentosIndividuales = [];
  const documentosMultiEquipo = [];
  const otrasHojas = [];

  sheetList.forEach(sheetName => {
    const ws = wb.Sheets[sheetName];
    const rowsFmt = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "", raw: false });
    const rowsRaw = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "", raw: true });
    const tipo = identificarTipoAnexo(sheetName);

    hojasDetectadas.push({ sheetName, tipo, totalFilas: rowsFmt.length });

    switch (tipo) {
      case "anexo_3": {
        try {
          const imgsHoja = (wb._imagenesPorHoja && wb._imagenesPorHoja[sheetName]) || (wb._todasLasImagenes || []);
          const imgsFila = (wb._imagenesPorFila && wb._imagenesPorFila[sheetName]) || {};
          const equiposExtraidos = parsearHojaInventarioTecnico(ws, sheetName, imgsFila, imgsHoja);
          if (equiposExtraidos && equiposExtraidos.length > 0) {
            anexo3Equipos = equiposExtraidos;
          }
        } catch (e) {
          console.warn("No se pudieron extraer filas de Anexo 3:", e);
        }
        break;
      }
      case "anexo_9": {
        const res = extraerContratosAnexo9(rowsFmt, rowsRaw, sheetName, listaEquiposExistentes);
        documentosMultiEquipo.push({
          id: `multi-anexo9-${sheetName}`,
          tipo: "anexo_9",
          tipoTitulo: "Anexo 9: Control de Contratos de Mantenimiento",
          sheetName,
          esMultiEquipo: true,
          filas: res.filas
        });
        break;
      }
      case "anexo_4": {
        const res = extraerRepuestosAnexo4(rowsFmt, rowsRaw, sheetName, listaEquiposExistentes);
        documentosMultiEquipo.push({
          id: `multi-anexo4-${sheetName}`,
          tipo: "anexo_4",
          tipoTitulo: "Anexo 4: Inventario de Repuestos y Accesorios",
          sheetName,
          esMultiEquipo: true,
          filas: res.filas
        });
        break;
      }
      case "anexo_10": {
        const res = extraerCronogramaAnexo10(rowsFmt, rowsRaw, sheetName, listaEquiposExistentes);
        documentosMultiEquipo.push({
          id: `multi-anexo10-${sheetName}`,
          tipo: "anexo_10",
          tipoTitulo: "Anexo 10: Cronograma de Mantenimiento Preventivo",
          sheetName,
          esMultiEquipo: true,
          filas: res.filas
        });
        break;
      }
      case "anexo_7": {
        const doc = extraerHojaVidaAnexo7(rowsFmt, rowsRaw, sheetName, listaEquiposExistentes);
        documentosIndividuales.push(doc);
        break;
      }
      case "anexo_6": {
        const doc = extraerOrdenServicioAnexo6(rowsFmt, rowsRaw, sheetName, listaEquiposExistentes);
        documentosIndividuales.push(doc);
        break;
      }
      case "anexo_5": {
        const imgsHoja = (wb._imagenesPorHoja && wb._imagenesPorHoja[sheetName]) ? wb._imagenesPorHoja[sheetName] : (wb._todasLasImagenes || []);
        const doc = extraerFichaTecnicaAnexo5(rowsFmt, rowsRaw, sheetName, listaEquiposExistentes, nombreArchivo, imgsHoja);
        documentosIndividuales.push(doc);
        break;
      }
      case "anexo_15": {
        const doc = extraerRegistroUsoAnexo15(rowsFmt, rowsRaw, sheetName, listaEquiposExistentes);
        documentosIndividuales.push(doc);
        break;
      }
      default: {
        otrasHojas.push({ sheetName, tipo, totalFilas: rowsFmt.length });
        break;
      }
    }
  });

  // Si no se detectó una hoja con tipo "anexo_3" y anexo3Equipos quedó vacía,
  // probar solo hojas sin tipo de anexo definido ("otro") para no generar falsos equipos desde Anexos 5-15
  const tieneHojaAnexo3 = workbook.SheetNames.some(s => identificarTipoAnexo(s) === "anexo_3");
  if ((!anexo3Equipos || anexo3Equipos.length === 0) && !tieneHojaAnexo3) {
    for (const sName of workbook.SheetNames) {
      if (identificarTipoAnexo(sName) !== "otro") continue;
      const wSheet = workbook.Sheets[sName];
      const sImgsHoja = (wb._imagenesPorHoja && wb._imagenesPorHoja[sName]) || (wb._todasLasImagenes || []);
      const sImgsFila = (wb._imagenesPorFila && wb._imagenesPorFila[sName]) || {};
      const parsed = parsearHojaInventarioTecnico(wSheet, sName, sImgsFila, sImgsHoja);
      if (parsed && parsed.length > 0) {
        anexo3Equipos = parsed;
        break;
      }
    }
  }

  return {
    nombreArchivo: nombreArchivo || "Archivo Excel",
    hojasDetectadas,
    anexo3Equipos,
    documentosIndividuales,
    documentosMultiEquipo,
    otrasHojas
  };
}

/**
 * Vincula los documentos analizados a los equipos del inventario,
 * guardando los enlaces y derivando variables REB cuantitativas (CT, NDR, TRh, D, Fh)
 */
export async function vincularDocumentosConEquipos(equiposInventario, analisisDocumentos, mapeosManuales = {}) {
  if (!equiposInventario || !equiposInventario.length) {
    return { equiposActualizados: [], totalVinculaciones: 0 };
  }

  // Clonar para no mutar inesperadamente
  const listaActualizada = equiposInventario.map(e => ({
    ...e,
    documentos_vinculados: {
      hoja_vida: e.documentos_vinculados?.hoja_vida || null,
      contratos: Array.isArray(e.documentos_vinculados?.contratos) ? [...e.documentos_vinculados.contratos] : [],
      repuestos: Array.isArray(e.documentos_vinculados?.repuestos) ? [...e.documentos_vinculados.repuestos] : [],
      ordenes_servicio: Array.isArray(e.documentos_vinculados?.ordenes_servicio) ? [...e.documentos_vinculados.ordenes_servicio] : [],
      registros_uso: Array.isArray(e.documentos_vinculados?.registros_uso) ? [...e.documentos_vinculados.registros_uso] : [],
      ficha_tecnica: e.documentos_vinculados?.ficha_tecnica || null,
      fichas_tecnicas: Array.isArray(e.documentos_vinculados?.fichas_tecnicas) ? [...e.documentos_vinculados.fichas_tecnicas] : (e.documentos_vinculados?.ficha_tecnica ? [e.documentos_vinculados.ficha_tecnica] : []),
      protocolos: Array.isArray(e.documentos_vinculados?.protocolos) ? [...e.documentos_vinculados.protocolos] : []
    }
  }));

  let totalVinculaciones = 0;

  // 1. Vincular documentos individuales (Anexo 7, 6, 5, 15)
  (analisisDocumentos.documentosIndividuales || []).forEach(doc => {
    const eqId = mapeosManuales[doc.id] !== undefined ? mapeosManuales[doc.id] : doc.matchedEquipoId;
    if (!eqId) return;

    const targetEq = listaActualizada.find(e => String(e.id) === String(eqId));
    if (!targetEq) return;

    if (doc.tipo === "anexo_7") {
      targetEq.documentos_vinculados.hoja_vida = doc;
      totalVinculaciones++;
    } else if (doc.tipo === "anexo_6") {
      targetEq.documentos_vinculados.ordenes_servicio.push(doc);
      totalVinculaciones++;
    } else if (doc.tipo === "anexo_5") {
      targetEq.documentos_vinculados.ficha_tecnica = doc;
      if (!Array.isArray(targetEq.documentos_vinculados.fichas_tecnicas)) {
        targetEq.documentos_vinculados.fichas_tecnicas = [];
      }
      const idxFicha = targetEq.documentos_vinculados.fichas_tecnicas.findIndex(f => f.id === doc.id || (f.archivoOrigen === doc.archivoOrigen && f.sheetName === doc.sheetName));
      if (idxFicha >= 0) {
        targetEq.documentos_vinculados.fichas_tecnicas[idxFicha] = doc;
      } else {
        targetEq.documentos_vinculados.fichas_tecnicas.push(doc);
      }
      if (doc.foto) {
        targetEq.foto = doc.foto;
        targetEq.documentos_vinculados.ficha_tecnica.foto = doc.foto;
      }
      const enc = doc.encabezado || {};
      if (enc.serie && enc.serie !== "S/S" && enc.serie !== "N/D" && (!targetEq.serie || targetEq.serie === "S/S" || targetEq.serie === "N/D")) {
        targetEq.serie = enc.serie;
      }
      if (enc.marca && enc.marca !== "N/D" && (!targetEq.fabricante || targetEq.fabricante === "N/D")) {
        targetEq.fabricante = enc.marca;
      }
      if (enc.modelo && enc.modelo !== "S/M" && (!targetEq.modelo || targetEq.modelo === "S/M")) {
        targetEq.modelo = enc.modelo;
      }
      if (enc.ubicacion && (!targetEq.ubicacion || targetEq.ubicacion === "Hospital Central")) {
        targetEq.ubicacion = enc.ubicacion;
      }
      if (doc.costo_adquisicion && !targetEq.costo_adquisicion) {
        targetEq.costo_adquisicion = doc.costo_adquisicion;
      }
      totalVinculaciones++;
    } else if (doc.tipo === "anexo_15") {
      targetEq.documentos_vinculados.registros_uso.push(doc);
      totalVinculaciones++;
    }
  });

  // 2. Vincular documentos multi-equipo (Anexo 9, 4, 10)
  (analisisDocumentos.documentosMultiEquipo || []).forEach(sheet => {
    (sheet.filas || []).forEach(row => {
      const eqId = mapeosManuales[row.rowId] !== undefined ? mapeosManuales[row.rowId] : row.matchedEquipoId;
      if (!eqId) return;

      const targetEq = listaActualizada.find(e => String(e.id) === String(eqId));
      if (!targetEq) return;

      if (sheet.tipo === "anexo_9") {
        targetEq.documentos_vinculados.contratos.push(row);
        totalVinculaciones++;
      } else if (sheet.tipo === "anexo_4") {
        targetEq.documentos_vinculados.repuestos.push(row);
        totalVinculaciones++;
      } else if (sheet.tipo === "anexo_10") {
        targetEq.documentos_vinculados.protocolos.push(row);
        totalVinculaciones++;
      }
    });
  });

  // 3. Calcular variables REB cuantitativas sugeridas para cada equipo
  listaActualizada.forEach(eq => {
    let costoContratos = 0;
    (eq.documentos_vinculados.contratos || []).forEach(c => {
      costoContratos += (Number(c.costo_contrato) || 0);
    });

    let costoRepuestos = 0;
    let totalPiezas = 0;
    (eq.documentos_vinculados.repuestos || []).forEach(r => {
      const cant = Number(r.cantidad) || 1;
      const cu = Number(r.costo_compra) || 0;
      const ct = Number(r.costo_total) || 0;
      costoRepuestos += (ct > 0 ? ct : (cant * cu));
      totalPiezas += cant;
    });

    const ctCalculado = (costoContratos + costoRepuestos) > 0 ? (costoContratos + costoRepuestos) : null;
    let ndrSugerido = null;
    if (totalPiezas > 0) {
      ndrSugerido = totalPiezas >= 2 ? 0 : 1;
    }

    let trhSugerido = null;
    if (eq.documentos_vinculados.ordenes_servicio && eq.documentos_vinculados.ordenes_servicio.length > 0) {
      const sumaHoras = eq.documentos_vinculados.ordenes_servicio.reduce((acc, os) => acc + (Number(os.horas_reparacion) || 4), 0);
      trhSugerido = Math.round((sumaHoras / eq.documentos_vinculados.ordenes_servicio.length) * 10) / 10;
    }

    let dSugerido = null;
    let fhSugerido = null;
    if (eq.documentos_vinculados.registros_uso && eq.documentos_vinculados.registros_uso.length > 0) {
      dSugerido = 0.02; // Inactividad controlada
      fhSugerido = 6.0;  // 6 horas de uso en turnos
    }

    eq.parametros_reb_sugeridos = {
      ct: ctCalculado,
      ndr: ndrSugerido,
      trh: trhSugerido,
      trh_rep: trhSugerido,
      d: dSugerido,
      fh: fhSugerido,
      fuente: "Vinculación Automática de Documentos y Anexos UGEM"
    };
  });

  // Guardar masivamente en un único paso atómico seguro
  await guardarLoteEquipos(listaActualizada);

  return {
    equiposActualizados: listaActualizada,
    totalVinculaciones
  };
}

/**
 * Genera muestra institucional de demostración con anexos completos vinculados a los equipos
 */
export function generarMuestraDemostrativaAnexos(equipos) {
  if (!equipos || !equipos.length) return { documentosIndividuales: [], documentosMultiEquipo: [] };

  const eqMesa = equipos.find(e => coincideBusqueda(e.nombre, "Mesa") || e.codigo_patrimonial === "25217") || equipos[0];
  const eqMonitor = equipos.find(e => coincideBusqueda(e.nombre, "Monitor") || e.codigo_patrimonial === "EQ-1002") || (equipos.length > 1 ? equipos[1] : equipos[0]);

  const docHojaVida = {
    id: "doc-demo-anexo7-mesa",
    tipo: "anexo_7",
    tipoTitulo: "Anexo 7: Hoja de Vida del Equipo",
    sheetName: "Anexo 7-Hoja de vida",
    esIndividual: true,
    encabezado: {
      nombre: eqMesa.nombre || "Mesa Quirúrgica",
      marca: eqMesa.fabricante || "AMSCO",
      modelo: eqMesa.modelo || "Quantum 3080 SP",
      serie: eqMesa.serie || "AMS-99214",
      ubicacion: eqMesa.ubicacion || "Quirófano Central 1"
    },
    eventos: [
      {
        fecha: "2024-03-10",
        orden_servicio: "OS-2024-032",
        evento: "Mantenimiento Preventivo Semestral",
        descripcion: "Calibración de bomba electrohidráulica y lubricación de columnas",
        responsable: "Ing. Roberto Morales",
        observaciones: "Operativo conforme a normas del fabricante"
      },
      {
        fecha: "2024-08-22",
        orden_servicio: "OS-2024-098",
        evento: "Mantenimiento Correctivo Menor",
        descripcion: "Ajuste de conector de pedal remoto y cambio de fusible de seguridad",
        responsable: "Tec. Carlos Mendoza",
        observaciones: "Pruebas eléctricas y de aislamiento aprobadas"
      },
      {
        fecha: "2024-11-15",
        orden_servicio: "OS-2024-142",
        evento: "Mantenimiento Correctivo",
        descripcion: "Reemplazo de electroválvula de elevación Trendelenburg con repuesto nuevo",
        responsable: "Ing. Roberto Morales",
        observaciones: "Prueba de carga dinámica de 200 kg superada"
      }
    ],
    matchedEquipoId: eqMesa.id,
    matchedCriterio: "Código Institucional"
  };

  const docOrdenServicio = {
    id: "doc-demo-anexo6-mesa",
    tipo: "anexo_6",
    tipoTitulo: "Anexo 6: Orden de Servicio Técnico",
    sheetName: "Anexo 6-Orden de serv",
    esIndividual: true,
    encabezado: {
      nombre: eqMesa.nombre || "Mesa Quirúrgica",
      marca: eqMesa.fabricante || "AMSCO",
      modelo: eqMesa.modelo || "Quantum 3080 SP",
      serie: eqMesa.serie || "AMS-99214",
      ubicacion: eqMesa.ubicacion || "Quirófano Central 1"
    },
    reporta: "Lic. Andrea Rojas (Jefa de Quirófano)",
    problema: "Retraso en descenso de posición Trendelenburg durante procedimiento",
    tecnico: "Ing. Roberto Morales (Especialista Biomédico)",
    horas_reparacion: 4.5,
    matchedEquipoId: eqMesa.id,
    matchedCriterio: "Número de Serie"
  };

  const docFichaTecnica = {
    id: "doc-demo-anexo5-mesa",
    tipo: "anexo_5",
    tipoTitulo: "Anexo 5: Ficha Técnica Biomédica",
    sheetName: "Anexo 5-Ficha técnica",
    esIndividual: true,
    encabezado: {
      nombre: eqMesa.nombre || "Mesa Quirúrgica",
      marca: eqMesa.fabricante || "AMSCO",
      modelo: eqMesa.modelo || "Quantum 3080 SP",
      serie: eqMesa.serie || "AMS-99214",
      codigo: eqMesa.codigo_patrimonial || "25217",
      ubicacion: eqMesa.ubicacion || "Quirófano Central 1"
    },
    especificaciones: {
      voltaje: "220 VAC / 50-60 Hz",
      potencia: "850 W",
      bateria: "Batería de respaldo 2x12V gel sellada plomo-ácido",
      presion_hidraulica: "2100 PSI"
    },
    matchedEquipoId: eqMesa.id,
    matchedCriterio: "Código Institucional"
  };

  const docRegistroUso = {
    id: "doc-demo-anexo15-mesa",
    tipo: "anexo_15",
    tipoTitulo: "Anexo 15: Registro de Uso de Equipo",
    sheetName: "Anexo 15-Registro de uso",
    esIndividual: true,
    encabezado: {
      nombre: eqMesa.nombre || "Mesa Quirúrgica",
      marca: eqMesa.fabricante || "AMSCO",
      modelo: eqMesa.modelo || "Quantum 3080 SP",
      serie: eqMesa.serie || "AMS-99214",
      ubicacion: eqMesa.ubicacion || "Quirófano Central 1"
    },
    registros: [
      { fecha: "2026-10-25", hora_inicio: "08:00", estado_inicial: "O", hora_final: "14:30", estado_final: "O", observaciones: "Cirugía General", usuario: "Dr. Villarroel" },
      { fecha: "2026-10-26", hora_inicio: "08:30", estado_inicial: "O", hora_final: "15:00", estado_final: "O", observaciones: "Traumatología", usuario: "Dra. Choque" },
      { fecha: "2026-10-27", hora_inicio: "07:30", estado_inicial: "O", hora_final: "13:00", estado_final: "O", observaciones: "Neurocirugía", usuario: "Dr. Baldivieso" }
    ],
    matchedEquipoId: eqMesa.id,
    matchedCriterio: "Número de Serie"
  };

  const multiContratos = {
    id: "multi-anexo9-demo",
    tipo: "anexo_9",
    tipoTitulo: "Anexo 9: Control de Contratos de Mantenimiento",
    sheetName: "Anexo 9-Control contratos",
    esMultiEquipo: true,
    filas: [
      {
        rowId: "anx9-demo-1",
        codigo: eqMesa.codigo_patrimonial || "25217",
        equipo: eqMesa.nombre || "Mesa Quirúrgica",
        marca: eqMesa.fabricante || "AMSCO",
        modelo: eqMesa.modelo || "Quantum 3080 SP",
        serie: eqMesa.serie || "AMS-99214",
        proveedor: "Steris / AMSCO Bolivia S.R.L.",
        vencimiento: "2026-12-31",
        periodo: "12 Meses (Anual)",
        tipo_contrato: "Contrato Anual Preventivo Integral",
        costo_contrato: 3800,
        observaciones: "Incluye 2 visitas preventivas semestrales y atención correctiva ilimitada",
        matchedEquipoId: eqMesa.id,
        matchedCriterio: "Código Institucional"
      },
      {
        rowId: "anx9-demo-2",
        codigo: eqMonitor.codigo_patrimonial || "EQ-1002",
        equipo: eqMonitor.nombre || "Monitor de Signos Vitales",
        marca: eqMonitor.fabricante || "Philips",
        modelo: eqMonitor.modelo || "IntelliVue MP70",
        serie: eqMonitor.serie || "PH-88412",
        proveedor: "Philips Healthcare Bolivia",
        vencimiento: "2026-10-15",
        periodo: "12 Meses",
        tipo_contrato: "Póliza de Servicio y Calibración Certificada",
        costo_contrato: 2500,
        observaciones: "Calibración con simulador certificado de ECG, SpO2 y Presión Invasiva",
        matchedEquipoId: eqMonitor.id,
        matchedCriterio: "Código Institucional"
      }
    ]
  };

  const multiRepuestos = {
    id: "multi-anexo4-demo",
    tipo: "anexo_4",
    tipoTitulo: "Anexo 4: Inventario de Repuestos y Accesorios",
    sheetName: "Anexo 4-Inventario rep. y acc.",
    esMultiEquipo: true,
    filas: [
      {
        rowId: "anx4-demo-1",
        repuesto: "Electroválvula hidráulica 24V DC",
        equipo_asociado: eqMesa.nombre || "Mesa Quirúrgica",
        numero_parte: "EV-AMS-3080-01",
        cantidad: 2,
        costo_compra: 1040,
        costo_total: 2080,
        proveedor: "Steris Medical Parts",
        fecha_recepcion: "2024-03-12",
        matchedEquipoId: eqMesa.id,
        matchedCriterio: "Nombre Canónico"
      },
      {
        rowId: "anx4-demo-2",
        repuesto: "Cable troncal ECG 5 latiguillos + Sensor SpO2 adulto",
        equipo_asociado: eqMonitor.nombre || "Monitor de Signos Vitales",
        numero_parte: "M1668A-PH",
        cantidad: 3,
        costo_compra: 450,
        costo_total: 1350,
        proveedor: "Philips Healthcare",
        fecha_recepcion: "2024-05-18",
        matchedEquipoId: eqMonitor.id,
        matchedCriterio: "Nombre Canónico"
      }
    ]
  };

  return {
    documentosIndividuales: [docHojaVida, docOrdenServicio, docFichaTecnica, docRegistroUso],
    documentosMultiEquipo: [multiContratos, multiRepuestos]
  };
}

