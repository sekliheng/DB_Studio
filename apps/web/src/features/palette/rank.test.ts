import { expect, it } from 'vitest';
import { rank } from './rank';

it('needs every word and puts label matches first', () => {
  const items = [
    { label: 'orders', detail: 'shop' },
    { label: 'Order items', detail: 'shop' },
    { label: 'products', detail: 'orders db' },
  ];
  const labels = (q: string) => rank(items, q).map((i) => i.label);
  expect(labels('orders')).toEqual(['orders', 'products']);
  expect(labels('shop order')).toEqual(['orders', 'Order items']);
  expect(labels('nothing')).toEqual([]);
  expect(labels('')).toHaveLength(3);
});
