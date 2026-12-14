!macro VerifyBinaryAvailable executablePath
  ${If} ${FileExists} "${executablePath}"
    Push $0
    System::Call 'kernel32::CreateFileW(w "${executablePath}", i 0x40000000, i 0, p 0, i 3, i 128, p 0) p.r0'
    ${If} $0 P= -1
      nsis_tauri_utils::StrReplace "$(appRunning)" "{{product_name}}" "${PRODUCTNAME}"
      Pop $0
      SetErrorLevel 1
      Abort $0
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p r0)'
    Pop $0
  ${EndIf}
!macroend

; Sets $0 to 1 when the file is in use by a running process, so it cannot be replaced or removed.
!macro PixelDollFileInUse file
  Push $R9
  StrCpy $0 0
  ${If} ${FileExists} "${file}"
    System::Call 'kernel32::CreateFileW(w "${file}", i 0x40000000, i 0, p 0, i 3, i 128, p 0) p.R9'
    ${If} $R9 P= -1
      StrCpy $0 1
    ${Else}
      System::Call 'kernel32::CloseHandle(p R9)'
    ${EndIf}
  ${EndIf}
  Pop $R9
!macroend

; Sets $0 to 1 when the shell or its companion is in use.
!macro PixelDollInUse
  !insertmacro PixelDollFileInUse "$INSTDIR\pixeldoll-mcp.exe"
  ${If} $0 = 0
    !insertmacro PixelDollFileInUse "$INSTDIR\${MAINBINARYNAME}.exe"
  ${EndIf}
!macroend

; A person running setup or the uninstaller by hand is asked before a running PixelDoll is closed. Silent and passive
; runs never close it: they refuse in VerifyBinaryAvailable, so no automated run can end work in progress.
; Studio is asked to quit the way the tray's Quit does, so it saves first or asks the owner. Requests already sent to
; PixelLab keep running and PixelDoll checks on them the next time it opens. Only companions, which hold no work, are
; ended outright. The installer then holds the companions' install lease until the files are written or removed, so an
; AI app that restarts its server cannot start PixelDoll again in the middle.
!macro OfferToClosePixelDoll
  !define /redef PIXELDOLL_CLOSE_ID ${__LINE__}
  ${IfNot} ${Silent}
  ${AndIf} $PassiveMode <> 1
  ${AndIf} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    Push $0
    Push $1
    Push $2
    !insertmacro PixelDollInUse
    ${If} $0 = 1
      MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(pixelDollCloseToContinue)" IDOK pixeldoll_close_${PIXELDOLL_CLOSE_ID}
      SetErrorLevel 1
      Abort "$(pixelDollCloseDeclined)"
      pixeldoll_close_${PIXELDOLL_CLOSE_ID}:
      !insertmacro PixelDollFileInUse "$INSTDIR\${MAINBINARYNAME}.exe"
      ${If} $0 = 1
        DetailPrint "$(pixelDollWaitingToClose)"
        Exec '"$INSTDIR\${MAINBINARYNAME}.exe" --quit'
        ; Up to 2 minutes, so the owner can answer if Studio asks about work that is not saved.
        StrCpy $1 1200
        ${Do}
          Sleep 100
          !insertmacro PixelDollFileInUse "$INSTDIR\${MAINBINARYNAME}.exe"
          ${IfThen} $0 = 0 ${|} ${ExitDo} ${|}
          IntOp $1 $1 - 1
        ${LoopUntil} $1 = 0
        ${If} $0 = 1
          SetErrorLevel 1
          Abort "$(pixelDollCloseFailed)"
        ${EndIf}
      ${EndIf}
    ${EndIf}
    ; Every by-hand run over an installed copy takes the lease, also when nothing was running and nobody was asked, so
    ; no companion can start while the files change. Each companion holds the lease shared until it exits; one that
    ; starts while setup holds it refuses to run.
    StrCpy $1 100
    ${Do}
      nsis_tauri_utils::KillProcessCurrentUser "pixeldoll-mcp.exe"
      Pop $2
      System::Call 'kernel32::CreateFileW(w "$INSTDIR\.pixeldoll-update.lock", i 0xC0000000, i 0, p 0, i 4, i 128, p 0) p.r0'
      ${If} $0 P<> -1
        StrCpy $NativeUpdateLease $0
        ${ExitDo}
      ${EndIf}
      Sleep 100
      IntOp $1 $1 - 1
    ${LoopUntil} $1 = 0
    ${If} $1 = 0
      SetErrorLevel 1
      Abort "$(pixelDollCloseFailed)"
    ${EndIf}
    ; A companion that started before the lease may have opened PixelDoll again, hidden and with no work of the owner's.
    !insertmacro PixelDollFileInUse "$INSTDIR\${MAINBINARYNAME}.exe"
    ${If} $0 = 1
      nsis_tauri_utils::KillProcessCurrentUser "${MAINBINARYNAME}.exe"
      Pop $2
      StrCpy $1 100
      ${Do}
        Sleep 100
        !insertmacro PixelDollInUse
        ${IfThen} $0 = 0 ${|} ${ExitDo} ${|}
        IntOp $1 $1 - 1
      ${LoopUntil} $1 = 0
      ${If} $0 = 1
        SetErrorLevel 1
        Abort "$(pixelDollCloseFailed)"
      ${EndIf}
    ${EndIf}
    Pop $2
    Pop $1
    Pop $0
  ${EndIf}
