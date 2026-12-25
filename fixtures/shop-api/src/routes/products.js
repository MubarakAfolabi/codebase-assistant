import { Router } from 'express';
import { products } from '../lib/db.js';

export const productsRouter = Router();

// GET /products: lists every product. Add ?inStock=true to hide products with no stock.
productsRouter.get('/', (req, res) => {
  let list = [...products.values()];
  if (req.query.inStock === 'true') list = list.filter((p) => p.stock > 0);
  res.json({ products: list });
});

// GET /products/:id: one product, or 404.
productsRouter.get('/:id', (req, res) => {
  const product = products.get(Number(req.params.id));
  if (!product) return res.status(404).json({ error: 'Product not found.' });
  res.json(product);
});
