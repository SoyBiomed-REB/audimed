/**
 * Exportador SIN PÉRDIDA de los anexos oficiales R.M. N° 0129/2026.
 *
 * SheetJS (edición community) reconstruye el libro al escribir y descarta
 * estilos, anchos de columna, tema, cadenas compartidas y propiedades de
 * impresión. Para cumplir la norma, este módulo parte de los BYTES ORIGINALES
 * del Excel ministerial y únicamente sustituye el contenido de las celdas,
 * conservando todos los atributos `s="..."` (estilo), combinaciones, filas,
 * columnas, drawings y definiciones de impresión tal como vienen en la plantilla.
 */
import * as fflate from "fflate";
import { PLANTILLA_ANEXOS_RM0586_BASE64 } from "./plantillaAnexosBase64.js";
import { normalizarFechaISO, isoAExcelSerial } from "./textUtils.js";

const DECODER = new TextDecoder("utf-8");
const MIME_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Mapa nombre de hoja oficial -> parte XML, rId y orden dentro del libro. */
export const HOJAS_OFICIALES = [
  { nombre: "Anexo 3-Inventario técnico", archivo: "xl/worksheets/sheet1.xml", rId: "rId1", hojaId: "1", inicio: 5, ultimaOriginal: 7, plantilla: 6, pieDesde: 8 },
  { nombre: "Anexo 4-Inventario rep. y acc.", archivo: "xl/worksheets/sheet2.xml", rId: "rId2", hojaId: "4", inicio: 5, ultimaOriginal: 6, plantilla: 6, pieDesde: 7 },
  { nombre: "Anexo 5-Ficha técnica", archivo: "xl/worksheets/sheet3.xml", rId: "rId3", hojaId: "3", inicio: 0, ultimaOriginal: 0, plantilla: 0, pieDesde: 0, foto: { desdeCol: 12, desdeFila: 17, hastaCol: 18, hastaFila: 23 } },
  { nombre: "Anexo 6-Orden de serv", archivo: "xl/worksheets/sheet4.xml", rId: "rId4", hojaId: "9", inicio: 0, ultimaOriginal: 0, plantilla: 0, pieDesde: 0 },
  { nombre: "Anexo 7-Hoja de vida", archivo: "xl/worksheets/sheet5.xml", rId: "rId5", hojaId: "5", inicio: 12, ultimaOriginal: 21, plantilla: 13, pieDesde: 22 },
  { nombre: "Anexo 8-Indicadores", archivo: "xl/worksheets/sheet6.xml", rId: "rId6", hojaId: "11", inicio: 0, ultimaOriginal: 0, plantilla: 0, pieDesde: 0 },
  { nombre: "Anexo 9-Control contratos", archivo: "xl/worksheets/sheet7.xml", rId: "rId7", hojaId: "10", inicio: 5, ultimaOriginal: 7, plantilla: 6, pieDesde: 8 },
  { nombre: "Anexo 10-Prot. Preventivo", archivo: "xl/worksheets/sheet8.xml", rId: "rId8", hojaId: "8", inicio: 0, ultimaOriginal: 0, plantilla: 0, pieDesde: 0 },
  { nombre: "Anexo 11-Prot. Cuid diario", archivo: "xl/worksheets/sheet9.xml", rId: "rId9", hojaId: "7", inicio: 0, ultimaOriginal: 0, plantilla: 0, pieDesde: 0 },
  { nombre: "Anexo 15-Registro de uso", archivo: "xl/worksheets/sheet10.xml", rId: "rId10", hojaId: "12", inicio: 0, ultimaOriginal: 0, plantilla: 0, pieDesde: 0 }
];

