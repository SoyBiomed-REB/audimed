/**
 * Utilidades de Normalización de Texto, Búsqueda Difusa (Fuzzy Matching)
 * y Resolución de Nombres / Sinónimos de Equipos Biomédicos.
 */
import catalogoVidaUtil from "./catalogoVidaUtil.js";

/**
 * Normaliza un texto removiendo acentos, diacríticos, mayúsculas
 * y espacios redundantes.
 * Ejemplo: "  Mésa   Quirúrgica! " -> "mesa quirurgica!"
 */
export function normalizarTexto(texto) {
  if (texto == null) return "";
  return String(texto)
    .normalize("NFD")                     // Descompone caracteres con tilde en letra + diacrítico
    .replace(/[\u0300-\u036f]/g, "")       // Elimina marcas diacríticas
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");                // Normaliza espacios múltiples a un solo espacio
}

/**
 * Calcula la distancia de Levenshtein entre dos cadenas de manera optimizada O(N) en memoria.
 */
export function distanciaLevenshtein(a, b) {
  const s1 = a || "";
  const s2 = b || "";
  const m = s1.length;
  const n = s2.length;

  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Array(n + 1);
  let curr = new Array(n + 1);

  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const c1 = s1.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const costo = c1 === s2.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(
        prev[j] + 1,       // Eliminación
        curr[j - 1] + 1,   // Inserción
        prev[j - 1] + costo // Sustitución
      );
    }
    const temp = prev;
    prev = curr;
    curr = temp;
  }

  return prev[n];
}

/**
 * Calcula el índice de similitud entre dos textos (entre 0.0 y 1.0).
 * Aplica normalización previa a ambos textos.
 */
export function calcularSimilitud(a, b) {
  const normA = normalizarTexto(a);
  const normB = normalizarTexto(b);

  if (normA === normB) return 1.0;
  if (!normA || !normB) return 0.0;

  // Si uno contiene al otro completamente
  if (normA.includes(normB) || normB.includes(normA)) {
    const proporcion = Math.min(normA.length, normB.length) / Math.max(normA.length, normB.length);
    return Math.max(0.85, proporcion);
  }

  const dist = distanciaLevenshtein(normA, normB);
  const maxLen = Math.max(normA.length, normB.length);
  return 1 - (dist / maxLen);
}

/**
 * Catálogo canónico de sinónimos y variantes frecuentes de equipos médicos.
 * Las claves están normalizadas (sin tildes, en minúsculas).
 */
export const ALIASES_EQUIPOS = {
  // Monitores
  "monitor de signos vitales": "Monitor de Signos Vitales",
  "monitor signos vitales": "Monitor de Signos Vitales",
  "monitor multiparametrico": "Monitor de Signos Vitales",
  "monitor multiparametro": "Monitor de Signos Vitales",
  "monitor de paciente": "Monitor de Signos Vitales",
  "monitor de uci": "Monitor de Signos Vitales",

  // Ventilación
  "ventilador mecanico": "Ventilador Mecánico",
  "ventilador volumetrico": "Ventilador Mecánico",
  "ventilador de transporte": "Ventilador de Transporte",
  "ventilador neonatal": "Ventilador Neonatal",
  "ventilador pulmonar": "Ventilador Mecánico",
  "respirador artificial": "Ventilador Mecánico",
  "respirador": "Ventilador Mecánico",

  // Cirugía y Quirófano
  "mesa quirurgica": "Mesa Quirúrgica",
  "mesa de operaciones": "Mesa Quirúrgica",
  "mesa operatoria": "Mesa Quirúrgica",
  "unidad de electrocirugia": "Unidad Electroquirúrgica",
  "unidad electroquirurgica": "Unidad Electroquirúrgica",
  "electrobisturi": "Unidad Electroquirúrgica",
  "lampara quirurgica": "Lámpara Cialítica / Quirúrgica",
  "lampara cialitica": "Lámpara Cialítica / Quirúrgica",
  "maquina de anestesia": "Máquina de Anestesia",
  "unidad de anestesia": "Máquina de Anestesia",
  "aspirador de secreciones": "Aspirador de Secreciones",
  "aspirador quirurgico": "Aspirador de Secreciones",
  "succionador": "Aspirador de Secreciones",

  // Infusión y Terapia
  "bomba de infusion": "Bomba de Infusión",
  "bomba infusora": "Bomba de Infusión",
  "bomba de infusion volumetrica": "Bomba de Infusión",
  "bomba de jeringa": "Bomba de Infusión a Jeringa",
  "desfibrilador": "Desfibrilador",
  "desfibrilador bifasico": "Desfibrilador",
  "desfibrilador con monitor": "Desfibrilador",
  "desfibrilador externo automatico": "Desfibrilador Externo Automático (DEA)",
  "dea": "Desfibrilador Externo Automático (DEA)",

  // Diagnóstico
  "electrocardiografo": "Electrocardiógrafo",
  "electrocardiograma": "Electrocardiógrafo",
  "ecg": "Electrocardiógrafo",
  "ecografo": "Ecógrafo / Ultrasonido",
  "ultrasonido": "Ecógrafo / Ultrasonido",
  "equipo de rayos x": "Equipo de Rayos X",
  "rayos x portatil": "Equipo de Rayos X Portátil",
  "arco en c": "Arco en C Quirúrgico",

  // Neonatología y Hospitalización
  "incubadora": "Incubadora Neonatal",
  "incubadora neonatal": "Incubadora Neonatal",
  "cuna termica": "Cuna de Calor Radiante",
  "cuna de calor radiante": "Cuna de Calor Radiante",
  "cama clinica": "Cama Clínica Hospitalaria",
  "cama de hospital": "Cama Clínica Hospitalaria",
  "cama uci": "Cama Clínica Hospitalaria",

  // Esterilización
  "autoclave": "Autoclave de Esterilización",
  "esterilizador": "Autoclave de Esterilización",
  "esterilizador de vapor": "Autoclave de Esterilización"
};

