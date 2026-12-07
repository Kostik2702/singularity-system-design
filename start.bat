@echo off
rem Singularity System Design: one-file launcher for Windows 10 and 11.
rem
rem Double-click this file. First run: downloads the latest release from GitHub,
rem checks its checksum, installs the app for the current user only (no administrator
rem rights, no questions) and starts it. Next runs: checks for a newer release, asks
rem whether to update, starts the app.
rem
rem Settings (environment variables, all optional; the defaults are the real values):
rem   SSD_RELEASE_BASE_URL  Where release files are downloaded from. The installer and
rem                         SHA256SUMS must be directly under it. Default:
rem                         https://github.com/Kostik2702/singularity-system-design/releases/latest/download
rem   SSD_INSTALL_DIR       Folder the app is installed into.
rem                         Default: the folder of the existing installation, else
rem                         %LOCALAPPDATA%\Singularity System Design
rem   SSD_STATE_DIR         Folder where the launcher keeps the checksum of what it installed.
rem                         Default: %LOCALAPPDATA%\Singularity System Design Launcher
rem   SSD_NO_LAUNCH         Any non-empty value: install or update but do not start the app.
rem   SSD_NET_TIMEOUT       Seconds to wait for a connection to be made; the small checksum
rem                         list may take at most three times that. Default: 20
rem   SSD_NO_PAUSE          Any non-empty value: never wait for a key press at the end.
rem
rem Exit codes: 0 ok, 1 unexpected failure, 2 no connection, 3 no release published,
rem             4 checksum mismatch, 5 install failed, 6 unsupported computer,
rem             7 app is running so it cannot be updated.
rem Checksum mismatch (or the installer missing from SHA256SUMS): on the first install
rem nothing is installed or started. On an update the download is deleted, the installed
rem version is left untouched and STARTED with a warning; the exit code is still 4.
rem Install failure (the installer ran and failed): on the first install nothing is started,
rem exit code 5. On an update the installed version is STARTED with a warning if its program
rem file is still there (the installer works in place, so it may be only partly updated);
rem the exit code is still 5.
rem
rem How "is there a newer version" is decided: the SHA256 of the installer that was
rem installed is saved in the state folder; a newer release has a different installer
rem hash in the small SHA256SUMS file. No GitHub API and no version in file names needed.
rem
rem This file must stay ASCII-only with CRLF line ends. Messages: keep them free of
rem ampersand, pipe, angle brackets, caret, percent and parentheses: they are printed
rem with plain echo.

setlocal EnableExtensions