function base64ABytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function escaparXml(valor) {
  return String(valor)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Extrae las filas de <sheetData> manteniendo su XML íntegro. */
function extraerFilas(sheetXml) {
  const ref = /<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/.exec(sheetXml);
  if (!ref) return { antes: sheetXml, despues: "", filas: [], bloque: "" };
  const filas = [];
  const re = /<row\b([^>]*?)\/>|<row\b([^>]*?)>([\s\S]*?)<\/row>/g;
  let m;
  while ((m = re.exec(ref[1])) !== null) {
    const attrs = m[1] || m[2] || "";
    const num = Number(/\br="(\d+)"/.exec(attrs)?.[1] || 0);
    if (!num) continue;
    filas.push({ num, xml: m[0] });
  }
  // `antes` termina JUSTO ANTES de <sheetData> y `despues` empieza JUSTO
  // DESPUÉS de </sheetData>, de modo que la recomposición en
  // inyectarValoresEnHoja produce una sola etiqueta de apertura y cierre.
  return {
    antes: sheetXml.slice(0, ref.index),
    despues: sheetXml.slice(ref.index + ref[0].length),
    filas,
    bloque: ref[0]
  };
}

function numerarFila(rowXml, nuevoNumero) {
  return rowXml
    .replace(/(<row\b[^>]*?\br=")\d+(")/, `$1${nuevoNumero}$2`)
    .replace(/(\br="[A-Z]+)\d+(")/g, `$1${nuevoNumero}$2`);
}

function columnaDeRef(ref) {
  return (/^([A-Z]+)/.exec(ref) || [, ""])[1];
}

/**
 * IDs de estilo (índices de cellXfs) cuyo formato numérico es de fecha.
 * La plantilla ministerial tiene la mayoría de celdas de fecha con
 * numFmtId="0" (General): allí un serial se mostraría como "44097" en Excel.
 * En esas celdas se escribe la fecha como texto ISO; solo se usa serial
 * cuando el estilo trae realmente un formato de fecha.
 */
function estilosConFormatoFecha(unz) {
  const resultado = new Set();
  const datos = unz["xl/styles.xml"];
  if (!datos) return resultado;
  const xml = DECODER.decode(datos);

  const formatos = {};
  const bloqueFmt = /<numFmts\b[^>]*>([\s\S]*?)<\/numFmts>/.exec(xml);
  if (bloqueFmt) {
    const re = /<numFmt\b([^>]*)\/>/g;
    let m;
    while ((m = re.exec(bloqueFmt[1])) !== null) {
      const id = /\bnumFmtId="(\d+)"/.exec(m[1])?.[1];
      const code = /\bformatCode="([^"]*)"/.exec(m[1])?.[1];
      if (id && code) formatos[id] = code;
    }
  }

  const bloqueXfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml);
  if (!bloqueXfs) return resultado;
  const xfs = bloqueXfs[1].match(/<xf\b[^>]*(?:\/>|>[\s\S]*?<\/xf>)/g) || [];
  xfs.forEach((xf, indice) => {
    const id = Number(/\bnumFmtId="(\d+)"/.exec(xf)?.[1] || 0);
    const codigo = String(formatos[id] || "");
    const esFecha = (id >= 14 && id <= 22)
      || (id >= 27 && id <= 36)
      || (id >= 45 && id <= 47)
      || (id >= 50 && id <= 58)
      || (/[dD]/.test(codigo) && /[mM]/.test(codigo) && /[yY]/.test(codigo));
    if (esFecha) resultado.add(String(indice));
  });
  return resultado;
}

/** Devuelve el id de estilo de una celda de la fila (o de la plantilla). */
function estiloDeColumna(rowXml, columna) {
  if (!rowXml) return null;
  const re = /<c\b([^>]*?)\/>|<c\b([^>]*?)>([\s\S]*?)<\/c>/g;
  let m;
  while ((m = re.exec(rowXml)) !== null) {
    const attrs = m[1] || m[2] || "";
    if (new RegExp(`\\br="${columna}\\d+"`).test(attrs)) {
      return /\bs="(\d+)"/.exec(attrs)?.[1] || null;
    }
  }
  return /\bs="(\d+)"/.exec(rowXml)?.[1] || null;
}