/**
 * Busca si un nombre ingresado corresponde a un nombre canónico o sinónimo.
 * Si encuentra coincidencia directa o muy similar (>0.85), retorna el nombre oficial.
 */
export function obtenerNombreCanonico(nombre) {
  if (!nombre) return null;
  const norm = normalizarTexto(nombre);

  // Coincidencia exacta en catálogo
  if (ALIASES_EQUIPOS[norm]) {
    return ALIASES_EQUIPOS[norm];
  }

  // Coincidencia difusa alta en catálogo
  let mejorCoincidencia = null;
  let maxSimilitud = 0.85; // Umbral mínimo exigente

  for (const [alias, nombreOficial] of Object.entries(ALIASES_EQUIPOS)) {
    const sim = calcularSimilitud(norm, alias);
    if (sim > maxSimilitud) {
      maxSimilitud = sim;
      mejorCoincidencia = nombreOficial;
    }
  }

  return mejorCoincidencia;
}

/**
 * Determina si un texto coincide con una consulta de búsqueda.
 * Soporta:
 * 1. Coincidencia sin importar acentos ni mayúsculas.
 * 2. Inclusión de subcadenas o palabras desordenadas.
 * 3. Resolución por alias canónicos (ej. buscar "ecg" encuentra "Electrocardiógrafo").
 * 4. Errores tipográficos controlados (nunca en consultas con dígitos/códigos).
 */
export function coincideBusqueda(texto, query, umbral = 0.75, preNormQuery = null) {
  if (!query) return true;
  if (!texto) return false;

  const qNorm = preNormQuery !== null ? preNormQuery : normalizarTexto(query);
  if (!qNorm) return true;

  const tNorm = normalizarTexto(texto);

  // 1. Inclusión directa (sin acentos)
  if (tNorm.includes(qNorm)) return true;

  // 2. Si todas las palabras de la consulta están en el texto (sin importar orden)
  const palabrasQuery = qNorm.split(" ").filter(Boolean);
  if (palabrasQuery.length > 1) {
    const todasPresentes = palabrasQuery.every(p => tNorm.includes(p));
    if (todasPresentes) return true;
  }

  // 3. Revisión por sinónimo canónico
  const canonicoQuery = ALIASES_EQUIPOS[qNorm];
  if (canonicoQuery) {
    const canonicoNorm = normalizarTexto(canonicoQuery);
    if (tNorm.includes(canonicoNorm) || canonicoNorm.includes(tNorm)) return true;
  }

  // 4. Coincidencia tolerante a errores tipográficos (controlada).
  //    Reglas estrictas para evitar falsos positivos en catálogos grandes:
  //    - Nunca se aplica a consultas con dígitos: un código patrimonial o de serie
  //      que difiere en un carácter identifica a OTRO equipo, no es un typo.
  //    - Se exige que TODAS las palabras de la consulta encuentren coincidencia.
  //    - Se exige longitud comparable y un umbral alto (mínimo 0.85).
  if (/\d/.test(qNorm) || qNorm.length < 4) return false;

  const palabrasTexto = tNorm.split(/[^a-z0-9]+/).filter(Boolean);
  const umbralEfectivo = Math.max(umbral, 0.85);
  const coincidePalabra = (pw) => palabrasTexto.some(pt =>
    pt !== pw &&
    Math.abs(pt.length - pw.length) <= 2 &&
    calcularSimilitud(pt, pw) >= umbralEfectivo
  );

  return palabrasQuery.every(coincidePalabra);
}

