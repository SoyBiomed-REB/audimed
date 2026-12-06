/**
 * Visor fiel de los anexos oficiales R.M. N° 0129/2026.
 *
 * Renderiza en HTML el MISMO XML OpenXML que produce el exportador lossless:
 * estilos (fuente, relleno, borde, alineación), celdas combinadas, anchos de
 * columna, alturas de fila y la fotografía del Anexo 5. Así, "Ver" muestra
 * exactamente lo que luego se descarga en Excel.
 */
import { HOJAS_OFICIALES, construirUnzOficial } from "./exportadorOficial.js";
import { excelSerialAISO } from "./textUtils.js";

const DECODER = new TextDecoder("utf-8");

function dec(u8) {
  return DECODER.decode(u8);
}

function parseXml(xml) {
  return new DOMParser().parseFromString(xml, "application/xml");
}

function hijos(el, nombre) {
  if (!el) return [];
  let lista = [];
  try { lista = Array.from(el.getElementsByTagNameNS("*", nombre)); } catch (_) {}
  if (!lista.length) {
    try { lista = Array.from(el.getElementsByTagName(nombre)); } catch (_) {}
  }
  return lista;
}

function hijo(el, nombre) {
  return hijos(el, nombre)[0] || null;
}

function attr(el, nombre) {
  if (!el) return "";
  return el.getAttribute(nombre) || el.getAttributeNS("*", nombre) || "";
}

function texto(el) {
  return el ? (el.textContent || "") : "";
}

function numCol(letras) {
  let n = 0;
  for (const ch of String(letras || "")) n = n * 26 + (ch.toUpperCase().charCodeAt(0) - 64);
  return n;
}

function letraCol(n) {
  let s = "";
  while (n > 0) {
    n--;
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26);
  }
  return s;
}

function parsearRef(ref) {
  const m = /^([A-Z]+)(\d+)$/.exec(String(ref || ""));
  return m ? { col: numCol(m[1]), fila: Number(m[2]) } : null;
}

function parsearRango(ref) {
  const m = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(String(ref || ""));
  if (!m) return null;
  return {
    c1: numCol(m[1]), f1: Number(m[2]),
    c2: numCol(m[3] || m[1]), f2: Number(m[4] || m[2])
  };
}