/** Reemplaza o inserta una celda conservando TODO sus atributos originales. */
function escribirCeldaEnFila(rowXml, ref, valor, tipo, estiloFallback, estilosFecha = null) {
  const patron = /<c\b([^>]*?)\/>|<c\b([^>]*?)>([\s\S]*?)<\/c>/g;
  let encontrada = false;
  const salida = rowXml.replace(patron, (match, attrsCierre, attrsApertura, contenido) => {
    const attrs = attrsCierre || attrsApertura || "";
    if (!new RegExp(`\\br="${ref}"`).test(attrs)) return match;
    encontrada = true;

    const attrsBase = attrs.replace(/\s+t="[^"]*"/g, "");
    const esVacio = valor === null || valor === undefined || valor === "";
    if (esVacio) return `<c${attrsBase}/>`;

    if (tipo === "d" || valor instanceof Date) {
      const iso = normalizarFechaISO(valor, { modoFecha: true });
      if (!iso) return `<c${attrsBase}/>`;
      const estiloCelda = /\bs="(\d+)"/.exec(attrs)?.[1] || estiloFallback;
      // Solo se escribe serial si la celda tiene formato de fecha; de lo
      // contrario Excel mostraría el número crudo (p. ej. 44097).
      if (estilosFecha?.has(String(estiloCelda))) {
        const serial = isoAExcelSerial(iso);
        if (serial == null) return `<c${attrsBase}/>`;
        return `<c${attrsBase}><v>${serial}</v></c>`;
      }
      return `<c${attrsBase} t="inlineStr"><is><t xml:space="preserve">${escaparXml(iso)}</t></is></c>`;
    }

    const esNumero = tipo === "n" || (tipo == null && typeof valor === "number");
    if (esNumero) {
      const num = Number(valor);
      const valorNum = Number.isFinite(num) ? String(num) : "0";
      return `<c${attrsBase}><v>${valorNum}</v></c>`;
    }
    return `<c${attrsBase} t="inlineStr"><is><t xml:space="preserve">${escaparXml(valor)}</t></is></c>`;
  });

  if (encontrada) return salida;

  // La celda no existe en la fila: la agregamos con el estilo de la columna.
  const columna = columnaDeRef(ref);
  const estilo = estiloDeColumna(rowXml, columna) || estiloFallback || "0";
  const esVacio = valor === null || valor === undefined || valor === "";
  let celdaNueva;
  if (esVacio) celdaNueva = `<c r="${ref}" s="${estilo}"/>`;
  else if (tipo === "d" || valor instanceof Date) {
    const iso = normalizarFechaISO(valor, { modoFecha: true });
    if (!iso) celdaNueva = `<c r="${ref}" s="${estilo}"/>`;
    else if (estilosFecha?.has(String(estilo))) {
      const serial = isoAExcelSerial(iso);
      celdaNueva = serial == null
        ? `<c r="${ref}" s="${estilo}"/>`
        : `<c r="${ref}" s="${estilo}"><v>${serial}</v></c>`;
    } else {
      celdaNueva = `<c r="${ref}" s="${estilo}" t="inlineStr"><is><t xml:space="preserve">${escaparXml(iso)}</t></is></c>`;
    }
  } else if (tipo === "n" || (tipo == null && typeof valor === "number")) {
    const num = Number(valor);
    celdaNueva = `<c r="${ref}" s="${estilo}"><v>${Number.isFinite(num) ? num : 0}</v></c>`;
  } else {
    celdaNueva = `<c r="${ref}" s="${estilo}" t="inlineStr"><is><t xml:space="preserve">${escaparXml(valor)}</t></is></c>`;
  }
  return salida.replace(/<\/row>$/, `${celdaNueva}</row>`);
}

/** Corrige las referencias de fila dentro de <mergeCells> al desplazar el pie. */
function desplazarCombinaciones(sheetXml, desdeFila, delta) {
  if (!delta) return sheetXml;
  return sheetXml.replace(/<mergeCell ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"\s*\/>/g, (match, c1, f1, c2, f2) => {
    const a = Number(f1) >= desdeFila ? Number(f1) + delta : Number(f1);
    const b = Number(f2) >= desdeFila ? Number(f2) + delta : Number(f2);
    return `<mergeCell ref="${c1}${a}:${c2}${b}"/>`;
  });
}

/** Actualiza <dimension> para reflejar las filas agregadas. */
function actualizarDimension(sheetXml, delta) {
  if (!delta) return sheetXml;
  return sheetXml.replace(/<dimension ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/, (match, c1, f1, c2, f2) => {
    return `<dimension ref="${c1}${f1}:${c2}${Number(f2) + delta}"`;
  });
}

