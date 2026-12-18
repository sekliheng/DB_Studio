-- MySQL 8 only: lets the test user read routine definitions it did not create (SHOW CREATE FUNCTION/PROCEDURE).
GRANT SHOW_ROUTINE ON *.* TO 'dbstudio'@'%';
