; build/installer.nsh
;
; BioSlurm 安装前兼容性检查
;   - 拒绝 Windows 10 以下（Win7 / Win8 / Win8.1）
;   - 拒绝 Windows 10 1809 以下（build 17763）

!include "LogicLib.nsh"
!include "nsDialogs.nsh"
!include "UAC.nsh"

; 记住本次安装选择的语言，供“为所有用户安装”触发 UAC 提权重启后复用；
; 外层安装器启动时会先清掉旧值，保证新一次安装仍会询问语言。
!define MUI_LANGDLL_REGISTRY_ROOT "HKCU"
!define MUI_LANGDLL_REGISTRY_KEY "Software\BioSlurm\Installer"
!define MUI_LANGDLL_REGISTRY_VALUENAME "Language"

!macro preInit
    ${IfNot} ${UAC_IsInnerInstance}
        DeleteRegValue HKCU "Software\BioSlurm\Installer" "Language"
    ${EndIf}
!macroend

; 卸载器构建（BUILD_UNINSTALLER）不会插入安装页面，也不需要使用这里的变量、
; 页面函数和字符串；全部排除，避免 NSIS 的未引用警告被 electron-builder 当成错误。
!ifndef BUILD_UNINSTALLER

!include "MUI2.nsh"

Var BioSlurmTZCombo
Var BioSlurmTZValue
Var BioSlurmTZDetected
Var BioSlurmTZPageShown

; 时区选择放在目录页之后，这样导航栏的“上一步”可以正常返回目录页。
; 默认第一项为“跟随系统时区”，用户也可以选择一个明确的 IANA 时区。
!macro customPageAfterChangeDir
    Page custom BioSlurmTimezonePage BioSlurmTimezonePageLeave
!macroend

