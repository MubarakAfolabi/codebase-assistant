import { Router } from 'express';
import { carts, products, orders } from '../lib/db.js';
import { priceCart } from '../lib/pricing.js';

export const checkoutRouter = Router();

// POST /checkout: turns the cart into an order, reduces stock, and empties the cart.
checkoutRouter.post('/', (req, res) => {
  const items = carts.get(req.userId) ?? [];
  if (items.length === 0) return res.status(400).json({ error: 'Your cart is empty.' });
  const pricing = priceCart(items, products);
  for (const i of items) products.get(i.productId).stock -= i.quantity;
  const order = { id: orders.length + 1, userId: req.userId, items, ...pricing };
  orders.push(order);
  carts.delete(req.userId);
  res.status(201).json({ order });
});
