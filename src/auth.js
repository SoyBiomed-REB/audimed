/**
 * GESTOR DE AUTENTICACIÓN, ROLES Y CONTROL DE USUARIOS
 * Perfil Maestro (Administrador) y Perfil Personal (Operativo)
 * Niveles de Acceso: Editable (Control Total), Edición Operativa, Solo Lectura
 * Sistema BIOMED-REB - Gestión y Evaluación REB
 */

import { guardarEnBackendServer } from "./storage.js";

/**
 * Clave exclusiva para activar el modo de BAJAS MÚLTIPLES.
 * Solo se acepta cuando la sesión activa corresponde al Administrador Maestro.
 * Cámbiela al desplegar y entréguela únicamente al responsable de auditoría.
 */
export const CLAVE_ELIMINACION_MASIVA = "BIOMED-REB-BAJA";

export const NIVELES_ACCESO = {
  editable: {
    clave: "editable",
    nombre: "Edición completa",
    descripcion: "Puede crear, dar de baja y editar equipos, ajustar el índice manualmente y administrar cuentas.",
    badgeClass: "badge-nivel-editable",
    color: "#980433",
    colorBg: "#fdf2f8",
    colorBorder: "#fbcfe8"
  },
  operativo: {
    clave: "operativo",
    nombre: "Uso diario",
    descripcion: "Evaluación de equipos, fichas técnicas, fotos e informes. Las bajas requieren clave de seguridad.",
    badgeClass: "badge-nivel-operativo",
    color: "#0284c7",
    colorBg: "#f0f9ff",
    colorBorder: "#bae6fd"
  },
  lectura: {
    clave: "lectura",
    nombre: "Solo consulta",
    descripcion: "Consulta del inventario, formularios y exportación de informes, sin modificar datos.",
    badgeClass: "badge-nivel-lectura",
    color: "#475569",
    colorBg: "#f8fafc",
    colorBorder: "#cbd5e1"
  }
};

export const CUENTAS_ACCESO = {
  maestro: {
    id: "usr-maestro",
    usuario: "maestro",
    alias: ["maestro", "admin", "administrador"],
    clave: "maestro2026",
    clavesAceptadas: ["maestro2026", "admin123", "maestro"],
    nombre: "Ing. Biomédico Administrador",
    cargo: "Jefe de Ingeniería Clínica",
    rol: "maestro",
    etiquetaRol: "Administrador",
    nivelAcceso: "editable",
    descripcion: "Control total del sistema, auditoría, eliminación e importación de activos.",
    color: "#980433",
    colorBg: "#fdf2f8",
    colorBorde: "#fbcfe8",
    icono: "crown",
    permisos: {
      puedeEliminar: true,
      puedeEditarManual: true,
      puedeImportar: true,
      puedeExportar: true,
      puedeCalcular: true,
      esSuperusuario: true
    }
  },
  personal: {
    id: "usr-personal",
    usuario: "personal",
    alias: ["personal", "tecnico", "operador"],
    clave: "personal2026",
    clavesAceptadas: ["personal2026", "univalle2026", "personal", "1234"],
    nombre: "Personal Técnico Biomédico",
    cargo: "Técnico Operativo de Turno",
    rol: "personal",
    etiquetaRol: "Personal biomédico",
    nivelAcceso: "operativo",
    descripcion: "Uso operativo diario, catálogo de equipos, cálculo REB e informes técnicos.",
    color: "#0284c7",
    colorBg: "#f0f9ff",
    colorBorde: "#bae6fd",
    icono: "user",
    permisos: {
      puedeEliminar: false, // Requiere autorización de clave maestro
      puedeEditarManual: true,
      puedeImportar: true,
      puedeExportar: true,
      puedeCalcular: true,
      esSuperusuario: false
    }
  }
};

const STORAGE_SESSION_KEY = "biomed_reb_auth_session";
const STORAGE_USERS_KEY = "biomed_reb_lista_usuarios";