!macroend

; Lets AI apps start companions again once setup or the uninstaller no longer needs the files.
!macro ReleasePixelDollLease
  ${If} $NativeUpdateLease != ""
    System::Call 'kernel32::CloseHandle(p $NativeUpdateLease)'
    StrCpy $NativeUpdateLease ""
  ${EndIf}
!macroend

!define PIXELDOLL_RETAINED_APP_DATA 4

!macro ReportRetainedAppData path
  ${If} ${FileExists} "${path}"
    StrCpy $0 "${path}"
    DetailPrint "$(pixelDollAppDataRemains)"
    MessageBox MB_ICONEXCLAMATION "$(pixelDollAppDataRemains)" /SD IDOK
    SetErrorLevel ${PIXELDOLL_RETAINED_APP_DATA}
  ${EndIf}
!macroend

; With the lease held, an AI app that starts its server again still maps the companion for a moment before it refuses to
; run, and a mapped file cannot be overwritten, which failed setup with "Error opening file for writing". A mapped file
; can still be renamed, so move the old companion aside; the new one cannot start until setup has written it. Each run
; takes a free name, since a copy an exiting process still maps cannot be deleted until it lets go.
Var PixelDollCompanionBackup
!macro MoveCompanionAside
  Delete "$INSTDIR\pixeldoll-mcp.previous-*.exe"
  StrCpy $PixelDollCompanionBackup ""
  Push $1
  StrCpy $1 1
  ${Do}
    ${IfNot} ${FileExists} "$INSTDIR\pixeldoll-mcp.previous-$1.exe"
      ClearErrors
      Rename "$INSTDIR\pixeldoll-mcp.exe" "$INSTDIR\pixeldoll-mcp.previous-$1.exe"
      ${IfNot} ${Errors}
        StrCpy $PixelDollCompanionBackup "$INSTDIR\pixeldoll-mcp.previous-$1.exe"
      ${EndIf}
      ${ExitDo}
    ${EndIf}
    IntOp $1 $1 + 1
  ${LoopUntil} $1 > 9
  Pop $1
!macroend

!macro RestoreOrDropCompanion
  !define /redef PIXELDOLL_RESTORE_ID ${__LINE__}
  StrCmp $PixelDollCompanionBackup "" pixeldoll_companion_done_${PIXELDOLL_RESTORE_ID}
  IfFileExists "$INSTDIR\pixeldoll-mcp.exe" 0 +3
    Delete $PixelDollCompanionBackup
    Goto pixeldoll_companion_done_${PIXELDOLL_RESTORE_ID}
  Rename $PixelDollCompanionBackup "$INSTDIR\pixeldoll-mcp.exe"
  pixeldoll_companion_done_${PIXELDOLL_RESTORE_ID}:
  StrCpy $PixelDollCompanionBackup ""
!macroend

; A setup that stops after moving the companion aside puts it back, so AI apps keep the copy they had.
Function .onInstFailed
  !insertmacro RestoreOrDropCompanion
FunctionEnd

