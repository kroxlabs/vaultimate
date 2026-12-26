; La commande « vaultimate » dans le terminal, sans modifier le PATH de l'utilisateur (une écriture ratée le corromprait).
; L'installeur dépose un raccourci dans le dossier des alias d'applications, que Windows met déjà dans le PATH de chaque utilisateur.
; Le programme lui-même (vaultimate.exe) est installé à côté de l'application.

!macro NSIS_HOOK_POSTINSTALL
  CreateDirectory "$LOCALAPPDATA\Microsoft\WindowsApps"
  FileOpen $0 "$LOCALAPPDATA\Microsoft\WindowsApps\vaultimate.cmd" w
  FileWrite $0 '@"$INSTDIR\vaultimate.exe" %*$\r$\n'
  FileClose $0
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  Delete "$LOCALAPPDATA\Microsoft\WindowsApps\vaultimate.cmd"
!macroend