rem ---------------------------------------------------------------- texts (all in one place)
rem English only for now. One variable per output line.
set "MSG_UNSUPPORTED_OS=This launcher needs Windows 10 version 1803 or newer, 64-bit. Please install the app manually from the release page."
set "MSG_NO_CURL=This Windows has no curl.exe, which is needed to download the app. Update Windows, or install the app manually from the release page."
set "MSG_FIRST_RUN=Welcome! Singularity System Design is not installed yet."
set "MSG_CHECKING_UPDATES=Checking for a newer version..."
set "MSG_DOWNLOADING=Downloading the app, a few megabytes, please wait..."
set "MSG_VERIFYING=Checking that the download is intact..."
set "MSG_INSTALLING=Installing for your user account. This can take a minute, please wait..."
set "MSG_INSTALLED=Installed, version"
set "MSG_UPDATED=Updated, now version"
set "MSG_UP_TO_DATE=You already have the latest version:"
set "MSG_UPDATE_AVAILABLE=A newer version is available. You have version:"
set "MSG_UPDATE_UNKNOWN=This copy was not installed by this launcher, so it cannot tell whether it is the newest one."
set "MSG_UPDATE_QUESTION=Update now? [Y/n]  Enter = yes, n = just start the app: "
set "MSG_STARTING=Starting Singularity System Design..."
set "MSG_NOT_STARTING=Not starting the app, SSD_NO_LAUNCH is set."
set "MSG_OFFLINE_FIRST_1=Could not download the app: there is no Internet connection or GitHub is not answering."
set "MSG_OFFLINE_FIRST_2=What to do: check that the computer is online, then double-click start.bat again."
set "MSG_NO_RELEASE_FIRST_1=There is no published version of the app on GitHub yet, so there is nothing to install."
set "MSG_NO_RELEASE_FIRST_2=What to do: try again later, or ask the project owner."
set "MSG_OFFLINE_INSTALLED=Could not check for updates, no connection to GitHub. Starting the version you have."
set "MSG_NO_RELEASE_INSTALLED=Could not check for updates, no published version found on GitHub. Starting the version you have."
set "MSG_UPDATE_DOWNLOAD_FAILED=The update could not be downloaded. Starting the version you have, nothing was changed."
set "MSG_CHECKSUM_FAILED_1=The downloaded file does not match its checksum, so it may be damaged or tampered with."
set "MSG_CHECKSUM_FAILED_2=It was deleted. Nothing was installed and the app was NOT started."
set "MSG_CHECKSUM_FAILED_3=What to do: wait a few minutes and run start.bat again. If it keeps happening, do not use this file and tell the project owner."
set "MSG_NOT_LISTED_1=The checksum list of the release does not mention the file for this computer."
set "MSG_NOT_LISTED_2=Nothing was installed and the app was NOT started."
set "MSG_NOT_LISTED_3=What to do: tell the project owner that the release is incomplete."
set "MSG_UPD_CHECKSUM_1=The update did not pass the checksum check, it may be damaged or tampered with, so it was deleted."
set "MSG_UPD_CHECKSUM_2=Your version was not changed. Starting the version you have."
set "MSG_UPD_CHECKSUM_3=What to do: wait a few minutes and run start.bat again. If it keeps happening, tell the project owner."
set "MSG_UPD_NOT_LISTED_1=The checksum list of the release does not mention the file for this computer, so there is no update to install."
set "MSG_UPD_NOT_LISTED_2=Your version was not changed. Starting the version you have."
set "MSG_UPD_NOT_LISTED_3=What to do: if it keeps happening, tell the project owner that the release is incomplete."
set "MSG_INSTALL_FAILED_1=The installer did not finish successfully, so the app may not be installed."
set "MSG_INSTALL_FAILED_2=What to do: run start.bat again. If it keeps failing, run the installer from the release page by hand."
set "MSG_UPD_INSTALL_FAILED_1=The update could not be installed, so the app may not have been updated. Starting the version you have."
set "MSG_UPD_INSTALL_FAILED_2=What to do: run start.bat again. If it keeps failing, tell the project owner or run the installer from the release page by hand."
set "MSG_APP_RUNNING_1=Singularity System Design is running right now, so it cannot be updated."
set "MSG_APP_RUNNING_2=What to do: close the app window, then run start.bat again."
set "MSG_LAUNCH_FAILED=The app is installed but could not be started. Open the Start menu and look for Singularity System Design."
set "MSG_UNEXPECTED=Something unexpected went wrong. Nothing else was changed."
set "MSG_PRESS_KEY=Press any key to close this window."

rem ---------------------------------------------------------------- settings
set "BASE_URL=%SSD_RELEASE_BASE_URL%"
if not defined BASE_URL set "BASE_URL=https://github.com/Kostik2702/singularity-system-design/releases/latest/download"
if "%BASE_URL:~-1%"=="/" set "BASE_URL=%BASE_URL:~0,-1%"
set "NET_TIMEOUT=%SSD_NET_TIMEOUT%"
if not defined NET_TIMEOUT set "NET_TIMEOUT=20"
set /a SUMS_MAX=NET_TIMEOUT*3
set "STATE_DIR=%SSD_STATE_DIR%"
if not defined STATE_DIR set "STATE_DIR=%LOCALAPPDATA%\Singularity System Design Launcher"
set "RECEIPT=%STATE_DIR%\installed-setup.sha256"
set "SETUP_NAME=Singularity-System-Design-windows-x86_64-setup.exe"
set "REG_KEY=HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Singularity System Design"
set "MAIN_EXE=singularity-system-design.exe"
set "WORK="
set "RC=0"
set "UPDATING=0"
set "OLD_KEPT=0"