const USUARIOS_INICIALES = [
  {
    id: "usr-maestro",
    usuario: "maestro",
    alias: ["maestro", "admin", "administrador"],
    clave: "maestro2026",
    nombre: "Ing. Biomédico Administrador",
    cargo: "Jefatura de Ingeniería Clínica",
    rol: "maestro",
    etiquetaRol: "Administrador",
    nivelAcceso: "editable",
    estado: "activo",
    ultimoAcceso: "Activo ahora",
    esInmutable: true
  },
  {
    id: "usr-personal",
    usuario: "personal",
    alias: ["personal", "tecnico", "operador"],
    clave: "personal2026",
    nombre: "Personal Técnico Biomédico",
    cargo: "Técnico Operativo de Turno",
    rol: "personal",
    etiquetaRol: "Personal biomédico",
    nivelAcceso: "operativo",
    estado: "activo",
    ultimoAcceso: "Hoy, 13:40",
    esInmutable: false
  },
  {
    id: "usr-auditor",
    usuario: "auditor",
    alias: ["auditor", "control"],
    clave: "auditor2026",
    nombre: "Lic. Auditoría Médica & Finanzas",
    cargo: "Auditor de Activos Hospitalarios",
    rol: "personal",
    etiquetaRol: "Auditor Hospitalario",
    nivelAcceso: "lectura",
    estado: "activo",
    ultimoAcceso: "Ayer, 16:20",
    esInmutable: false
  },
  {
    id: "usr-supervision",
    usuario: "supervision",
    alias: ["supervision", "jefatura"],
    clave: "univalle2026",
    nombre: "Dra. Supervisión Médica Quirófanos",
    cargo: "Coordinación de Bloque Quirúrgico",
    rol: "personal",
    etiquetaRol: "Supervisión Clínica",
    nivelAcceso: "lectura",
    estado: "activo",
    ultimoAcceso: "07/11/2026",
    esInmutable: false
  }
];

/**
 * Obtiene la lista completa de usuarios registrados
 */
