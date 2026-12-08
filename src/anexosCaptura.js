/**
 * Captura y trazabilidad de anexos R.M. N° 0129/2026 por equipo.
 *
 * Cada guardado genera una VERSIÓN fechada en `equipo.historial_anexos` y
 * alimenta simultáneamente `documentos_vinculados`, que es lo que ya consumen
 * los exportadores oficiales (Anexo 4, 6, 7, 9, 10 y 15). Así el informe de un
 * equipo queda organizado por fecha/actualización sin perder compatibilidad
 * con las planillas importadas anteriormente.
 */
import { getEquipoById, saveEquipo, addAuditLog } from "./storage.js";
import { normalizarFechaISO, extraerAreaEquipo } from "./textUtils.js";
import { obtenerSesionActiva } from "./auth.js";

export const CAPTURA_ANEXOS = [
  {
    clave: "anexo_10", codigo: "Anexo 10", titulo: "Mantenimiento preventivo",
    campo: "protocolos", resumen: ["tipo", "responsable", "resultado"],
    desc: "Registre la revisión programada: verificaciones, resultado y próxima visita. Se guarda en el formulario oficial (Anexo 10)."
  },
  {
    clave: "anexo_9", codigo: "Anexo 9", titulo: "Contratos de mantenimiento",
    campo: "contratos", resumen: ["empresa", "tipo_contrato", "estado"],
    desc: "Proveedor, vigencia y monto del contrato de mantenimiento del equipo."
  },
  {
    clave: "anexo_4", codigo: "Anexo 4", titulo: "Repuestos y accesorios",
    campo: "repuestos", resumen: ["nombre", "numero_parte", "cantidad"],
    desc: "Piezas usadas o asignadas, con número de parte, costo y fecha de recepción."
  },
  {
    clave: "anexo_6", codigo: "Anexo 6", titulo: "Orden de servicio técnico",
    campo: "ordenes_servicio", resumen: ["numero_orden", "tipo_mantenimiento", "tecnico"],
    desc: "Solicitud, diagnóstico, trabajo y conformidad. Se guarda junta con el PDF del Hospital del Niño y actualiza la hoja de vida (Anexo 7)."
  },
  {
    clave: "anexo_7", codigo: "Anexo 7", titulo: "Hoja de vida del equipo",
    campo: "hoja_vida", resumen: ["evento", "orden_servicio", "responsable"],
    desc: "Historial por fecha: intervenciones, calibraciones, fallas y cambios de ubicación. Al guardar un evento se crea automáticamente la orden de trabajo en ambos formatos (PDF del Hospital del Niño y Excel oficial)."
  },
  {
    clave: "anexo_15", codigo: "Anexo 15", titulo: "Registro de uso del equipo",
    campo: "registros_uso", resumen: ["turno", "horas_operacion", "incidentes"],
    desc: "Bitácora por turno, horas de operación e incidentes durante el uso clínico."
  }
];

const sel = (k, label, ...options) => ({ type: "select", k, label, options });
const texto = (label, opts = {}) => ({ type: "text", label, ...opts });
const fecha = (label, opts = {}) => ({ type: "date", label, ...opts });
const numero = (label, opts = {}) => ({ type: "number", label, ...opts });
const area = (label, opts = {}) => ({ type: "textarea", label, ...opts });

