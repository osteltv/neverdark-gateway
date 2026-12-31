@echo off
setlocal
set ELECTRON_RUN_AS_NODE=1
"%~dp0Neverdark Gateway.exe" "%~dp0resources\cli\cli.js" %*
