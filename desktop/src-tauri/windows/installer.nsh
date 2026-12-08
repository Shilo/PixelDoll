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

!define PIXELDOLL_RETAINED_APP_DATA 4

!macro ReportRetainedAppData path
  ${If} ${FileExists} "${path}"
    StrCpy $0 "${path}"
    DetailPrint "$(pixelDollAppDataRemains)"
    MessageBox MB_ICONEXCLAMATION "$(pixelDollAppDataRemains)" /SD IDOK
    SetErrorLevel ${PIXELDOLL_RETAINED_APP_DATA}
  ${EndIf}
!macroend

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
  ${EndIf}
  !insertmacro VerifyBinaryAvailable "$INSTDIR\pixeldoll-mcp.exe"
  !insertmacro VerifyBinaryAvailable "$INSTDIR\${MAINBINARYNAME}.exe"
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