export const CAMPOS_CAPTURA = {
  anexo_10: [
    fecha("Fecha del preventivo", { k: "fecha", required: true }),
    sel("tipo", "Tipo de intervención", "Mantenimiento Preventivo", "Calibración", "Verificación de seguridad eléctrica", "Limpieza técnica", "Revisión general"),
    sel("frecuencia", "Frecuencia", "Mensual", "Trimestral", "Semestral", "Anual", "Según el plan de mantenimiento"),
    texto("Responsable técnico", { k: "responsable", placeholder: "Ingeniero biomédico o empresa contratada" }),
    sel("resultado", "Resultado", "Conforme", "Con observaciones", "No conforme"),
    fecha("Próxima visita", { k: "proxima_fecha" }),
    {
      k: "verificaciones", label: "Verificaciones realizadas", type: "checks",
      options: ["Seguridad eléctrica", "Limpieza interna/externa", "Calibración", "Prueba funcional", "Accesorios", "Conectores y cables"]
    },
    area("Observaciones", { k: "observaciones", placeholder: "Detalle de hallazgos, ajustes y recomendaciones" })
  ],
  anexo_9: [
    texto("Proveedor / Empresa", { k: "empresa", required: true }),
    texto("Contacto", { k: "contacto", placeholder: "Teléfono o correo" }),
    sel("tipo_contrato", "Tipo de contrato", "Preventivo", "Correctivo", "Todo costo", "Calibración", "Preventivo y correctivo"),
    fecha("Fecha de inicio", { k: "fecha_inicio" }),
    fecha("Fecha de fin", { k: "fecha_fin" }),
    texto("Fin de garantía", { k: "fin_garantia" }),
    numero("Costo del contrato (Bs)", { k: "costo_contrato", step: "0.01" }),
    sel("estado", "Estado", "Vigente", "Expirado", "En renovación", "Suspendido"),
    area("Observaciones", { k: "observaciones" })
  ],
  anexo_4: [
    texto("Repuesto / Accesorio", { k: "nombre", required: true }),
    texto("Número de parte", { k: "numero_parte" }),
    texto("Marca", { k: "marca" }),
    texto("Modelo", { k: "modelo" }),
    texto("Unidad", { k: "unidad", placeholder: "Pza, caja, rollo..." }),
    numero("Cantidad", { k: "cantidad", value: 1, min: 0 }),
    numero("Costo unitario (Bs)", { k: "costo_compra", step: "0.01" }),
    texto("Proveedor", { k: "proveedor" }),
    fecha("Fecha de recepción", { k: "fecha_recepcion" }),
    fecha("Fecha de vencimiento", { k: "fecha_vencimiento" }),
    numero("Año de fabricación", { k: "ano_fabricacion", min: 1950, max: 2100 }),
    area("Descripción", { k: "descripcion" })
  ],
  anexo_6: [
    texto("Número de orden de servicio", { k: "numero_orden", required: true, placeholder: "Ej.: OT-2026-0001" }),
    fecha("Fecha del servicio", { k: "fecha", required: true }),
    sel("tipo_mantenimiento", "Tipo de mantenimiento", "Preventivo", "Correctivo", "Calibración", "Instalación", "Revisión"),
    texto("Unidad solicitante", { k: "solicitante" }),
    area("Problema reportado", { k: "descripcion_problema" }),
    area("Diagnóstico", { k: "diagnostico" }),
    area("Trabajo realizado", { k: "trabajo_realizado" }),
    texto("Repuestos utilizados", { k: "repuestos_utilizados" }),
    texto("Pruebas y resultado", { k: "pruebas" }),
    texto("Técnico responsable", { k: "tecnico" }),
    numero("Horas de reparación", { k: "horas_reparacion", step: "0.5" }),
    sel("estado", "Estado", "Conforme / Resuelto", "Con observaciones", "Pendiente", "No resuelto"),
    area("Observaciones", { k: "observaciones" })
  ],
  anexo_7: [
    fecha("Fecha del evento", { k: "fecha", required: true }),
    texto("Número de orden de servicio (si ya existe)", { k: "orden_servicio", placeholder: "Si se deja vacío se genera uno automáticamente" }),
    sel("evento", "Tipo de evento", "Mantenimiento preventivo", "Mantenimiento correctivo", "Calibración", "Evento adverso", "Instalación", "Evaluación del índice", "Cambio de ubicación"),
    texto("Responsable", { k: "responsable" }),
    area("Descripción técnica", { k: "descripcion" }),
    area("Observaciones", { k: "observaciones" })
  ],
  anexo_15: [
    fecha("Fecha de uso", { k: "fecha", required: true }),
    sel("turno", "Turno", "Mañana", "Tarde", "Noche"),
    numero("Horas de operación", { k: "horas_operacion", step: "0.5" }),
    texto("Operador", { k: "operador" }),
    sel("incidentes", "Incidentes", "Ninguno", "Leve", "Moderado", "Grave"),
    sel("estado", "Estado del equipo", "Operativo", "En observación", "Fuera de servicio"),
    area("Descripción del turno", { k: "descripcion" })
  ]
};