/**
 * Inyecta valores en una hoja del libro oficial.
 * @param {string} sheetXml XML original de la hoja.
 * @param {Object<string,{v:any,t?:string}>} celdas Mapa "A1" -> { v, t }.
 * @param {object|null} config Configuración de filas de la hoja.
 * @param {Set<string>|null} estilosFecha IDs de estilos con formato de fecha.
 * @returns {{ xml: string, delta: number }}
 */
export function inyectarValoresEnHoja(sheetXml, celdas, config = null, estilosFecha = null) {
  const refs = Object.keys(celdas || {});
  if (!refs.length) return { xml: sheetXml, delta: 0 };

  const { antes, despues, filas, bloque } = extraerFilas(sheetXml);
  if (!bloque) return { xml: sheetXml, delta: 0 };

  const maxFila = refs.reduce((mx, ref) => {
    const n = Number(/\d+$/.exec(ref)?.[0] || 0);
    return n > mx ? n : mx;
  }, 0);

  const cfg = config || { inicio: 0, ultimaOriginal: 0, plantilla: 0, pieDesde: 0 };
  // Solo crecen las filas cuando los datos sobrepasan las filas de muestra
  // originales; las leyendas y notas oficiales se desplazan conservando
  // íntegramente sus estilos (no se regeneran con estilos aproximados).
  const delta = cfg.pieDesde > 0 && maxFila > cfg.ultimaOriginal
    ? maxFila - cfg.ultimaOriginal
    : 0;

  const mapa = new Map(filas.map(f => [f.num, f.xml]));
  const filaPlantillaOriginal = cfg.plantilla ? mapa.get(cfg.plantilla) : null;

  // 1) Desplazar las filas del pie (leyendas / notas) hacia abajo.
  if (delta > 0 && cfg.pieDesde > 0) {
    const desplazadas = new Map();
    mapa.forEach((xml, num) => {
      if (num >= cfg.pieDesde) desplazadas.set(num + delta, numerarFila(xml, num + delta));
    });
    desplazadas.forEach((xml, num) => mapa.set(num, xml));
  }

  // 2) Crear las filas de datos adicionales clonando el estilo de la plantilla.
  if (delta > 0 && filaPlantillaOriginal) {
    for (let n = cfg.ultimaOriginal + 1; n <= cfg.ultimaOriginal + delta; n++) {
      mapa.set(n, numerarFila(filaPlantillaOriginal, n));
    }
  }

  // 3) Escribir cada valor en su celda, conservando el estilo original.
  refs.forEach(ref => {
    const num = Number(/\d+$/.exec(ref)?.[0] || 0);
    if (!num) return;
    if (!mapa.has(num)) {
      if (filaPlantillaOriginal) mapa.set(num, numerarFila(filaPlantillaOriginal, num));
      else mapa.set(num, `<row r="${num}" spans="1:40"></row>`);
    }
    const info = celdas[ref] || {};
    let xmlFila = mapa.get(num);
    const estiloFallback = estiloDeColumna(filaPlantillaOriginal, columnaDeRef(ref));
    xmlFila = escribirCeldaEnFila(xmlFila, ref, info.v, info.t, estiloFallback, estilosFecha);
    mapa.set(num, xmlFila);
  });

  const nuevoSheetData = `<sheetData>${Array.from(mapa.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, xml]) => xml)
    .join("")}</sheetData>`;

  let resultado = antes + nuevoSheetData + despues;
  resultado = desplazarCombinaciones(resultado, cfg.pieDesde || 1e9, delta);
  resultado = actualizarDimension(resultado, delta);
  return { xml: resultado, delta };
}

