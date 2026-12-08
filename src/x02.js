import { fotosDelEquipo } from "./fotoStorage.js";
import { leerFotosX02Remotas } from "./sync.js";

const UPLOAD_URL = import.meta.env.VITE_X02_UPLOAD_URL || "https://up.x02.me/api/upload";
const API_KEY = import.meta.env.VITE_X02_API_KEY || "";

/** Sube un archivo contractual u otro documento a la biblioteca de X02. */
export async function subirArchivoAX02(file) {
  if (!file || typeof file.name !== "string") {
    throw new Error("Seleccione un archivo válido.");
  }
  if (!API_KEY) {
    throw new Error("El servidor de archivos no está configurado en esta versión de la aplicación.");
  }

  const form = new FormData();
  form.append("file", file, file.name);
  const endpoint = `${UPLOAD_URL}${UPLOAD_URL.includes("?") ? "&" : "?"}format=json`;
  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: { "x-api-key": API_KEY },
      body: form
    });
  } catch (err) {
    throw new Error("No se pudo conectar con el servidor de archivos. Revise la conexión e intente otra vez.");
  }

  const text = await response.text();
  let payload = {};
  try { payload = JSON.parse(text); } catch (_) {}
  if (!response.ok) {
    console.warn("El servidor de archivos rechazó el archivo:", payload?.error || payload?.message || response.status);
    throw new Error(`El servidor de archivos rechazó el archivo (HTTP ${response.status}).`);
  }

  const result = payload?.data || payload;
  const url = result?.url || result?.link || result?.image;
  if (!url || !/^https?:\/\//i.test(url)) {
    throw new Error("El servidor recibió el archivo, pero no devolvió un enlace válido.");
  }
  return {
    url,
    filename: result.filename || file.name,
    originalFilename: result.originalFilename || file.name
  };
}

export async function subirFotoAX02(dataUrl) {
  if (!dataUrl || !dataUrl.startsWith("data:image/")) return null;
  try {
    const blob = await (await fetch(dataUrl)).blob();
    const form = new FormData();
    form.append("image", blob, "foto.png");
    const resp = await fetch(UPLOAD_URL, {
      method: "POST",
      headers: API_KEY ? { "x-api-key": API_KEY } : {},
      body: form
    });
    if (!resp.ok) return null;
    const text = await resp.text();
    try {
      const json = JSON.parse(text);
      return json?.data?.url || json.url || json.link || json.image || null;
    } catch (_) {
      return text.trim() || null;
    }
  } catch (err) {
    console.warn("Error subiendo foto a X02:", err);
    return null;
  }
}

export function claveFotoX02(dataUrl) {
  let h = 5381;
  for (let i = 0; i < dataUrl.length; i++) h = ((h << 5) + h + dataUrl.charCodeAt(i)) | 0;
  return dataUrl.length.toString(36) + "_" + (h >>> 0).toString(36);
}

function mapaLocal(eq) {
  return eq.fotosX02 && typeof eq.fotosX02 === "object" && !Array.isArray(eq.fotosX02) ? eq.fotosX02 : {};
}

/**
 * Sube a X02 solo las fotos del equipo que aún no tienen URL.
 * Antes de subir, consulta la URL registrada en Supabase para no duplicar
 * una foto ya subida desde otro navegador. No borra nada en X02.
 * Devuelve true si el equipo cambió.
 */
export async function sincronizarFotosX02(eq) {
  const fotos = fotosDelEquipo(eq);
  if (!fotos.length) return false;
  const locales = mapaLocal(eq);
  const remotas = await leerFotosX02Remotas(eq.id);
  const conocidas = { ...remotas, ...locales };
  const mapa = {};
  for (const foto of fotos) {
    const clave = claveFotoX02(foto);
    if (mapa[clave]) continue;
    if (conocidas[clave]) {
      mapa[clave] = conocidas[clave];
      continue;
    }
    const url = await subirFotoAX02(foto);
    if (url) mapa[clave] = url;
  }
  const formatoAntiguo = Array.isArray(eq.fotosX02) ? eq.fotosX02 : null;
  const cambio = formatoAntiguo !== null || JSON.stringify(locales) !== JSON.stringify(mapa);
  if (cambio) {
    eq.fotosX02 = mapa;
    eq.fotoX02 = mapa[claveFotoX02(fotos[0])] || null;
  }
  return cambio;
}

/** Borra en X02 las fotos que el usuario quitó explícitamente del equipo. */
export async function borrarFotosQuitadasX02(eq, quitadas) {
  const mapa = { ...mapaLocal(eq) };
  for (const foto of quitadas) {
    const clave = claveFotoX02(foto);
    if (mapa[clave]) {
      await borrarFotoAX02(mapa[clave]);
      delete mapa[clave];
    }
  }
  eq.fotosX02 = mapa;
  eq.fotoX02 = Object.values(mapa)[0] || null;
}

async function descargarFotoX02(url) {
  try {
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const blob = await resp.blob();
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  } catch (_) {
    return null;
  }
}

/**
 * Reconstruye las fotos locales de un equipo cuando no existen en este navegador
 * (por ejemplo, un equipo subido desde otra computadora). Devuelve true si restauró algo.
 */
export async function restaurarFotosX02(eq) {
  const urls = Object.values(mapaLocal(eq));
  if (!urls.length) return false;
  const descargadas = [];
  for (const url of urls) {
    const dataUrl = await descargarFotoX02(url);
    if (dataUrl && dataUrl.startsWith("data:image/")) descargadas.push({ dataUrl, url });
  }
  if (!descargadas.length) return false;
  const mapa = {};
  descargadas.forEach(({ dataUrl, url }) => { mapa[claveFotoX02(dataUrl)] = url; });
  eq.fotos = descargadas.map(d => d.dataUrl);
  eq.foto = descargadas[0].dataUrl;
  eq.fotosX02 = mapa;
  eq.fotoX02 = descargadas[0].url;
  return true;
}

export async function borrarFotoAX02(url) {
  const nombre = String(url || "").split("/").pop();
  if (!nombre || !API_KEY) return false;
  const base = UPLOAD_URL.replace(/\/upload$/, "/user/images/");
  try {
    const resp = await fetch(base + encodeURIComponent(nombre), {
      method: "DELETE",
      headers: { "x-api-key": API_KEY }
    });
    return resp.ok;
  } catch (err) {
    console.warn("Error borrando foto en X02:", err);
    return false;
  }
}
