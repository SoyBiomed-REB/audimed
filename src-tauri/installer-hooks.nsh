# Hooks NSIS para que el instalador funcione como actualizador seguro.
# Tauri los incluye en installer.nsi mediante bundle.windows.nsis.installerHooks.

!macro NSIS_HOOK_PREINSTALL
  ; Cerrar la aplicacion antes de sobrescribir app.exe. Evita el error
  ; "Windows no tiene acceso al dispositivo, ruta de acceso o archivo".
  ; No se usa ningun plugin externo: taskkill.exe existe en el sistema.
  ExecWait '"$SYSDIR\taskkill.exe" /IM app.exe /F /T' $0
  Sleep 800
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; Los datos de la aplicacion (localStorage / WebView2) NO se eliminan.
  ; No se realiza ninguna accion de limpieza aqui.
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; Sin acciones adicionales.
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Sin acciones adicionales.
!macroend
