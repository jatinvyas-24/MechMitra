import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import RefreshSession from '../models/RefreshSession.js';
import { validatePasswordResetConfig } from './passwordResetService.js';

const TOKEN_ISSUER = 'mechmitra-api';
const TOKEN_AUDIENCE = 'mechmitra-client';
const DEFAULT_ACCESS_TTL_SECONDS = 15 * 60;
const DEFAULT_REFRESH_TTL_SECONDS = 7 * 24 * 60 * 60;

export class AuthError extends Error {
  constructor(message, statusCode = 401) {
    super(message);
    this.name = 'AuthError';
    this.statusCode = statusCode;
  }
}

function tokenConfig() {
  return {
    accessSecret: process.env.ACCESS_TOKEN_SECRET,
    refreshSecret: process.env.REFRESH_TOKEN_SECRET,
    accessTtlSeconds: Number(process.env.ACCESS_TOKEN_TTL_SECONDS) || DEFAULT_ACCESS_TTL_SECONDS,
    refreshTtlSeconds: Number(process.env.REFRESH_TOKEN_TTL_SECONDS) || DEFAULT_REFRESH_TTL_SECONDS,
  };
}

export function validateAuthConfig() {
  const config = tokenConfig();
  validatePasswordResetConfig();

  for (const [name, value] of [
    ['ACCESS_TOKEN_SECRET', config.accessSecret],
    ['REFRESH_TOKEN_SECRET', config.refreshSecret],
  ]) {
    if (!value || value.length < 32 || value.startsWith('replace-with-')) {
      throw new Error(`${name} must be a random secret with at least 32 characters.`);
    }
  }

  if (config.accessSecret === config.refreshSecret) {
    throw new Error('ACCESS_TOKEN_SECRET and REFRESH_TOKEN_SECRET must be different.');
  }

  if (config.accessTtlSeconds < 1 || config.refreshTtlSeconds < 1) {
    throw new Error('Token TTL values must be positive numbers of seconds.');
  }
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

function hashesMatch(left, right) {
  const leftBuffer = Buffer.from(left, 'hex');
  const rightBuffer = Buffer.from(right, 'hex');
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function createAccessToken(userId) {
  const { accessSecret, accessTtlSeconds } = tokenConfig();
  return jwt.sign(
    { tokenUse: 'access' },
    accessSecret,
    {
      algorithm: 'HS256',
      subject: userId.toString(),
      issuer: TOKEN_ISSUER,
      audience: TOKEN_AUDIENCE,
      expiresIn: accessTtlSeconds,
    },
  );
}

async function createRefreshToken(userId, familyId = randomUUID(), rememberMe = true) {
  const { refreshSecret, refreshTtlSeconds } = tokenConfig();
  const tokenId = randomUUID();
  const refreshToken = jwt.sign(
    { tokenUse: 'refresh' },
    refreshSecret,
    {
      algorithm: 'HS256',
      subject: userId.toString(),
      jwtid: tokenId,
      issuer: TOKEN_ISSUER,
      audience: TOKEN_AUDIENCE,
      expiresIn: refreshTtlSeconds,
    },
  );

  const session = await RefreshSession.create({
    userId,
    tokenId,
    familyId,
    tokenHash: hashToken(refreshToken),
    rememberMe,
    expiresAt: new Date(Date.now() + refreshTtlSeconds * 1000),
  });

  return { refreshToken, tokenId, session };
}

export async function createTokenPair(userId, { rememberMe = true } = {}) {
  const accessToken = createAccessToken(userId);
  const { refreshToken } = await createRefreshToken(userId, randomUUID(), rememberMe);
  return { accessToken, refreshToken };
}

function verifyRefreshToken(refreshToken) {
  const { refreshSecret } = tokenConfig();

  try {
    const payload = jwt.verify(refreshToken, refreshSecret, {
      algorithms: ['HS256'],
      issuer: TOKEN_ISSUER,
      audience: TOKEN_AUDIENCE,
    });

    if (typeof payload === 'string' || payload.tokenUse !== 'refresh' || !payload.sub || !payload.jti) {
      throw new AuthError('Refresh token is invalid or expired.');
    }

    return payload;
  } catch {
    throw new AuthError('Refresh token is invalid or expired.');
  }
}

export async function rotateRefreshToken(refreshToken) {
  const payload = verifyRefreshToken(refreshToken);
  const presentedHash = hashToken(refreshToken);
  const currentSession = await RefreshSession.findOne({
    userId: payload.sub,
    tokenId: payload.jti,
  }).select('+tokenHash');

  if (!currentSession || !hashesMatch(currentSession.tokenHash, presentedHash)) {
    throw new AuthError('Refresh token is invalid or expired.');
  }

  if (currentSession.revokedAt) {
    await RefreshSession.updateMany(
      { familyId: currentSession.familyId, revokedAt: null },
      { $set: { revokedAt: new Date() } },
    );
    throw new AuthError('Refresh token is invalid or expired.');
  }

  if (currentSession.expiresAt <= new Date()) {
    throw new AuthError('Refresh token is invalid or expired.');
  }

  const accessToken = createAccessToken(payload.sub);
  const rememberMe = currentSession.rememberMe !== false;
  const replacement = await createRefreshToken(payload.sub, currentSession.familyId, rememberMe);
  const revokedSession = await RefreshSession.findOneAndUpdate(
    {
      _id: currentSession._id,
      tokenHash: presentedHash,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    },
    {
      $set: {
        revokedAt: new Date(),
        replacedByTokenId: replacement.tokenId,
      },
    },
    { returnDocument: 'after' },
  );

  if (!revokedSession) {
    await RefreshSession.deleteOne({ _id: replacement.session._id });
    throw new AuthError('Refresh token is invalid or expired.');
  }

  return {
    accessToken,
    refreshToken: replacement.refreshToken,
    userId: payload.sub,
    rememberMe,
  };
}

export async function revokeRefreshToken(refreshToken) {
  let payload;
  try {
    payload = verifyRefreshToken(refreshToken);
  } catch {
    return;
  }

  const presentedHash = hashToken(refreshToken);
  const session = await RefreshSession.findOne({
    userId: payload.sub,
    tokenId: payload.jti,
  }).select('+tokenHash');

  if (session && hashesMatch(session.tokenHash, presentedHash) && !session.revokedAt) {
    session.revokedAt = new Date();
    await session.save();
  }
}

export function verifyAccessToken(accessToken) {
  const { accessSecret } = tokenConfig();

  try {
    const payload = jwt.verify(accessToken, accessSecret, {
      algorithms: ['HS256'],
      issuer: TOKEN_ISSUER,
      audience: TOKEN_AUDIENCE,
    });

    if (typeof payload === 'string' || payload.tokenUse !== 'access' || !payload.sub) {
      throw new AuthError('Access token is invalid or expired.');
    }

    return payload;
  } catch {
    throw new AuthError('Access token is invalid or expired.');
  }
}

export function getTokenTtls() {
  const { accessTtlSeconds, refreshTtlSeconds } = tokenConfig();
  return { accessTtlSeconds, refreshTtlSeconds };
}
