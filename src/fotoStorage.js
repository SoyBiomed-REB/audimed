/**
 * Almacenamiento de fotografías en IndexedDB.
 *
 * localStorage tiene una cuota muy pequeña (≈5 MB) y no es adecuado para
 * imágenes en base64. Las fotos se guardan aquí y en el catálogo solo quedan
 * referencias cortas. Modelo canónico por equipo:
 *
 *   - `fotoRef`: referencia de la foto PRINCIPAL (primera que se subió).
 *   - `fotos`: arreglo ordenado con TODAS las referencias (la primera es la principal).
 *   - `foto`: data URL de la foto principal en memoria (se hidrata al cargar).
 *
 * Se mantienen los slots antiguos (`documentos_vinculados.*.foto`) solo como
 * origen de migración; al persistir se consolidan todos en el modelo canónico.
 */

const DB_NAME = "biomed_reb_fotos";
const STORE_NAME = "fotos";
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
      req.onerror = () => reject(req.error || new Error("No se pudo abrir IndexedDB"));
      req.onblocked = () => reject(new Error("IndexedDB bloqueado por otra pestaña"));
    } catch (err) {
      reject(err);
    }
  });
  return dbPromise;
}

export function esDataUrlImagen(valor) {
  return typeof valor === "string" && /^data:image\//i.test(valor);
}

export function esRefFoto(valor) {
  return typeof valor === "string" && /^foto_[0-9a-f]+_[0-9]+$/i.test(valor);
}

function calcularRef(dataUrl) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < dataUrl.length; i++) {
    const code = dataUrl.charCodeAt(i);
    h1 = ((h1 ^ code) * 0x01000193) >>> 0;
    h2 = ((h2 + code + (h2 << 5)) * 0x01000193) >>> 0;
  }
  return `foto_${h1.toString(16)}${h2.toString(16)}_${dataUrl.length}`;
}

export async function guardarFoto(dataUrl) {
  if (!esDataUrlImagen(dataUrl)) return null;
  const ref = calcularRef(dataUrl);
  try {
    const db = await abrirDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put({ ref, dataUrl, fecha: Date.now() });
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error("Error escribiendo foto"));
      tx.onabort = () => reject(tx.error || new Error("Escritura de foto abortada"));
    });
    return ref;
  } catch (err) {
    console.warn("No se pudo guardar la foto en IndexedDB; se conservará en el registro:", err);
    return null;
  }
}

export async function obtenerFotos(refs) {
  const mapa = new Map();
  const lista = [...new Set((refs || []).filter(Boolean))];
  if (!lista.length) return mapa;
  try {
    const db = await abrirDB();
    await Promise.all(lista.map(ref => new Promise(resolve => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(ref);
      req.onsuccess = () => {
        const valor = req.result;
        if (valor && valor.dataUrl) mapa.set(ref, valor.dataUrl);
        resolve();
      };
      req.onerror = () => resolve();
    })));
  } catch (err) {
    console.warn("No se pudieron leer fotos desde IndexedDB:", err);
  }
  return mapa;
}

/** Reduce una imagen a un tamaño seguro para almacenarla y exportarla. */
export function comprimirImagen(dataUrl, maxLado = 1280, calidad = 0.82) {
  if (!esDataUrlImagen(dataUrl)) return Promise.resolve(dataUrl);
  return new Promise(resolve => {
    try {
      const img = new Image();
      img.onload = () => {
        try {
          const escala = Math.min(1, maxLado / Math.max(img.width || 1, img.height || 1));
          const ancho = Math.max(1, Math.round((img.width || 1) * escala));
          const alto = Math.max(1, Math.round((img.height || 1) * escala));
          const canvas = document.createElement("canvas");
          canvas.width = ancho;
          canvas.height = alto;
          const ctx = canvas.getContext("2d");
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, ancho, alto);
          ctx.drawImage(img, 0, 0, ancho, alto);
          const comprimida = canvas.toDataURL("image/jpeg", calidad);
          resolve(comprimida && comprimida.length < dataUrl.length ? comprimida : dataUrl);
        } catch (_) {
          resolve(dataUrl);
        }
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    } catch (_) {
      resolve(dataUrl);
    }
  });
}

/**
 * Devuelve todos los espacios donde un equipo puede tener una foto.
 * Cada slot es { objeto, clave, esReferencia }.
 */
function slotsFotos(eq) {
  const slots = [];
  const add = (objeto, clave, esReferencia = false) => {
    if (objeto && typeof objeto === "object") slots.push({ objeto, clave, esReferencia });
  };

  add(eq, "foto");
  add(eq, "fotoRef", true);

  if (Array.isArray(eq?.fotos)) {
    eq.fotos.forEach((foto, i) => {
      if (typeof foto === "string") add(eq.fotos, i);
      else if (foto && typeof foto === "object") {
        add(foto, "foto");
        add(foto, "fotoRef", true);
      }
    });
  }

  const docs = eq?.documentos_vinculados;
  if (docs && typeof docs === "object") {
    add(docs, "foto");
    add(docs, "fotoRef", true);
    if (docs.ficha_tecnica && typeof docs.ficha_tecnica === "object") {
      add(docs.ficha_tecnica, "foto");
      add(docs.ficha_tecnica, "fotoRef", true);
      if (Array.isArray(docs.ficha_tecnica.fotos)) {
        docs.ficha_tecnica.fotos.forEach((f, i) => {
          if (typeof f === "string") add(docs.ficha_tecnica.fotos, i);
        });
      }
    }
    if (Array.isArray(docs.fichas_tecnicas)) {
      docs.fichas_tecnicas.forEach(f => {
        if (!f || typeof f !== "object") return;
        add(f, "foto");
        add(f, "fotoRef", true);
        if (Array.isArray(f.fotos)) {
          f.fotos.forEach((valor, i) => {
            if (typeof valor === "string") add(f.fotos, i);
          });
        }
      });
    }
  }

  if (eq?.ficha_tecnica && typeof eq.ficha_tecnica === "object") {
    add(eq.ficha_tecnica, "foto");
    add(eq.ficha_tecnica, "fotoRef", true);
  }

  return slots;
}