function escaparHtml(valor) {
  return String(valor ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Resuelve colores `rgb`, `indexed` y `theme` a CSS hex. */
function colorCss(nodo, tema, indexados) {
  if (!nodo) return "";
  const rgb = attr(nodo, "rgb");
  if (rgb.length >= 6) return `#${rgb.slice(-6)}`;
  const idx = attr(nodo, "indexed");
  if (idx !== "" && indexados[Number(idx)]) return indexados[Number(idx)];
  const th = attr(nodo, "theme");
  if (th !== "" && tema[Number(th)]) return tema[Number(th)];
  return "";
}

function coloresDelTema(unz) {
  const resultado = {};
  const datos = unz["xl/theme/theme1.xml"];
  if (!datos) return resultado;
  const esquema = hijo(parseXml(dec(datos)), "clrScheme");
  if (!esquema) return resultado;
  const orden = ["dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"];
  orden.forEach((nombre, i) => {
    const contenedor = hijo(esquema, nombre);
    if (!contenedor) return;
    const srgb = hijo(contenedor, "srgbClr");
    const sys = hijo(contenedor, "sysClr");
    const valor = srgb ? attr(srgb, "val") : (sys ? attr(sys, "lastClr") : "");
    if (valor) resultado[i] = `#${valor.slice(-6)}`;
  });
  return resultado;
}

/** Parsea styles.xml + theme1.xml a estilos CSS por id de celda (s="..."). */
function estilosDe(unz) {
  const datos = unz["xl/styles.xml"];
  const tema = coloresDelTema(unz);
  const indexados = {};
  let fonts = [], fills = [], borders = [], xfs = [], esFecha = [];
  const formatosNumero = {};

  if (datos) {
    const doc = parseXml(dec(datos));
    const contenedorFmt = hijo(doc, "numFmts");
    if (contenedorFmt) {
      hijos(contenedorFmt, "numFmt").forEach(n => {
        formatosNumero[attr(n, "numFmtId")] = attr(n, "formatCode");
      });
    }
    const idxCont = hijo(doc, "indexedColors");
    if (idxCont) {
      hijos(idxCont, "rgbColor").forEach((n, i) => {
        const v = attr(n, "rgb");
        if (v) indexados[i] = `#${v.slice(-6)}`;
      });
    }
    fonts = hijos(hijo(doc, "fonts"), "font").map(f => {
      const szEl = hijo(f, "sz");
      const nameEl = hijo(f, "name");
      return {
        bold: !!hijo(f, "b"),
        italic: !!hijo(f, "i"),
        underline: !!hijo(f, "u"),
        size: Number(attr(szEl, "val") || 10) || 10,
        color: colorCss(hijo(f, "color"), tema, indexados),
        name: attr(nameEl, "val") || "Calibri"
      };
    });
    fills = hijos(hijo(doc, "fills"), "fill").map(f => {
      const patron = hijo(f, "patternFill");
      if (!patron || attr(patron, "patternType") === "none") return { bg: "" };
      return { bg: colorCss(hijo(patron, "fgColor"), tema, indexados) };
    });
    borders = hijos(hijo(doc, "borders"), "border").map(b => {
      return ["left", "right", "top", "bottom"].map(lado => {
        const n = hijo(b, lado);
        const estilo = n ? attr(n, "style") : "";
        if (!estilo || estilo === "none") return "";
        const color = colorCss(hijo(n, "color"), tema, indexados) || "#7f7f7f";
        return `${lado}:1px solid ${color}`;
      }).filter(Boolean).join(";");
    });
    const listaXfs = hijos(hijo(doc, "cellXfs"), "xf");
    xfs = listaXfs.map(xf => {
      const al = hijo(xf, "alignment");
      const numFmtId = Number(attr(xf, "numFmtId") || 0);
      const codigo = String(formatosNumero[numFmtId] || "");
      // Formatos de fecha nativos (14-22, 27-36, 45-47, 50-58) y formatos
      // personalizados de la plantilla como "dd/mm/yyyy".
      const fecha = (numFmtId >= 14 && numFmtId <= 22)
        || (numFmtId >= 27 && numFmtId <= 36)
        || (numFmtId >= 45 && numFmtId <= 47)
        || (numFmtId >= 50 && numFmtId <= 58)
        || (/[dD]/.test(codigo) && /[mM]/.test(codigo) && /[yY]/.test(codigo));
      return {
        fontId: Number(attr(xf, "fontId") || 0),
        fillId: Number(attr(xf, "fillId") || 0),
        borderId: Number(attr(xf, "borderId") || 0),
        numFmtId,
        fecha,
        horizontal: al ? attr(al, "horizontal") : "",
        vertical: al ? attr(al, "vertical") : "",
        wrap: al ? attr(al, "wrapText") === "1" : false
      };
    });
    esFecha = xfs.map(x => x.fecha);
  }
  return { fonts, fills, borders, xfs, esFecha };
}

function cssDeCelda(estiloId, est) {
  const xf = est.xfs[Number(estiloId) || 0] || {};
  const font = est.fonts[xf.fontId] || {};
  const fill = est.fills[xf.fillId] || {};
  const partes = [
    "box-sizing:border-box",
    "padding:2px 4px",
    "white-space:pre-wrap",
    `font-family:${font.name || "Calibri"},Arial,sans-serif`,
    `font-size:${font.size || 10}pt`
  ];
  if (font.bold) partes.push("font-weight:700");
  if (font.italic) partes.push("font-style:italic");
  if (font.underline) partes.push("text-decoration:underline");
  if (font.color) partes.push(`color:${font.color}`);
  if (fill.bg) partes.push(`background-color:${fill.bg}`);
  const borde = est.borders[xf.borderId];
  if (borde) partes.push(borde);
  if (xf.horizontal) partes.push(`text-align:${xf.horizontal}`);
  if (xf.vertical) {
    const v = { top: "top", center: "middle", bottom: "bottom" }[xf.vertical] || xf.vertical;
    partes.push(`vertical-align:${v}`);
  }
  if (xf.wrap) partes.push("word-break:break-word");
  return partes.join(";");
}

function cadenasCompartidas(unz) {
  const datos = unz["xl/sharedStrings.xml"];
  if (!datos) return [];
  const doc = parseXml(dec(datos));
  return hijos(doc, "si").map(si => hijos(si, "t").map(t => texto(t)).join(""));
}

function valorDeCelda(celda, shared, estiloId, est) {
  const tipo = attr(celda, "t");
  if (tipo === "inlineStr") {
    const isEl = hijo(celda, "is");
    return isEl ? hijos(isEl, "t").map(t => texto(t)).join("") : "";
  }
  const v = texto(hijo(celda, "v"));
  if (tipo === "s") return shared[Number(v)] ?? "";
  if (tipo === "b") return v === "1" ? "VERDADERO" : "FALSO";
  if (tipo === "str" || tipo === "e") return v;
  if ((tipo === "" || tipo === "n") && est?.esFecha?.[Number(estiloId) || 0]) {
    const iso = excelSerialAISO(v);
    if (iso) {
      const [y, m, d] = iso.split("-");
      return `${d}/${m}/${y}`;
    }
  }
  return v;
}

/** Renderiza una hoja oficial prellenada como tabla HTML. */
export function renderizarAnexoOficialHtml(celdasPorHoja, nombreHoja, opciones = {}) {
  const { imagenes = {} } = opciones || {};
  const meta = HOJAS_OFICIALES.find(h => h.nombre === nombreHoja);
  if (!meta) return "";

  const unz = construirUnzOficial(celdasPorHoja, { soloHoja: nombreHoja, imagenes });
  const datosHoja = unz[meta.archivo];
  if (!datosHoja) return "";

  const doc = parseXml(dec(datosHoja));
  const shared = cadenasCompartidas(unz);
  const est = estilosDe(unz);

  const celdas = {};
  let maxFila = 1, maxCol = 1;
  const sheetData = hijo(doc, "sheetData");
  if (sheetData) {
    hijos(sheetData, "row").forEach(row => {
      const fila = Number(attr(row, "r") || 0);
      if (!fila) return;
      hijos(row, "c").forEach(c => {
        const ref = attr(c, "r");
        const pos = parsearRef(ref);
        if (!pos) return;
        const estiloId = attr(c, "s");
        celdas[ref] = { valor: valorDeCelda(c, shared, estiloId, est), estilo: estiloId };
        if (pos.fila > maxFila) maxFila = pos.fila;
        if (pos.col > maxCol) maxCol = pos.col;
      });
    });
  }

  const merges = hijos(hijo(doc, "mergeCells"), "mergeCell")
    .map(m => parsearRango(attr(m, "ref")))
    .filter(Boolean);
  const span = {};
  const cubiertas = new Set();
  merges.forEach(m => {
    span[`${m.f1}:${m.c1}`] = m;
    for (let f = m.f1; f <= m.f2; f++) {
      for (let c = m.c1; c <= m.c2; c++) {
        if (f !== m.f1 || c !== m.c1) cubiertas.add(`${f}:${c}`);
      }
    }
    if (m.f2 > maxFila) maxFila = m.f2;
    if (m.c2 > maxCol) maxCol = m.c2;
  });

  const anchos = {};
  hijos(hijo(doc, "cols"), "col").forEach(c => {
    const min = Number(attr(c, "min") || 1);
    const max = Number(attr(c, "max") || min);
    const px = Math.max(24, Math.round((Number(attr(c, "width") || 10) * 7 + 5)));
    for (let i = min; i <= max; i++) anchos[i] = px;
  });

  const alturas = {};
  if (sheetData) {
    hijos(sheetData, "row").forEach(row => {
      const ht = Number(attr(row, "ht") || 0);
      if (ht) alturas[Number(attr(row, "r"))] = Math.round(ht * 1.333);
    });
  }

  const dimension = parsearRango(attr(hijo(doc, "dimension"), "ref"));
  if (dimension) {
    maxFila = Math.max(maxFila, dimension.f2);
    maxCol = Math.max(maxCol, dimension.c2);
  }

  const foto = imagenes[nombreHoja];
  const fotoPos = foto && meta.foto
    ? { fila: meta.foto.desdeFila + 1, col: meta.foto.desdeCol + 1 }
    : null;

  const colgroup = `<colgroup>${Array.from({ length: maxCol }, (_, i) => {
    const c = i + 1;
    return `<col style="width:${anchos[c] || 72}px"/>`;
  }).join("")}</colgroup>`;

  const filasHtml = [];
  for (let f = 1; f <= maxFila; f++) {
    const celdasHtml = [];
    for (let c = 1; c <= maxCol; c++) {
      if (cubiertas.has(`${f}:${c}`)) continue;

      const ref = `${letraCol(c)}${f}`;
      const info = celdas[ref] || { valor: "", estilo: "" };
      let estilo = cssDeCelda(info.estilo, est);
      if (alturas[f]) estilo += `;height:${alturas[f]}px`;
      const merge = span[`${f}:${c}`] || null;
      if (fotoPos && fotoPos.fila === f && fotoPos.col === c) {
        estilo += `;background-image:url('${foto}');background-size:contain;background-repeat:no-repeat;background-position:center;min-height:120px`;
      }
      const atributos = [
        `style="${estilo}"`,
        merge ? `colspan="${merge.c2 - merge.c1 + 1}"` : "",
        merge && merge.f2 > merge.f1 ? `rowspan="${merge.f2 - merge.f1 + 1}"` : ""
      ].filter(Boolean).join(" ");
      celdasHtml.push(`<td ${atributos}>${escaparHtml(info.valor)}</td>`);
    }
    filasHtml.push(`<tr>${celdasHtml.join("")}</tr>`);
  }

  return `<table class="visor-oficial-table" style="border-collapse:collapse;table-layout:fixed;width:max-content;min-width:100%;background:#fff;font-family:Calibri,Arial,sans-serif;">${colgroup}<tbody>${filasHtml.join("")}</tbody></table>`;
}
