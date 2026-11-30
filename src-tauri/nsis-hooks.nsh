; Keep the studio database on uninstall.
!macro NSIS_HOOK_PREUNINSTALL
  StrCpy $DeleteAppDataCheckboxState 0
!macroend

; DetailingMax presentation for the native installer pages.
!define MUI_BGCOLOR "F7F7F6"
!define MUI_TEXTCOLOR "141414"
!define MUI_WELCOMEPAGE_TITLE "DetailingMax"
!define MUI_WELCOMEPAGE_TEXT "Рабочее приложение для детейлинг-студии.$\r$\n$\r$\nМастер установит DetailingMax и подготовит ярлык в меню «Пуск». Для установки не требуется интернет.$\r$\n$\r$\nНажмите «Далее», чтобы продолжить."
!define MUI_FINISHPAGE_TITLE "DetailingMax готов к работе"
!define MUI_FINISHPAGE_TEXT "Откройте DetailingMax сейчас или найдите его в меню «Пуск». Заказы, клиенты и настройки хранятся на вашем компьютере."
