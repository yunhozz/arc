@echo off
setlocal
set "ARC_ROOT=%~dp0"
if exist "%ARC_ROOT%scripts\build.mjs" (
  if not exist "%ARC_ROOT%node_modules\" (
    pushd "%ARC_ROOT%"
    call npm ci --ignore-scripts 1>&2
    if errorlevel 1 (popd & exit /b 1)
    popd
  )
  node "%ARC_ROOT%scripts\build.mjs" --check >nul 2>&1
  if errorlevel 1 (
    node "%ARC_ROOT%scripts\build.mjs" 1>&2
    if errorlevel 1 exit /b 1
  )
)
node "%ARC_ROOT%bin\arc.mjs" %*
exit /b %ERRORLEVEL%
