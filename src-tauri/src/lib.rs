#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .invoke_handler(tauri::generate_handler![verificar_archivo])
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}

use std::fs::File;
use std::io::Read;
use std::path::Path;

use sha2::{Digest, Sha256};

const DATOS_FIRMA: &str = include_str!("../codesign-info.json");

/// Calcula SHA256 y tamano de un archivo leyendolo por partes.
fn hash_y_tamano(ruta: &Path) -> Result<(String, u64), String> {
  let mut archivo = File::open(ruta).map_err(|e| e.to_string())?;
  let tamano = archivo.metadata().map_err(|e| e.to_string())?.len();
  let mut hasher = Sha256::new();
  let mut buf = [0u8; 64 * 1024];
  loop {
    let leidos = archivo.read(&mut buf).map_err(|e| e.to_string())?;
    if leidos == 0 {
      break;
    }
    hasher.update(&buf[..leidos]);
  }
  Ok((format!("{:x}", hasher.finalize()), tamano))
}

/// Verifica la firma Authenticode mediante la API nativa de Windows (WinTrust).
#[cfg(windows)]
fn estado_firma(ruta: &Path) -> (bool, i32, String) {
  use std::os::windows::ffi::OsStrExt;
  use windows::Win32::Foundation::HWND;
  use windows::Win32::Security::WinTrust::{
    WinVerifyTrustEx, WINTRUST_ACTION_GENERIC_VERIFY_V2, WINTRUST_DATA,
    WINTRUST_FILE_INFO, WTD_CHOICE_FILE, WTD_REVOKE_NONE, WTD_STATEACTION_CLOSE,
    WTD_STATEACTION_VERIFY, WTD_UI_NONE,
  };

  unsafe {
    let ancho: Vec<u16> = ruta
      .as_os_str()
      .encode_wide()
      .chain(std::iter::once(0))
      .collect();

    let mut info_archivo: WINTRUST_FILE_INFO = std::mem::zeroed();
    info_archivo.cbStruct = std::mem::size_of::<WINTRUST_FILE_INFO>() as u32;
    info_archivo.pcwszFilePath = windows::core::PCWSTR(ancho.as_ptr());

    let mut datos: WINTRUST_DATA = std::mem::zeroed();
    datos.cbStruct = std::mem::size_of::<WINTRUST_DATA>() as u32;
    datos.dwUIChoice = WTD_UI_NONE;
    datos.fdwRevocationChecks = WTD_REVOKE_NONE;
    datos.dwUnionChoice = WTD_CHOICE_FILE;
    datos.Anonymous.pFile = &mut info_archivo;
    datos.dwStateAction = WTD_STATEACTION_VERIFY;

    let mut accion: windows::core::GUID = WINTRUST_ACTION_GENERIC_VERIFY_V2;
    let ventana = HWND(std::ptr::null_mut());
    let codigo = WinVerifyTrustEx(ventana, &mut accion, &mut datos);

    datos.dwStateAction = WTD_STATEACTION_CLOSE;
    let _ = WinVerifyTrustEx(ventana, &mut accion, &mut datos);

    let valor = codigo as u32;
    let mensaje = match valor {
      0x0000_0000 => "Firma valida",
      0x800B_0100 => "El archivo no tiene firma digital",
      0x800B_0101 => "El certificado esta vencido",
      0x800B_0109 => "Certificado raiz no confiable: instalar el certificado interno",
      0x800B_010A => "Cadena de certificados incompleta",
      0x800B_0110 => "Uso de certificado incorrecto para firma de codigo",
      _ => return (false, codigo, format!("WinVerifyTrust: 0x{valor:08X}")),
    };
    (codigo == 0, codigo, mensaje.to_string())
  }
}

#[cfg(not(windows))]
fn estado_firma(_ruta: &Path) -> (bool, i32, String) {
  (false, 0, "Verificacion disponible solo en Windows".to_string())
}

/// Comando expuesto a la interfaz. Sin `ruta` verifica el ejecutable actual.
#[tauri::command]
fn verificar_archivo(ruta: Option<String>) -> Result<serde_json::Value, String> {
  let ruta_resuelta = match ruta {
    Some(valor) if !valor.trim().is_empty() => Path::new(valor.trim()).to_path_buf(),
    _ => std::env::current_exe().map_err(|e| format!("No se pudo obtener el ejecutable: {e}"))?,
  };

  let existe = ruta_resuelta.exists();
  let (sha256, tamano) = if existe {
    hash_y_tamano(&ruta_resuelta)?
  } else {
    (String::new(), 0)
  };
  let (firma_valida, codigo_firma, estado_firma) = if existe {
    estado_firma(&ruta_resuelta)
  } else {
    (false, 0, "Archivo no encontrado".to_string())
  };

  let datos: serde_json::Value =
    serde_json::from_str(DATOS_FIRMA).unwrap_or(serde_json::Value::Null);
  let texto = |clave: &str, por_defecto: &str| -> String {
    datos
      .get(clave)
      .and_then(|v| v.as_str())
      .unwrap_or(por_defecto)
      .to_string()
  };

  Ok(serde_json::json!({
    "ruta": ruta_resuelta.to_string_lossy(),
    "existe": existe,
    "sha256": sha256,
    "tamano": tamano,
    "firma_valida": firma_valida,
    "codigo_firma": codigo_firma,
    "estado_firma": estado_firma,
    "firmante_esperado": texto("subject", "BIOMED-REB Code Signing"),
    "tipo_certificado": texto("tipo", "desconocido"),
  }))
}
