import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';

const TOKEN_ISSUER = 'mechmitra-api';
const TOKEN_AUDIENCE = 'mechmitra-password-reset';
const RESET_TOKEN_TTL_SECONDS = 5 * 60;

function resetSecret() {
  return process.env.PASSWORD_RESET_SECRET;
}

export function validatePasswordResetConfig() {
  const secret = resetSecret();
  if (!secret || secret.length < 32 || secret.startsWith('replace-with-')) {
    throw new Error('PASSWORD_RESET_SECRET must be a random secret with at least 32 characters.');
  }
}

export function generateOtp() {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

export function hashOtp(challengeId, code) {
  return createHmac('sha256', resetSecret())
    .update(`${challengeId}:${code}`)
    .digest('hex');
}

export function hashesMatch(storedHash, providedHash) {
  const stored = Buffer.from(storedHash, 'hex');
  const provided = Buffer.from(providedHash, 'hex');
  return stored.length === provided.length && timingSafeEqual(stored, provided);
}

export function createPasswordResetToken(userId, challengeId) {
  return jwt.sign(
    { purpose: 'password_reset' },
    resetSecret(),
    {
      algorithm: 'HS256',
      subject: userId.toString(),
      jwtid: challengeId.toString(),
      issuer: TOKEN_ISSUER,
      audience: TOKEN_AUDIENCE,
      expiresIn: RESET_TOKEN_TTL_SECONDS,
    },
  );
}

export function verifyPasswordResetToken(token) {
  try {
    const payload = jwt.verify(token, resetSecret(), {
      algorithms: ['HS256'],
      issuer: TOKEN_ISSUER,
      audience: TOKEN_AUDIENCE,
    });

    if (
      typeof payload === 'string'
      || payload.purpose !== 'password_reset'
      || !payload.sub
      || !payload.jti
    ) {
      return null;
    }

    return payload;
  } catch {
    return null;
  }
}

export const passwordResetTokenTtlSeconds = RESET_TOKEN_TTL_SECONDS;
