// All settings come from environment variables.
export const config = {
  port: Number(process.env.PORT || 3000),
  jwtSecret: process.env.JWT_SECRET || 'dev-secret',
  tokenTtlMinutes: 30,
  freeShippingOver: 50,
  shippingFee: 4.99,
  maxCartItems: 20,
};
