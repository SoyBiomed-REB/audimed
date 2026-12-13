/**
 * Utilidades de contraseñas para AUDIMED.
 *
 * Las claves nunca se guardan en texto plano: se derivan con PBKDF2-SHA256 y
 * una sal aleatoria por usuario. El formato almacenado es:
 *
 *   pbkdf2$sha256$<iteraciones>$<sal-base64>$<hash-base64>
 *
 * Se usa Web Crypto cuando está disponible (navegadores modernos y WebView2).
 * En contextos sin crypto.subtle se usa una implementación equivalente en
 * JavaScript para no dejar cuentas inutilizables.
 */

const PREFIJO = "pbkdf2$sha256$";
const ITERACIONES_POR_DEFECTO = 120000;
const LONGITUD_HASH = 32;
const LONGITUD_SAL = 16;

export function esHashDeClave(valor) {
  return typeof valor === "string" && valor.startsWith(PREFIJO);
}

function textoABytes(texto) {
  return new TextEncoder().encode(String(texto));
}

function bytesABase64(bytes) {
  let binario = "";
  for (let i = 0; i < bytes.length; i++) binario += String.fromCharCode(bytes[i]);
  if (typeof btoa === "function") return btoa(binario);
  return Buffer.from(bytes).toString("base64");
}

function base64ABytes(valor) {
  const limpio = String(valor || "");
  if (typeof atob === "function") {
    const binario = atob(limpio);
    const bytes = new Uint8Array(binario.length);
    for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i);
    return bytes;
  }
  return new Uint8Array(Buffer.from(limpio, "base64"));
}

function comparacionConstante(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diferencia = 0;
  for (let i = 0; i < a.length; i++) diferencia |= a[i] ^ b[i];
  return diferencia === 0;
}

function tieneWebCrypto() {
  return !!(typeof globalThis !== "undefined" && globalThis.crypto?.subtle && globalThis.crypto?.getRandomValues);
}

async function pbkdf2Nativo(password, salt, iteraciones) {
  const clave = await crypto.subtle.importKey("raw", password, { name: "PBKDF2" }, false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: iteraciones },
    clave,
    LONGITUD_HASH * 8
  );
  return new Uint8Array(bits);
}

/* --------------------------------------------------------------------------
 * Respaldo en JavaScript puro (SHA-256 / HMAC / PBKDF2) para contextos sin
 * crypto.subtle (por ejemplo, abrir index.html con file://).
 * ------------------------------------------------------------------------ */

const K_SHA256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

function rotarDerecha(valor, bits) {
  return ((valor >>> bits) | (valor << (32 - bits))) >>> 0;
}

