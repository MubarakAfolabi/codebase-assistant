import express from 'express';
import { config } from './config.js';
import { requireAuth } from './lib/auth.js';
import { authRouter } from './routes/auth.js';
import { productsRouter } from './routes/products.js';
import { cartRouter } from './routes/cart.js';
import { checkoutRouter } from './routes/checkout.js';

const app = express();
app.use(express.json());

// Public routes
app.use('/auth', authRouter);
app.use('/products', productsRouter);

// Routes below need a valid login token
app.use('/cart', requireAuth, cartRouter);
app.use('/checkout', requireAuth, checkoutRouter);

app.listen(config.port, () => console.log(`Shop API on port ${config.port}`));