rem Double-clicked from Explorer: keep the window open after a failure.
set "PAUSE_AT_END="
echo %cmdcmdline% | find /i "%~nx0" >nul && set "PAUSE_AT_END=1"
if defined SSD_NO_PAUSE set "PAUSE_AT_END="

rem ---------------------------------------------------------------- checks
if /i "%PROCESSOR_ARCHITECTURE%"=="x86" if not defined PROCESSOR_ARCHITEW6432 goto :unsupported_os
where curl.exe >nul 2>&1
if errorlevel 1 goto :no_curl

set "WORK=%TEMP%\ssd-launcher-%RANDOM%%RANDOM%"
mkdir "%WORK%" >nul 2>&1
if not exist "%WORK%" goto :unexpected
set "SUMS=%WORK%\SHA256SUMS"
set "SETUP=%WORK%\setup.exe"

rem ---------------------------------------------------------------- where is the app
set "OLD_VERSION="
if defined SSD_INSTALL_DIR (
  set "INSTALL_DIR=%SSD_INSTALL_DIR%"
) else (
  call :read_reg InstallLocation REG_DIR
  call :read_reg MainBinaryName REG_EXE
  call :read_reg DisplayVersion OLD_VERSION
)
if not defined SSD_INSTALL_DIR (
  if defined REG_DIR (set "INSTALL_DIR=%REG_DIR%") else (set "INSTALL_DIR=%LOCALAPPDATA%\Singularity System Design")
  if defined REG_EXE set "MAIN_EXE=%REG_EXE%"
)
if not defined OLD_VERSION set "OLD_VERSION=unknown"

set "INSTALLED=0"
if exist "%INSTALL_DIR%\%MAIN_EXE%" set "INSTALLED=1"

if "%INSTALLED%"=="1" goto :installed_flow

rem ---------------------------------------------------------------- first run
echo.%MSG_FIRST_RUN%
call :fetch "%BASE_URL%/SHA256SUMS" "%SUMS%" %SUMS_MAX%
if errorlevel 1 goto :first_fetch_failed
call :download_and_install
set "RC=%errorlevel%"
if "%RC%"=="1" goto :first_fetch_failed
if not "%RC%"=="0" goto :done
call :read_reg DisplayVersion NEW_VERSION
if not defined NEW_VERSION set "NEW_VERSION=unknown"
echo.%MSG_INSTALLED% %NEW_VERSION%.
call :launch
goto :done

:first_fetch_failed
echo.
if "%FETCH_RESULT%"=="notfound" goto :first_no_release
echo.%MSG_OFFLINE_FIRST_1%
echo.%MSG_OFFLINE_FIRST_2%
set "RC=2"
goto :done
:first_no_release
echo.%MSG_NO_RELEASE_FIRST_1%
echo.%MSG_NO_RELEASE_FIRST_2%
set "RC=3"
goto :done

rem ---------------------------------------------------------------- app already installed
:installed_flow
echo.%MSG_CHECKING_UPDATES%
call :fetch "%BASE_URL%/SHA256SUMS" "%SUMS%" %SUMS_MAX%
if errorlevel 1 goto :check_failed
call :listed_sum "%SUMS%" "%SETUP_NAME%" NEW_SUM
if not defined NEW_SUM goto :check_failed_offline
set "CURRENT_SUM="
if exist "%RECEIPT%" set /p CURRENT_SUM=<"%RECEIPT%"
if /i "%NEW_SUM%"=="%CURRENT_SUM%" goto :up_to_date

if not defined CURRENT_SUM echo.%MSG_UPDATE_UNKNOWN%
echo.%MSG_UPDATE_AVAILABLE% %OLD_VERSION%
set "ANSWER=Y"
set /p "ANSWER=%MSG_UPDATE_QUESTION%"
set "ANSWER=%ANSWER:"=%"
if /i "%ANSWER%"=="Y" goto :do_update
if /i "%ANSWER%"=="yes" goto :do_update
call :launch
goto :done

