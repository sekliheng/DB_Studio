import { describe, expect, it } from 'vitest';
import type { PrivilegeGrant } from '@dbstudio/shared';
import { fromRows, grantsKey, toRows } from './privileges';

const g = (privilege: string, object = 't', grantOption = false): PrivilegeGrant => ({
  level: 'table',
  database: 'shop',
  object,
  privilege,
  grantOption,
});

describe('privilege matrix rows', () => {
  it('groups grants by target and round-trips', () => {
    const grants = [g('SELECT'), g('INSERT', 't', true), g('SELECT', 'u')];
    const rows = toRows(grants);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.privileges).toEqual(['SELECT', 'INSERT']);
    expect(rows[0]!.grantOption).toBe(true);
    expect(fromRows(rows)).toHaveLength(3);
  });

  it('compares grant lists regardless of order', () => {
    expect(grantsKey([g('SELECT'), g('INSERT')])).toBe(grantsKey([g('INSERT'), g('SELECT')]));
    expect(grantsKey([g('SELECT')])).not.toBe(grantsKey([g('SELECT', 't', true)]));
  });
});