/** Actualiza el área de impresión de una hoja cuando crecieron sus filas. */
function actualizarAreaImpresion(workbookXml, indiceHoja, delta) {
  if (!delta) return workbookXml;
  return workbookXml.replace(
    /(<definedName[^>]*localSheetId="(\d+)"[^>]*>)([\s\S]*?)(<\/definedName>)/g,
    (match, apertura, id, cuerpo, cierre) => {
      if (Number(id) !== indiceHoja) return match;
      const nuevoCuerpo = cuerpo.replace(/(\$[A-Z]{1,3}\$?\d+)$/, texto => {
        const m = /^(\$[A-Z]{1,3}\$?)(\d+)$/.exec(texto);
        return m ? `${m[1]}${Number(m[2]) + delta}` : texto;
      });
      return apertura + nuevoCuerpo + cierre;
    }
  );
}

/** Marca una hoja como activa y quita la selección del resto. */
function fijarHojaActiva(unz, nombreHoja) {
  const indice = HOJAS_OFICIALES.findIndex(h => h.nombre === nombreHoja);
  if (indice < 0) return;
  const nombreWorkbook = "xl/workbook.xml";
  let wb = DECODER.decode(unz[nombreWorkbook]);
  wb = wb.replace(/\bfirstSheet="\d+"/, 'firstSheet="0"')
    .replace(/\bactiveTab="\d+"/, `activeTab="${indice}"`);
  unz[nombreWorkbook] = new TextEncoder().encode(wb);

  HOJAS_OFICIALES.forEach(h => {
    const data = unz[h.archivo];
    if (!data) return;
    let xml = DECODER.decode(data);
    xml = xml.replace(/\s+tabSelected="1"/, "");
    if (h.nombre === nombreHoja) {
      xml = xml.replace(/<sheetView\b/, '<sheetView tabSelected="1"');
    }
    unz[h.archivo] = new TextEncoder().encode(xml);
  });
}

/** Reduce el libro a una sola hoja oficial, conservando estilos y tema. */
function recortarASolaHoja(unz, nombreHoja) {
  const meta = HOJAS_OFICIALES.find(h => h.nombre === nombreHoja);
  if (!meta) return;
  const indice = HOJAS_OFICIALES.indexOf(meta);
  const rutaWorkbook = "xl/workbook.xml";
  const rutaRels = "xl/_rels/workbook.xml.rels";
  const rutaTipos = "[Content_Types].xml";

  let wb = DECODER.decode(unz[rutaWorkbook]);
  const tagHoja = `<sheet name="${meta.nombre}" sheetId="${meta.hojaId}" r:id="${meta.rId}"/>`;
  wb = wb.replace(/<sheets>[\s\S]*?<\/sheets>/, `<sheets>${tagHoja}</sheets>`);
  wb = wb.replace(/\bfirstSheet="\d+"/, 'firstSheet="0"').replace(/\bactiveTab="\d+"/, 'activeTab="0"');
  wb = wb.replace(/<definedNames>[\s\S]*?<\/definedNames>/, match => {
    const definiciones = [...match.matchAll(/<definedName\b[^>]*localSheetId="(\d+)"[^>]*>[\s\S]*?<\/definedName>/g)]
      .filter(m => Number(m[1]) === indice)
      .map(m => m[0].replace(/localSheetId="\d+"/, 'localSheetId="0"'))
      .join("");
    return definiciones ? `<definedNames>${definiciones}</definedNames>` : "";
  });
  unz[rutaWorkbook] = new TextEncoder().encode(wb);

  let rels = DECODER.decode(unz[rutaRels]);
  rels = rels.replace(/<Relationship\b[^>]*\/>/g, match => {
    const esWorksheet = /relationships\/worksheet"/.test(match);
    const esTarget = new RegExp(`Id="${meta.rId}"`).test(match);
    return esWorksheet && !esTarget ? "" : match;
  });
  unz[rutaRels] = new TextEncoder().encode(rels);

  let tipos = DECODER.decode(unz[rutaTipos]);
  HOJAS_OFICIALES.forEach(h => {
    if (h !== meta) {
      tipos = tipos.replace(new RegExp(`<Override[^>]*PartName="/${h.archivo}"[^>]*/>`, "g"), "");
    }
  });
  unz[rutaTipos] = new TextEncoder().encode(tipos);

  // Mantener también coherentes las propiedades extendidas (número y lista
  // de hojas), para que Excel no reporte metadatos de las 10 hojas originales.
  const rutaApp = "docProps/app.xml";
  if (unz[rutaApp]) {
    let app = DECODER.decode(unz[rutaApp]);
    app = app.replace(/(<vt:i4>)\d+(<\/vt:i4>)/, "$11$2");
    app = app.replace(/<vt:vector size="\d+" baseType="lpstr">[\s\S]*?<\/vt:vector>/,
      `<vt:vector size="1" baseType="lpstr"><vt:lpstr>${escaparXml(meta.nombre)}</vt:lpstr></vt:vector>`);
    unz[rutaApp] = new TextEncoder().encode(app);
  }
}

