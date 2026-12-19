import { describe, expect, it } from 'vitest';
import { formatMongo, mongoType, parseMongo } from './mongo-text.js';

describe('MongoDB shell text', () => {
  it('reads shell syntax as Extended JSON', () => {
    expect(
      parseMongo(`{
        _id: ObjectId("65a000000000000000000001"), // comment
        'a.b': { $gte: 5, $lt: -1.5e2 },
        when: ISODate("2024-01-02T03:04:05Z"),
        price: NumberDecimal('1.10'), big: 9007199254740993,
        re: /^a\\/b[/]/i, list: [1, true, null,],
      }`),
    ).toEqual({
      _id: { $oid: '65a000000000000000000001' },
      'a.b': { $gte: 5, $lt: -150 },
      when: { $date: '2024-01-02T03:04:05.000Z' },
      price: { $numberDecimal: '1.10' },
      big: { $numberLong: '9007199254740993' },
      re: { $regularExpression: { pattern: '^a\\/b[/]', options: 'i' } },
      list: [1, true, null],
    });
  });

  it('round-trips what it prints', () => {
    const doc = {
      _id: { $oid: '65a000000000000000000001' },
      'odd key': 'quote " and \n line',
      n: { $numberLong: '9007199254740993' },
      at: { $date: '2024-01-02T03:04:05.000Z' },
      bin: { $binary: { base64: 'AQI=', subType: '00' } },
      re: { $regularExpression: { pattern: 'a/b', options: 'i' } },
      nested: { empty: {}, list: [[], { x: 1 }] },
    };
    expect(parseMongo(formatMongo(doc))).toEqual(doc);
    expect(parseMongo(formatMongo(doc, 0))).toEqual(doc);
  });

  it('reports mistakes with a line and refuses unknown calls', () => {
    expect(() => parseMongo('{\n a: 1\n b: 2 }')).toThrow(/line 3/);
    expect(() => parseMongo('{ a: ObjectId("x") }')).toThrow(/Invalid ObjectId/);
    expect(() => parseMongo('{ a: process() }')).toThrow(/Unexpected "process"/);
    expect(() => parseMongo('{ a: constructor() }')).toThrow(/Unexpected "constructor"/);
    expect(() => parseMongo('{} {}')).toThrow(/Unexpected/);
    expect(Object.keys(parseMongo('{ __proto__: 1 }') as object)).toEqual(['__proto__']);
  });

  it('names types', () => {
    expect([null, [], {}, 1, 'a', { $oid: 'x' }].map(mongoType)).toEqual([
      'Null',
      'Array',
      'Object',
      'Number',
      'String',
      'ObjectId',
    ]);
  });
});
