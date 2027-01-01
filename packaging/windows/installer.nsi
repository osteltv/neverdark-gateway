; Neverdark Gateway — Windows desktop application installer (per-user, no administrator rights).
;
; Built with makensis, driven by packaging/windows/build-installer.sh.
; Required defines: ICON (path to icon.ico), OUTFILE (installer path),
;                   STAGE (directory holding the assembled application, i.e. the
;                   electron-builder "dir" output: the application executable,
;                   resources/app.asar and resources/payload).
;
; User data lives in %APPDATA%\Neverdark Gateway, outside the install directory,
; so upgrading and uninstalling never touch it. The uninstaller asks before
; deleting it and keeps it by default.

Unicode true
!include "MUI2.nsh"
!include "FileFunc.nsh"

!define APP_NAME "Neverdark Gateway"
; The version is passed by build-installer.sh from the root package manifest.
; There is no default: a build without it would ship an installer whose version
; resource disagrees with the application inside it.
!ifndef APP_VERSION
  !error "APP_VERSION is required: run packaging/windows/build-installer.sh, which reads it from package.json."
!endif
!define APP_EXE "Neverdark Gateway.exe"
!define APP_REGKEY "Software\Neverdark Gateway"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Neverdark Gateway"

Name "${APP_NAME} ${APP_VERSION}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\Neverdark Gateway"
InstallDirRegKey HKCU "${APP_REGKEY}" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
BrandingText "${APP_NAME} ${APP_VERSION}"

VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey "ProductName" "${APP_NAME}"
VIAddVersionKey "FileDescription" "${APP_NAME} desktop application"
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
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

; Never terminate applications by image name. Both an upgrade and removal
; must wait for the specific installation to close before touching files.
!macro WaitForClose
  StrCpy $1 0
  LockWait:
    IfFileExists "$INSTDIR\${APP_EXE}" 0 LockFree
    ClearErrors
    FileOpen $0 "$INSTDIR\${APP_EXE}" a
    IfErrors Locked
    FileClose $0
    Goto LockFree
  Locked:
    Sleep 500
    IntOp $1 $1 + 1
    IntCmp $1 40 PromptClose LockWait PromptClose
  PromptClose:
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Close Neverdark Gateway and retry. If the application is closed, check write access to $INSTDIR." /SD IDCANCEL IDRETRY RetryClose
    SetErrorLevel 1
    Abort
  RetryClose:
    StrCpy $1 0
    Goto LockWait
  LockFree:
!macroend

Section "Neverdark Gateway" SEC_APP
  SectionIn RO
  SetOutPath "$INSTDIR"

  !insertmacro WaitForClose

  ; Files left by the 0.1.0 console launcher, which installed into this same
  ; directory and started the gateway in a terminal. User data is not here.
  Delete "$INSTDIR\node.exe"
  Delete "$INSTDIR\neverdark-gateway.exe"
  Delete "$INSTDIR\icon.ico"
  RMDir /r "$INSTDIR\app"

  File /r "${STAGE}\*.*"

  WriteUninstaller "$INSTDIR\Uninstall.exe"

  CreateDirectory "$SMPROGRAMS\Neverdark Gateway"
  CreateShortcut "$SMPROGRAMS\Neverdark Gateway\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
  CreateShortcut "$SMPROGRAMS\Neverdark Gateway\Uninstall ${APP_NAME}.lnk" "$INSTDIR\Uninstall.exe" "" "$INSTDIR\${APP_EXE}" 0

  WriteRegStr HKCU "${APP_REGKEY}" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${APP_REGKEY}" "Version" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\${APP_EXE}"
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

Section "Desktop shortcut" SEC_DESKTOP
  CreateShortcut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SEC_APP} "The application, its gateway and the Start menu shortcut. Required."
  !insertmacro MUI_DESCRIPTION_TEXT ${SEC_DESKTOP} "A shortcut on the desktop."
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Section "Uninstall"
  !insertmacro WaitForClose

  Delete "$DESKTOP\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\Neverdark Gateway\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\Neverdark Gateway\Uninstall ${APP_NAME}.lnk"
  RMDir "$SMPROGRAMS\Neverdark Gateway"

  RMDir /r "$INSTDIR"

  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "${APP_REGKEY}"

  ; User data (database, master key, administrator account, providers, routes,
  ; keys, settings and request history) is never deleted without a deliberate
  ; answer, and the default answer keeps it.
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 \
    "Your Neverdark Gateway data is stored in:$\r$\n$APPDATA\Neverdark Gateway$\r$\n$\r$\nIt contains your database, encryption key, administrator account, providers, keys and history. Delete it as well?$\r$\n$\r$\nChoose No to keep it for a future installation." \
    /SD IDNO IDNO KeepUserData
  RMDir /r "$APPDATA\Neverdark Gateway"
  KeepUserData:
SectionEnd