/**
 * Parsea un costo monetario desde cadenas con diversos formatos (Boliviano/Latinoamericano,
 * US/Internacional, con símbolos Bs, $, USD, separadores de miles y decimales).
 */
export function parsearCostoMoneda(rawVal, formattedVal) {
  // Si ya es un número válido, usarlo directamente
  if (typeof rawVal === "number" && !isNaN(rawVal)) {
    return rawVal;
  }
  const candidate = (rawVal != null && rawVal !== "") ? rawVal : formattedVal;
  if (candidate === null || candidate === undefined || candidate === "") return 0;
  if (typeof candidate === "number") return isNaN(candidate) ? 0 : candidate;

  let s = String(candidate).trim();
  // Quitar símbolos y nombres de moneda
  s = s.replace(/^(bs\.?|usd|\$|bob)\s*/i, "").replace(/\s*(bs\.?|usd|\$|bob)$/i, "").trim();
  s = s.replace(/\s+/g, "");

  // Caso 1: Tiene tanto punto como coma (ej. 28.000,00 o 28,000.00)
  if (s.includes(".") && s.includes(",")) {
    const lastDot = s.lastIndexOf(".");
    const lastComma = s.lastIndexOf(",");
    if (lastComma > lastDot) {
      // Formato latino / boliviano: 28.000,50
      s = s.replace(/\./g, "").replace(",", ".");
    } else {
      // Formato internacional: 28,000.50
      s = s.replace(/,/g, "");
    }
    const num = parseFloat(s);
    return isNaN(num) ? 0 : num;
  }

  // Caso 2: Solo tiene coma
  if (s.includes(",")) {
    const parts = s.split(",");
    if (parts.length > 2 || parts[1].length === 3) {
      // Separador de miles: 28,000 o 1,000,000
      s = s.replace(/,/g, "");
    } else {
      // Separador decimal: 28,5 o 28,50
      s = s.replace(",", ".");
    }
    const num = parseFloat(s);
    return isNaN(num) ? 0 : num;
  }

  // Caso 3: Solo tiene punto
  if (s.includes(".")) {
    const parts = s.split(".");
    if (parts.length > 2 || parts[1].length === 3) {
      // Separador de miles en formato latino: 28.000 o 1.500.000
      s = s.replace(/\./g, "");
    }
    const num = parseFloat(s);
    return isNaN(num) ? 0 : num;
  }

  const num = parseFloat(s);
  return isNaN(num) ? 0 : num;
}

/** Edad máxima aceptable para un equipo biomédico en el modelo REB. */
export const EDAD_MAXIMA_EQUIPO = 70;

const FECHA_EPOCH_1900_UTC = Date.UTC(1899, 11, 30);
const FECHA_EPOCH_1904_UTC = Date.UTC(1904, 0, 1);

function dosDigitos(n) {
  return String(n).padStart(2, "0");
}

/**
 * Compone una fecha ISO validando día, mes y año reales.
 * @private
 */
function isoDePartes(anio, mes, dia) {
  let y = Number(anio);
  const m = Number(mes);
  const d = Number(dia);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return "";
  if (y >= 0 && y < 100) y += y < 50 ? 2000 : 1900;
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return "";
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return "";
  return `${y}-${dosDigitos(m)}-${dosDigitos(d)}`;
}

/**
 * Convierte un número serial de Excel a fecha ISO (YYYY-MM-DD).
 */
