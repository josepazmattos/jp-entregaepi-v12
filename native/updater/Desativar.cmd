@echo off
setlocal
set "JPJAVA=%LOCALAPPDATA%\Programs\Eclipse Adoptium\jp-biometria-jre8u504b01\bin\java.exe"
if not exist "%JPJAVA%" if defined JAVA_HOME set "JPJAVA=%JAVA_HOME%\bin\java.exe"
if not exist "%JPJAVA%" goto fail
if not exist "%~dp0JP-Atualizador.jar" goto fail
echo JP Biometria - Desativar atualizacoes no usuario atual.
"%JPJAVA%" -jar "%~dp0JP-Atualizador.jar" --disable
if errorlevel 1 goto fail
echo Configuracao concluida. Consulte atualizacao.txt na pasta do JP Biometria.
if /i not "%~1"=="/quiet" pause
exit /b 0
:fail
echo Nao foi possivel desativar. Confira o LEIA-ME.txt e o perfil do Windows.
if /i not "%~1"=="/quiet" pause
exit /b 1
