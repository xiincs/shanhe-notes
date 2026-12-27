Unicode true
RequestExecutionLevel user
Name "山河笔记"
OutFile "${OUTPUT}\payload.exe"
InstallDir "$LOCALAPPDATA\Programs\ShanheNotes"
InstallDirRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ShanheNotes" "InstallLocation"
Icon "${ICON_FILE}"
UninstallIcon "${ICON_FILE}"
SetCompressor /SOLID lzma
ManifestDPIAware true
XPStyle on
SetFont "Microsoft YaHei UI" 10
Caption "山河笔记"
BrandingText "山河笔记"
ShowInstDetails nevershow
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles
LoadLanguageFile "${NSISDIR}\Contrib\Language files\SimpChinese.nlf"

!define APP "Software\Classes\Applications\ShanheNotes.exe"
!define ID "ShanheNotes.LocalMarkdown"
!define PROG "Software\Classes\${ID}"
!define ARP "Software\Microsoft\Windows\CurrentVersion\Uninstall\ShanheNotes"
!define OPEN '"$INSTDIR\ShanheNotes.exe" "%1"'

!define MENU "shell\ShanheNotes.Open"
!define OPEN_HERE '"$INSTDIR\ShanheNotes.exe" "%V\."'

!macro ContextMenu CLASS COMMAND
  WriteRegStr HKCU "Software\Classes\${CLASS}\${MENU}" "" "用 山河笔记 打开"
  WriteRegStr HKCU "Software\Classes\${CLASS}\${MENU}" "Icon" '"$INSTDIR\ShanheNotes.exe",0'
  WriteRegStr HKCU "Software\Classes\${CLASS}\${MENU}\command" "" '${COMMAND}'
!macroend

!macro RemoveContextMenu CLASS COMMAND
  ReadRegStr $0 HKCU "Software\Classes\${CLASS}\${MENU}\command" ""
  StrCmp $0 '${COMMAND}' 0 +2
  DeleteRegKey HKCU "Software\Classes\${CLASS}\${MENU}"
!macroend

!macro Associate EXT
  WriteRegStr HKCU "${APP}\SupportedTypes" "${EXT}" ""
  WriteRegNone HKCU "Software\Classes\${EXT}\OpenWithProgids" "${ID}"
!macroend

!include LogicLib.nsh
!include FileFunc.nsh

!macro RemoveIntegration
  ReadRegStr $0 HKCU "${PROG}\shell\open\command" ""
  StrCmp $0 '${OPEN}' 0 skipProg
  DeleteRegValue HKCU "Software\Classes\.md\OpenWithProgids" "${ID}"
  DeleteRegValue HKCU "Software\Classes\.markdown\OpenWithProgids" "${ID}"
  DeleteRegKey HKCU "${PROG}"
  skipProg:
  ReadRegStr $0 HKCU "${APP}\shell\open\command" ""
  StrCmp $0 '${OPEN}' 0 skipApp
  DeleteRegKey HKCU "${APP}"
  skipApp:
  !insertmacro RemoveContextMenu "SystemFileAssociations\.md" '${OPEN}'
  !insertmacro RemoveContextMenu "SystemFileAssociations\.markdown" '${OPEN}'
  !insertmacro RemoveContextMenu "Directory" '${OPEN}'
  !insertmacro RemoveContextMenu "Directory\Background" '${OPEN_HERE}'
!macroend

Section
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  File "${BUNDLE}\ShanheNotes.exe"
  File "${BUNDLE}\*.dll"
  File "${BUNDLE}\*.txt"
  File /oname=MarkdownFile.ico "${DOC_ICON}"
  SetOutPath "$INSTDIR\web"
  File /r "${BUNDLE}\web\*"
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  ${GetParameters} $1
  !insertmacro RemoveIntegration
  Delete "$SMPROGRAMS\山河笔记.lnk"
  ReadRegDWORD $0 HKCU "${ARP}" "Desktop"
  ${If} $0 == 1
    Delete "$DESKTOP\山河笔记.lnk"
  ${EndIf}
  ${GetOptions} $1 "/Desktop" $2
  ${Unless} ${Errors}
    CreateShortcut "$DESKTOP\山河笔记.lnk" "$INSTDIR\ShanheNotes.exe"
    WriteRegDWORD HKCU "${ARP}" "Desktop" 1
  ${Else}
    WriteRegDWORD HKCU "${ARP}" "Desktop" 0
  ${EndUnless}
  ${GetOptions} $1 "/NoStartMenu" $2
  ${If} ${Errors}
    CreateShortcut "$SMPROGRAMS\山河笔记.lnk" "$INSTDIR\ShanheNotes.exe"
    WriteRegDWORD HKCU "${ARP}" "StartMenu" 1
  ${Else}
    WriteRegDWORD HKCU "${ARP}" "StartMenu" 0
  ${EndIf}
  WriteRegStr HKCU "${ARP}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${ARP}" "DisplayName" "山河笔记"
  WriteRegStr HKCU "${ARP}" "DisplayIcon" "$INSTDIR\ShanheNotes.exe"
  WriteRegStr HKCU "${ARP}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  ${GetOptions} $1 "/NoOpenWith" $2
  ${If} ${Errors}
    WriteRegStr HKCU "${APP}" "FriendlyAppName" "山河笔记"
    WriteRegStr HKCU "${APP}\shell\open\command" "" '${OPEN}'
    WriteRegStr HKCU "${PROG}" "" "Markdown 文档"
    WriteRegStr HKCU "${PROG}\DefaultIcon" "" '"$INSTDIR\MarkdownFile.ico",0'
    WriteRegStr HKCU "${PROG}\shell\open\command" "" '${OPEN}'
    !insertmacro Associate ".md"
    !insertmacro Associate ".markdown"
    WriteRegDWORD HKCU "${ARP}" "OpenWith" 1
  ${Else}
    WriteRegDWORD HKCU "${ARP}" "OpenWith" 0
  ${EndIf}
  ${GetOptions} $1 "/NoContextMenu" $2
  ${If} ${Errors}
    !insertmacro ContextMenu "SystemFileAssociations\.md" '${OPEN}'
    !insertmacro ContextMenu "SystemFileAssociations\.markdown" '${OPEN}'
    !insertmacro ContextMenu "Directory" '${OPEN}'
    !insertmacro ContextMenu "Directory\Background" '${OPEN_HERE}'
    WriteRegDWORD HKCU "${ARP}" "ContextMenu" 1
  ${Else}
    WriteRegDWORD HKCU "${ARP}" "ContextMenu" 0
  ${EndIf}
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  !insertmacro RemoveIntegration
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ReadRegStr $0 HKCU "${ARP}" "InstallLocation"
  StrCmp $0 "$INSTDIR" 0 skipRegistration
  ReadRegDWORD $0 HKCU "${ARP}" "Desktop"
  ${If} $0 == 1
    Delete "$DESKTOP\山河笔记.lnk"
  ${EndIf}
  DeleteRegKey HKCU "${ARP}"
  Delete "$SMPROGRAMS\山河笔记.lnk"
  skipRegistration:
  Delete "$INSTDIR\ShanheNotes.exe"
  Delete "$INSTDIR\Microsoft.Web.WebView2.Core.dll"
  Delete "$INSTDIR\Microsoft.Web.WebView2.WinForms.dll"
  Delete "$INSTDIR\WebView2Loader.dll"
  Delete "$INSTDIR\LICENSE.txt"
  Delete "$INSTDIR\NOTICE.txt"
  Delete "$INSTDIR\MarkdownFile.ico"
  RMDir /r "$INSTDIR\web"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
