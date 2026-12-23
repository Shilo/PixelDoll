Var PixelDollRetryConfirmed

; The file operation runs again only when the owner selects Retry.
!macro PixelDollRetry path
  !define /redef PIXELDOLL_RETRY_ID ${__LINE__}
  ${GetFileName} "${path}" $0
  DetailPrint "$(pixelDollFileDetails)"
  ${If} $NativeRestart = 1
    Push $0
    !insertmacro PixelDollFindInstalled
    ${If} $0 = 1
      SetErrorLevel 1
      DetailPrint "$(pixelDollNativeUpdateBusy)"
      Abort "$(pixelDollNativeUpdateBusy)"
    ${ElseIf} $0 = 2
      Pop $0
      SetErrorLevel 1
      Abort "$(pixelDollProcessUnverified)"
    ${EndIf}
    Pop $0
  ${EndIf}
  ${IfNot} ${Silent}
  ${AndIf} $PassiveMode <> 1
  ${AndIf} $NativeRestart <> 1
  ${AndIf} $UpdateMode <> 1
    Push $0
    Push $1
    !insertmacro PixelDollFindInstalled
    ${If} $0 = 1
    ${AndIf} $PixelDollRetryConfirmed = 0
      StrCpy $PixelDollRetryConfirmed 1
      Push $2
      !insertmacro ConfirmPixelDollClose no
      !insertmacro PixelDollFindProcess "pixeldoll-mcp.exe" stop
      Pop $2
      Pop $1
      Pop $0
      Goto pixeldoll_retry_${PIXELDOLL_RETRY_ID}
    ${EndIf}
    ${If} $0 = 2
      Pop $1
      Pop $0
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(pixelDollProcessUnverified)" IDRETRY pixeldoll_retry_${PIXELDOLL_RETRY_ID}
    ${Else}
      Pop $1
      Pop $0
      ${If} $1 = 5
        MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(pixelDollFileDenied)" IDRETRY pixeldoll_retry_${PIXELDOLL_RETRY_ID}
      ${Else}
        MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(pixelDollFileBlocked)" IDRETRY pixeldoll_retry_${PIXELDOLL_RETRY_ID}
      ${EndIf}
    ${EndIf}
  ${EndIf}
  SetErrorLevel 1
  ${If} $1 = 5
    Abort "$(pixelDollFileDeniedStatus)"
  ${ElseIf} $1 = 32
  ${OrIf} $1 = 33
    Abort "$(pixelDollFileBlockedStatus)"
  ${Else}
    Abort "$(pixelDollFileFailedStatus)"
  ${EndIf}
  pixeldoll_retry_${PIXELDOLL_RETRY_ID}:
!macroend

; Keep the process check separate from the file access guard. A reader,
; mapped file, or permissions problem can block this open without a process.
!macro VerifyBinaryAvailable executablePath access sharing attempts
  Push $0
  Push $1
  Push $R9
  StrCpy $PixelDollRetryConfirmed 0
  ${Do}
    StrCpy $R9 ${attempts}
    ${Do}
      System::Call 'kernel32::CreateFileW(w "${executablePath}", i ${access}, i ${sharing}, p 0, i 3, i 128, p 0) p.r0 ?e'
      Pop $1
      ${If} $0 P<> -1
        System::Call 'kernel32::CloseHandle(p r0)'
        StrCpy $1 0
        ${ExitDo}
      ${EndIf}
      ${If} $1 <> 32
      ${AndIf} $1 <> 33
        ${ExitDo}
      ${EndIf}
      IntOp $R9 $R9 - 1
      ${IfThen} $R9 = 0 ${|} ${ExitDo} ${|}
      Sleep 100
    ${Loop}
    ${If} $1 <> 0
    ${AndIf} $1 <> 2
    ${AndIf} $1 <> 3
      !insertmacro PixelDollRetry "${executablePath}"
    ${Else}
      ${ExitDo}
    ${EndIf}
  ${Loop}
  Pop $R9
  Pop $1
  Pop $0
!macroend

