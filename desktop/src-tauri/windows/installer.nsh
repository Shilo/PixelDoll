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
    ; to unlock without terminating Studio or a process owned by an AI app.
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
    Pop $1
    Pop $0
  ${EndIf}
  !insertmacro VerifyBinaryAvailable "$INSTDIR\pixeldoll-mcp.exe"
  !insertmacro VerifyBinaryAvailable "$INSTDIR\${MAINBINARYNAME}.exe"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro VerifyBinaryAvailable "$INSTDIR\pixeldoll-mcp.exe"
  !insertmacro VerifyBinaryAvailable "$INSTDIR\${MAINBINARYNAME}.exe"
  ${If} $UpdateMode <> 1
    ${IfNot} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
      MessageBox MB_ICONSTOP "$(pixelDollRepairBeforeUninstall)" /SD IDOK
      SetErrorLevel 1
      Abort "$(pixelDollRepairBeforeUninstall)"
    ${EndIf}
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
!macroend