Function BioSlurmTimezonePage
    !insertmacro MUI_HEADER_TEXT "$(BioSlurmTZTitle)" "$(BioSlurmTZSubtitle)"

    StrCpy $BioSlurmTZPageShown "1"
    StrCpy $BioSlurmTZDetected ""

    ; 把 Windows 时区 ID 映射为应用使用的 IANA 时区名称。
    ReadRegStr $0 HKLM "SYSTEM\CurrentControlSet\Control\TimeZoneInformation" "TimeZoneKeyName"
    ${If} $0 == "UTC"
        StrCpy $BioSlurmTZDetected "UTC"
    ${ElseIf} $0 == "China Standard Time"
        StrCpy $BioSlurmTZDetected "Asia/Shanghai"
    ${ElseIf} $0 == "Hong Kong Standard Time"
        StrCpy $BioSlurmTZDetected "Asia/Hong_Kong"
    ${ElseIf} $0 == "Taipei Standard Time"
        StrCpy $BioSlurmTZDetected "Asia/Taipei"
    ${ElseIf} $0 == "Tokyo Standard Time"
        StrCpy $BioSlurmTZDetected "Asia/Tokyo"
    ${ElseIf} $0 == "Korea Standard Time"
        StrCpy $BioSlurmTZDetected "Asia/Seoul"
    ${ElseIf} $0 == "Singapore Standard Time"
        StrCpy $BioSlurmTZDetected "Asia/Singapore"
    ${ElseIf} $0 == "Arabian Standard Time"
        StrCpy $BioSlurmTZDetected "Asia/Dubai"
    ${ElseIf} $0 == "India Standard Time"
        StrCpy $BioSlurmTZDetected "Asia/Kolkata"
    ${ElseIf} $0 == "Eastern Standard Time"
        StrCpy $BioSlurmTZDetected "America/New_York"
    ${ElseIf} $0 == "Pacific Standard Time"
        StrCpy $BioSlurmTZDetected "America/Los_Angeles"
    ${ElseIf} $0 == "Central Standard Time"
        StrCpy $BioSlurmTZDetected "America/Chicago"
    ${ElseIf} $0 == "Mountain Standard Time"
        StrCpy $BioSlurmTZDetected "America/Denver"
    ${ElseIf} $0 == "GMT Standard Time"
        StrCpy $BioSlurmTZDetected "Europe/London"
    ${ElseIf} $0 == "Romance Standard Time"
        StrCpy $BioSlurmTZDetected "Europe/Paris"
    ${ElseIf} $0 == "W. Europe Standard Time"
        StrCpy $BioSlurmTZDetected "Europe/Berlin"
    ${ElseIf} $0 == "AUS Eastern Standard Time"
        StrCpy $BioSlurmTZDetected "Australia/Sydney"
    ${ElseIf} $0 == "W. Australia Standard Time"
        StrCpy $BioSlurmTZDetected "Australia/Perth"
    ${ElseIf} $0 == "New Zealand Standard Time"
        StrCpy $BioSlurmTZDetected "Pacific/Auckland"
    ${EndIf}

    ${If} $BioSlurmTZDetected == ""
        StrCpy $BioSlurmTZDetected "$(BioSlurmTZFollowSystem)"
    ${EndIf}

    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
        Abort
    ${EndIf}

    ${NSD_CreateLabel} 0 0 100% 16u "$(BioSlurmTZDetectedLabel)$BioSlurmTZDetected"
    Pop $0
    ${NSD_CreateLabel} 0 26u 100% 12u "$(BioSlurmTZLabel)"
    Pop $0
    ${NSD_CreateComboBox} 0 40u 100% 100u "$(BioSlurmTZFollowSystem)"
    Pop $BioSlurmTZCombo

    ${NSD_CB_AddString} $BioSlurmTZCombo "$(BioSlurmTZFollowSystem)"
    ${NSD_CB_AddString} $BioSlurmTZCombo "UTC"
    ${NSD_CB_AddString} $BioSlurmTZCombo "Asia/Shanghai"
    ${NSD_CB_AddString} $BioSlurmTZCombo "Asia/Hong_Kong"
    ${NSD_CB_AddString} $BioSlurmTZCombo "Asia/Taipei"
    ${NSD_CB_AddString} $BioSlurmTZCombo "Asia/Tokyo"
    ${NSD_CB_AddString} $BioSlurmTZCombo "Asia/Seoul"
    ${NSD_CB_AddString} $BioSlurmTZCombo "Asia/Singapore"
    ${NSD_CB_AddString} $BioSlurmTZCombo "Asia/Dubai"
    ${NSD_CB_AddString} $BioSlurmTZCombo "Asia/Kolkata"
    ${NSD_CB_AddString} $BioSlurmTZCombo "America/New_York"
    ${NSD_CB_AddString} $BioSlurmTZCombo "America/Los_Angeles"
    ${NSD_CB_AddString} $BioSlurmTZCombo "America/Chicago"
    ${NSD_CB_AddString} $BioSlurmTZCombo "America/Denver"
    ${NSD_CB_AddString} $BioSlurmTZCombo "Europe/London"
    ${NSD_CB_AddString} $BioSlurmTZCombo "Europe/Paris"
    ${NSD_CB_AddString} $BioSlurmTZCombo "Europe/Berlin"
    ${NSD_CB_AddString} $BioSlurmTZCombo "Australia/Sydney"
    ${NSD_CB_AddString} $BioSlurmTZCombo "Australia/Perth"
    ${NSD_CB_AddString} $BioSlurmTZCombo "Pacific/Auckland"

    ; Select the default item explicitly: initial combo text alone stays blank
    ; until the dropdown is opened.
    ${NSD_CB_SelectString} $BioSlurmTZCombo "$(BioSlurmTZFollowSystem)"

    ${NSD_CreateLabel} 0 62u 100% 48u "$(BioSlurmTZHint)"
    Pop $0

    nsDialogs::Show
FunctionEnd

Function BioSlurmTimezonePageLeave
    ${NSD_GetText} $BioSlurmTZCombo $BioSlurmTZValue
    ${If} $BioSlurmTZValue == "$(BioSlurmTZFollowSystem)"
        StrCpy $BioSlurmTZValue ""
    ${EndIf}
FunctionEnd

!macro customInstall
    ; 只有安装界面真正显示过时区页时才更新选择；静默升级保持原值。
    ${If} $BioSlurmTZPageShown == "1"
        ${If} $BioSlurmTZValue == ""
            Delete "$INSTDIR\installer-timezone.txt"
        ${Else}
            ClearErrors
            FileOpen $0 "$INSTDIR\installer-timezone.txt" w
            ${IfNot} ${Errors}
                FileWrite $0 "$BioSlurmTZValue"
                FileClose $0
            ${EndIf}
        ${EndIf}
    ${EndIf}
    DeleteRegValue HKCU "Software\BioSlurm\Installer" "Language"
