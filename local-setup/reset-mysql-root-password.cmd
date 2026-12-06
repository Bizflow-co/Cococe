@echo off
setlocal
rem Sets a NEW root password for the MySQL84 server (when the old one is forgotten).
rem Your databases and the Max Computer app's own login are not changed.
rem Run as administrator: right-click this file > Run as administrator.
net session >nul 2>&1 || (echo Please right-click this file and choose "Run as administrator". & pause & exit /b 1)

set BIN=C:\Program Files\MySQL\MySQL Server 8.4\bin
set INI=C:\ProgramData\MySQL\MySQL Server 8.4\my.ini
set INIT=C:\ProgramData\MySQL\reset-root.sql

echo Choose a new MySQL root password.
echo Use only letters and numbers (no spaces or symbols), at least 8 characters.
set /p NEWPW=New root password: 
if "%NEWPW%"=="" (echo No password typed. & pause & exit /b 1)

echo ALTER USER 'root'@'localhost' IDENTIFIED BY '%NEWPW%';> "%INIT%"

echo.
echo Stopping MySQL84...
net stop MySQL84 >nul
echo Starting MySQL once with the new password...
start "MySQL reset" /min "%BIN%\mysqld.exe" --defaults-file="%INI%" --init-file="%INIT%" --console
timeout /t 15 /nobreak >nul
"%BIN%\mysqladmin.exe" -u root -p%NEWPW% -h 127.0.0.1 shutdown
timeout /t 8 /nobreak >nul
del "%INIT%"
echo Starting MySQL84 again...
net start MySQL84 >nul

"%BIN%\mysql.exe" -u root -p%NEWPW% -h 127.0.0.1 -e "SELECT 'OK' AS new_password_works" 2>nul && (
  echo.
  echo Done. Your new root password works. Write it down somewhere safe.
) || (
  echo.
  echo Something went wrong. Make sure MySQL84 is running ^(services.msc^) and tell Claude.
)
pause
