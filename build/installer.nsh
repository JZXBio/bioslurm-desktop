; build/installer.nsh
;
; BioSlurm 安装前兼容性检查
;   - 拒绝 Windows 10 以下（Win7 / Win8 / Win8.1）
;   - 拒绝 Windows 10 1809 以下（build 17763）

!macro customInit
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