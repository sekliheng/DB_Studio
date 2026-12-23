import { describe, expect, it } from 'vitest';
import { parseConnectionUri } from './uri.js';

describe('parseConnectionUri', () => {
  it('parses postgres URIs with ssl mode and encoded password', () => {
    expect(
      parseConnectionUri(
        'postgres://ada:p%40ss@db.example.com:6543/shop?sslmode=require&application_name=x',
      ),
    ).toEqual({
      engine: 'postgres',
      host: 'db.example.com',
      port: 6543,
      username: 'ada',
      password: 'p@ss',
      database: 'shop',
      sslMode: 'require',
      engineOptions: { application_name: 'x' },
    });
  });

  it('fills default ports and handles minimal URIs', () => {
    expect(parseConnectionUri('mysql://root@localhost')).toEqual({
      engine: 'mysql',
      host: 'localhost',
      port: 3306,
      username: 'root',
    });
    expect(parseConnectionUri('postgresql://h/db').port).toBe(5432);
  });

  it('supports IPv6 hosts', () => {
    expect(parseConnectionUri('postgres://[::1]:5432/x').host).toBe('::1');
  });

  it('supports mongodb+srv, rediss, sqlite and JDBC-style SQL Server', () => {
    expect(
      parseConnectionUri('mongodb+srv://u:p@cluster0.example.net/app?authSource=admin'),
    ).toEqual({
      engine: 'mongodb',
      host: 'cluster0.example.net',
      username: 'u',
      password: 'p',
      database: 'app',
      engineOptions: { authSource: 'admin', srv: 'true' },
    });
    expect(parseConnectionUri('rediss://:secret@cache:6380/0')).toMatchObject({
      engine: 'redis',
      password: 'secret',
      sslMode: 'require',
      port: 6380,
    });
    expect(parseConnectionUri('sqlite:///var/data/app.db')).toEqual({
      engine: 'sqlite',
      filePath: '/var/data/app.db',
    });
    expect(
      parseConnectionUri(
        'sqlserver://sql1:11433;databaseName=shop;user=sa;password=x;encrypt=true',
      ),
    ).toEqual({
      engine: 'mssql',
      host: 'sql1',
      port: 11433,
      username: 'sa',
      password: 'x',
      database: 'shop',
      sslMode: 'require',
    });
  });

  it('rejects unknown input', () => {
    expect(() => parseConnectionUri('hello')).toThrow(/Not a connection URI/);
    expect(() => parseConnectionUri('ftp://x')).toThrow(/Unsupported scheme "ftp"/);
  });
});

describe('connectionsExportFileSchema', () => {
  it('accepts TreeDB exports and files exported before the rename', async () => {
    const { connectionsExportFileSchema } = await import('./connections.js');
    const file = {
      version: 1,
      kdf: { name: 'scrypt', salt: 's', N: 16384, r: 8, p: 1 },
      iv: 'i',
      tag: 't',
      data: 'd',
    };
    for (const format of ['treedb-connections', 'dbstudio-connections'])
      expect(connectionsExportFileSchema.safeParse({ ...file, format }).success).toBe(true);
    expect(connectionsExportFileSchema.safeParse({ ...file, format: 'other' }).success).toBe(false);
  });
});
