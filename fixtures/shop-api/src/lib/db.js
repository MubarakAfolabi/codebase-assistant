// In-memory store used instead of a real database, to keep the example small.
export const users = new Map();     // email -> { id, email, passwordHash }
export const products = new Map([
  [1, { id: 1, name: 'Notebook', price: 12.5, stock: 40 }],
  [2, { id: 2, name: 'Desk lamp', price: 35, stock: 8 }],
  [3, { id: 3, name: 'Backpack', price: 60, stock: 0 }],
]);
export const carts = new Map();     // userId -> [{ productId, quantity }]
export const orders = [];
