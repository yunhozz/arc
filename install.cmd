@echo off
setlocal DisableDelayedExpansion
set "ARC_ROOT=%~dp0"
rem cmd.exe runs a node in the current folder before the one on PATH, so take node.exe from PATH only.
set "ARC_NODE="
for %%I in (node.exe) do set "ARC_NODE=%%~$PATH:I"
if not defined ARC_NODE echo node.exe was not found on PATH. 1>&2
if not defined ARC_NODE exit /b 1
rem cmd.exe can lose the code of an exit inside a block, so a failure is noted there and the exit is outside.
set "ARC_FAILED="
if exist "%ARC_ROOT%scripts\build.mjs" if not exist "%ARC_ROOT%node_modules\" (
  pushd "%ARC_ROOT%"
  call npm ci --ignore-scripts 1>&2 || set "ARC_FAILED=1"
  popd
)
if not defined ARC_FAILED if exist "%ARC_ROOT%scripts\build.mjs" (
  "%ARC_NODE%" "%ARC_ROOT%scripts\build.mjs" --check >nul 2>&1 || (
    "%ARC_NODE%" "%ARC_ROOT%scripts\build.mjs" 1>&2 || set "ARC_FAILED=1"
  )
)
if defined ARC_FAILED exit /b 1
"%ARC_NODE%" "%ARC_ROOT%bin\arc.mjs" %*
exit /b %ERRORLEVEL%
