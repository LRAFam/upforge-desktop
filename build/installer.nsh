; Finish page: package.json nsis.runAfterFinish=true only adds the "Run UpForge" checkbox to the
; assisted installer's Finish page. Auto-updates run silently (quitAndInstall(true, true)), skip
; every page and restart the app once via --force-run, so the April "cannot be closed" loop
; (double launch) does not come back.
;
; Kill any running UpForge instance and handle missing uninstaller gracefully.
; Electron spawns several helper processes that must all be terminated before
; NSIS can delete the old install directory.
;
; NOTE: nsExec::ExecToStack runs commands silently (no visible cmd.exe window).
; ExecWait must NOT be used here — it flashes a terminal window for every call.

!define UPFORGE_MEDIA_GUARD_SCRIPT "${__FILEDIR__}\protect-install-media.ps1"

; A failed/unavailable check must stop setup, never permit destructive cleanup.
!macro _CheckUpForgeMediaAt DIRECTORY
  ${If} "${DIRECTORY}" != ""
  nsExec::ExecToStack /TIMEOUT=60000 '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\protect-install-media.ps1" -InstallDirectory "${DIRECTORY}\."'
  Pop $R0
  Pop $R1
  ${If} $R0 != "0"
    MessageBox MB_OK|MB_ICONEXCLAMATION "UpForge setup stopped to protect your recordings.$\r$\n$\r$\n$R1$\r$\n$\r$\nCheck ${DIRECTORY} and move any videos outside the installation folder before trying again."
    SetErrorLevel 2
    Quit
  ${EndIf}
  ${EndIf}
!macroend

!macro _ProtectUpForgeMedia
  Push $R0
  Push $R1
  Push $R2
  InitPluginsDir
  File /oname=$PLUGINSDIR\protect-install-media.ps1 "${UPFORGE_MEDIA_GUARD_SCRIPT}"
  ; The remembered old directory can differ from the chosen new destination.
  ReadRegStr $R2 HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation"
  !insertmacro _CheckUpForgeMediaAt "$R2"
  ReadRegStr $R2 HKLM "${INSTALL_REGISTRY_KEY}" "InstallLocation"
  !insertmacro _CheckUpForgeMediaAt "$R2"
  ; Also cover the existing corrupted-install cleanup path below.
  ReadRegStr $R2 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\gg.upforge.desktop" "InstallLocation"
  !insertmacro _CheckUpForgeMediaAt "$R2"
  !insertmacro _CheckUpForgeMediaAt "$INSTDIR"
  Pop $R2
  Pop $R1
  Pop $R0
!macroend

!macro _KillUpForge
  ; Kill by image name silently. /T terminates the whole process tree.
  ; nsExec::ExecToStack discards stdout/stderr but never shows a window.
  nsExec::ExecToStack 'taskkill /F /IM "UpForge.exe" /T'
  Pop $0 ; exit code
  Pop $1 ; stdout (discarded)

  nsExec::ExecToStack 'taskkill /F /IM "UpForge Helper.exe" /T'
  Pop $0
  Pop $1

  nsExec::ExecToStack 'taskkill /F /IM "UpForge Helper (GPU).exe" /T'
  Pop $0
  Pop $1

  nsExec::ExecToStack 'taskkill /F /IM "UpForge Helper (Renderer).exe" /T'
  Pop $0
  Pop $1

  nsExec::ExecToStack 'taskkill /F /IM "UpForge Helper (Plugin).exe" /T'
  Pop $0
  Pop $1

  nsExec::ExecToStack 'taskkill /F /IM "ffmpeg.exe" /T'
  Pop $0
  Pop $1

  ClearErrors
  ; Give the OS time to release all file handles before we touch the install dir.
  Sleep 2000
!macroend

; customCheckAppRunning completely replaces the built-in process-check in
; allowOnlyOneInstallerInstance.nsh (the one that shows the
; "cannot be closed, please close manually and click Retry" dialog).
; We kill silently — no dialog is ever shown to the user.
!macro customCheckAppRunning
  ; Recheck after the installation-directory picker, before old-version removal.
  !insertmacro _KillUpForge
  !insertmacro _ProtectUpForgeMedia
!macroend

!macro customInit
  ; Kill all processes first so file handles are released.
  ; IMPORTANT: Do NOT delete the install directory or registry key here.
  ; If we remove the directory before NSIS calls the old uninstaller, NSIS
  ; cannot find the uninstaller binary and shows "Failed to uninstall old
  ; application files.: 2" (ERROR_FILE_NOT_FOUND). Instead we let NSIS call
  ; the old uninstaller normally — it works because all processes are killed.
  !insertmacro _KillUpForge
  ; Check after closing the app so it cannot start a new capture after the scan.
  ; Must precede both the OLD uninstaller and our corrupted-install deletion.
  !insertmacro _ProtectUpForgeMedia

  ; Only do manual cleanup when the old uninstaller binary is genuinely missing
  ; (e.g. partial/corrupted install). This prevents the "Failed to uninstall"
  ; dialog in those rare cases without breaking the normal upgrade path.
  ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\gg.upforge.desktop" "UninstallString"
  ${If} $R0 != ""
    ; NSIS stores the UninstallString as: "C:\...\Uninstall UpForge.exe" — strip quotes
    StrCpy $R1 $R0 1 0
    ${If} $R1 == '"'
      StrCpy $R0 $R0 "" 1           ; strip leading quote
      StrCpy $R2 $R0 1 -1
      ${If} $R2 == '"'
        StrLen $R3 $R0
        IntOp $R3 $R3 - 1
        StrCpy $R0 $R0 $R3          ; strip trailing quote
      ${EndIf}
    ${EndIf}
    ; If the uninstaller binary exists on disk, leave everything alone —
    ; NSIS will call it automatically and uninstall cleanly.
    IfFileExists "$R0" customInit_done customInit_cleanup
  ${Else}
    ; No registry entry — fresh install, nothing to clean up.
    Goto customInit_done
  ${EndIf}

  customInit_cleanup:
    ; Uninstaller binary is missing. Clean up manually to avoid the error dialog.
    ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\gg.upforge.desktop" "InstallLocation"
    ${If} $R0 != ""
      StrCpy $R1 $R0 1 -1
      ${If} $R1 == "\"
        StrLen $R2 $R0
        IntOp $R2 $R2 - 1
        StrCpy $R0 $R0 $R2
      ${EndIf}
      RMDir /r "$R0"
    ${EndIf}
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\gg.upforge.desktop"
    ClearErrors

  customInit_done:
    ClearErrors
!macroend

!macro customInstall
  ; Kill once more right before file extraction in case the app relaunched
  ; between customInit and the actual install step.
  !insertmacro _KillUpForge
!macroend

!macro customUninstall
  !insertmacro _KillUpForge
  !insertmacro _ProtectUpForgeMedia
!macroend
