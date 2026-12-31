; Neverdark Gateway — installer customisations.
;
; Included by electron-builder's NSIS template (desktop/package.json → build.nsis.include).
; The gateway's own data lives in %APPDATA%\Neverdark Gateway, outside the install
; directory, so an upgrade never touches it and an uninstall keeps it by default.

; An installation of the 0.1.0 console launcher used the same install directory but
; put its files at the top level. Remove them so an upgrade does not leave a second,
; obsolete launcher behind. User data is not in the install directory and is not
; touched here.
!macro customInstall
  ${If} ${FileExists} "$INSTDIR\neverdark-gateway.exe"
    nsExec::Exec 'taskkill /F /IM neverdark-gateway.exe'
    Sleep 300
  ${EndIf}
  Delete "$INSTDIR\node.exe"
  Delete "$INSTDIR\neverdark-gateway.exe"
  Delete "$INSTDIR\icon.ico"
  Delete "$INSTDIR\README.txt"
  RMDir /r "$INSTDIR\app"
!macroend

; User data is never deleted silently. The answer defaults to No, and No keeps the
; database, the encryption key, the administrator account, providers, routes, keys,
; settings and request history for a future installation.
!macro customUnInstall
  MessageBox MB_YESNO|MB_ICONQUESTION \
    "Your Neverdark Gateway data is stored in:%n$APPDATA\Neverdark Gateway%n%nIt contains your database, encryption key, administrator account, providers, keys and history. Delete it as well?%n%nChoose No to keep it for a future installation." \
    /SD IDNO IDNO ndgKeepUserData
  RMDir /r "$APPDATA\Neverdark Gateway"
  ndgKeepUserData:
!macroend