!macroend

LangString BioSlurmTZTitle 1033 "Timezone"
LangString BioSlurmTZTitle 2052 "时区"
LangString BioSlurmTZTitle 1028 "時區"
LangString BioSlurmTZTitle 1041 "タイムゾーン"
LangString BioSlurmTZTitle 1042 "시간대"
LangString BioSlurmTZTitle 1031 "Zeitzone"
LangString BioSlurmTZTitle 1036 "Fuseau horaire"
LangString BioSlurmTZTitle 3082 "Zona horaria"
LangString BioSlurmTZTitle 1049 "Часовой пояс"
LangString BioSlurmTZTitle 1046 "Fuso horário"

LangString BioSlurmTZSubtitle 1033 "Choose the timezone BioSlurm uses. You can change it later in Settings."
LangString BioSlurmTZSubtitle 2052 "选择 BioSlurm 使用的时区。之后可在设置中修改。"
LangString BioSlurmTZSubtitle 1028 "選擇 BioSlurm 使用的時區。之後可在設定中修改。"
LangString BioSlurmTZSubtitle 1041 "BioSlurm で使用するタイムゾーンを選択してください。後で設定から変更できます。"
LangString BioSlurmTZSubtitle 1042 "BioSlurm에서 사용할 시간대를 선택하세요. 나중에 설정에서 변경할 수 있습니다."
LangString BioSlurmTZSubtitle 1031 "Wählen Sie die Zeitzone für BioSlurm. Sie können sie später in den Einstellungen ändern."
LangString BioSlurmTZSubtitle 1036 "Choisissez le fuseau horaire utilisé par BioSlurm. Vous pourrez le modifier plus tard dans les paramètres."
LangString BioSlurmTZSubtitle 3082 "Elija la zona horaria que usará BioSlurm. Puede cambiarla más tarde en Ajustes."
LangString BioSlurmTZSubtitle 1049 "Выберите часовой пояс для BioSlurm. Его можно изменить позже в настройках."
LangString BioSlurmTZSubtitle 1046 "Escolha o fuso horário usado pelo BioSlurm. Você pode alterá-lo depois nas configurações."

LangString BioSlurmTZDetectedLabel 1033 "System timezone: "
LangString BioSlurmTZDetectedLabel 2052 "系统时区："
LangString BioSlurmTZDetectedLabel 1028 "系統時區："
LangString BioSlurmTZDetectedLabel 1041 "システムのタイムゾーン："
LangString BioSlurmTZDetectedLabel 1042 "시스템 시간대: "
LangString BioSlurmTZDetectedLabel 1031 "Systemzeitzone: "
LangString BioSlurmTZDetectedLabel 1036 "Fuseau horaire du système : "
LangString BioSlurmTZDetectedLabel 3082 "Zona horaria del sistema: "
LangString BioSlurmTZDetectedLabel 1049 "Часовой пояс системы: "
LangString BioSlurmTZDetectedLabel 1046 "Fuso horário do sistema: "

LangString BioSlurmTZLabel 1033 "Timezone:"
LangString BioSlurmTZLabel 2052 "时区："
LangString BioSlurmTZLabel 1028 "時區："
LangString BioSlurmTZLabel 1041 "タイムゾーン："
LangString BioSlurmTZLabel 1042 "시간대:"
LangString BioSlurmTZLabel 1031 "Zeitzone:"
LangString BioSlurmTZLabel 1036 "Fuseau horaire :"
LangString BioSlurmTZLabel 3082 "Zona horaria:"
LangString BioSlurmTZLabel 1049 "Часовой пояс:"
LangString BioSlurmTZLabel 1046 "Fuso horário:"

LangString BioSlurmTZFollowSystem 1033 "Follow system timezone"
LangString BioSlurmTZFollowSystem 2052 "跟随系统时区"
LangString BioSlurmTZFollowSystem 1028 "跟隨系統時區"
LangString BioSlurmTZFollowSystem 1041 "システムのタイムゾーンに従う"
LangString BioSlurmTZFollowSystem 1042 "시스템 시간대 따르기"
LangString BioSlurmTZFollowSystem 1031 "Systemzeitzone verwenden"
LangString BioSlurmTZFollowSystem 1036 "Suivre le fuseau horaire du système"
LangString BioSlurmTZFollowSystem 3082 "Seguir la zona horaria del sistema"
LangString BioSlurmTZFollowSystem 1049 "Следовать часовому поясу системы"
LangString BioSlurmTZFollowSystem 1046 "Seguir o fuso horário do sistema"

