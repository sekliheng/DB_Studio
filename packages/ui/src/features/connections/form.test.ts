import { describe, expect, it } from 'vitest';
import { parseConnectionUri, type PublicConnection } from '@dbstudio/shared';
import { applyUri, emptyForm, formFromConnection, formToInput } from './form';

describe('connection form', () => {
  it('sends secrets only when typed, null when cleared, undefined to keep', () => {
    const saved = formFromConnection({
      ...({} as PublicConnection),
      id: 'x',
      name: 'n',
      engine: 'postgres',
      groupId: null,
      color: null,
      sortOrder: 0,
      savePassword: true,
      hasPassword: true,
      isProduction: false,
      readOnly: false,
      advanced: { connectTimeoutMs: 15000 },
      ssl: { mode: 'require', hasCa: true, hasCert: false, hasKey: false, hasPassphrase: false },
      ssh: {
        enabled: false,
        port: 22,
        authType: 'password',
        hasPassword: false,
        hasPrivateKey: false,
        hasPassphrase: false,
      },
      createdAt: '',
      updatedAt: '',
    });
    expect(saved.connectTimeoutSec).toBe('15');
    let input = formToInput(saved);
    expect(input.password).toBeUndefined();
    expect(input.ssl?.ca).toBeUndefined();
    input = formToInput({
      ...saved,
      password: { ...saved.password, cleared: true },
      sslCa: { ...saved.sslCa, value: 'PEM' },
    });
    expect(input.password).toBeNull();
    expect(input.ssl?.ca).toBe('PEM');
  });

  it('fills the form from a pasted URI', () => {
    const f = applyUri(
      emptyForm('mysql'),
      parseConnectionUri('postgres://ada:pw@db.internal:6543/shop?sslmode=verify-full'),
    );
    expect(f).toMatchObject({
      engine: 'postgres',
      host: 'db.internal',
      port: '6543',
      username: 'ada',
      database: 'shop',
      sslMode: 'verify-full',
      name: 'db.internal',
    });
    expect(formToInput(f).password).toBe('pw');
  });
});
