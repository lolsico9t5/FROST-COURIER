import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

/**
 * Generates a signed JWT for an authenticated user.
 *
 * @param {object} payload - Claims to embed in the token (e.g., sub, email, role)
 * @returns {string} Signed JWT string
 */
export const generateToken = (payload) => {
  return jwt.sign(payload, env.jwtSecret, {
    expiresIn: env.jwtExpiresIn,
  });
};

/**
 * Verifies a JWT and returns its decoded payload.
 *
 * @param {string} token - Raw JWT string
 * @returns {object} Decoded JWT payload
 */
export const verifyToken = (token) => {
  return jwt.verify(token, env.jwtSecret);
};