/** Convierte un data URL de imagen en bytes y metadatos compatibles con Excel. */
function imagenDeDataUrl(dataUrl) {
  const match = /^data:image\/([a-zA-Z0-9+.-]+);base64,([\s\S]*)$/.exec(String(dataUrl || ""));
  if (!match) return null;
  let extension = match[1].toLowerCase();
  if (extension === "jpeg") extension = "jpg";
  const mimePorExtension = {
    png: "image/png",
    jpg: "image/jpeg",
    gif: "image/gif",
    bmp: "image/bmp",
    webp: "image/webp"
  };
  const mime = mimePorExtension[extension];
  if (!mime) return null;
  try {
    const bin = atob(match[2].replace(/\s/g, ""));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    if (!bytes.length) return null;
    return { extension, mime, bytes };
  } catch (_) {
    return null;
  }
}

/** Inserta la fotografía del equipo en el recuadro oficial de la ficha técnica. */
function insertarImagenEnHoja(unz, meta, dataUrl) {
  const imagen = imagenDeDataUrl(dataUrl);
  if (!imagen || !meta.foto || !unz[meta.archivo]) return false;

  const numeroMedia = 1 + Object.keys(unz).filter(k => /^xl\/media\/image\d+\./.test(k)).length;
  const numeroDrawing = 1 + Object.keys(unz).filter(k => /^xl\/drawings\/drawing\d+\.xml$/.test(k)).length;
  const rutaMedia = `xl/media/image${numeroMedia}.${imagen.extension}`;
  const rutaDrawing = `xl/drawings/drawing${numeroDrawing}.xml`;
  const rutaDrawingRels = `xl/drawings/_rels/drawing${numeroDrawing}.xml.rels`;
  const rutaSheetRels = `xl/worksheets/_rels/${meta.archivo.split("/").pop()}.rels`;

  let relsSheet = unz[rutaSheetRels] ? DECODER.decode(unz[rutaSheetRels]) : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`;
  const ids = [...relsSheet.matchAll(/\bId="rId(\d+)"/g)].map(m => Number(m[1]));
  const rId = `rId${ids.length ? Math.max(...ids) + 1 : 1}`;
  relsSheet = relsSheet.replace(/<\/Relationships>$/,
    `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${numeroDrawing}.xml"/></Relationships>`);

  const { desdeCol, desdeFila, hastaCol, hastaFila } = meta.foto;
  const drawing = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>${desdeCol}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${desdeFila}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${hastaCol}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${hastaFila}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Fotografia del equipo"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1" noChangeArrowheads="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1" cstate="print"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr bwMode="auto"><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></xdr:spPr></xdr:pic><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>`;
  const drawingRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image${numeroMedia}.${imagen.extension}"/></Relationships>`;

  let sheetXml = DECODER.decode(unz[meta.archivo]);
  if (!/<drawing\b/.test(sheetXml)) {
    sheetXml = sheetXml.replace(/<\/worksheet>\s*$/, `<drawing r:id="${rId}"/></worksheet>`);
  }

  const rutaTipos = "[Content_Types].xml";
  let tipos = DECODER.decode(unz[rutaTipos]);
  if (!new RegExp(`<Default Extension="${imagen.extension}"`).test(tipos)) {
    tipos = tipos.replace(/<\/Types>$/, `<Default Extension="${imagen.extension}" ContentType="${imagen.mime}"/></Types>`);
  }
  if (!tipos.includes(`PartName="/${rutaDrawing}"`)) {
    tipos = tipos.replace(/<\/Types>$/, `<Override PartName="/${rutaDrawing}" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>`);
  }

  unz[meta.archivo] = new TextEncoder().encode(sheetXml);
  unz[rutaSheetRels] = new TextEncoder().encode(relsSheet);
  unz[rutaDrawing] = new TextEncoder().encode(drawing);
  unz[rutaDrawingRels] = new TextEncoder().encode(drawingRels);
  unz[rutaMedia] = imagen.bytes;
  unz[rutaTipos] = new TextEncoder().encode(tipos);
  return true;
}