export function excelSerialAISO(serial, date1904 = false) {
  const n = Number(serial);
  if (!Number.isFinite(n) || n <= 0 || n > 100000) return "";
  const epoch = date1904 ? FECHA_EPOCH_1904_UTC : FECHA_EPOCH_1900_UTC;
  const dt = new Date(Math.round(epoch + n * 86400000));
  if (isNaN(dt.getTime())) return "";
  return isoDePartes(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/**
 * Convierte una fecha ISO a número serial de Excel (sistema 1900 por omisión).
 */
export function isoAExcelSerial(iso, date1904 = false) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  if (!m) return null;
  const isoValidada = isoDePartes(m[1], m[2], m[3]);
  if (!isoValidada) return null;
  const [y, mo, d] = isoValidada.split("-").map(Number);
  const epoch = date1904 ? FECHA_EPOCH_1904_UTC : FECHA_EPOCH_1900_UTC;
  return Math.round((Date.UTC(y, mo - 1, d) - epoch) / 86400000);
}

/**
 * Normaliza fechas procedentes de Excel, texto o JavaScript a ISO YYYY-MM-DD.
 *
 * Acepta Date, seriales de Excel, `YYYY-MM-DD`, `DD/MM/YYYY`, `DD-MM-YYYY`,
 * `YYYY/MM/DD` y variantes con hora. Cuando `modoFecha` es true, un número
 * pequeño se interpreta como serial de Excel en vez de como año.
 */
export function normalizarFechaISO(valor, opciones = {}) {
  if (valor === null || valor === undefined || valor === "") return "";
  const { modoFecha = false, date1904 = false } = opciones || {};

  if (valor instanceof Date) {
    if (isNaN(valor.getTime())) return "";
    // SheetJS entrega fechas a medianoche en hora local; usar componentes locales
    // evita desplazar un día al convertir a UTC.
    return isoDePartes(valor.getFullYear(), valor.getMonth() + 1, valor.getDate());
  }

  if (typeof valor === "number") {
    const n = Number(valor);
    if (!Number.isFinite(n)) return "";
    if (n >= 1900 && n <= 2200 && Number.isInteger(n) && !modoFecha) {
      return `${n}-01-01`;
    }
    if (n > 0 && n <= 100000) return excelSerialAISO(n, date1904);
    if (n >= 1900 && n <= 2200 && Number.isInteger(n)) return `${n}-01-01`;
    return "";
  }

  let s = String(valor).trim();
  if (!s) return "";
  s = s.replace(/[T\s].*$/, "").trim();

  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s)
    || /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(s);
  if (m) return isoDePartes(m[1], m[2], m[3]);

  m = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/.exec(s);
  if (m) return isoDePartes(m[3], m[2], m[1]);

  m = /^(\d{4})$/.exec(s);
  if (m && !modoFecha) return isoDePartes(m[1], 1, 1);

  if (/^\d+(?:\.\d+)?$/.test(s)) return excelSerialAISO(Number(s), date1904);
  return "";
}

/**
 * Interpreta coherentemente el Año de Fabricación y la Antigüedad (ER en años)
 * a partir de valores de Excel (años, fechas, seriales de Excel o edades directas).
 */