function escaparHtml(valor) {
  return String(valor ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function urlX02Segura(valor) {
  return typeof valor === "string" && /^https:\/\/(?:[a-z0-9-]+\.)?x02\.me\/i\/[^\s"'<>]+$/i.test(valor)
    ? valor
    : "";
}

export function fechaCaptura(valor) {
  return normalizarFechaISO(valor, { modoFecha: true }) || new Date().toISOString().slice(0, 10);
}

/** ID único para una nueva versión de formulario. */
export function crearIdRegistroAnexo() {
  return `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

function nuevoId() {
  return crearIdRegistroAnexo();
}

/**
 * Reemplaza un registro por su ID determinista en vez de duplicarlo.
 * Permite que un mismo evento (por ejemplo una OT generada desde cualquiera
 * de los dos formatos) actualice Anexo 6 y Anexo 7 sin crear versiones
 * repetidas al volver a ejecutarse.
 */
function upsertPorId(lista, item) {
  const arr = Array.isArray(lista) ? lista : [];
  const id = String(item?.id ?? item?._registroId ?? "");
  const idx = id
    ? arr.findIndex(x => String(x?._registroId ?? x?.id ?? "") === id)
    : -1;
  if (idx >= 0) arr[idx] = { ...arr[idx], ...item };
  else arr.push(item);
  return arr;
}

function nombreUsuario() {
  try {
    const sesion = typeof obtenerSesionActiva === "function" ? obtenerSesionActiva() : null;
    return sesion?.nombre || sesion?.usuario || "Usuario local";
  } catch (_) {
    return "Usuario local";
  }
}

/** Devuelve el valor inicial de un campo según el equipo o una versión previa. */
function valorInicial(campo, equipo, registro) {
  const datos = registro?.datos || {};
  if (datos[campo.k] != null && datos[campo.k] !== "") return datos[campo.k];
  if (campo.k === "fecha") return fechaCaptura();
  if (campo.k === "solicitante") return extraerAreaEquipo(equipo) || equipo?.servicio_clinico || "";
  if (campo.k === "responsable" || campo.k === "tecnico") return nombreUsuario();
  if (campo.k === "empresa") return equipo?.empresa_proveedora || equipo?.fabricante || "";
  if (campo.k === "marca") return equipo?.fabricante || "";
  if (campo.k === "modelo") return equipo?.modelo || "";
  if (campo.k === "numero_orden" && equipo) {
    const total = (equipo.documentos_vinculados?.ordenes_servicio || []).length + 1;
    return `OT-${new Date().getFullYear()}-${String(total).padStart(4, "0")}`;
  }
  return campo.value ?? "";
}

/** HTML del formulario de captura de un anexo. */
export function renderizarFormularioCaptura(clave, equipo, registro = null) {
  const cfg = CAPTURA_ANEXOS.find(a => a.clave === clave);
  if (!cfg) return "";
  const archivoAdjuntoUrl = urlX02Segura(registro?.datos?.archivo_url || "");
  const archivoAdjuntoNombre = String(registro?.datos?.archivo_nombre || "");

  const campos = (CAMPOS_CAPTURA[clave] || []).map(campo => {
    const valor = valorInicial(campo, equipo, registro);
    const id = `cap-campo-${campo.k}`;
    const required = campo.required ? "required" : "";
    let control = "";

    if (campo.type === "select") {
      control = `<select id="${id}" name="${campo.k}" ${required}>
        ${campo.options.map(op => `<option value="${escaparHtml(op)}" ${String(valor) === String(op) ? "selected" : ""}>${escaparHtml(op)}</option>`).join("")}
      </select>`;
    } else if (campo.type === "textarea") {
      control = `<textarea id="${id}" name="${campo.k}" rows="2" placeholder="${escaparHtml(campo.placeholder || "")}">${escaparHtml(valor)}</textarea>`;
    } else if (campo.type === "checks") {
      const seleccionados = String(valor || "").split(",").map(s => s.trim()).filter(Boolean);
      control = `<div class="cap-checks">${campo.options.map(op => `
        <label><input type="checkbox" name="${campo.k}[]" value="${escaparHtml(op)}" ${seleccionados.includes(op) ? "checked" : ""}> ${escaparHtml(op)}</label>
      `).join("")}</div>`;
    } else {
      const extra = [
        campo.step ? `step="${campo.step}"` : "",
        campo.min != null ? `min="${campo.min}"` : "",
        campo.max != null ? `max="${campo.max}"` : ""
      ].filter(Boolean).join(" ");
      control = `<input id="${id}" name="${campo.k}" type="${campo.type}" value="${escaparHtml(valor)}" ${extra} ${required} placeholder="${escaparHtml(campo.placeholder || "")}">`;
    }

    return `<div class="form-group cap-campo ${campo.type === "textarea" || campo.type === "checks" ? "cap-campo-ancho" : ""}">
      <label for="${id}">${escaparHtml(campo.label)}${campo.required ? " *" : ""}</label>
      ${control}
    </div>`;
  }).join("");

  return `
    <form id="form-captura-anexo" class="cap-form" data-anexo="${clave}">
      <input type="hidden" name="_registroId" value="${escaparHtml(registro?.id || "")}">
      <input type="hidden" name="_equipoId" value="${escaparHtml(equipo?.id || "")}">
      <div class="cap-upload-row" style="margin-bottom: 12px; padding: 10px 12px; border: 1px dashed #cbd5e1; border-radius: 8px; background: #f8fafc;">
        <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
          <label class="btn btn-sm" style="cursor: pointer; margin: 0;">
            Adjuntar archivo de respaldo
            <input type="file" id="cap-upload-adjunto" accept=".pdf,.xlsx,.xls,.doc,.docx,.odt,.jpg,.jpeg,.png,.webp" style="display: none;">
          </label>
          <input type="hidden" name="archivo_url" id="cap-upload-adjunto-url" value="${escaparHtml(archivoAdjuntoUrl)}">
          <input type="hidden" name="archivo_nombre" id="cap-upload-adjunto-nombre" value="${escaparHtml(archivoAdjuntoNombre)}">
          <span id="cap-upload-adjunto-status" style="font-size: 12px; color: #64748b;">${archivoAdjuntoUrl ? `Archivo vinculado: ${escaparHtml(archivoAdjuntoNombre || "respaldo")}` : "Ningún archivo seleccionado"}</span>
          <a id="cap-upload-adjunto-link" href="${escaparHtml(archivoAdjuntoUrl)}" target="_blank" rel="noopener noreferrer"
            style="font-size: 12px; ${archivoAdjuntoUrl ? "" : "display: none;"}">Abrir archivo</a>
        </div>
        <small style="display: block; margin-top: 6px; color: #64748b;">
          El archivo original se guarda en el servidor de archivos. Pulse «Guardar versión con fecha» para vincularlo a este registro y al equipo.
          ${clave === "anexo_9" ? " Si es un Excel compatible, también se intentan cargar sus datos en el formulario." : ""}
        </small>
      </div>
      <div class="cap-form-grid">${campos}</div>
      <div class="cap-form-actions">
        <button type="button" class="btn btn-primary" id="btn-guardar-captura">Guardar versión con fecha</button>
        <button type="button" class="btn btn-sm" id="btn-limpiar-captura">Borrar formulario</button>
        <span class="cap-form-hint">${escaparHtml(cfg.desc)}</span>
      </div>
    </form>
  `;
}

/** Lee el formulario y devuelve un objeto de datos normalizado. */
export function leerFormularioCaptura(clave, form) {
  if (!form) return {};
  const datos = {};
  for (const campo of (CAMPOS_CAPTURA[clave] || [])) {
    if (campo.type === "checks") {
      const marcados = [];
      form.querySelectorAll(`input[name="${campo.k}[]"]:checked`).forEach(el => marcados.push(el.value));
      datos[campo.k] = marcados.join(", ");
      continue;
    }
    const el = form.elements.namedItem(campo.k);
    if (!el) continue;
    let valor = el.value != null ? String(el.value).trim() : "";
    if (campo.type === "date") valor = fechaCaptura(valor);
    if (campo.type === "number") valor = valor === "" ? 0 : Number(valor);
    datos[campo.k] = valor;
  }
  return datos;
}

/** Normaliza alias para que los exportadores oficiales encuentren los datos. */
function datosParaExportador(clave, datos, fechaISO) {
  const d = { ...datos, fecha: datos.fecha || fechaISO };
  if (clave === "anexo_4") {
    d.repuesto = d.nombre;
    d.descripcion = d.descripcion || d.nombre;
    d.parte = d.numero_parte;
    d.codigo = d.numero_parte;
    d.cantidad = Number(d.cantidad) || 1;
    d.costo = Number(d.costo_compra) || 0;
    d.costo_total = Number(d.costo_compra) * Number(d.cantidad || 1);
    d.recepcion = d.fecha_recepcion || fechaISO;
    d.vencimiento = d.fecha_vencimiento || "N/A";
    d.anoFab = d.ano_fabricacion || new Date().getFullYear();
  } else if (clave === "anexo_9") {
    d.proveedor = d.empresa;
    d.tipo = d.tipo_contrato;
    d.costo = Number(d.costo_contrato) || 0;
    d.vencimiento = d.fin_garantia || d.fecha_fin || "N/A";
    d.periodo = `${d.fecha_inicio || fechaISO} al ${d.fecha_fin || "N/A"}`;
  } else if (clave === "anexo_6") {
    d.numero = d.numero_orden;
    d.descripcion = d.descripcion_problema;
    d.problema = d.descripcion_problema;
    d.repuestos = d.repuestos_utilizados || "NINGUNO";
    d.reporta = d.solicitante;
    d.tipo = d.tipo_mantenimiento;
    d.costo = 0;
  } else if (clave === "anexo_7") {
    d.orden = d.orden_servicio;
    d.tipo = d.evento;
  }
  return d;
}

/**
 * Guarda una versión fechada del anexo, actualiza documentos_vinculados y
 * registra auditoría. Devuelve el registro creado o null si falla la escritura.
 */
export async function guardarRegistroAnexo(equipoId, clave, datosRaw, opciones = {}) {
  const cfg = CAPTURA_ANEXOS.find(a => a.clave === clave);
  const eq = getEquipoById(equipoId);
  if (!cfg || !eq) throw new Error("Formulario o equipo no válido.");

  const fechaISO = fechaCaptura(opciones.fecha || datosRaw?.fecha);
  const datos = datosParaExportador(clave, { ...(datosRaw || {}), fecha: fechaISO }, fechaISO);
  const ahora = new Date().toISOString();
  const registroId = opciones.id || nuevoId();
  let versiones = Array.isArray(eq.historial_anexos) ? [...eq.historial_anexos] : [];
  const registro = {
    id: registroId,
    anexo: clave,
    codigo: cfg.codigo,
    titulo: opciones.titulo || cfg.titulo,
    fecha: fechaISO,
    datos,
    creado_por: nombreUsuario(),
    creado_en: ahora,
    actualizado_en: ahora
  };

  const docs = { ...(eq.documentos_vinculados || {}) };

  const docItem = { ...datos, id: registroId, _registroId: registroId };

  if (cfg.campo === "hoja_vida") {
    const hv = docs.hoja_vida && typeof docs.hoja_vida === "object" ? { ...docs.hoja_vida } : {};
    hv.eventos = upsertPorId(hv.eventos, docItem);
    docs.hoja_vida = hv;
  } else {
    // Los importadores antiguos dejaron algunos documentos como objeto suelto.
    // Se migran a arreglo para que los anexos oficiales y el historial lean
    // siempre la misma estructura.
    const existentes = Array.isArray(docs[cfg.campo])
      ? docs[cfg.campo]
      : (docs[cfg.campo] && typeof docs[cfg.campo] === "object" ? [docs[cfg.campo]] : []);
    docs[cfg.campo] = upsertPorId(existentes, docItem);
  }

  versiones = upsertPorId(versiones, registro);

  // Una actualización de mantenimiento siempre deja rastro en la Hoja de Vida
  // (Anexo 7), que es el "anexo de informe" exigido por la norma.
  if (clave === "anexo_6" && !opciones.sinHojaVida) {
    const hv = docs.hoja_vida && typeof docs.hoja_vida === "object" ? { ...docs.hoja_vida } : {};
    const eventoId = `hv-${registroId}`;
    const evento = {
      id: eventoId,
      fecha: fechaISO,
      orden: datos.numero_orden,
      orden_servicio: datos.numero_orden,
      evento: `Mantenimiento ${datos.tipo_mantenimiento || "Correctivo"}`,
      tipo: datos.tipo_mantenimiento || "Mantenimiento Correctivo",
      descripcion: datos.trabajo_realizado || datos.descripcion_problema || "",
      responsable: datos.tecnico || nombreUsuario(),
      observaciones: datos.estado || "Conforme",
      _registroId: eventoId,
      derivado_de: registroId
    };
    hv.eventos = upsertPorId(hv.eventos, evento);
    docs.hoja_vida = hv;
    versiones = upsertPorId(versiones, {
      ...registro,
      id: eventoId,
      anexo: "anexo_7",
      codigo: "Anexo 7",
      titulo: "Actualización del historial del equipo por mantenimiento",
      datos: evento,
      derivado_de: registroId
    });
  }

  const guardado = await saveEquipo({
    ...eq,
    documentos_vinculados: docs,
    historial_anexos: versiones,
    fecha_actualizacion: fechaISO
  });

  if (!guardado) {
    addAuditLog("Documentación", `Fallo al guardar ${cfg.codigo}`, { id: eq.id, nombre: eq.nombre });
    return null;
  }

  addAuditLog("Documentación", `Registro ${cfg.codigo}`, {
    id: eq.id,
    nombre: eq.nombre,
    fecha: fechaISO,
    anexo: cfg.clave,
    version: registro.id
  });
  return registro;
}

/** Historial de un equipo (y opcionalmente de un anexo), ordenado por fecha. */
export function obtenerHistorialCaptura(equipo, clave = null) {
  if (!equipo || !Array.isArray(equipo.historial_anexos)) return [];
  return equipo.historial_anexos
    .filter(v => !clave || v.anexo === clave)
    .slice()
    .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || String(b.creado_en || "").localeCompare(String(a.creado_en || "")));
}

/** Agrupa versiones por fecha para mostrar "actualizaciones" en el informe. */
export function agruparHistorialPorFecha(versiones) {
  const grupos = [];
  versiones.forEach(v => {
    let grupo = grupos.find(g => g.fecha === v.fecha);
    if (!grupo) {
      grupo = { fecha: v.fecha, versiones: [] };
      grupos.push(grupo);
    }
    grupo.versiones.push(v);
  });
  return grupos;
}

function resumenVersion(version) {
  const cfg = CAPTURA_ANEXOS.find(a => a.clave === version.anexo);
  const claves = cfg?.resumen || ["fecha"];
  return claves
    .map(k => version.datos?.[k])
    .filter(v => v != null && v !== "")
    .slice(0, 3)
    .map(v => `<span class="cap-resumen-item">${escaparHtml(v)}</span>`)
    .join("");
}

/** HTML de línea de tiempo por fecha, reutilizable en Captura e Informes. */
export function renderizarHistorialCaptura(equipo, { clave = null, limite = 0, compacto = false } = {}) {
  const versiones = obtenerHistorialCaptura(equipo, clave);
  const seleccion = limite > 0 ? versiones.slice(0, limite) : versiones;
  if (!seleccion.length) {
    return `<div class="cap-empty">Aún no hay versiones guardadas de este equipo. Use «Formularios» para registrar el primer formulario técnico.</div>`;
  }

  return `<div class="cap-timeline ${compacto ? "cap-timeline-compacto" : ""}">${agruparHistorialPorFecha(seleccion).map(grupo => `
    <div class="cap-timeline-fecha">
      <span class="cap-fecha-pill">${escaparHtml(grupo.fecha)}</span>
      <span class="cap-fecha-linea"></span>
      <div class="cap-timeline-versiones">
        ${grupo.versiones.map(v => {
          const archivoUrl = urlX02Segura(v.datos?.archivo_url || "");
          const archivoNombre = String(v.datos?.archivo_nombre || "Abrir respaldo");
          return `
          <div class="cap-version" data-version-id="${escaparHtml(v.id)}">
            <div class="cap-version-head">
              <strong>${escaparHtml(v.titulo || v.anexo)}</strong>
              <span class="cap-version-codigo ${v.anexo === "anexo_6" ? "cap-code-mantenimiento" : ""}">${escaparHtml(v.codigo || v.anexo)}</span>
              <span class="cap-version-usuario">${escaparHtml(v.creado_por || "")}</span>
            </div>
            <div class="cap-resumen">${resumenVersion(v) || `<span class="cap-resumen-item">${escaparHtml(v.datos?.descripcion || "")}</span>`}</div>
            <div class="cap-version-acciones">
              <button type="button" class="btn btn-sm" onclick="window.cargarEntradaCaptura('${escaparHtml(v.id)}')">Reabrir versión</button>
              <button type="button" class="btn btn-sm" onclick="window.verAnexoEnVisor('${escaparHtml(v.anexo)}')">Ver formulario</button>
              <button type="button" class="btn btn-sm" onclick="window.descargarAnexoNormativo('${escaparHtml(v.anexo)}', '${escaparHtml(v.id)}')">Descargar Excel</button>
              ${archivoUrl ? `<a class="btn btn-sm" href="${escaparHtml(archivoUrl)}" target="_blank" rel="noopener noreferrer">${escaparHtml(archivoNombre)}</a>` : ""}
            </div>
          </div>
        `}).join("")}
      </div>
    </div>
  `).join("")}</div>`;
}
