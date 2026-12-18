import type { Dialect } from './lexer.js';

/**
 * One statement as it is written to a script file that the engine's own client (and
 * `splitStatements`) can run: SQL Server batches end with `GO`, Oracle units with a `/` line, and
 * MySQL stored code (whose body holds semicolons) is wrapped in `DELIMITER` directives.
 */
const MYSQL_COMPOUND =
  /^\s*CREATE\s+(OR\s+REPLACE\s+)?(DEFINER\s*=\s*\S+\s+)?(PROCEDURE|FUNCTION|TRIGGER|EVENT)\b/i;

export function scriptStatement(sql: string, dialect: Dialect): string {
  const text = sql.trim();
  switch (dialect) {
    case 'mssql':
      return `${text}\nGO\n`;
    case 'oracle':
      return `${text}\n/\n`;
    case 'mysql':
    case 'mariadb':
      return MYSQL_COMPOUND.test(text) && text.includes(';')
        ? `DELIMITER ;;\n${text};;\nDELIMITER ;\n`
        : `${text};\n`;
    default:
      return `${text};\n`;
  }
}
