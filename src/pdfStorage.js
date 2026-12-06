/**
 * Almacenamiento de PDFs importados en IndexedDB.
 *
 * Los documentos vinculados solo conservan una referencia corta (`pdfRef`);
 * los bytes del PDF viven aquí para no saturar localStorage. Se usa
 * principalmente para las órdenes de trabajo del Anexo 6, tanto en el
 * talonario del Hospital del Niño como en el formulario oficial del anexo.
 */

const DB_NAME = "biomed_reb_pdfs";
const STORE_NAME = "pdfs";
const DB_VERSION = 1;

let dbPromise = null;

function abrirDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    try {
      if (typeof indexedDB === "undefined") {
        reject(new Error("IndexedDB no disponible"));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "ref" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("No se pudo abrir IndexedDB de PDFs"));
      req.onblocked = () => reject(new Error("IndexedDB de PDFs bloqueado por otra pestaña"));
    } catch (err) {
      reject(err);
    }
  });
  return dbPromise;
}

export function esPdf(file) {
  if (!file) return false;
  return file.type === "application/pdf" || /\.pdf$/i.test(String(file.name || ""));
}

export function esRefPdf(valor) {
  return typeof valor === "string" && /^pdf_[0-9a-f]+_[0-9]+$/i.test(valor);
}

function calcularRef(dataUrl) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < dataUrl.length; i++) {
    const code = dataUrl.charCodeAt(i);
    h1 = ((h1 ^ code) * 0x01000193) >>> 0;
    h2 = ((h2 + code + (h2 << 5)) * 0x01000193) >>> 0;
  }
  return `pdf_${h1.toString(16)}${h2.toString(16)}_${dataUrl.length}`;
}

function archivoADataUrl(file) {
  return new Promise((resolve, reject) => {
    const lector = new FileReader();
    lector.onload = () => resolve(String(lector.result || ""));
    lector.onerror = () => reject(lector.error || new Error("No se pudo leer el PDF"));
    lector.readAsDataURL(file);
  });
}

/**
 * Guarda el PDF en IndexedDB y devuelve una referencia corta para el registro.
 * Si IndexedDB falla, se conserva el dataUrl en memoria para la sesión actual.
 */
export async function guardarPdf(file) {
  if (!esPdf(file)) {
    throw new Error("El archivo seleccionado no es un PDF.");
  }

  const datos = await file.slice(0, 5).arrayBuffer();
  const cabecera = new TextDecoder("latin1").decode(new Uint8Array(datos));
  if (!cabecera.startsWith("%PDF-")) {
    throw new Error("El archivo no tiene una cabecera PDF válida (%PDF-).");
  }

  const dataUrl = await archivoADataUrl(file);
  const ref = calcularRef(dataUrl);
  const metadata = {
    ref,
    dataUrl,
    nombre: file.name || "orden.pdf",
    mime: file.type || "application/pdf",
    tamano: file.size || 0,
    fecha: Date.now()
  };

  try {
    const db = await abrirDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(metadata);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error("Error escribiendo el PDF"));
      tx.onabort = () => reject(tx.error || new Error("Escritura de PDF abortada"));
    });
    return metadata;
  } catch (err) {
    console.warn("No se pudo guardar el PDF en IndexedDB; se conserva solo en memoria:", err);
    return { ...metadata, ref: null };
  }
}