!macro RemovePixelDollExecutable path
  Push $0
  Push $1
  Push $R9
  StrCpy $PixelDollRetryConfirmed 0
  ${Do}
    StrCpy $R9 30
    ${Do}
      System::Call 'kernel32::DeleteFileW(w "${path}") i.r0 ?e'
      Pop $1
      ${If} $0 <> 0
      ${OrIf} $1 = 2
      ${OrIf} $1 = 3
        ${ExitDo}
      ${EndIf}
      Sleep 100
      IntOp $R9 $R9 - 1
    ${LoopUntil} $R9 = 0
    ${If} $R9 = 0
      !insertmacro PixelDollRetry "${path}"
    ${Else}
      ${ExitDo}
    ${EndIf}
  ${Loop}
  Pop $R9
  Pop $1
  Pop $0
!macroend

; Normalize DOS, UNC, junction and 8.3 spellings through a metadata handle.
!macro PixelDollCanonicalPath path
  System::Call 'kernel32::CreateFileW(w "${path}", i 0, i 7, p 0, i 3, i 0, p 0) p.R7'
  ${If} $R7 P<> -1
    System::Call 'kernel32::GetFinalPathNameByHandleW(p R7, w .R8, i ${NSIS_MAX_STRLEN}, i 0) i.R3'
    System::Call 'kernel32::CloseHandle(p R7)'
    ${If} $R3 > 0
    ${AndIf} $R3 < ${NSIS_MAX_STRLEN}
      StrCpy $R7 $R8 8
      ${If} $R7 == "\\?\UNC\"
        StrCpy ${path} $R8 "" 8
        StrCpy ${path} "\\${path}"
      ${Else}
        StrCpy ${path} $R8 "" 4
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

; $0 returns whether a live process was verified at this executable path.
; When stopping the companion, keep the same handle through verification
; and termination so that a reused process ID cannot receive the signal.
Var PixelDollLocalProcessId
!macro PixelDollFindProcess executable action
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  Push $R5
  Push $R6
  Push $R7
  Push $R8
  Push $R9
  StrCpy $0 0
  StrCpy $R6 "$INSTDIR\${executable}"
  GetFullPathName /SHORT $R9 "$R6"
  ${GetFileName} "$R9" $R9
  !insertmacro PixelDollCanonicalPath $R6
  System::Call 'kernel32::CreateToolhelp32Snapshot(i 2, i 0) p.R0'
  ${If} $R0 P<> -1
    ; PROCESSENTRY32W in the x86 Unicode installer has nine 32-bit fields
    ; followed by a 260-character executable name.
    System::Alloc 556
    Pop $R1
    ${If} $R1 P<> 0
      System::Call '*$R1(i 556)'
      System::Call 'kernel32::Process32FirstW(p R0, p R1) i.R2'
      ${While} $R2 <> 0
        IntOp $R3 $R1 + 36
        System::Call '*$R3(&w260 .R5)'
        ${If} $R5 == "${executable}"
        ${OrIf} $R5 == $R9
          System::Call '*$R1(i, i, i.R3)'
          !if "${action}" == "stop"
            System::Call 'kernel32::OpenProcess(i 0x101001, i 0, i R3) p.R4 ?e'
          !else
            System::Call 'kernel32::OpenProcess(i 0x101000, i 0, i R3) p.R4 ?e'
          !endif
          Pop $R7
          ${If} $R4 P<> 0
            System::Call 'kernel32::QueryFullProcessImageNameW(p R4, i 0, w .R5, *i ${NSIS_MAX_STRLEN}) i.R3'
            ${If} $R3 <> 0
              !insertmacro PixelDollCanonicalPath $R5
            ${ElseIf} $0 = 0
              StrCpy $0 2
              StrCpy $R5 ""
            ${EndIf}
            ${If} $R5 == $R6
              System::Call 'kernel32::WaitForSingleObject(p R4, i 0) i.R3'
              ${If} $R3 = 258
                !if "${action}" == "find"
                  StrCpy $0 1
                !else
                  ; Studio's single-instance IPC only reaches this logon session.
                  System::Call 'kernel32::GetCurrentProcessId() i.R3'
                  System::Call 'kernel32::ProcessIdToSessionId(i R3, *i .R5) i.R7'
                  ${If} $R7 <> 0
                    System::Call 'kernel32::GetProcessId(p R4) i.R3'
                    System::Call 'kernel32::ProcessIdToSessionId(i R3, *i .R3) i.R7'
                    ${If} $R7 <> 0
                    ${AndIf} $R3 = $R5
                      StrCpy $0 1
                      !if "${action}" == "stop"
                        System::Call 'kernel32::TerminateProcess(p R4, i 0)'
                      !else
                        System::Call 'kernel32::GetProcessId(p R4) i.R7'
                        StrCpy $PixelDollLocalProcessId $R7
                      !endif
                    ${EndIf}
                  ${EndIf}
                !endif
              ${EndIf}
            ${EndIf}
            System::Call 'kernel32::CloseHandle(p R4)'
            !if "${action}" != "stop"
              ${IfThen} $0 = 1 ${|} ${ExitWhile} ${|}
            !endif
          ${ElseIf} $R7 <> 87
          ${AndIf} $0 = 0
            StrCpy $0 2
          ${EndIf}
        ${EndIf}
        System::Call 'kernel32::Process32NextW(p R0, p R1) i.R2'
      ${EndWhile}
      System::Free $R1
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p R0)'
  ${EndIf}
  Pop $R9
  Pop $R8
  Pop $R7
  Pop $R6
  Pop $R5
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
!macroend