function sha256Bytes(bytes) {
  const longitud = bytes.length;
  const bloques = Math.ceil((longitud + 9) / 64);
  const buffer = new Uint8Array(bloques * 64);
  buffer.set(bytes);
  buffer[longitud] = 0x80;

  const vista = new DataView(buffer.buffer);
  const bitsTotales = longitud * 8;
  vista.setUint32(buffer.length - 8, Math.floor(bitsTotales / 0x100000000), false);
  vista.setUint32(buffer.length - 4, bitsTotales >>> 0, false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let bloque = 0; bloque < bloques; bloque++) {
    const base = bloque * 64;
    for (let i = 0; i < 16; i++) w[i] = vista.getUint32(base + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = (rotarDerecha(w[i - 15], 7) ^ rotarDerecha(w[i - 15], 18) ^ (w[i - 15] >>> 3)) >>> 0;
      const s1 = (rotarDerecha(w[i - 2], 17) ^ rotarDerecha(w[i - 2], 19) ^ (w[i - 2] >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = (rotarDerecha(e, 6) ^ rotarDerecha(e, 11) ^ rotarDerecha(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 = (h + S1 + ch + K_SHA256[i] + w[i]) >>> 0;
      const S0 = (rotarDerecha(a, 2) ^ rotarDerecha(a, 13) ^ rotarDerecha(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (S0 + maj) >>> 0;

      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  const salida = new Uint8Array(32);
  const vistaSalida = new DataView(salida.buffer);
  [h0, h1, h2, h3, h4, h5, h6, h7].forEach((valor, i) => vistaSalida.setUint32(i * 4, valor, false));
  return salida;
}

function hmacSha256Bytes(clave, mensaje) {
  let claveAjustada = clave;
  if (claveAjustada.length > 64) claveAjustada = sha256Bytes(claveAjustada);
  const bloque = new Uint8Array(64);
  bloque.set(claveAjustada);

  const interior = new Uint8Array(64 + mensaje.length);
  const exterior = new Uint8Array(64 + 32);
  for (let i = 0; i < 64; i++) {
    interior[i] = bloque[i] ^ 0x36;
    exterior[i] = bloque[i] ^ 0x5c;
  }
  interior.set(mensaje, 64);
  exterior.set(sha256Bytes(interior), 64);
  return sha256Bytes(exterior);
}

function pbkdf2Respaldo(password, salt, iteraciones) {
  const bloqueSal = new Uint8Array(salt.length + 4);
  bloqueSal.set(salt);
  new DataView(bloqueSal.buffer).setUint32(salt.length, 1, false);

  let u = hmacSha256Bytes(password, bloqueSal);
  const resultado = u.slice();
  for (let i = 1; i < iteraciones; i++) {
    u = hmacSha256Bytes(password, u);
    for (let j = 0; j < resultado.length; j++) resultado[j] ^= u[j];
  }
  return resultado.slice(0, LONGITUD_HASH);
}

/* --------------------------------------------------------------------------
 * API pública
 * ------------------------------------------------------------------------ */

export async function hashPassword(clave, opciones = {}) {
  const texto = String(clave ?? "");
  if (!texto) throw new Error("La contraseña no puede estar vacía.");

  const iteraciones = Number(opciones.iteraciones) || ITERACIONES_POR_DEFECTO;
  let salt;
  if (opciones.salt) {
    salt = base64ABytes(opciones.salt);
  } else if (tieneWebCrypto()) {
    salt = crypto.getRandomValues(new Uint8Array(LONGITUD_SAL));
  } else {
    salt = new Uint8Array(LONGITUD_SAL);
    for (let i = 0; i < salt.length; i++) salt[i] = Math.floor(Math.random() * 256);
  }

  const passwordBytes = textoABytes(texto);
  const hash = tieneWebCrypto()
    ? await pbkdf2Nativo(passwordBytes, salt, iteraciones)
    : pbkdf2Respaldo(passwordBytes, salt, iteraciones);

  return `${PREFIJO}${iteraciones}$${bytesABase64(salt)}$${bytesABase64(hash)}`;
}

export async function verificarPassword(clave, almacenada) {
  if (almacenada == null || almacenada === "") return false;
  if (!esHashDeClave(almacenada)) {
    // Compatibilidad temporal con registros antiguos en texto plano.
    return String(clave ?? "") === String(almacenada);
  }

  const partes = String(almacenada).split("$");
  if (partes.length !== 5) return false;
  const iteraciones = Number(partes[2]);
  if (!Number.isFinite(iteraciones) || iteraciones < 1000) return false;

  try {
    const salt = base64ABytes(partes[3]);
    const esperado = base64ABytes(partes[4]);
    const passwordBytes = textoABytes(clave);
    const calculado = tieneWebCrypto()
      ? await pbkdf2Nativo(passwordBytes, salt, iteraciones)
      : pbkdf2Respaldo(passwordBytes, salt, iteraciones);
    return comparacionConstante(calculado, esperado);
  } catch (_) {
    return false;
  }
}

/** Indica si una clave almacenada aún está en texto plano y debe migrarse. */
export function necesitaMigracionDeClave(almacenada) {
  return almacenada != null && almacenada !== "" && !esHashDeClave(almacenada);
}
