import { Router } from 'express';
import { carts, products } from '../lib/db.js';
import { config } from '../config.js';

export const cartRouter = Router();

// POST /cart/items: adds a product. Refuses out-of-stock products and carts over config.maxCartItems.
cartRouter.post('/items', (req, res) => {
  const { productId, quantity = 1 } = req.body ?? {};
  const product = products.get(productId);
  if (!product || product.stock < quantity) return res.status(400).json({ error: 'Not available.' });
  const cart = carts.get(req.userId) ?? [];
  if (cart.length >= config.maxCartItems) return res.status(400).json({ error: 'Cart is full.' });
  cart.push({ productId, quantity });
  carts.set(req.userId, cart);
  res.status(201).json({ cart });
});

// GET /cart: shows the logged-in user's cart.
cartRouter.get('/', (req, res) => res.json({ cart: carts.get(req.userId) ?? [] }));
