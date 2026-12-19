import type { TFunction } from 'i18next';
import type { RedisChange, RedisText } from '@dbstudio/shared';
import type { EntryField } from './EntryDialog';
import { isBinary, show } from './text';

/** What the form for an entry asks, and the change it makes. `row` is the entry being edited. */
export interface EntryForm {
  fields: EntryField[];
  change(v: Record<string, string>): RedisChange;
}

/** Types whose values are lists of entries. */
export const ROW_TYPES = ['hash', 'list', 'set', 'zset'];

/** "field value" lines → pairs, for stream entries. */
export function parsePairs(text: string): [string, string][] {
  return text
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => {
      const i = l.indexOf('=');
      if (i < 1) throw new Error(`Expected field=value: ${l}`);
      return [l.slice(0, i).trim(), l.slice(i + 1)];
    });
}

export function entryForm(
  t: TFunction,
  type: string,
  key: RedisText,
  row?: RedisText[],
): EntryForm {
  const a = show(row?.[0]);
  const b = show(row?.[1]);
  const value: EntryField = { name: 'value', label: t('redis.value'), value: b, multiline: true };
  switch (type) {
    case 'hash':
      return {
        fields: [{ name: 'field', label: t('redis.field'), value: a }, value],
        change: (v) => ({
          kind: 'hashSet',
          key,
          field: v.field!,
          value: v.value!,
          oldField: row?.[0],
        }),
      };
    case 'list':
      return row
        ? {
            fields: [value],
            change: (v) => ({
              kind: 'listSet',
              key,
              index: Number(a),
              value: v.value!,
              expect: row[1],
            }),
          }
        : {
            fields: [
              {
                name: 'end',
                label: t('redis.position'),
                value: 'tail',
                options: ['tail', 'head'].map((x) => ({ value: x, label: t(`redis.${x}`) })),
              },
              value,
            ],
            change: (v) => ({
              kind: 'listPush',
              key,
              end: v.end as 'head' | 'tail',
              value: v.value!,
            }),
          };
    case 'set':
      return {
        fields: [{ name: 'member', label: t('redis.member') }],
        change: (v) => ({ kind: 'setAdd', key, member: v.member! }),
      };
    case 'zset':
      return {
        fields: [
          // The member identifies the entry: only its score changes.
          ...(row ? [] : [{ name: 'member', label: t('redis.member') }]),
          { name: 'score', label: t('redis.score'), value: row ? b : '0' },
        ],
        change: (v) => ({ kind: 'zsetAdd', key, member: row?.[0] ?? v.member!, score: v.score! }),
      };
    case 'stream':
      return {
        fields: [
          { name: 'pairs', label: t('redis.pairs'), multiline: true, hint: t('redis.pairsHint') },
        ],
        change: (v) => ({ kind: 'streamAdd', key, fields: parsePairs(v.pairs!) }),
      };
    case 'json':
      return {
        fields: [{ ...value, value: '{}' }],
        change: (v) => ({ kind: 'jsonSet', key, value: v.value! }),
      };
    default:
      return { fields: [value], change: (v) => ({ kind: 'set', key, value: v.value! }) };
  }
}

export function removeRow(type: string, key: RedisText, row: RedisText[]): RedisChange {
  switch (type) {
    case 'hash':
      return { kind: 'hashDelete', key, fields: [row[0]!] };
    case 'list':
      return { kind: 'listRemove', key, index: Number(row[0]), expect: row[1] };
    case 'set':
      return { kind: 'setRemove', key, members: [row[0]!] };
    default:
      return { kind: 'zsetRemove', key, members: [row[0]!] };
  }
}

/** Set members are only added and removed; binary text cannot be typed. */
export const canEditRow = (type: string, row: RedisText[]) =>
  type !== 'set' && !(type === 'zset' ? false : row.some(isBinary));