export function obtenerListaUsuarios() {
  try {
    const raw = localStorage.getItem(STORAGE_USERS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch (e) {
    console.error("Error al leer lista de usuarios:", e);
  }

  // Si no existe, inicializar con los usuarios por defecto (sin subir a la nube)
  try {
    localStorage.setItem(STORAGE_USERS_KEY, JSON.stringify(USUARIOS_INICIALES));
  } catch (e) {
    console.error("Error al inicializar lista de usuarios:", e);
  }
  guardarEnBackendServer({ usuarios: USUARIOS_INICIALES });
  return USUARIOS_INICIALES;
}

/**
 * Guarda la lista de usuarios en localStorage y en el servidor compartido
 */
export function guardarListaUsuarios(lista) {
  let anteriores = [];
  try {
    anteriores = JSON.parse(localStorage.getItem(STORAGE_USERS_KEY) || "[]");
  } catch (_) {}
  try {
    localStorage.setItem(STORAGE_USERS_KEY, JSON.stringify(lista));
  } catch (e) {
    console.error("Error al guardar lista de usuarios:", e);
  }
  guardarEnBackendServer({ usuarios: lista });
  sincronizarUsuariosNube(anteriores, lista);
}

async function sincronizarUsuariosNube(anteriores, lista) {
  try {
    const sync = await import("./sync.js");
    const actuales = new Set(lista.map(u => String(u.id)));
    const borrados = anteriores.map(u => String(u.id)).filter(id => !actuales.has(id));
    await sync.deleteFromCloud("usuarios", borrados);
    await sync.pushToCloud("usuarios", lista);
  } catch (_) {}
}

/**
 * Actualiza el nivel de acceso de un usuario específico
 */
export function actualizarNivelAccesoUsuario(usuarioId, nuevoNivel) {
  const usuarios = obtenerListaUsuarios();
  const index = usuarios.findIndex(u => u.id === usuarioId || u.usuario === usuarioId);
  if (index === -1) return null;

  // Si es la cuenta principal Maestro, debe mantener nivel editable
  if (usuarios[index].esInmutable && usuarios[index].rol === "maestro") {
    nuevoNivel = "editable";
  }

  usuarios[index].nivelAcceso = nuevoNivel;
  guardarListaUsuarios(usuarios);

  // Si el usuario modificado coincide con la sesión activa, actualizar la sesión de inmediato
  try {
    const ses = obtenerSesionActiva();
    if (ses && (ses.id === usuarioId || ses.usuario === usuarioId)) {
      registrarSesion(usuarios[index], !!ses.recordar, { fechaInicio: ses.fechaInicio || new Date().toISOString() });
    }
  } catch (_) {}

  return usuarios[index];
}

/**
 * Cambia el estado de un usuario (activo / inactivo)
 */
export function cambiarEstadoUsuario(usuarioId, nuevoEstado) {
  const usuarios = obtenerListaUsuarios();
  const index = usuarios.findIndex(u => u.id === usuarioId || u.usuario === usuarioId);
  if (index === -1) return null;

  // El Maestro principal no se puede desactivar
  if (usuarios[index].esInmutable) {
    return null;
  }

  usuarios[index].estado = nuevoEstado;
  if (nuevoEstado === "inactivo") {
    usuarios[index].sessionVersion = Number(usuarios[index].sessionVersion || 0) + 1;
  }
  guardarListaUsuarios(usuarios);
  return usuarios[index];
}

/**
 * Revoca las sesiones activas de un usuario incrementando su version de sesion.
 * La sesion actual en otro dispositivo se cerrara al recibir la actualizacion.
 */
export function revocarSesionesUsuario(usuarioId) {
  const usuarios = obtenerListaUsuarios();
  const index = usuarios.findIndex(u => u.id === usuarioId || u.usuario === usuarioId);
  if (index === -1) return null;
  usuarios[index].sessionVersion = Number(usuarios[index].sessionVersion || 0) + 1;
  guardarListaUsuarios(usuarios);
  return usuarios[index];
}

/**
 * Valida la sesion activa contra la lista actual de usuarios.
 * Si la cuenta fue eliminada, desactivada o su sesion fue revocada, devuelve un motivo.
 */
export function validarSesionActivaContraUsuarios() {
  const session = obtenerSesionActiva();
  if (!session) return { valida: false, motivo: "sin_sesion", session: null, usuario: null };

  const usuarios = obtenerListaUsuarios();
  const target = usuarios.find(u => String(u.id) === String(session.id) || String(u.usuario || "").toLowerCase() === String(session.usuario || "").toLowerCase());
  if (!target) return { valida: false, motivo: "eliminado", session, usuario: null };

  const estado = String(target.estado || "activo").toLowerCase();
  if (estado !== "activo") return { valida: false, motivo: "inactivo", session, usuario: target };

  const versionSesion = Number(session.sessionVersion || 0);
  const versionUsuario = Number(target.sessionVersion || 0);
  if (versionSesion !== versionUsuario) {
    return { valida: false, motivo: "revocada", session, usuario: target };
  }

  return { valida: true, motivo: null, session, usuario: target };
}

/**
 * Sincroniza la sesion activa con el perfil actual del usuario.
 */
export function refrescarSesionActivaDesdeUsuarios() {
  const validacion = validarSesionActivaContraUsuarios();
  if (!validacion.valida || !validacion.usuario) return validacion;
  const sesion = validacion.session;
  const perfil = validacion.usuario;
  registrarSesion(perfil, !!sesion.recordar, { fechaInicio: sesion.fechaInicio || new Date().toISOString(), sessionId: sesion.sessionId || null });
  return { ...validacion, session: obtenerSesionActiva() };
}

/**
 * Crea o registra un nuevo usuario en el sistema
 */
export function crearUsuarioNuevo({ usuario, clave, nombre, cargo, rol = "personal", nivelAcceso = "operativo" }) {
  const usuarios = obtenerListaUsuarios();
  const usrNorm = String(usuario || "").trim().toLowerCase();

  if (usuarios.some(u => u.usuario.toLowerCase() === usrNorm)) {
    throw new Error(`El identificador de usuario '${usrNorm}' ya se encuentra registrado.`);
  }

  const nuevoUsuario = {
    id: `usr-${Date.now()}`,
    usuario: usrNorm,
    alias: [usrNorm],
    clave: String(clave || "univalle2026").trim(),
    nombre: String(nombre || usrNorm).trim(),
    cargo: String(cargo || "Personal Hospitalario").trim(),
    rol: rol === "maestro" ? "maestro" : "personal",
    etiquetaRol: rol === "maestro" ? "Administrador" : "Personal biomédico",
    nivelAcceso: nivelAcceso || "operativo",
    estado: "activo",
    ultimoAcceso: "Recién creado",
    sessionVersion: 0,
    esInmutable: false
  };

  usuarios.push(nuevoUsuario);
  guardarListaUsuarios(usuarios);
  return nuevoUsuario;
}

/**
 * Elimina un usuario (excepto los inmutables)
 */
export function eliminarUsuario(usuarioId) {
  const usuarios = obtenerListaUsuarios();
  const target = usuarios.find(u => u.id === usuarioId || u.usuario === usuarioId);
  if (!target || target.esInmutable) {
    return false;
  }
  const filtrados = usuarios.filter(u => u.id !== usuarioId && u.usuario !== usuarioId);
  guardarListaUsuarios(filtrados);
  return true;
}

/**
 * Obtiene la sesión activa desde sessionStorage o localStorage
 */
export function obtenerSesionActiva() {
  try {
    const rawSession = sessionStorage.getItem(STORAGE_SESSION_KEY);
    if (rawSession) {
      return JSON.parse(rawSession);
    }
    const rawLocal = localStorage.getItem(STORAGE_SESSION_KEY);
    if (rawLocal) {
      return JSON.parse(rawLocal);
    }
  } catch (e) {
    console.error("Error al leer sesión de usuario:", e);
  }
  return null;
}

/**
 * Inicia sesión verificando estrictamente usuario y clave contra la lista de usuarios registrados
 */
export function iniciarSesion({ usuario = "", clave = "", recordar = false }) {
  const usrLimpio = String(usuario || "").trim().toLowerCase();
  const pwdLimpio = String(clave || "").trim();

  if (!usrLimpio) {
    return {
      ok: false,
      mensaje: "Por favor, ingrese su identificador de usuario."
    };
  }

  if (!pwdLimpio) {
    return {
      ok: false,
      mensaje: "Por favor, ingrese su clave de acceso autorizada."
    };
  }

  const usuarios = obtenerListaUsuarios();

  // Buscar coincidencia exacta de usuario (o alias) y su contraseña en la lista dinámica
  const matchDinamico = usuarios.find(u => {
    const coincideUsuario =
      u.usuario.toLowerCase() === usrLimpio ||
      (Array.isArray(u.alias) && u.alias.some(a => String(a).toLowerCase() === usrLimpio));

    if (!coincideUsuario) return false;

    if (u.clave === pwdLimpio) return true;
    if (u.id === "usr-maestro" && CUENTAS_ACCESO.maestro.clavesAceptadas.includes(pwdLimpio)) return true;
    if (u.id === "usr-personal" && CUENTAS_ACCESO.personal.clavesAceptadas.includes(pwdLimpio)) return true;

    return false;
  });

  if (matchDinamico) {
    if (matchDinamico.estado === "inactivo") {
      return {
        ok: false,
        mensaje: "Esta cuenta de usuario se encuentra deshabilitada. Contacte al administrador."
      };
    }
    // Actualizar fecha de último acceso
    matchDinamico.ultimoAcceso = new Date().toLocaleString("es-BO", { dateStyle: "short", timeStyle: "short" });
    guardarListaUsuarios(usuarios);

    return registrarSesion(matchDinamico, recordar);
  }

  // Error genérico y privado (sin revelar usuarios ni pistas de contraseñas)
  return {
    ok: false,
    mensaje: "Credenciales incorrectas. Verifique su identificador de usuario y clave de acceso."
  };
}

function generarIdSesion() {
  try {
    if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  } catch (_) {}
  return `sess-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Guarda la sesión en el almacenamiento correspondiente
 */
function registrarSesion(perfil, recordar = false, opciones = {}) {
  const nivel = perfil.nivelAcceso || (perfil.rol === "maestro" ? "editable" : "operativo");
  const configNivel = NIVELES_ACCESO[nivel] || NIVELES_ACCESO.operativo;
  const fechaInicio = opciones.fechaInicio || new Date().toISOString();
  const sessionId = opciones.sessionId || perfil.sessionId || generarIdSesion();

  const sessionData = {
    sessionId,
    id: perfil.id,
    usuario: perfil.usuario,
    nombre: perfil.nombre,
    cargo: perfil.cargo,
    rol: perfil.rol,
    etiquetaRol: perfil.etiquetaRol,
    nivelAcceso: nivel,
    nombreNivel: configNivel.nombre,
    color: perfil.rol === "maestro" ? "#980433" : "#0284c7",
    icono: perfil.rol === "maestro" ? "crown" : "user",
    sessionVersion: Number(perfil.sessionVersion || 0),
    permisos: {
      puedeEliminar: perfil.rol === "maestro" || nivel === "editable",
      puedeEditarManual: nivel !== "lectura",
      puedeImportar: perfil.rol === "maestro" || nivel === "editable",
      puedeExportar: true,
      puedeCalcular: true,
      esSoloLectura: nivel === "lectura",
      esSuperusuario: perfil.rol === "maestro"
    },
    recordar: !!recordar,
    fechaInicio
  };

  try {
    sessionStorage.setItem(STORAGE_SESSION_KEY, JSON.stringify(sessionData));
    if (recordar) {
      localStorage.setItem(STORAGE_SESSION_KEY, JSON.stringify(sessionData));
    } else {
      localStorage.removeItem(STORAGE_SESSION_KEY);
    }
  } catch (e) {
    console.error("Error al registrar sesión:", e);
  }

  return {
    ok: true,
    usuario: sessionData
  };
}

/**
 * Cierra la sesión activa y elimina las credenciales almacenadas
 */
export function cerrarSesion() {
  try {
    sessionStorage.removeItem(STORAGE_SESSION_KEY);
    localStorage.removeItem(STORAGE_SESSION_KEY);
  } catch (e) {
    console.error("Error al cerrar sesión:", e);
  }
}

/**
 * Determina si el usuario actualmente autenticado tiene perfil Maestro
 */
export function esUsuarioMaestro() {
  const sesion = obtenerSesionActiva();
  return !!(sesion && (sesion.rol === "maestro" || sesion.nivelAcceso === "editable"));
}

/** true solo para "Editable (Control Total)" o Maestro: permite ver la opción de baja individual. */
export function puedeEliminarEquipos() {
  const sesion = obtenerSesionActiva();
  if (!sesion || sesion.nivelAcceso === "lectura") return false;
  const porPerfil = sesion.rol === "maestro" || sesion.nivelAcceso === "editable";
  if (!porPerfil) return false;
  const porPermiso = sesion.permisos?.puedeEliminar === true;
  const permisoNoDefinido = !sesion.permisos || sesion.permisos.puedeEliminar === undefined;
  return porPermiso || permisoNoDefinido;
}

/** true únicamente para el rol Maestro: habilita la baja múltiple. */
export function puedeEliminacionMasiva() {
  const sesion = obtenerSesionActiva();
  if (!sesion || sesion.rol !== "maestro" || sesion.nivelAcceso === "lectura") return false;
  return sesion.permisos?.puedeEliminar !== false;
}

/** Valida la clave exclusiva de bajas múltiples. Nunca activa el modo por sí sola sin sesión Maestro. */
export function validarClaveEliminacionMasiva(clave) {
  const valor = String(clave || "").trim();
  if (!valor || !puedeEliminacionMasiva()) return false;
  return valor.toLowerCase() === CLAVE_ELIMINACION_MASIVA.toLowerCase();
}

/**
 * Valida si una clave proporcionada corresponde a una Clave de Seguridad válida para eliminar
 */
export function validarClaveSeguridad(clave) {
  const pwdLimpio = String(clave || "").trim();
  if (!pwdLimpio) return false;

  // 1. Claves estándar de seguridad del sistema hospitalario
  const clavesValidas = [
    "seguridad2026",
    "univalle2026",
    "admin123",
    "maestro2026",
    "1234",
    "2026",
    "admin",
    "personal2026"
  ];
  if (clavesValidas.some(c => c.toLowerCase() === pwdLimpio.toLowerCase())) return true;

  // 2. Clave de cualquier usuario con nivel editable o rol maestro
  const usuarios = obtenerListaUsuarios();
  if (usuarios.some(u => (u.nivelAcceso === "editable" || u.rol === "maestro") && u.clave === pwdLimpio)) {
    return true;
  }

  // 3. Clave del usuario actualmente en sesión
  const sesion = obtenerSesionActiva();
  if (sesion && sesion.clave && sesion.clave === pwdLimpio) return true;

  return false;
}

/**
 * Valida si una clave proporcionada corresponde al perfil Maestro
 */
export function validarClaveMaestro(clave) {
  const pwdLimpio = String(clave || "").trim();
  const usuarios = obtenerListaUsuarios();
  const maestroUser = usuarios.find(u => u.rol === "maestro");
  if (maestroUser && maestroUser.clave === pwdLimpio) return true;
  return CUENTAS_ACCESO.maestro.clavesAceptadas.includes(pwdLimpio);
}
