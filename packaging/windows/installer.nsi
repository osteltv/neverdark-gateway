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

!include "LogicLib.nsh"
!include "messages.nsh"

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "$ndStart ${APP_NAME}"
!define MUI_FINISHPAGE_SHOWREADME "$INSTDIR\README.txt"
!define MUI_FINISHPAGE_SHOWREADME_TEXT "$ndNotes (README.txt)"
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"
!insertmacro NativeWizardLanguages

Function un.onInit
  !insertmacro SelectMessages
FunctionEnd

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
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$ndClose Neverdark Gateway$\r$\n$ndDisk$\r$\n$INSTDIR" /SD IDCANCEL IDRETRY RetryClose
    SetErrorLevel 1
    Abort
  RetryClose:
    StrCpy $1 0
    Goto LockWait
  LockFree:
!macroend

; Leave unrecognised top-level files alone, including in custom locations.
!macro RemoveProgram directory
  Delete "${directory}\Neverdark Gateway.exe"
  Delete "${directory}\neverdark-gateway.exe"
  Delete "${directory}\node.exe"
  Delete "${directory}\icon.ico"
  Delete "${directory}\Uninstall.exe"
  Delete "${directory}\README.txt"
  Delete "${directory}\chrome_100_percent.pak"
  Delete "${directory}\chrome_200_percent.pak"
  Delete "${directory}\d3dcompiler_47.dll"
  Delete "${directory}\dxcompiler.dll"
  Delete "${directory}\dxil.dll"
  Delete "${directory}\electron_wer.dll"
  Delete "${directory}\ffmpeg.dll"
  Delete "${directory}\icudtl.dat"
  Delete "${directory}\libEGL.dll"
  Delete "${directory}\libGLESv2.dll"
  Delete "${directory}\LICENSE.electron.txt"
  Delete "${directory}\LICENSES.chromium.html"
  Delete "${directory}\resources.pak"
  Delete "${directory}\snapshot_blob.bin"
  Delete "${directory}\v8_context_snapshot.bin"
  Delete "${directory}\vk_swiftshader.dll"
  Delete "${directory}\vk_swiftshader_icd.json"
  Delete "${directory}\vulkan-1.dll"
  RMDir /r "${directory}\locales"
  RMDir /r "${directory}\resources"
  RMDir /r "${directory}\app"
  RMDir "${directory}"
!macroend

Section "Neverdark Gateway" SEC_APP
  SectionIn RO
  ; Extract beside the destination. A failed extraction never touches the
  ; previous executable. Keep both rename operations on the same volume.
  ${GetParent} "$INSTDIR" $R0
  StrCmp $R0 "" UnsafeFolder
  StrCmp $INSTDIR "$APPDATA\Neverdark Gateway" UnsafeFolder
  StrCmp $INSTDIR "$APPDATA\Neverdark Gateway\data" UnsafeFolder
  CreateDirectory "$R0"
  SetOutPath "$R0"
  ; Only recover the registered path. If both trees exist, a marker in
  ; the staged payload distinguishes an interrupted swap from unrelated files.
  IfFileExists "$INSTDIR.ndg-previous\Uninstall.exe" 0 InspectExisting
  ReadRegStr $R3 HKCU "${APP_REGKEY}" "InstallDir"
  StrCmp $R3 "$INSTDIR" 0 RecoveryFailed
  IfFileExists "$INSTDIR.ndg-previous\${APP_EXE}" RestoreInterrupted
  IfFileExists "$INSTDIR.ndg-previous\neverdark-gateway.exe" 0 RecoveryFailed
  RestoreInterrupted:
  IfFileExists "$INSTDIR\*.*" 0 RestoreMissing
  IfFileExists "$INSTDIR\.ndg-pending" 0 RecoveryFailed
  IfFileExists "$INSTDIR.ndg-interrupted\*.*" RecoveryFailed
  ClearErrors
  Rename "$INSTDIR" "$INSTDIR.ndg-interrupted"
  IfErrors RecoveryFailed
  RestoreMissing:
  ClearErrors
  Rename "$INSTDIR.ndg-previous" "$INSTDIR"
  IfErrors RecoveryFailed
  InspectExisting:
  IfFileExists "$INSTDIR.ndg-previous\*.*" RecoveryFailed
  IfFileExists "$INSTDIR\${APP_EXE}" Existing
  IfFileExists "$INSTDIR\neverdark-gateway.exe" Existing
  ; Only a new or empty directory is safe for a fresh installation.
  RMDir "$INSTDIR"
  IfFileExists "$INSTDIR\*.*" UnsafeFolder Stage
  Existing:
  ReadRegStr $R3 HKCU "${APP_REGKEY}" "InstallDir"
  StrCmp $R3 "$INSTDIR" 0 UnsafeFolder
  !insertmacro WaitForClose
  Stage:
  StrCpy $R4 0
  ClearErrors
  GetTempFileName $R1 "$R0"
  IfErrors StageFailed
  Delete "$R1"
  CreateDirectory "$R1"
  IfErrors StageFailed
  SetOutPath "$R1"
  IfErrors StageFailed
  SetOverwrite on
  File /r "${STAGE}\*.*"
  WriteUninstaller "$R1\Uninstall.exe"
  IfErrors StageFailed
  IfFileExists "$R1\${APP_EXE}" 0 StageFailed
  IfFileExists "$R1\resources\app.asar" 0 StageFailed
  IfFileExists "$R1\resources\payload\node.exe" 0 StageFailed
  IfFileExists "$R1\resources\payload\app\server\index.mjs" 0 StageFailed
  IfFileExists "$R1\resources\payload\app\server\recover.mjs" 0 StageFailed
  IfFileExists "$R1\resources\payload\app\web\dist\index.html" 0 StageFailed
  IfFileExists "$R1\resources\payload\update-public-key.txt" 0 StageFailed
  SetOutPath "$R0"
  IfFileExists "$INSTDIR\*.*" 0 Activate
  ClearErrors
  FileOpen $R5 "$R1\.ndg-pending" w
  IfErrors StageFailed
  FileClose $R5
  IfErrors StageFailed
  Rename "$INSTDIR" "$INSTDIR.ndg-previous"
  IfErrors StageFailed
  StrCpy $R4 1
  Activate:
  ClearErrors