!macro PixelDollFindInstalled
  Push $R8
  !insertmacro PixelDollFindProcess "${MAINBINARYNAME}.exe" find
  StrCpy $R8 $0
  ${If} $0 <> 1
    !insertmacro PixelDollFindProcess "pixeldoll-mcp.exe" find
    ${If} $0 = 0
      StrCpy $0 $R8
    ${EndIf}
  ${EndIf}
  Pop $R8
!macroend

!macro QuitPixelDoll allowReplacement
  Push $R8
  Push $R9
  !insertmacro PixelDollFindProcess "${MAINBINARYNAME}.exe" find
  ${If} $0 = 1
    !insertmacro PixelDollFindProcess "${MAINBINARYNAME}.exe" local
    ${If} $0 <> 1
      ; It may have exited between the first two snapshots.
      !insertmacro PixelDollFindProcess "${MAINBINARYNAME}.exe" find
    ${Else}
      StrCpy $R8 $PixelDollLocalProcessId
      ClearErrors
      Exec '"$INSTDIR\${MAINBINARYNAME}.exe" --quit'
      ${IfNot} ${Errors}
        DetailPrint "$(pixelDollWaitingToClose)"
        ; Studio may need to ask the owner about unsaved work.
        System::Call 'kernel32::GetTickCount() i.R9'
        ${Do}
          Sleep 100
          !insertmacro PixelDollFindProcess "${MAINBINARYNAME}.exe" local
          ${IfThen} $0 <> 1 ${|} ${ExitDo} ${|}
          !if "${allowReplacement}" == "yes"
            ${IfThen} $PixelDollLocalProcessId <> $R8 ${|} ${ExitDo} ${|}
          !endif
          System::Call 'kernel32::GetTickCount() i.r1'
          IntOp $1 $1 - $R9
        ${LoopUntil} $1 >= 120000
      ${EndIf}
      !insertmacro PixelDollFindProcess "${MAINBINARYNAME}.exe" find
      !if "${allowReplacement}" == "yes"
        ${If} $0 = 1
          !insertmacro PixelDollFindProcess "${MAINBINARYNAME}.exe" local
          ${If} $0 = 1
          ${AndIf} $PixelDollLocalProcessId <> $R8
            ; Recheck the newly launched copy after the companion lease is held.
            StrCpy $0 0
          ${Else}
            !insertmacro PixelDollFindProcess "${MAINBINARYNAME}.exe" find
          ${EndIf}
        ${EndIf}
      !endif
    ${EndIf}
    ${If} $0 = 1
      SetErrorLevel 1
      Abort "$(pixelDollCloseFailed)"
    ${EndIf}
  ${EndIf}
  Pop $R9
  Pop $R8
!macroend

!macro ConfirmPixelDollClose allowReplacement
  !define /redef PIXELDOLL_CLOSE_ID ${__LINE__}
  MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(pixelDollCloseToContinue)" IDOK pixeldoll_close_${PIXELDOLL_CLOSE_ID}
  SetErrorLevel 1
  Abort "$(pixelDollCloseDeclined)"
  pixeldoll_close_${PIXELDOLL_CLOSE_ID}:
  StrCpy $2 1
  !insertmacro QuitPixelDoll "${allowReplacement}"
!macroend

