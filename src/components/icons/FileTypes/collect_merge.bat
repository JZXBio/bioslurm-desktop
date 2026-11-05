@echo off
chcp 65001 > nul
(for /r %%f in (*.jsx *.json *.js) do (
    echo --- 文件: %%f ---
    type "%%f"
    echo.
    echo.
)) > merged.txt