function sinDuplicados(valores) {
  return [...new Set(valores.filter(v => typeof v === "string" && v.trim()))];
}

/** Fotos ya hidratadas (data URLs) de un equipo, en orden y sin repetir. */
export function fotosDelEquipo(equipo) {
  if (!equipo || typeof equipo !== "object") return [];
  const fotos = [];
  for (const slot of slotsFotos(equipo)) {
    if (slot.esReferencia) continue;
    const valor = slot.objeto[slot.clave];
    if (esDataUrlImagen(valor) && !fotos.includes(valor)) fotos.push(valor);
  }
  return fotos;
}

/** Quita de todos los espacios del equipo las fotos y referencias que no estén en `conservar`. */
export function quitarFotosFuera(equipo, conservar) {
  for (const slot of slotsFotos(equipo)) {
    if (slot.esReferencia) {
      delete slot.objeto[slot.clave];
      continue;
    }
    const valor = slot.objeto[slot.clave];
    if (esDataUrlImagen(valor) && !conservar.includes(valor)) slot.objeto[slot.clave] = null;
  }
}

/** Primera foto subida: la que se usa en ficha técnica, Anexo 5 y reportes. */
export function fotoPrincipalEquipo(equipo) {
  return fotosDelEquipo(equipo)[0] || null;
}

function clonarEquipo(eq) {
  const copia = { ...eq };
  const docs = eq.documentos_vinculados;
  if (docs && typeof docs === "object") {
    copia.documentos_vinculados = { ...docs };
    if (docs.ficha_tecnica && typeof docs.ficha_tecnica === "object") {
      copia.documentos_vinculados.ficha_tecnica = { ...docs.ficha_tecnica };
    }
    if (Array.isArray(docs.fichas_tecnicas)) {
      copia.documentos_vinculados.fichas_tecnicas = docs.fichas_tecnicas.map(f =>
        f && typeof f === "object" ? { ...f } : f
      );
    }
  }
  if (eq.ficha_tecnica && typeof eq.ficha_tecnica === "object") {
    copia.ficha_tecnica = { ...eq.ficha_tecnica };
  }
  if (Array.isArray(eq.fotos)) {
    copia.fotos = eq.fotos.map(f => f && typeof f === "object" ? { ...f } : f);
  }
  return copia;
}

/** Deja únicamente el modelo canónico; los slots antiguos quedan vacíos. */
function limpiarSlotsLegacy(eq) {
  for (const slot of slotsFotos(eq)) {
    if (slot.objeto === eq && (slot.clave === "foto" || slot.clave === "fotoRef" || slot.clave === "fotos")) continue;
    if (slot.esReferencia) delete slot.objeto[slot.clave];
    else if (slot.clave !== "fotos") slot.objeto[slot.clave] = null;
  }
}

/**
 * Sustituye data URLs por referencias. No muta la lista original.
 * La primera foto del arreglo `fotos` es siempre la principal.
 */
export async function prepararEquiposParaPersistencia(lista) {
  if (!Array.isArray(lista)) return lista;
  const resultado = [];

  for (const eqOriginal of lista) {
    if (!eqOriginal || typeof eqOriginal !== "object") {
      resultado.push(eqOriginal);
      continue;
    }
    const eq = clonarEquipo(eqOriginal);
    const refs = [];

    for (const slot of slotsFotos(eq)) {
      const valor = slot.objeto[slot.clave];
      if (typeof valor !== "string" || !valor.trim()) continue;
      let ref = null;
      if (esDataUrlImagen(valor)) ref = await guardarFoto(valor);
      else if (esRefFoto(valor)) ref = valor;
      if (ref && !refs.includes(ref)) refs.push(ref);
      else if (!ref && esDataUrlImagen(valor) && !refs.includes(valor)) refs.push(valor);
    }

    limpiarSlotsLegacy(eq);
    eq.fotos = refs;
    eq.foto = esDataUrlImagen(refs[0]) ? refs[0] : null;
    if (esRefFoto(refs[0])) eq.fotoRef = refs[0];
    else delete eq.fotoRef;

    resultado.push(eq);
  }
  return resultado;
}

/** Recupera las fotos referenciadas y las coloca en memoria. */
export async function hidratarEquipos(lista) {
  if (!Array.isArray(lista) || !lista.length) return lista;
  const refs = new Set();
  lista.forEach(eq => slotsFotos(eq).forEach(slot => {
    const valor = slot.objeto[slot.clave];
    if (esRefFoto(valor)) refs.add(valor);
  }));

  const mapa = refs.size ? await obtenerFotos([...refs]) : new Map();

  lista.forEach(eq => {
    const fotos = [];
    for (const slot of slotsFotos(eq)) {
      const valor = slot.objeto[slot.clave];
      if (typeof valor !== "string" || !valor.trim()) continue;
      const dataUrl = esRefFoto(valor)
        ? mapa.get(valor)
        : (esDataUrlImagen(valor) ? valor : null);
      if (!dataUrl || fotos.includes(dataUrl)) continue;
      fotos.push(dataUrl);
      // No sobreescribimos campos *fotoRef: se conservan como referencia.
      if (!slot.esReferencia) slot.objeto[slot.clave] = dataUrl;
    }
    eq.fotos = fotos;
    eq.foto = fotos[0] || null;
  });
  return lista;
}
