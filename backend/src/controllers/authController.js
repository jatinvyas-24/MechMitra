import bcrypt from 'bcryptjs';
import Notification from '../models/Notification.js';
import User from '../models/User.js';
import {
  AuthError,
  createTokenPair,
  getTokenTtls,
  revokeRefreshToken,
  rotateRefreshToken,
} from '../services/authService.js';

const PASSWORD_HASH_ROUNDS = 12;
const REFRESH_COOKIE_NAME = 'mechmitraRefreshToken';

function refreshCookieOptions() {
  const { refreshTtlSeconds } = getTokenTtls();
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/api/auth',
    maxAge: refreshTtlSeconds * 1000,
  };
}

function setRefreshCookie(response, refreshToken) {
  response.cookie(REFRESH_COOKIE_NAME, refreshToken, refreshCookieOptions());
}

function clearRefreshCookie(response) {
  response.clearCookie(REFRESH_COOKIE_NAME, refreshCookieOptions());
}

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    createdAt: user.createdAt,
  };
}

function parseEmailAndPassword(body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    body = {};
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new AuthError('A valid email address is required.', 400);
  }

  if (Buffer.byteLength(password, 'utf8') < 8 || Buffer.byteLength(password, 'utf8') > 72) {
    throw new AuthError('Password must be between 8 and 72 UTF-8 bytes.', 400);
  }

  return { email, password };
}

function parseRegistration(body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    body = {};
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';

  if (!name || name.length > 100) {
    throw new AuthError('Name is required and must be at most 100 characters.', 400);
  }

  return { ...parseEmailAndPassword(body), name };
}

function sendTokenResponse(response, user, tokens, statusCode = 200) {
  const { accessTtlSeconds } = getTokenTtls();
  setRefreshCookie(response, tokens.refreshToken);
  return response.status(statusCode).json({
    user: publicUser(user),
    accessToken: tokens.accessToken,
    tokenType: 'Bearer',
    expiresIn: accessTtlSeconds,
  });
}

export async function register(request, response) {
  const { name, email, password } = parseRegistration(request.body);
  const passwordHash = await bcrypt.hash(password, PASSWORD_HASH_ROUNDS);
  const user = await User.create({ name, email, passwordHash });
  await Notification.create({
    userId: user._id,
    title: 'Welcome to MechMitra',
    message: 'Your account is ready to use.',
  }).catch((error) => {
    console.error('Could not create the welcome notification:', error.message);
  });
  const tokens = await createTokenPair(user.id);

  return sendTokenResponse(response, user, tokens, 201);
}

export async function login(request, response) {
  const { email, password } = parseEmailAndPassword(request.body);
  const user = await User.findOne({ email }).select('+passwordHash');

  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    throw new AuthError('Email or password is incorrect.');
  }

  const tokens = await createTokenPair(user.id);
  return sendTokenResponse(response, user, tokens);
}

export async function refresh(request, response) {
  const refreshToken = request.cookies?.[REFRESH_COOKIE_NAME];

  if (!refreshToken) {
    throw new AuthError('Refresh token is missing.');
  }

  const tokens = await rotateRefreshToken(refreshToken);
  const user = await User.findById(tokens.userId);

  if (!user) {
    await revokeRefreshToken(tokens.refreshToken);
    clearRefreshCookie(response);
    throw new AuthError('Account no longer exists.');
  }

  return sendTokenResponse(response, user, tokens);
}

export async function logout(request, response) {
  const refreshToken = request.cookies?.[REFRESH_COOKIE_NAME];

  if (refreshToken) {
    await revokeRefreshToken(refreshToken);
  }

  clearRefreshCookie(response);
  return response.status(204).end();
}

export async function getCurrentUser(request, response) {
  const user = await User.findById(request.auth.userId);

  if (!user) {
    throw new AuthError('Account no longer exists.', 401);
  }

  return response.json({ user: publicUser(user) });
}