LangString BioSlurmTZHint 1028 "預設跟隨 Windows 目前時區。$\r$\n如有需要可指定固定 IANA 時區。$\r$\n例如：Asia/Shanghai、Europe/Berlin。"
LangString BioSlurmTZHint 1031 "Standardmäßig gilt die Windows-Zeitzone.$\r$\nBei Bedarf eine feste IANA-Zeitzone wählen.$\r$\nBeispiele: Asia/Shanghai, Europe/Berlin."
LangString BioSlurmTZHint 1033 "Defaults to the current Windows timezone.$\r$\nPick a fixed IANA timezone if needed.$\r$\nExamples: Asia/Shanghai, Europe/Berlin."
LangString BioSlurmTZHint 1036 "Par défaut, fuseau horaire de Windows.$\r$\nChoisissez un fuseau IANA fixe si besoin.$\r$\nExemples : Asia/Shanghai, Europe/Berlin."
LangString BioSlurmTZHint 1041 "既定では Windows のタイムゾーンに従います。$\r$\n必要なら固定の IANA タイムゾーンを選択。$\r$\n例：Asia/Shanghai、Europe/Berlin。"
LangString BioSlurmTZHint 1042 "기본값은 Windows 현재 시간대입니다.$\r$\n필요하면 고정 IANA 시간대를 선택하세요.$\r$\n예: Asia/Shanghai, Europe/Berlin."
LangString BioSlurmTZHint 1046 "Por padrão, o fuso horário do Windows.$\r$\nEscolha um fuso IANA fixo se necessário.$\r$\nExemplos: Asia/Shanghai, Europe/Berlin."
LangString BioSlurmTZHint 1049 "По умолчанию — часовой пояс Windows.$\r$\nПри необходимости выберите фиксированный IANA.$\r$\nПримеры: Asia/Shanghai, Europe/Berlin."
LangString BioSlurmTZHint 2052 "默认跟随 Windows 当前时区。$\r$\n如有需要可指定固定 IANA 时区。$\r$\n例如：Asia/Shanghai、Europe/Berlin。"
LangString BioSlurmTZHint 3082 "Por defecto, la zona horaria de Windows.$\r$\nElige una zona IANA fija si es necesario.$\r$\nEjemplos: Asia/Shanghai, Europe/Berlin."

!endif

!macro customInit
    ; MUI_LANGDLL_DISPLAY 已经选好语言；记录下来让提权后的内层进程跳过语言弹窗。
    WriteRegStr HKCU "Software\BioSlurm\Installer" "Language" "$LANGUAGE"

    ; ------------------------------------------------------------
    ; 1. 先做粗粒度检查：低于 Win10 直接拒绝
    ;    ${AtLeastWin10} 由 WinVer.nsh 提供，electron-builder 已内置
    ; ------------------------------------------------------------
    ${IfNot} ${AtLeastWin10}
        MessageBox MB_OK|MB_ICONSTOP "BioSlurm 需要 Windows 10 或更高版本。$\r$\n$\r$\n当前系统版本过低，无法安装。$\r$\n请升级系统后重试。"
        Abort
    ${EndIf}

    ; ------------------------------------------------------------
    ; 2. 再做细粒度检查：Win10 要求 build >= 17763 (1809)
    ; ------------------------------------------------------------
    ReadRegStr $0 HKLM "SOFTWARE\Microsoft\Windows NT\CurrentVersion" "CurrentBuild"
    ${If} $0 == ""
        ; 读不到 build 号，保守放行（不阻断安装）
    ${Else}
        ${If} $0 < 17763
            MessageBox MB_OK|MB_ICONSTOP "BioSlurm 需要 Windows 10 1809 或更高版本。$\r$\n$\r$\n当前系统 build 号过低（$0），无法安装。$\r$\n请升级系统后重试。"
            Abort
        ${EndIf}
    ${EndIf}
!macroend
