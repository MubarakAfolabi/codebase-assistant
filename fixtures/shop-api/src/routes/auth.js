import { Router } from 'express';
import crypto from 'node:crypto';
import { users } from '../lib/db.js';
import { signToken } from '../lib/auth.js';

export const authRouter = Router();

const hash = (password) => crypto.createHash('sha256').update(password).digest('hex');

// POST /auth/signup: creates an account. Passwords must be at least 8 characters.
authRouter.post('/signup', (req, res) => {
  const { email, password } = req.body ?? {};
  if (!email || !password || password.length < 8) return res.status(400).json({ error: 'Invalid details.' });
  if (users.has(email)) return res.status(409).json({ error: 'Email already used.' });
  const user = { id: users.size + 1, email, passwordHash: hash(password) };
  users.set(email, user);
  res.status(201).json({ token: signToken(user.id) });
});

// POST /auth/login: checks the password hash and returns a token.
authRouter.post('/login', (req, res) => {
  const { email, password } = req.body ?? {};
  const user = users.get(email);
  if (!user || user.passwordHash !== hash(password ?? '')) return res.status(401).json({ error: 'Wrong email or password.' });
  res.json({ token: signToken(user.id) });
});
