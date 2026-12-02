; Keep studio data on uninstall.
!macro NSIS_HOOK_PREUNINSTALL
  StrCpy $DeleteAppDataCheckboxState 0
!macroend
!include nsDialogs.nsh

!macro DmWaitForClosedApp PATH
  ${If} ${FileExists} "${PATH}"
    Push $7
    Push $8
    Push $9
    Push $R4
    ${Do}
      StrCpy $R4 0
      System::Call 'RstrtMgr::RmStartSession(*i .r7, i 0, w)i .r8'
      ${If} $8 == 0
        System::Call 'RstrtMgr::RmRegisterResources(i r7, i 1, *w "${PATH}", i 0, p 0, i 0, p 0)i .r8'
        ${If} $8 == 0
          System::Call 'RstrtMgr::RmGetList(i r7, *i .r9, *i 0, p 0, *i 0)i .r8'
          ${If} $8 == 0
          ${AndIf} $9 == 0
            StrCpy $R4 1
          ${EndIf}
        ${EndIf}
        System::Call 'RstrtMgr::RmEndSession(i r7)'
      ${EndIf}
      ${If} $R4 == 1
        ${ExitDo}
      ${EndIf}
      IfSilent +2 0
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Закройте DetailingMax и повторите операцию." IDRETRY +3
      SetErrorLevel 23
      Quit
    ${Loop}
    Pop $R4
    Pop $9
    Pop $8
    Pop $7
  ${EndIf}
!macroend
!define MUI_BGCOLOR "F7F7F6"
!define MUI_TEXTCOLOR "141414"

Var DmDialog
Var DmTitleFont
Var DmTagFont
Var DmPath
Var DmRun
Var DmDesktop

!macro DmLabel X Y W H TEXT INK
  ${NSD_CreateLabel} ${X} ${Y} ${W} ${H} "${TEXT}"
  Pop $0
  SetCtlColors $0 ${INK} F7F7F6
!macroend

!macro DmPage TAG TITLE BUTTON
  Call SkipIfPassive
  nsDialogs::Create 1018
  Pop $DmDialog
  ${If} $DmDialog == error
    Abort
  ${EndIf}
  SetCtlColors $DmDialog 141414 F7F7F6
  ${If} $DmTitleFont == ""
    CreateFont $DmTitleFont "Segoe UI" "26" "700"
    CreateFont $DmTagFont "Segoe UI" "9" "700"
  ${EndIf}
  !insertmacro DmLabel 14u 6u 88% 13u "${TAG}" 765735
  SendMessage $0 ${WM_SETFONT} $DmTagFont 1
  !insertmacro DmLabel 14u 21u 88% 35u "${TITLE}" 141414
  SendMessage $0 ${WM_SETFONT} $DmTitleFont 1
  GetDlgItem $0 $HWNDPARENT 1
  ${NSD_SetText} $0 "${BUTTON}"
!macroend

Function DmWelcome
  !insertmacro DmPage "01  /  НАЧАЛО" "DetailingMax" "Продолжить"
  !insertmacro DmLabel 14u 62u 86% 18u "Рабочее пространство детейлинг-студии" 141414
  !insertmacro DmLabel 14u 86u 86% 25u "Заказы, клиенты, календарь и склад в одном приложении." 646460
  !insertmacro DmLabel 14u 119u 86% 22u "Данные хранятся на этом компьютере." 646460
  nsDialogs::Show
FunctionEnd

Function DmLocation
  !insertmacro DmPage "02  /  ПАРАМЕТРЫ" "Папка установки" "Установить"
  !insertmacro DmLabel 14u 62u 86% 17u "Приложение будет установлено для текущего пользователя." 646460
  ${NSD_CreateText} 14u 83u 57% 14u "$INSTDIR"
  Pop $DmPath
  SendMessage $DmPath ${EM_SETREADONLY} 1 0
  ${NSD_CreateButton} 67% 82u 23% 16u "Выбрать…"
  Pop $0
  ${NSD_OnClick} $0 DmBrowse
  !insertmacro DmLabel 14u 112u 86% 25u "При обновлении заказы, клиенты и настройки сохраняются." 646460
  nsDialogs::Show
FunctionEnd

Function DmBrowse
  Pop $0
  nsDialogs::SelectFolderDialog "Выберите папку для DetailingMax" "$INSTDIR"
  Pop $0
  ${If} $0 != error
    StrCpy $INSTDIR $0
    ${NSD_SetText} $DmPath "$INSTDIR"
  ${EndIf}
FunctionEnd

Function DmFinish
  !insertmacro DmPage "03  /  ГОТОВО" "Всё готово" "Готово"
  !insertmacro DmLabel 14u 62u 86% 20u "DetailingMax установлен. Он доступен в меню «Пуск»." 141414
  ${NSD_CreateCheckbox} 14u 89u 86% 14u "Открыть DetailingMax"
  Pop $DmRun
  SetCtlColors $DmRun 141414 F7F7F6
  ${NSD_Check} $DmRun
  ${NSD_CreateCheckbox} 14u 112u 86% 14u "Создать ярлык на рабочем столе"
  Pop $DmDesktop
  SetCtlColors $DmDesktop 141414 F7F7F6
  nsDialogs::Show
FunctionEnd

Function DmFinishLeave
  ${NSD_GetState} $DmDesktop $0
  ${If} $0 == ${BST_CHECKED}
    Call CreateOrUpdateDesktopShortcut
  ${EndIf}
  ${NSD_GetState} $DmRun $0
  ${If} $0 == ${BST_CHECKED}
    Call RunMainBinary
  ${EndIf}
FunctionEnd