export function parsearAnoYAntiguedad(valAno, valAntiguedad, valFechaRec) {
  const currentYear = new Date().getFullYear();
  let anoFabricacion = null;
  let antiguedad = null;

  const desdeYear = (y) => {
    const anio = Number(y);
    if (!Number.isFinite(anio) || anio < 1900 || anio > currentYear + 5) return null;
    return { year: anio, age: Math.max(0, currentYear - anio) };
  };

  const desdeEdad = (edad) => {
    const age = Math.round(Number(edad));
    if (!Number.isFinite(age) || age < 0 || age > EDAD_MAXIMA_EQUIPO) return null;
    return { year: currentYear - age, age };
  };

  const desdeFecha = (iso) => {
    const fecha = normalizarFechaISO(iso, { modoFecha: true });
    if (!fecha) return null;
    return desdeYear(fecha.slice(0, 4));
  };

  function interpretar(raw) {
    if (raw === null || raw === undefined || raw === "") return null;

    if (typeof raw === "number") {
      const n = Number(raw);
      if (!Number.isFinite(n)) return null;
      // Edad directa (0..70) tiene prioridad sobre año cuando el número es bajo.
      if (n >= 0 && n <= EDAD_MAXIMA_EQUIPO) return desdeEdad(n);
      // Serial de Excel (fechas reales) antes que año de calendario.
      if (n > 0 && n <= 100000 && (n < 1900 || n > 2200)) {
        const porFecha = desdeFecha(n);
        if (porFecha) return porFecha;
      }
      return desdeYear(n);
    }

    const s = String(raw).trim();
    if (!s) return null;

    const iso = normalizarFechaISO(s, { modoFecha: true });
    if (iso) return desdeFecha(iso);

    const match4 = s.match(/\b(19\d\d|20\d\d)\b/);
    if (match4) return desdeYear(parseInt(match4[1], 10));

    const matchEdad = s.match(/\b(\d{1,2})\b/);
    if (matchEdad) return desdeEdad(parseInt(matchEdad[1], 10));

    return null;
  }

  // 1. La fecha de recepción/adquisición es la fuente más confiable.
  const fromRec = interpretar(valFechaRec);
  if (fromRec) {
    anoFabricacion = fromRec.year;
    antiguedad = fromRec.age;
  }

  // 2. Año de fabricación explícito.
  const fromAno = interpretar(valAno);
  if (fromAno) {
    if (anoFabricacion === null) anoFabricacion = fromAno.year;
    if (antiguedad === null) antiguedad = fromAno.age;
  }

  // 3. Antigüedad declarada (solo si es un valor plausible).
  const fromAnt = interpretar(valAntiguedad);
  if (fromAnt) {
    if (anoFabricacion === null) anoFabricacion = fromAnt.year;
    if (antiguedad === null) antiguedad = fromAnt.age;
  }

  // Valores predeterminados seguros y acotados.
  if (anoFabricacion === null) anoFabricacion = currentYear - 5;
  if (antiguedad === null) antiguedad = Math.max(0, currentYear - anoFabricacion);
  if (anoFabricacion < 1900 || anoFabricacion > currentYear + 5) {
    anoFabricacion = currentYear - Math.min(antiguedad, EDAD_MAXIMA_EQUIPO);
  }
  antiguedad = Math.min(EDAD_MAXIMA_EQUIPO, Math.max(0, Math.round(antiguedad)));
  anoFabricacion = Math.min(currentYear + 2, Math.max(currentYear - EDAD_MAXIMA_EQUIPO, Math.round(anoFabricacion)));

  return { anoFabricacion, antiguedad };
}

/**
 * Obtiene la antigüedad numérica en años (ER) de un objeto equipo de forma segura sin producir NaN.
 */
export function obtenerAntiguedadNumero(eq) {
  if (eq == null) return 0;
  const currentYear = new Date().getFullYear();
  const limitar = (n) => Math.min(EDAD_MAXIMA_EQUIPO, Math.max(0, Math.round(n)));

  // 1. Año de fabricación válido (fuente normativa para ER).
  if (eq.ano_fabricacion != null && eq.ano_fabricacion !== "") {
    const s = String(eq.ano_fabricacion).trim();
    const m4 = s.match(/\b(19\d\d|20\d\d)\b/);
    const y = m4 ? parseInt(m4[1], 10) : parseInt(s, 10);
    if (!isNaN(y)) {
      if (y >= 1900 && y <= currentYear + 2) {
        // Un año extremadamente antiguo (p. ej. 1905) se acota al rango
        // normativo en vez de propagar antigüedades imposibles como 121 años.
        return limitar(currentYear - y);
      }
      if (y >= 0 && y <= EDAD_MAXIMA_EQUIPO) return limitar(y);
      if (y > 0 && y <= 100000) {
        const iso = normalizarFechaISO(y, { modoFecha: true });
        if (iso) return limitar(currentYear - Number(iso.slice(0, 4)));
      }
    }
  }

  // 2. Fechas del equipo como respaldo, libres de seriales mal interpretados.
  const camposFecha = ["fecha_adquisicion", "fecha_instalacion", "fecha_recepcion"];
  for (const campo of camposFecha) {
    const iso = normalizarFechaISO(eq[campo], { modoFecha: true });
    if (!iso) continue;
    const y = Number(iso.slice(0, 4));
    if (y >= currentYear - EDAD_MAXIMA_EQUIPO && y <= currentYear + 2) {
      return limitar(currentYear - y);
    }
  }

  // 3. Antigüedad almacenada, siempre acotada a un rango realista.
  if (eq.antiguedad_er != null && !isNaN(Number(eq.antiguedad_er))) {
    return limitar(Number(eq.antiguedad_er));
  }

  return 0;
}