!macro NSIS_HOOK_PREINSTALL
  ${If} $NativeRestart = 1
    ; The updater launches NSIS just before exiting Studio. Wait for the executable
    ; to unlock before taking over the install lease held by the exiting process.
    Push $0
    Push $1
    StrCpy $1 100
    ${DoWhile} $1 > 0
      System::Call 'kernel32::CreateFileW(w "$INSTDIR\${MAINBINARYNAME}.exe", i 0x40000000, i 0, p 0, i 3, i 128, p 0) p.r0'
      ${If} $0 P<> -1
        System::Call 'kernel32::CloseHandle(p r0)'
        ${ExitDo}
      ${EndIf}
      Sleep 100
      IntOp $1 $1 - 1
    ${Loop}
    ${If} $1 = 0
      SetErrorLevel 1
      Abort "$(pixelDollNativeUpdateBusy)"
    ${EndIf}
    Pop $1
    Pop $0
    ; A companion can win the race after Studio exits. Refuse the update if it
    ; obtained the lease, even though Studio confirmed it was safe to close.
    System::Call 'kernel32::CreateFileW(w "$INSTDIR\.pixeldoll-update.lock", i 0xC0000000, i 0, p 0, i 4, i 128, p 0) p.r0'
    StrCpy $NativeUpdateLease $0
    ${If} $NativeUpdateLease P= -1
      SetErrorLevel 1
      Abort "$(pixelDollNativeUpdateBusy)"
    ${EndIf}
  ${Else}
    !insertmacro OfferToClosePixelDoll
    ; Only a by-hand run holds the lease here, so silent runs still refuse a running PixelDoll below.
    ${If} $NativeUpdateLease != ""
      !insertmacro VerifyBinaryAvailable "$INSTDIR\${MAINBINARYNAME}.exe"
      !insertmacro MoveCompanionAside
    ${EndIf}
  ${EndIf}
  !insertmacro VerifyBinaryAvailable "$INSTDIR\pixeldoll-mcp.exe"
  !insertmacro VerifyBinaryAvailable "$INSTDIR\${MAINBINARYNAME}.exe"
!macroend

; Setup wrote the new companion: drop the old one. Setup could not (the owner chose Ignore): keep the old one working.
!macro NSIS_HOOK_POSTINSTALL
  !insertmacro RestoreOrDropCompanion
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$INSTDIR\pixeldoll-mcp.previous-*.exe"
  RMDir "$INSTDIR"
!macroend

; Stage both files on the install volume. Rename the original pair out of the
; way before exposing either new executable. If a late process locks one image,
; roll back instead of leaving the shell and its companion on different versions.
!macro ReplaceNativePair
  SetOutPath "$INSTDIR"
  ClearErrors
  Rename "$INSTDIR\${MAINBINARYNAME}.exe" "$NativeUpdateStage\shell.previous"
  IfErrors pixeldoll_pair_abort
  Rename "$INSTDIR\pixeldoll-mcp.exe" "$NativeUpdateStage\companion.previous"
  IfErrors pixeldoll_pair_restore_shell
  Rename "$NativeUpdateStage\pixeldoll-mcp.exe" "$INSTDIR\pixeldoll-mcp.exe"
  IfErrors pixeldoll_pair_restore_companion
  Rename "$NativeUpdateStage\${MAINBINARYNAME}.exe" "$INSTDIR\${MAINBINARYNAME}.exe"
  IfErrors pixeldoll_pair_remove_new
  Delete "$NativeUpdateStage\shell.previous"
  Delete "$NativeUpdateStage\companion.previous"
  RMDir "$NativeUpdateStage"
  Goto pixeldoll_pair_done

  pixeldoll_pair_remove_new:
    Delete "$INSTDIR\pixeldoll-mcp.exe"
  pixeldoll_pair_restore_companion:
    Rename "$NativeUpdateStage\companion.previous" "$INSTDIR\pixeldoll-mcp.exe"
  pixeldoll_pair_restore_shell:
    Rename "$NativeUpdateStage\shell.previous" "$INSTDIR\${MAINBINARYNAME}.exe"
  pixeldoll_pair_abort:
    SetErrorLevel 1
    Abort "$(pixelDollNativeUpdateFailed)"
  pixeldoll_pair_done:
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    !insertmacro OfferToClosePixelDoll
  ${EndIf}
  !insertmacro VerifyBinaryAvailable "$INSTDIR\pixeldoll-mcp.exe"
  !insertmacro VerifyBinaryAvailable "$INSTDIR\${MAINBINARYNAME}.exe"
  ${If} $UpdateMode <> 1
    ${IfNot} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
      DetailPrint "$(pixelDollRegistrationRemains)"
      MessageBox MB_ICONEXCLAMATION "$(pixelDollRegistrationRemains)" /SD IDOK
    ${Else}
      Push $0
      ClearErrors
      ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --mcp-unregister' $0
      ${If} ${Errors}
        SetErrorLevel 1
        Abort "$(unableToUninstall)"
      ${ElseIf} $0 == 2
        DetailPrint "$(pixelDollRegistrationRemains)"
        MessageBox MB_ICONEXCLAMATION "$(pixelDollRegistrationRemains)" /SD IDOK
      ${ElseIf} $0 != 0
        SetErrorLevel 1
        Abort "$(unableToUninstall)"
      ${EndIf}
      Pop $0
    ${EndIf}
  ${EndIf}
!macroend
