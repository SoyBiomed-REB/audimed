import {
  normalizarFechaISO,
  parsearCostoMoneda
} from "./textUtils.js";

export const COEFICIENTE_DEPRECIACION_EQUIPOS = 0.125;

/**
 * Estimación lineal complementaria basada en el coeficiente indicado para
 * equipos e instalaciones. No modifica ni interviene en los cálculos REB.
 */
export function calcularValorDepreciadoEquipo(eq, fechaReferencia = new Date()) {
  const costo = parsearCostoMoneda(eq?.costo_adquisicion);
  const tasa = COEFICIENTE_DEPRECIACION_EQUIPOS;
  if (!(costo > 0)) {
    return {
      costo: 0, tasa, anios: null, depreciacionAnual: 0,
      depreciacionAcumulada: null, valor: null,
      fuente: "sin costo registrado", fechaBase: ""
    };
  }

  let anios = null;
  let fuente = "";
  let fechaBase = "";
  const nombresFecha = {
    fecha_adquisicion: "fecha de adquisición",
    fecha_instalacion: "fecha de instalación",
    fecha_recepcion: "fecha de recepción"
  };

  for (const campo of Object.keys(nombresFecha)) {
    const iso = normalizarFechaISO(eq?.[campo], { modoFecha: true });
    if (!iso) continue;
    const [y, m, d] = iso.split("-").map(Number);
    if (!y || !m || !d) continue;
    anios = fechaReferencia.getFullYear() - y;
    const faltaAniversario =
      fechaReferencia.getMonth() + 1 < m ||
      (fechaReferencia.getMonth() + 1 === m && fechaReferencia.getDate() < d);
    if (faltaAniversario) anios -= 1;
    anios = Math.max(0, anios);
    fuente = nombresFecha[campo];
    fechaBase = iso;
    break;
  }

  if (anios == null) {
    const rawAnoFab = eq?.ano_fabricacion;
    const textoAnoFab = String(rawAnoFab ?? "").trim();
    const matchAnoFab = textoAnoFab.match(/\b(19\d{2}|20\d{2})\b/);
    let anoFab = matchAnoFab ? Number(matchAnoFab[1]) : null;
    if (anoFab == null && textoAnoFab) {
      const isoAnoFab = normalizarFechaISO(rawAnoFab, { modoFecha: true });
      if (isoAnoFab) anoFab = Number(isoAnoFab.slice(0, 4));
    }
    if (anoFab && anoFab <= fechaReferencia.getFullYear()) {
      anios = Math.max(0, fechaReferencia.getFullYear() - anoFab);
      fuente = "año de fabricación (referencial)";
      fechaBase = String(anoFab);
    } else if (
      eq?.antiguedad_er != null &&
      String(eq.antiguedad_er).trim() !== "" &&
      Number.isFinite(Number(eq.antiguedad_er)) &&
      Number(eq.antiguedad_er) >= 0
    ) {
      anios = Math.floor(Number(eq.antiguedad_er));
      fuente = "antigüedad registrada (referencial)";
    }
  }

  const depreciacionAnual = Math.round(costo * tasa * 100) / 100;
  if (anios == null) {
    return {
      costo, tasa, anios: null, depreciacionAnual,
      depreciacionAcumulada: null, valor: null,
      fuente: "sin fecha de referencia", fechaBase: ""
    };
  }

  // El valor no baja de Bs. 1 para bases superiores a Bs. 1, conforme al criterio acordado.
  const minimo = Math.min(1, costo);
  const valor = Math.max(minimo, costo - depreciacionAnual * anios);
  const valorRedondeado = Math.round(valor * 100) / 100;
  return {
    costo,
    tasa,
    anios,
    depreciacionAnual,
    depreciacionAcumulada: Math.round((costo - valorRedondeado) * 100) / 100,
    valor: valorRedondeado,
    fuente,
    fechaBase
  };
}