/**
 * Obtiene el año de fabricación numérico de 4 dígitos de un equipo de forma segura.
 */
export function obtenerAnoFabricacionNumero(eq) {
  if (eq == null) return new Date().getFullYear() - 5;
  const currentYear = new Date().getFullYear();
  const anioMinimo = currentYear - EDAD_MAXIMA_EQUIPO;
  const limitar = (y) => Math.min(currentYear + 2, Math.max(anioMinimo, Math.round(y)));

  if (eq.ano_fabricacion != null && eq.ano_fabricacion !== "") {
    const s = String(eq.ano_fabricacion).trim();
    const m4 = s.match(/\b(19\d\d|20\d\d)\b/);
    const y = m4 ? parseInt(m4[1], 10) : parseInt(s, 10);
    if (!isNaN(y) && y >= 1900 && y <= currentYear + 2) return limitar(y);
    if (!isNaN(y) && y >= 0 && y <= EDAD_MAXIMA_EQUIPO) return currentYear - limitar(y);
    // Seriales de fecha mal interpretados pueden caer fuera de rango: se acotan.
    if (!isNaN(y) && y > currentYear + 2 && y <= 100000) {
      const iso = normalizarFechaISO(y, { modoFecha: true });
      if (iso) return limitar(Number(iso.slice(0, 4)));
    }
  }

  const camposFecha = ["fecha_adquisicion", "fecha_instalacion", "fecha_recepcion"];
  for (const campo of camposFecha) {
    const iso = normalizarFechaISO(eq[campo], { modoFecha: true });
    if (!iso) continue;
    const y = Number(iso.slice(0, 4));
    if (y >= anioMinimo && y <= currentYear + 2) return y;
  }

  if (eq.antiguedad_er != null && !isNaN(Number(eq.antiguedad_er))) {
    return currentYear - limitar(Number(eq.antiguedad_er));
  }

  return currentYear - 5;
}

// Catálogo indexado para búsqueda eficiente de vida útil oficial
const catalogoVidaIndexado = catalogoVidaUtil.map(c => ({
  nombre: c.nombre,
  norm: normalizarTexto(c.nombre),
  vida: Number(c.vida) || 10
}));

// Reglas directas de alta precisión institucional
const REGLAS_DIRECTAS_VIDA = {
  "mesa quirurgica": 15,
  "mesa de operaciones": 15,
  "mesa operatoria": 15,
  "monitor de signos vitales": 10,
  "monitor signos vitales": 10,
  "monitor multiparametrico": 10,
  "monitor de paciente": 10,
  "ventilador mecanico": 10,
  "ventilador volumetrico": 10,
  "ventilador pulmonar": 10,
  "respirador artificial": 10,
  "respirador": 10,
  "equipo de rayos x": 10,
  "sistema de rayos x": 10,
  "rayos x": 10,
  "rayos x portatil": 10,
  "rayos x movil": 10,
  "arco en c": 10,
  "maquina de anestesia": 10,
  "unidad de anestesia": 10,
  "bomba de infusion": 10,
  "bomba de infusion volumetrica": 10,
  "bomba de jeringa": 10,
  "desfibrilador": 7,
  "desfibrilador bifasico": 7,
  "desfibrilador con monitor": 7,
  "electrocardiografo": 7,
  "ecg": 7,
  "ecografo": 7,
  "ultrasonido": 7,
  "autoclave": 10,
  "esterilizador": 10,
  "esterilizador a vapor": 10,
  "incubadora neonatal": 10,
  "incubadora": 10,
  "cuna termica": 10,
  "cuna de calor radiante": 10,
  "cama clinica": 15,
  "cama de hospital": 15,
  "cama uci": 15,
  "lampara cialitica": 12,
  "lampara quirurgica": 12,
  "unidad electroquirurgica": 10,
  "electrobisturi": 10,
  "tomografo": 10,
  "tac": 10,
  "resonador": 10,
  "mri": 10,
  "resonancia magnetica": 10,
  "hemodialisis": 7,
  "equipo de hemodialisis": 7,
  "aspirador de secreciones": 8,
  "succionador": 8,
  "centrifuga": 8,
  "microscopio": 10
};

