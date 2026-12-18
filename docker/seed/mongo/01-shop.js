// DBStudio Web sample data for MongoDB 7.
const shop = db.getSiblingDB('shop');
const pick = (arr, i) => arr[i % arr.length];
const countries = ['US', 'DE', 'FR', 'JP', 'BR', 'KH', 'GB', 'IN'];

shop.createCollection('customers', {
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['email', 'name'],
      properties: { email: { bsonType: 'string' } },
    },
  },
});
const customers = [];
for (let n = 1; n <= 500; n++) {
  customers.push({
    _id: n,
    email: `customer${n}@example.com`,
    name: {
      first: pick(['Ava', 'Liam', 'Mia', 'Noah', 'Zoe'], n),
      last: pick(['Smith', 'Chen', 'Kim', 'Rossi'], n * 7),
    },
    country: pick(countries, n),
    vip: n % 13 === 0,
    tags: n % 4 === 0 ? ['newsletter'] : [],
    createdAt: new Date(Date.UTC(2023, 0, 1 + ((n * 3) % 700))),
    ...(n % 5 === 0
      ? {
          address: {
            city: pick(['Berlin', 'Paris', 'Tokyo', 'Phnom Penh'], n),
            zip: String(10000 + n),
          },
        }
      : {}),
  });
}
shop.customers.insertMany(customers);
shop.customers.createIndex({ email: 1 }, { unique: true });
shop.customers.createIndex({ country: 1, vip: -1 });

const products = [];
for (let n = 1; n <= 120; n++) {
  products.push({
    _id: `SKU-${String(n).padStart(5, '0')}`,
    name: `${pick(['Classic', 'Smart', 'Eco', 'Pro'], n)} ${pick(['Lamp', 'Phone', 'Kettle', 'Drone'], n)} ${n}`,
    price: NumberDecimal((((n * 37) % 500) + 4.99).toFixed(2)),
    stock: (n * 13) % 300,
    attributes:
      n % 3 === 0 ? { color: pick(['red', 'green', 'blue'], n), weightKg: (n % 50) / 10 } : null,
  });
}
shop.products.insertMany(products);

const orders = [];
for (let n = 1; n <= 3000; n++) {
  const items = [];
  for (let k = 0; k <= n % 4; k++) {
    const p = products[(n * 7 + k * 31) % 120];
    items.push({ sku: p._id, qty: 1 + ((n + k) % 5), price: p.price });
  }
  orders.push({
    customerId: 1 + ((n * 7) % 500),
    orderDate: new Date(Date.UTC(2024, 0, 1 + ((n * 11) % 365))),
    status: pick(['pending', 'paid', 'shipped', 'cancelled'], n),
    items,
  });
}
shop.orders.insertMany(orders);
shop.orders.createIndex({ customerId: 1, orderDate: -1 });

shop.seed_done.insertOne({ ok: 1 });
