import { fotosDelEquipo } from "./fotoStorage.js";

const UPLOAD_URL = import.meta.env.VITE_X02_UPLOAD_URL || "https://up.x02.me/api/upload";
const API_KEY = import.meta.env.VITE_X02_API_KEY || "";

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
  const mapaActual = eq.fotosX02 && typeof eq.fotosX02 === "object" && !Array.isArray(eq.fotosX02) ? eq.fotosX02 : {};
  const urls = Object.values(mapaActual);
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

export function claveFotoX02(dataUrl) {
  let h = 5381;
  for (let i = 0; i < dataUrl.length; i++) h = ((h << 5) + h + dataUrl.charCodeAt(i)) | 0;
  return dataUrl.length.toString(36) + "_" + (h >>> 0).toString(36);
}

/**
 * Sube a X02 solo las fotos del equipo que aún no tienen URL.
 * Las URLs se guardan en eq.fotosX02 (clave = hash de la foto) y las que ya no
 * existen en el equipo se quitan. Devuelve true si el equipo cambió.
 */
export async function sincronizarFotosX02(eq) {
  const fotos = fotosDelEquipo(eq);
  const previas = eq.fotosX02 && typeof eq.fotosX02 === "object" && !Array.isArray(eq.fotosX02) ? eq.fotosX02 : {};
  const mapa = {};
  for (const foto of fotos) {
    const clave = claveFotoX02(foto);
    if (mapa[clave]) continue;
    if (previas[clave]) {
      mapa[clave] = previas[clave];
      continue;
    }
    const url = await subirFotoAX02(foto);
    if (url) mapa[clave] = url;
  }
  const formatoAntiguo = Array.isArray(eq.fotosX02) ? eq.fotosX02 : null;
  const cambio = formatoAntiguo !== null || JSON.stringify(previas) !== JSON.stringify(mapa);
  if (cambio) {
    for (const clave of Object.keys(previas)) {
      if (!mapa[clave]) await borrarFotoAX02(previas[clave]);
    }
    if (formatoAntiguo && fotos.every(f => mapa[claveFotoX02(f)])) {
      for (const url of formatoAntiguo) await borrarFotoAX02(url);
    }
    eq.fotosX02 = mapa;
    eq.fotoX02 = fotos.length ? mapa[claveFotoX02(fotos[0])] || null : null;
  }
  return cambio;
}