; Keep the lease throughout the file changes, even on a clean interactive run.
!macro OfferToClosePixelDoll
  Push $R9
  Push $0
  Push $1
  Push $2
  StrCpy $2 0
  !insertmacro PixelDollFindInstalled
  ${If} $0 = 1
    ${If} ${Silent}
    ${OrIf} $PassiveMode = 1
      SetErrorLevel 1
      Abort "$(pixelDollCloseDeclined)"
    ${EndIf}
    !insertmacro ConfirmPixelDollClose yes
  ${EndIf}
  ${IfNot} ${Silent}
  ${AndIf} $PassiveMode <> 1
  ${AndIf} ${FileExists} "$INSTDIR\."
    System::Call 'kernel32::GetTickCount() i.R9'
    ${Do}
      ${If} $2 = 1
        !insertmacro PixelDollFindProcess "pixeldoll-mcp.exe" stop
      ${EndIf}
      ${If} $2 = 0
        !insertmacro PixelDollFindProcess "pixeldoll-mcp.exe" find
        ${If} $0 = 1
          !insertmacro ConfirmPixelDollClose yes
          System::Call 'kernel32::GetTickCount() i.R9'
        ${EndIf}
      ${EndIf}
      System::Call 'kernel32::CreateFileW(w "$INSTDIR\.pixeldoll-update.lock", i 0xC0000000, i 0, p 0, i 4, i 128, p 0) p.r0'
      ${If} $0 P<> -1
        StrCpy $NativeUpdateLease $0
        ${ExitDo}
      ${EndIf}
      Sleep 100
      System::Call 'kernel32::GetTickCount() i.r1'
      IntOp $1 $1 - $R9
    ${LoopUntil} $1 >= 10000
    ${If} $NativeUpdateLease == ""
      SetErrorLevel 1
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(pixelDollInstallLeaseUnavailable)" /SD IDOK
      Abort "$(pixelDollInstallLeaseStatus)"
    ${EndIf}
    ; A companion may have started Studio before setup acquired the lease.
    ${If} $2 = 1
      !insertmacro QuitPixelDoll no
    ${Else}
      !insertmacro PixelDollFindProcess "${MAINBINARYNAME}.exe" find
      ${If} $0 = 1
        !insertmacro ConfirmPixelDollClose no
      ${EndIf}
    ${EndIf}
  ${EndIf}
  Pop $2
  Pop $1
  Pop $0
  Pop $R9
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
    !insertmacro VerifyBinaryAvailable "$INSTDIR\${MAINBINARYNAME}.exe" 0x40000000 0 100
    ; A companion can win the race after Studio exits. Refuse the update if it
    ; obtained the lease, even though Studio confirmed it was safe to close.
    System::Call 'kernel32::CreateFileW(w "$INSTDIR\.pixeldoll-update.lock", i 0xC0000000, i 0, p 0, i 4, i 128, p 0) p.r0 ?e'
    Pop $1
    StrCpy $NativeUpdateLease $0
    ${If} $NativeUpdateLease P= -1
      !insertmacro PixelDollRetry "$INSTDIR\.pixeldoll-update.lock"
    ${EndIf}
  ${Else}
    !insertmacro OfferToClosePixelDoll
    ; Only a by-hand run holds the lease here, so silent runs still refuse a running PixelDoll below.
    ${If} $NativeUpdateLease != ""
      !insertmacro VerifyBinaryAvailable "$INSTDIR\${MAINBINARYNAME}.exe" 0x40000000 0 30
      !insertmacro MoveCompanionAside
    ${EndIf}
  ${EndIf}
  !insertmacro VerifyBinaryAvailable "$INSTDIR\pixeldoll-mcp.exe" 0x40000000 0 30
  ; A file lock may have prevented the first rename. Retry it while the
  ; lease is still held so companion starts cannot race file extraction.
  ${If} $NativeRestart <> 1
  ${AndIf} $NativeUpdateLease != ""
  ${AndIf} $PixelDollCompanionBackup == ""
    !insertmacro MoveCompanionAside
  ${EndIf}
  !insertmacro VerifyBinaryAvailable "$INSTDIR\${MAINBINARYNAME}.exe" 0x40000000 0 30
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
  ; Require delete access before unregistering. Write access catches mapped
  ; images, which can pass a delete-access probe and still block Delete.
  !insertmacro VerifyBinaryAvailable "$INSTDIR\pixeldoll-mcp.exe" 0x40010000 7 30
  !insertmacro VerifyBinaryAvailable "$INSTDIR\${MAINBINARYNAME}.exe" 0x40010000 7 30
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