!ifdef NDG_TEST_ACTIVATION_FAILURE
  SetErrors
!else
  Rename "$R1" "$INSTDIR"
!endif
  IfErrors RestorePrevious
  ClearErrors
  ExecWait '"$INSTDIR\${APP_EXE}" --ndg-install-check' $R3
  IfErrors StartupFailed
  StrCmp $R3 42 0 StartupFailed
  StrCmp $R4 1 0 Activated
  ClearErrors
  Delete "$INSTDIR\.ndg-pending"
  IfErrors StartupFailed
  Goto Activated
  StartupFailed:
  ClearErrors
  Rename "$INSTDIR" "$R1"
  IfErrors RecoveryFailed
  RestorePrevious:
  IfFileExists "$INSTDIR.ndg-previous\*.*" 0 StageFailed
  ClearErrors
  Rename "$INSTDIR.ndg-previous" "$INSTDIR"
  IfErrors RecoveryFailed
  StageFailed:
  SetErrorLevel 1
  MessageBox MB_OK|MB_ICONSTOP "$ndError — Neverdark Gateway$\r$\n$ndDisk" /SD IDOK
  Abort
  UnsafeFolder:
  SetErrorLevel 1
  MessageBox MB_OK|MB_ICONSTOP "$ndEmpty$\r$\n$INSTDIR" /SD IDOK
  Abort
  RecoveryFailed:
  SetErrorLevel 1
  MessageBox MB_OK|MB_ICONSTOP "$ndClose Neverdark Gateway$\r$\n$ndRestore$\r$\n$INSTDIR.ndg-previous → $INSTDIR" /SD IDOK
  Abort
  Activated:
  SetOutPath "$INSTDIR"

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
  StrCmp $R4 1 0 AfterCleanup
  !insertmacro RemoveProgram "$INSTDIR.ndg-previous"
  AfterCleanup:
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" "$0"
SectionEnd

Section "Desktop shortcut" SEC_DESKTOP
  CreateShortcut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
SectionEnd

Function .onInit
  !insertmacro SelectMessages
  SectionSetText ${SEC_DESKTOP} "$ndShortcut"
FunctionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SEC_APP} "Neverdark Gateway"
  !insertmacro MUI_DESCRIPTION_TEXT ${SEC_DESKTOP} "$ndShortcut"
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Section "Uninstall"
  ReadRegStr $R3 HKCU "${APP_REGKEY}" "InstallDir"
  StrCmp $R3 "$INSTDIR" Registered
  SetErrorLevel 1
  Abort
  Registered:
  !insertmacro WaitForClose

  Delete "$DESKTOP\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\Neverdark Gateway\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\Neverdark Gateway\Uninstall ${APP_NAME}.lnk"
  RMDir "$SMPROGRAMS\Neverdark Gateway"

  SetOutPath "$TEMP"
  !insertmacro RemoveProgram "$INSTDIR"

  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "${APP_REGKEY}"

  ; User data (database, master key, administrator account, providers, routes,
  ; keys, settings and request history) is never deleted without a deliberate
  ; answer, and the default answer keeps it.
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 \
    "$APPDATA\Neverdark Gateway$\r$\n$\r$\n$ndDelete" \
    /SD IDNO IDNO KeepUserData
  RMDir /r "$APPDATA\Neverdark Gateway"
  KeepUserData:
SectionEnd
