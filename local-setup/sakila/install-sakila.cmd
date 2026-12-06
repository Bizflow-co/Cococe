@echo off
rem Loads the "sakila" practice database (a sample DVD rental shop) into MySQL.
rem It does not touch the Max Computer database. MySQL must be running.
set BIN=C:\Program Files\MySQL\MySQL Server 8.4\bin
echo Enter the MySQL root password (see D:\Maxcomputer\mysql-root-password.txt) twice when asked.
"%BIN%\mysql.exe" -u root -p -h 127.0.0.1 -e "SOURCE D:/Maxcomputer/sakila/sakila-schema.sql"
"%BIN%\mysql.exe" -u root -p -h 127.0.0.1 -e "SOURCE D:/Maxcomputer/sakila/sakila-data.sql"
pause
