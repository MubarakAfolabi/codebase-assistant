import { config } from '../config.js';

// Adds up the cart. Orders over config.freeShippingOver ship free, otherwise the flat shippingFee applies.
export function priceCart(items, products) {
  const subtotal = items.reduce((sum, i) => sum + products.get(i.productId).price * i.quantity, 0);
  const shipping = subtotal > config.freeShippingOver ? 0 : config.shippingFee;
  return { subtotal, shipping, total: Number((subtotal + shipping).toFixed(2)) };
}