// Cache en memoria para resolución instantánea O(1) de nombres de equipos frecuentes
const _memoVidaUtil = new Map();

/**
 * Resuelve automáticamente el tiempo de vida útil estimado en años oficial
 * a partir del nombre del equipo, consultando la tabla de referencia 'Años de vida Equipamiento.xlsx'.
 */
export function resolverVidaUtilOficial(nombre) {
  if (!nombre) return 10;
  const norm = normalizarTexto(nombre);
  if (!norm) return 10;

  if (_memoVidaUtil.has(norm)) {
    return _memoVidaUtil.get(norm);
  }

  let resolved = 10;

  // 1. Reglas directas de alta precisión institucional
  if (REGLAS_DIRECTAS_VIDA[norm]) {
    resolved = REGLAS_DIRECTAS_VIDA[norm];
  } else {
    for (const [key, v] of Object.entries(REGLAS_DIRECTAS_VIDA)) {
      if (norm === key || norm.includes(key)) {
        resolved = v;
        break;
      }
    }
  }

  if (resolved === 10) {
    // 2. Coincidencia exacta en catálogo institucional
    const exact = catalogoVidaIndexado.find(c => c.norm === norm);
    if (exact) {
      resolved = exact.vida;
    } else {
      // 3. Alias canónico
      const alias = ALIASES_EQUIPOS[norm];
      if (alias) {
        const normAlias = normalizarTexto(alias);
        if (REGLAS_DIRECTAS_VIDA[normAlias]) {
          resolved = REGLAS_DIRECTAS_VIDA[normAlias];
        } else {
          const hitAlias = catalogoVidaIndexado.find(c => c.norm === normAlias);
          if (hitAlias) resolved = hitAlias.vida;
        }
      }

      if (resolved === 10) {
        // 4. Búsqueda por similitud difusa (Fuzzy matching >= 0.70)
        let best = null;
        let maxScore = 0;
        for (const item of catalogoVidaIndexado) {
          const score = calcularSimilitud(norm, item.norm);
          if (score > maxScore && score >= 0.70) {
            maxScore = score;
            best = item;
          }
        }
        if (best) {
          resolved = best.vida;
        } else {
          // 5. Inclusión de subcadena (ordenando por menor longitud para mayor especificidad)
          const matches = catalogoVidaIndexado.filter(c => norm.includes(c.norm) || c.norm.includes(norm));
          if (matches.length > 0) {
            matches.sort((a, b) => a.norm.length - b.norm.length);
            resolved = matches[0].vida;
          }
        }
      }
    }
  }

  _memoVidaUtil.set(norm, resolved);
  return resolved;
}

/**
 * Evalúa de forma ultra-optimizada si un equipo coincide con una consulta de búsqueda.
 * Permite buscar por:
 * - Código (institucional, patrimonial, biomédico, general, barra o ID)
 * - Nombre de equipo (o denominación/descripción)
 * - Marca (o fabricante, empresa proveedora)
 * - Serie (o número de serie)
 * - Modelo
 * - Servicio clínico o ubicación
 *
 * Utiliza índice en memoria cacheado en el objeto equipo para respuesta sub-milisegundo en catálogos de miles de equipos.
 */
