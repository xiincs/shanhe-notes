@echo off
setlocal
pushd "%~dp0" || exit /b 1
set "nsis=%LOCALAPPDATA%\tauri\NSIS\makensis.exe"
if not exist "%nsis%" set "nsis=makensis.exe"
if exist "%ProgramFiles(x86)%\NSIS\makensis.exe" set "nsis=%ProgramFiles(x86)%\NSIS\makensis.exe"
if exist "%ProgramFiles%\NSIS\makensis.exe" set "nsis=%ProgramFiles%\NSIS\makensis.exe"
where "%nsis%" >nul 2>&1 || if not exist "%nsis%" (
  echo Cannot find makensis.exe. Install NSIS 3 or add it to PATH.
  goto failed
)

echo [1/2] Building web and offline files...
call pnpm build
if errorlevel 1 goto failed

echo [2/2] Building Windows and Android packages...
powershell.exe -NoProfile -ExecutionPolicy Bypass -File native\build.ps1 -MakeNsis "%nsis%"
if errorlevel 1 goto failed

echo Build complete: %CD%\dist and %CD%\dist-native
dir /b dist-native\*.exe dist-native\*.zip dist-native\*.apk
popd
if /i not "%~1"=="--no-pause" pause
exit /b 0

:failed
echo Build failed. Check the errors above.
popd
if /i not "%~1"=="--no-pause" pause
exit /b 1