:up_to_date
echo.%MSG_UP_TO_DATE% %OLD_VERSION%
call :launch
goto :done

:check_failed
if "%FETCH_RESULT%"=="notfound" (echo.%MSG_NO_RELEASE_INSTALLED%) else (echo.%MSG_OFFLINE_INSTALLED%)
call :launch
goto :done
:check_failed_offline
echo.
echo.%MSG_UPD_NOT_LISTED_1%
echo.%MSG_UPD_NOT_LISTED_2%
echo.%MSG_UPD_NOT_LISTED_3%
call :launch
set "RC=4"
goto :done

:do_update
tasklist /fi "imagename eq %MAIN_EXE%" /fo csv /nh 2>nul | find /i "%MAIN_EXE%" >nul
if not errorlevel 1 goto :app_running
set "UPDATING=1"
call :download_and_install
set "RC=%errorlevel%"
if "%RC%"=="1" goto :update_download_failed
if "%RC%"=="4" goto :update_checksum_failed
if "%RC%"=="5" if "%OLD_KEPT%"=="1" goto :update_install_failed
if not "%RC%"=="0" goto :done
call :read_reg DisplayVersion NEW_VERSION
if not defined NEW_VERSION set "NEW_VERSION=unknown"
echo.%MSG_UPDATED% %NEW_VERSION%.
call :launch
goto :done

:update_download_failed
echo.%MSG_UPDATE_DOWNLOAD_FAILED%
call :launch
set "RC=2"
goto :done

:update_checksum_failed
call :launch
goto :done

:update_install_failed
call :launch
goto :done

:app_running
echo.
echo.%MSG_APP_RUNNING_1%
echo.%MSG_APP_RUNNING_2%
set "RC=7"
goto :done

rem ---------------------------------------------------------------- one-message exits
:unsupported_os
echo.%MSG_UNSUPPORTED_OS%
set "RC=6"
goto :done
:no_curl
echo.%MSG_NO_CURL%
set "RC=6"
goto :done
:unexpected
echo.%MSG_UNEXPECTED%
set "RC=1"
goto :done

rem ---------------------------------------------------------------- the only exit
:done
if defined WORK rmdir /s /q "%WORK%" >nul 2>&1
if not "%RC%"=="0" if defined PAUSE_AT_END (
  echo.
  echo.%MSG_PRESS_KEY%
  pause >nul
)
endlocal & exit /b %RC%

rem ================================================================ subroutines

rem call :launch   Starts the app unless SSD_NO_LAUNCH is set. Sets RC when the start fails.
:launch
if defined SSD_NO_LAUNCH (
  echo.%MSG_NOT_STARTING%
  exit /b 0
)
echo.%MSG_STARTING%
start "" "%INSTALL_DIR%\%MAIN_EXE%"
if errorlevel 1 (
  echo.%MSG_LAUNCH_FAILED%
  set "RC=1"
)
exit /b 0

rem call :fetch URL OUTFILE MAXSECONDS
rem Sets FETCH_RESULT to ok, notfound or network. Prints nothing. Deletes OUTFILE on failure.
:fetch
set "FETCH_RESULT=network"
if exist "%~2" del /q "%~2" >nul 2>&1
set "HTTP_CODE="
curl.exe --silent --location --connect-timeout %NET_TIMEOUT% --max-time %~3 --speed-limit 1000 --speed-time 30 --output "%~2" --write-out "%%{http_code}" "%~1" >"%WORK%\code.txt" 2>nul
set "CURL_RC=%errorlevel%"
set /p HTTP_CODE=<"%WORK%\code.txt"
if "%CURL_RC%"=="0" if "%HTTP_CODE%"=="200" (
  set "FETCH_RESULT=ok"
  exit /b 0
)
if exist "%~2" del /q "%~2" >nul 2>&1
if "%CURL_RC%"=="0" if "%HTTP_CODE%"=="404" set "FETCH_RESULT=notfound"
exit /b 1