export async function leerPdf(ref) {
  if (!ref) return null;
  try {
    const db = await abrirDB();
    return await new Promise(resolve => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(ref);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch (err) {
    console.warn("No se pudo leer el PDF desde IndexedDB:", err);
    return null;
  }
}

function dataUrlABlob(dataUrl) {
  const partes = String(dataUrl || "").split(",");
  if (partes.length < 2) throw new Error("El PDF guardado no es válido.");
  const mime = (partes[0].match(/data:([^;]+)/) || [])[1] || "application/pdf";
  const binario = atob(partes[1]);
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/** Abre el PDF en una pestaña nueva. Acepta una referencia o un dataUrl en memoria. */
export async function abrirPdfRef(ref, opciones = {}) {
  const { dataUrl = null, nombre = "orden.pdf" } = opciones || {};
  let origen = dataUrl;
  if (!origen && ref) {
    const guardado = await leerPdf(ref);
    origen = guardado?.dataUrl || null;
  }
  if (!origen) throw new Error("No se encontró el PDF guardado. Vuelva a subir el archivo.");

  let url = origen;
  let creado = false;
  try {
    if (/^data:/i.test(origen)) {
      url = URL.createObjectURL(dataUrlABlob(origen));
      creado = true;
    }
    const ventana = window.open(url, "_blank", "noopener");
    if (!ventana) {
      const enlace = document.createElement("a");
      enlace.href = url;
      enlace.target = "_blank";
      enlace.rel = "noopener";
      enlace.download = nombre || "orden.pdf";
      document.body.appendChild(enlace);
      enlace.click();
      enlace.remove();
    }
  } finally {
    if (creado) {
      // Se libera después de que el navegador haya tenido tiempo de abrirlo.
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
  }
}

/**
 * Extracción mínima de texto de PDFs sin comprimir (como los que genera jsPDF).
 * No reemplaza a un lector OCR: si el PDF es escaneado, devuelve una cadena vacía
 * y el usuario puede asignar el equipo manualmente.
 */
export async function leerTextoBasicoPdf(file) {
  try {
    const buffer = await file.slice(0, 4 * 1024 * 1024).arrayBuffer();
    const crudo = new TextDecoder("latin1").decode(new Uint8Array(buffer));
    const coincidencias = crudo.match(/\(((?:\\.|[^\\()])*)\)/g) || [];
    return coincidencias.map(token => token.slice(1, -1)
      .replace(/\\([0-7]{1,3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)))
      .replace(/\\([()\\])/g, "$1")
      .replace(/\\n/g, " ")
      .replace(/\\r/g, " ")
      .replace(/\\t/g, " ")
    ).join(" ").replace(/\s+/g, " ").trim();
  } catch (err) {
    console.warn("No se pudo extraer texto básico del PDF:", err);
    return "";
  }
}

export function detectarFormatoOrdenPdf(nombreArchivo = "", texto = "") {
  const combinado = `${nombreArchivo || ""} ${texto || ""}`.toLowerCase();
  if (/anexo\s*6\b|formulario.*anexo|orden\s+de\s+servicio|solicitud\s+de\s+servicio|trabajo\s+realizado/i.test(combinado)) {
    return { clave: "anexo_6", etiqueta: "PDF del Anexo 6 oficial" };
  }
  if (/hospital\s+del\s+niño|hospital\s+del\s+nino|ovidio\s+aliaga|orden\s+de\s+trabajo/i.test(combinado)) {
    return { clave: "hospital_nino", etiqueta: "PDF del Hospital del Niño" };
  }
  return { clave: "orden_trabajo", etiqueta: "PDF de orden de trabajo" };
}

export function extraerCodigoEquipoDeTexto(texto = "") {
  const fuente = String(texto || "").toUpperCase();
  const patrones = [
    /\b[A-Z]{2,6}\d{8,16}\b/,
    /\b[A-Z]{2,4}\d{1,4}[A-Z]\d{8,12}\b/,
    /\b[A-Z]\d{2}-\d{3}-\d{4}-\d{2}\b/,
    /\b[A-Z]{2,5}-\d{6,}\b/
  ];
  for (const patron of patrones) {
    const encontrado = fuente.match(patron);
    if (encontrado) return encontrado[0];
  }
  return "";
}

/** Campos habituales del talonario y del formulario oficial, cuando hay texto seleccionable. */
export function extraerCamposOrdenDeTexto(texto = "") {
  const plano = String(texto || "").replace(/\s+/g, " ").trim();
  const valor = (expresion) => {
    const encontrado = plano.match(expresion);
    if (!encontrado) return "";
    return String(encontrado[1] || "")
      .replace(/\s+jsPDF[\s\S]*$/i, "")
      .replace(/\s+D:\d[\s\S]*$/, "")
      .trim();
  };

  return {
    codigo: valor(/N[°º]\s*DE\s*INVENTARIO:\s*([A-Z0-9-]{4,40})/i),
    nombre: valor(/DESCRIPCI[oÓ]N:\s*(.{2,80}?)(?=\s+(?:MARCA|MODELO|N[°º]|UBICACI[oÓ]N|SERVICIO):|$)/i),
    marca: valor(/MARCA:\s*(.{1,60}?)(?=\s+(?:MODELO|N[°º]|UBICACI[oÓ]N|DESCRIPCI[oÓ]N):|$)/i),
    modelo: valor(/MODELO:\s*(.{1,60}?)(?=\s+(?:N[°º]|UBICACI[oÓ]N|DESCRIPCI[oÓ]N|MARCA):|$)/i),
    serie: valor(/N[°º]\s*DE\s*SERIE:\s*(.{1,40}?)(?=\s+(?:N[°º]|UBICACI[oÓ]N|DESCRIPCI[oÓ]N|MARCA):|$)/i),
    ubicacion: valor(/UBICACI[oÓ]N:\s*(.{1,60}?)(?=\s+(?:DATOS|SERVICIO|UNIDAD|REPORTE|OBSERVACI[oÓ]N|DESCRIPCI[oÓ]N):|$)/i),
    reporta: valor(/UNIDAD\s+SOLICITANTE:\s*(.{1,60}?)(?=\s+(?:REQUERIMIENTO|DATOS|MARCA|SERVICIO):|$)/i),
    problema: valor(/REQUERIMIENTO:\s*(.{1,80}?)(?=\s+(?:DATOS|DESCRIPCI[oÓ]N|MARCA|SERVICIO):|$)/i),
    tecnico: valor(/T[EÉ]CNICO(?:\s+RESPONSABLE)?:\s*(.{1,60}?)(?=\s+(?:OBSERVACI[oÓ]N|FECHA|CONFORMIDAD|FIRMA):|$)/i)
  };
}
