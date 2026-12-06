/**
 * Verificador integrado: calcula SHA256 y comprueba la firma Authenticode
 * del ejecutable actual y de un instalador seleccionado por el usuario.
 * Usa el invoke nativo de Tauri 2 (window.__TAURI_INTERNALS__.invoke).
 */

const ESPERADO_FIRMANTE = "BIOMED-REB Code Signing";

function invokeTauri(cmd, args = {}) {
  const invoke = window.__TAURI_INTERNALS__?.invoke || window.__TAURI__?.invoke;
  if (typeof invoke !== "function") return Promise.reject(new Error("No disponible fuera de la aplicacion de escritorio"));
  return invoke(cmd, args);
}

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function normalizarHash(s) {
  return String(s || "").replace(/[^a-f0-9]/gi, "").toLowerCase();
}

export function esEscritorio() {
  return Boolean(window.__TAURI_INTERNALS__?.invoke || window.__TAURI__?.invoke);
}

function estadoVisual(resultado) {
  if (!resultado?.existe) return { cls: "verif-bad", txt: "No existe el archivo" };
  if (!resultado.firma_valida) {
    return { cls: "verif-warn", txt: resultado.estado_firma || "Firma no valida" };
  }
  return { cls: "verif-ok", txt: "Firma valida" };
}

function renderizar(resultado, contenedor) {
  if (!contenedor) return;
  const e = estadoVisual(resultado);
  contenedor.innerHTML = `
    <div class="verif-card">
      <div class="verif-row"><span>Archivo</span><strong>${escapeHtml(resultado.ruta || "")}</strong></div>
      <div class="verif-row"><span>Tamano</span><strong>${Number(resultado.tamano || 0).toLocaleString("es-BO")} bytes</strong></div>
      <div class="verif-row"><span>SHA256</span><strong class="verif-hash">${escapeHtml(resultado.sha256 || "")}</strong></div>
      <div class="verif-row"><span>Firma</span><strong class="${e.cls}">${escapeHtml(e.txt)}</strong></div>
      <div class="verif-row"><span>Firmante esperado</span><strong>${escapeHtml(ESPERADO_FIRMANTE)}</strong></div>
    </div>`;
}

export function inicializarVerificador() {
  const modal = document.getElementById("modal-verificador");
  const btnAbrir = document.getElementById("btn-topbar-verificar");
  const btnCerrar = document.getElementById("btn-cerrar-verificador");
  const btnActual = document.getElementById("btn-verificar-actual");
  const btnInstalador = document.getElementById("btn-verificar-instalador");
  const btnComparar = document.getElementById("btn-comparar-hash");
  const outActual = document.getElementById("verif-resultado-actual");
  const outInstalador = document.getElementById("verif-resultado-instalador");
  const outComparacion = document.getElementById("verif-comparacion");
  const inputRuta = document.getElementById("verif-ruta-instalador");
  const inputHash = document.getElementById("verif-hash-publicado");

  if (!modal) return;

  const abrir = () => { modal.style.display = "flex"; verificarActual(); };
  const cerrar = () => { modal.style.display = "none"; };

  btnAbrir?.addEventListener("click", abrir);
  btnCerrar?.addEventListener("click", cerrar);
  modal.addEventListener("click", ev => { if (ev.target === modal) cerrar(); });

  async function verificar(ruta) {
    try {
      return await invokeTauri("verificar_archivo", { ruta: ruta || null });
    } catch (err) {
      return { existe: false, error: String(err?.message || err) };
    }
  }

  async function verificarActual() {
    if (!esEscritorio()) {
      if (outActual) outActual.innerHTML = '<p class="verif-warn">Esta opcion solo esta disponible en la aplicacion de escritorio.</p>';
      return;
    }
    if (outActual) outActual.textContent = "Calculando...";
    const r = await verificar(null);
    renderizar(r, outActual);
  }

  btnActual?.addEventListener("click", verificarActual);

  btnInstalador?.addEventListener("click", async () => {
    if (!outInstalador) return;
    outInstalador.textContent = "Calculando...";
    const r = await verificar(inputRuta?.value?.trim());
    renderizar(r, outInstalador);
  });

  btnComparar?.addEventListener("click", () => {
    if (!outComparacion) return;
    const publicado = normalizarHash(inputHash?.value);
    const calculado = normalizarHash(outInstalador?.querySelector(".verif-hash")?.textContent);
    if (!publicado || publicado.length !== 64) {
      outComparacion.innerHTML = '<p class="verif-bad">Ingrese un SHA256 de 64 caracteres hexadecimales.</p>';
    } else if (!calculado) {
      outComparacion.innerHTML = '<p class="verif-warn">Primero verifique el instalador.</p>';
    } else if (publicado === calculado) {
      outComparacion.innerHTML = '<p class="verif-ok">Coincide: la descarga es la publicada por TI.</p>';
    } else {
      outComparacion.innerHTML = '<p class="verif-bad">NO coincide. No ejecute el instalador; reportelo a TI.</p>';
    }
  });
}