rem call :read_reg VALUENAME VARNAME   Reads a text value of the app's uninstall entry, without quotes.
:read_reg
set "%~2="
for /f "tokens=2,*" %%A in ('reg query "%REG_KEY%" /v %~1 2^>nul ^| findstr /i /c:"%~1"') do set "%~2=%%B"
if defined %~2 call set "%~2=%%%~2:"=%%"
exit /b 0

rem call :listed_sum SUMSFILE NAME VARNAME   The hash listed for exactly that name, or empty.
:listed_sum
set "%~3="
for /f "usebackq tokens=1,2" %%A in ("%~1") do if "%%B"=="%~2" set "%~3=%%A"
exit /b 0

rem call :file_sum FILE VARNAME   SHA256 of the file, without spaces.
:file_sum
set "%~2="
for /f "delims=" %%H in ('certutil -hashfile "%~1" SHA256 ^| findstr /v /c:":"') do set "%~2=%%H"
if defined %~2 call set "%~2=%%%~2: =%%"
exit /b 0

rem call :download_and_install
rem Needs SUMS (already downloaded), SETUP_NAME, SETUP. Returns 0 done, 1 download failed
rem (FETCH_RESULT says why), 4 checksum problem, 5 install failed (OLD_KEPT=1 when, on an
rem update, the installed program file is still there). Prints its own messages except for
rem return code 1.
:download_and_install
echo.%MSG_DOWNLOADING%
call :fetch "%BASE_URL%/%SETUP_NAME%" "%SETUP%" 900
if errorlevel 1 exit /b 1

echo.%MSG_VERIFYING%
call :listed_sum "%SUMS%" "%SETUP_NAME%" EXPECTED
if not defined EXPECTED goto :di_not_listed
call :file_sum "%SETUP%" ACTUAL
if /i not "%ACTUAL%"=="%EXPECTED%" goto :di_mismatch

echo.%MSG_INSTALLING%
rem /S = silent. /D= must be the last argument and must not be quoted.
start /wait "" "%SETUP%" /S /D=%INSTALL_DIR%
set "SETUP_RC=%errorlevel%"
del /q "%SETUP%" >nul 2>&1
if not "%SETUP_RC%"=="0" goto :di_failed
call :read_reg MainBinaryName REG_EXE
if defined REG_EXE if not defined SSD_INSTALL_DIR set "MAIN_EXE=%REG_EXE%"
if not exist "%INSTALL_DIR%\%MAIN_EXE%" goto :di_failed

mkdir "%STATE_DIR%" >nul 2>&1
>"%RECEIPT%" echo %EXPECTED%
exit /b 0

:di_mismatch
del /q "%SETUP%" >nul 2>&1
echo.
if "%UPDATING%"=="1" goto :di_mismatch_update
echo.%MSG_CHECKSUM_FAILED_1%
echo.%MSG_CHECKSUM_FAILED_2%
echo.%MSG_CHECKSUM_FAILED_3%
exit /b 4

:di_mismatch_update
echo.%MSG_UPD_CHECKSUM_1%
echo.%MSG_UPD_CHECKSUM_2%
echo.%MSG_UPD_CHECKSUM_3%
exit /b 4

:di_not_listed
del /q "%SETUP%" >nul 2>&1
echo.
echo.%MSG_NOT_LISTED_1%
echo.%MSG_NOT_LISTED_2%
echo.%MSG_NOT_LISTED_3%
exit /b 4

:di_failed
echo.
if "%UPDATING%"=="1" if exist "%INSTALL_DIR%\%MAIN_EXE%" goto :di_failed_update
echo.%MSG_INSTALL_FAILED_1%
echo.%MSG_INSTALL_FAILED_2%
exit /b 5

:di_failed_update
set "OLD_KEPT=1"
echo.%MSG_UPD_INSTALL_FAILED_1%
echo.%MSG_UPD_INSTALL_FAILED_2%
exit /b 5