export function coincideEquipoBusqueda(eq, query, preNorm = null, preTokens = null, preAlpha = null) {
  if (!query) return true;
  if (!eq) return false;

  const qNorm = preNorm !== null ? preNorm : normalizarTexto(query);
  if (!qNorm) return true;

  if (!eq._searchIndex) {
    const tokens = [
      eq.codigo_institucional,
      eq.codigo_patrimonial,
      eq.codigo_biomedico,
      eq.codigo,
      eq.id != null ? String(eq.id) : "",
      eq.codigo_barra,
      eq.nombre,
      eq.nombre_equipo,
      eq.denominacion,
      eq.descripcion,
      eq.fabricante,
      eq.marca,
      eq.empresa_proveedora,
      eq.proveedor,
      eq.modelo,
      eq.serie,
      eq.numero_serie,
      eq.no_serie,
      eq.n_serie,
      eq.servicio_clinico,
      eq.servicio,
      eq.ubicacion,
      eq.nomofic
    ].filter(Boolean);

    const fullStr = normalizarTexto(tokens.join(" "));
    const alphaStr = fullStr.replace(/[^a-z0-9]/g, "");

    eq._searchIndex = {
      full: fullStr,
      alpha: alphaStr
    };
  }

  const { full, alpha } = eq._searchIndex;

  // 1. Coincidencia alfanumérica continua (ideal para códigos y series: "HN-1489" <-> "hn 1489", "AMS99214" <-> "AMS-99214")
  const qAlpha = preAlpha !== null ? preAlpha : qNorm.replace(/[^a-z0-9]/g, "");
  if (qAlpha.length >= 2 && alpha.includes(qAlpha)) {
    return true;
  }

  // 2. Coincidencia directa de subcadena completa
  if (full.includes(qNorm)) {
    return true;
  }

  // 3. Si la consulta tiene múltiples palabras, verificar que todas estén presentes (sin importar el orden)
  const qTokens = preTokens !== null ? preTokens : qNorm.split(" ").filter(Boolean);
  if (qTokens.length > 1) {
    const todas = qTokens.every(t => full.includes(t));
    if (todas) return true;
  }

  // 4. Soporte para alias canónicos de equipos biomédicos (ej. 'ecg' -> 'electrocardiografo')
  const alias = ALIASES_EQUIPOS[qNorm];
  if (alias) {
    const normAlias = normalizarTexto(alias);
    if (full.includes(normAlias)) return true;
  }

  return false;
}

/**
 * Búsqueda de equipos usada por los selectores de la app.
 * Combina la coincidencia precisa (códigos, series, marcas, áreas, alias) con
 * tolerancia controlada a errores tipográficos en consultas de palabras.
 */
export function coincideBuscadorEquipos(eq, query, preNorm = null) {
  if (coincideEquipoBusqueda(eq, query, preNorm)) return true;

  const qNorm = preNorm !== null ? preNorm : normalizarTexto(query);
  if (!qNorm || qNorm.length < 4 || /\d/.test(qNorm)) return false;

  // coincideEquipoBusqueda ya cacheó el índice de texto del equipo.
  const idx = eq && eq._searchIndex;
  return idx ? coincideBusqueda(idx.full, qNorm, 0.85, qNorm) : false;
}

/**
 * Extrae de forma limpia y robusta el Área o Servicio Hospitalario de un equipo
 * a partir de sus campos registrados (area, servicio_clinico, ubicacion).
 * @param {Object} eq Objeto del equipo
 * @returns {string} Nombre del Área o Servicio
 */
export function extraerAreaEquipo(eq) {
  if (!eq) return "General";
  const a = typeof eq.area === "string" ? eq.area.trim() : "";
  if (a && !/^(general|n\/?d|s\/?a|sin\s*area|-)$/i.test(a)) {
    return a;
  }
  const s = typeof eq.servicio_clinico === "string" ? eq.servicio_clinico.trim() : "";
  if (s && !/^(general|n\/?d|s\/?a|sin\s*servicio|-)$/i.test(s)) {
    return s;
  }
  const u = typeof eq.ubicacion === "string" ? eq.ubicacion.trim() : "";
  if (u && !/^(n\/?d|s\/?a|sin\s*ubicacion|-)$/i.test(u)) {
    return u;
  }
  return s || a || "General";
}

/**
 * Agrupa y contabiliza las áreas hospitalarias presentes en el listado de equipos.
 * Devuelve un array ordenado por mayor número de equipos.
 * @param {Array} equipos Listado de equipos
 * @returns {Array<{ key: string, nombre: string, count: number }>}
 */
export function obtenerResumenAreas(equipos) {
  const map = new Map();
  (equipos || []).forEach(eq => {
    const rawArea = extraerAreaEquipo(eq);
    const key = normalizarTexto(rawArea).toLowerCase();
    if (!map.has(key)) {
      map.set(key, {
        key,
        nombre: rawArea,
        count: 0
      });
    }
    map.get(key).count++;
  });

  return Array.from(map.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return a.nombre.localeCompare(b.nombre);
  });
}




