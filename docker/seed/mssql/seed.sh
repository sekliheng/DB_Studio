#!/bin/sh
# Runs the T-SQL seed once (SQL Server has no init-scripts directory).
# -I turns QUOTED_IDENTIFIER on (required for persisted computed columns and filtered indexes).
set -e
SQL="/opt/mssql-tools18/bin/sqlcmd -C -I -S mssql -U sa -P Dbstudio_pw1! -b"
if $SQL -h -1 -Q "SET NOCOUNT ON; SELECT CASE WHEN OBJECT_ID('shop.dbo.seed_done') IS NULL THEN 0 ELSE 1 END" | grep -q 1; then
  echo "mssql already seeded"; exit 0
fi
# Drop a partially seeded database from an earlier failed run.
$SQL -Q "IF DB_ID('shop') IS NOT NULL BEGIN ALTER DATABASE shop SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE shop; END"
$SQL -i /seed/01-shop.sql
echo "mssql seeded"
