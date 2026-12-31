; Neverdark Gateway — Windows installer (per-user, no administrator rights).
;
; Built with makensis, driven by packaging/windows/build.sh.
; Required defines: ICON (path to icon.ico), OUTFILE (installer path),
;                   STAGE (directory holding node.exe, the launcher and app/).

Unicode true
!include "MUI2.nsh"
!include "FileFunc.nsh"

!define APP_NAME "Neverdark Gateway"
!define APP_VERSION "0.1.0"
!define APP_EXE "neverdark-gateway.exe"
!define APP_REGKEY "Software\Neverdark Gateway"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Neverdark Gateway"

Name "${APP_NAME} ${APP_VERSION}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\Neverdark Gateway"
InstallDirRegKey HKCU "${APP_REGKEY}" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
BrandingText "${APP_NAME} ${APP_VERSION}"

VIProductVersion "0.1.0.0"
VIAddVersionKey "ProductName" "${APP_NAME}"
VIAddVersionKey "FileDescription" "${APP_NAME} installer"
VIAddVersionKey "FileVersion" "${APP_VERSION}"
VIAddVersionKey "ProductVersion" "${APP_VERSION}"
VIAddVersionKey "LegalCopyright" "Neverdark Gateway"

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Start ${APP_NAME}"
!define MUI_FINISHPAGE_SHOWREADME "$INSTDIR\README.txt"
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Open the installation notes"
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

Section "Neverdark Gateway" SEC_APP
  SectionIn RO
  SetOutPath "$INSTDIR"

  ; Stop a gateway started from this installation before replacing its files.
  nsExec::Exec 'taskkill /F /IM ${APP_EXE}'
  Sleep 500

  File "${STAGE}\node.exe"
  File "${STAGE}\${APP_EXE}"
  File "${STAGE}\icon.ico"
  File "${STAGE}\README.txt"

  SetOutPath "$INSTDIR\app"
  File /r "${STAGE}\app\*.*"

  WriteUninstaller "$INSTDIR\Uninstall.exe"

  WriteRegStr HKCU "${APP_REGKEY}" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${APP_REGKEY}" "Version" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\icon.ico"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "Neverdark Gateway"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINST_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1

  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" "$0"
SectionEnd

Section "Start menu and desktop shortcuts" SEC_SHORTCUTS
  CreateDirectory "$SMPROGRAMS\Neverdark Gateway"
  CreateShortcut "$SMPROGRAMS\Neverdark Gateway\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\icon.ico" 0
  CreateShortcut "$SMPROGRAMS\Neverdark Gateway\Uninstall ${APP_NAME}.lnk" "$INSTDIR\Uninstall.exe" "" "$INSTDIR\icon.ico" 0
  CreateShortcut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\icon.ico" 0
SectionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /F /IM ${APP_EXE}'
  Sleep 500

  Delete "$DESKTOP\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\Neverdark Gateway\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\Neverdark Gateway\Uninstall ${APP_NAME}.lnk"
  RMDir "$SMPROGRAMS\Neverdark Gateway"

  RMDir /r "$INSTDIR\app"
  Delete "$INSTDIR\node.exe"
  Delete "$INSTDIR\${APP_EXE}"
  Delete "$INSTDIR\icon.ico"
  Delete "$INSTDIR\README.txt"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"

  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "${APP_REGKEY}"

  ; User data (database, master key, settings) is never deleted without a
  ; deliberate answer, and never as part of a normal uninstall.
  MessageBox MB_YESNO|MB_ICONQUESTION \
    "Your Neverdark Gateway data is stored in:%n$APPDATA\Neverdark Gateway%n%nDelete it as well? Choose No to keep your providers, keys and history for a future installation." \
    /SD IDNO IDNO KeepData
  RMDir /r "$APPDATA\Neverdark Gateway"
  KeepData:
SectionEnd
