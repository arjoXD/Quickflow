@echo off
setlocal
set "DEST=%APPDATA%\Adobe\CEP\extensions\com.quickflow.ae"
echo Installing QuickFlow to "%DEST%" ...
if exist "%DEST%" rmdir /s /q "%DEST%"
mkdir "%DEST%"
xcopy /e /i /y "%~dp0CSXS" "%DEST%\CSXS" >nul
xcopy /e /i /y "%~dp0host" "%DEST%\host" >nul
xcopy /e /i /y "%~dp0css"  "%DEST%\css"  >nul
xcopy /e /i /y "%~dp0js"   "%DEST%\js"   >nul
copy /y "%~dp0index.html" "%DEST%\" >nul
copy /y "%~dp0.debug"     "%DEST%\" >nul
echo Allowing unsigned extensions (PlayerDebugMode)...
for %%V in (9 10 11 12 13) do reg add "HKCU\Software\Adobe\CSXS.%%V" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul
echo.
echo Done. Restart After Effects, then open  Window ^> Extensions ^> QuickFlow
echo Also enable: Preferences ^> Scripting ^& Expressions ^> "Allow Scripts to Write Files and Access Network"
pause