/**
 * Construye en memoria el libro oficial ya prellenado (sin comprimir).
 * Lo expone el visor para renderizar exactamente el mismo contenido que se exporta.
 *
 * @param {Object<string,Object<string,{v:any,t?:string}>>} celdasPorHoja
 * @param {object} opciones { soloHoja, hojaActiva, preservarDistribucion, imagenes }
 * @returns {Object<string,Uint8Array>}
 */
export function construirUnzOficial(celdasPorHoja = {}, opciones = {}) {
  const { soloHoja = null, hojaActiva = null, preservarDistribucion = false, imagenes = {} } = opciones || {};
  const unz = fflate.unzipSync(base64ABytes(PLANTILLA_ANEXOS_RM0586_BASE64));
  const estilosFecha = estilosConFormatoFecha(unz);

  const desplazamientos = {};
  HOJAS_OFICIALES.forEach((meta, indice) => {
    const celdas = celdasPorHoja[meta.nombre];
    if (!celdas || !Object.keys(celdas).length) return;
    const original = DECODER.decode(unz[meta.archivo]);
    const { xml, delta } = inyectarValoresEnHoja(original, celdas, preservarDistribucion ? null : meta, estilosFecha);
    unz[meta.archivo] = new TextEncoder().encode(xml);
    desplazamientos[indice] = delta;
  });

  // La fotografía se inyecta DESPUÉS de los valores y ANTES de recortar el
  // libro, para que el recorte conserve sus relaciones y content types.
  HOJAS_OFICIALES.forEach(meta => {
    const foto = imagenes[meta.nombre];
    if (foto) insertarImagenEnHoja(unz, meta, foto);
  });

  let workbookXml = DECODER.decode(unz["xl/workbook.xml"]);
  Object.entries(desplazamientos).forEach(([indice, delta]) => {
    workbookXml = actualizarAreaImpresion(workbookXml, Number(indice), delta);
  });
  unz["xl/workbook.xml"] = new TextEncoder().encode(workbookXml);

  if (soloHoja) {
    recortarASolaHoja(unz, soloHoja);
    fijarHojaActiva(unz, soloHoja);
  } else if (hojaActiva !== null) {
    fijarHojaActiva(unz, hojaActiva || HOJAS_OFICIALES[0].nombre);
  }
  // hojaActiva === null sin soloHoja => conservar la pestaña original.

  return unz;
}

/** Genera los bytes ZIP del libro oficial con los datos prellenados. */
export function construirLibroOficial(celdasPorHoja = {}, opciones = {}) {
  return fflate.zipSync(construirUnzOficial(celdasPorHoja, opciones), { level: 6 });
}

/** Descarga en el navegador/webview los bytes de un libro oficial. */
export function descargarLibroOficial(bytes, nombreArchivo) {
  const blob = new Blob([bytes], { type: MIME_XLSX });
  const url = URL.createObjectURL(blob);
  const enlace = document.createElement("a");
  enlace.href = url;
  enlace.download = nombreArchivo;
  enlace.style.display = "none";
  document.body.appendChild(enlace);
  enlace.click();
  enlace.remove();
  if (typeof setTimeout === "function") {
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
}

/** Convierte un worksheet trivial (como los que Produce setCelda) a mapa de celdas. */
export function celdasDeWorksheetVirtual(ws) {
  const celdas = {};
  if (!ws) return celdas;
  Object.keys(ws).forEach(ref => {
    if (ref.startsWith("!")) return;
    const celda = ws[ref];
    if (!celda) return;
    celdas[ref] = { v: celda.v, t: celda.t };
  });
  return celdas;
}
