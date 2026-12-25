import jwt from 'jsonwebtoken';
import { config } from '../config.js';

// Creates a login token that expires after config.tokenTtlMinutes.
export function signToken(userId) {
  return jwt.sign({ sub: userId }, config.jwtSecret, { expiresIn: `${config.tokenTtlMinutes}m` });
}

// Express middleware: reads "Authorization: Bearer <token>", sets req.userId, or replies 401.
export function requireAuth(req, res, next) {
  const header = req.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  try {
    req.userId = jwt.verify(token, config.jwtSecret).sub;
    next();
  } catch {
    res.status(401).json({ error: 'Please log in.' });
  }
}
