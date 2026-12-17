import bcrypt from 'bcryptjs';
import EmailVerification from '../models/EmailVerification.js';
import Notification from '../models/Notification.js';
import PendingRegistration from '../models/PendingRegistration.js';
import PasswordReset from '../models/PasswordReset.js';
import RefreshSession from '../models/RefreshSession.js';
import Repair, { activeStatuses, searchable } from '../models/Repair.js';
import User from '../models/User.js';
import { supportedVehicles, validExpertise } from '../models/mechanicProfileSchema.js';
import {
  consumeVerificationCode,
  createPendingRegistration,
  ensureVerificationMailReady,
  migrateLegacyUnverifiedUser,
  sendVerificationCode,
} from '../services/emailVerificationService.js';
import {
  AuthError,
  createTokenPair,
  getTokenTtls,
  revokeRefreshToken,
  rotateRefreshToken,
} from '../services/authService.js';

const PASSWORD_HASH_ROUNDS = 12;
const REFRESH_COOKIE_NAME = 'mechmitraRefreshToken';

function refreshCookieOptions(rememberMe = true) {
  const { refreshTtlSeconds } = getTokenTtls();
  const options = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/api/auth',
  };

  if (rememberMe) {
    options.maxAge = refreshTtlSeconds * 1000;
  }

  return options;
}

function setRefreshCookie(response, refreshToken, rememberMe) {
  response.cookie(REFRESH_COOKIE_NAME, refreshToken, refreshCookieOptions(rememberMe));
}

function clearRefreshCookie(response) {
  response.clearCookie(REFRESH_COOKIE_NAME, refreshCookieOptions(false));
}

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    createdAt: user.createdAt,
    emailVerified: user.emailVerified,
    mobileNumber: user.mobileNumber || '',
    mechanicProfile: user.mechanicProfile,
  };
}

function parseMobileNumber(value) {
  const mobileNumber = typeof value === 'string' ? value.trim() : '';
  if (!mobileNumber) return '';

  const digits = mobileNumber.replace(/\D/g, '');
  if (!/^\+?[0-9 ()-]+$/.test(mobileNumber) || digits.length < 7 || digits.length > 15) {
    throw new AuthError('Enter a valid mobile number with 7 to 15 digits.', 400);
  }

  return mobileNumber;
}

function parsePassword(value, label) {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') < 8 || Buffer.byteLength(value, 'utf8') > 72) {
    throw new AuthError(`${label} must be between 8 and 72 UTF-8 bytes.`, 400);
  }
  return value;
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

function parseMechanicDetails(body) {
  const mobileNumber = parseMobileNumber(body?.mobileNumber);
  if (!mobileNumber || mobileNumber.length > 30) {
    throw new AuthError('Enter a valid mobile number.', 400);
  }

  const { workshopName = '', serviceArea, vehicleTypes, serviceTypes } = body?.mechanicProfile ?? {};
  if (typeof workshopName !== 'string' || workshopName.trim().length > 100) {
    throw new AuthError('Workshop name must be at most 100 characters.', 400);
  }
  if (typeof serviceArea !== 'string' || !serviceArea.trim() || serviceArea.trim().length > 120) {
    throw new AuthError('Enter your service area in 120 characters or fewer.', 400);
  }
  if (!Array.isArray(vehicleTypes) || !vehicleTypes.length
    || vehicleTypes.some((type) => !supportedVehicles.includes(type))
    || new Set(vehicleTypes).size !== vehicleTypes.length) {
    throw new AuthError('Select bikes, cars or both.', 400);
  }
  if (serviceTypes !== undefined && !validExpertise(serviceTypes)) {
    throw new AuthError('Choose one or more distinct supported services.', 400);
  }

  return {
    mobileNumber,
    mechanicProfile: {
      workshopName: workshopName.trim(), serviceArea: serviceArea.trim(), vehicleTypes,
      ...(serviceTypes && { serviceTypes }),
    },
  };
}

function sendTokenResponse(response, user, tokens, { statusCode = 200, rememberMe = true } = {}) {
  const { accessTtlSeconds } = getTokenTtls();
  setRefreshCookie(response, tokens.refreshToken, rememberMe);
  return response.status(statusCode).json({
    user: publicUser(user),
    accessToken: tokens.accessToken,
    tokenType: 'Bearer',
    expiresIn: accessTtlSeconds,
  });
}

async function requestSignupCode(pending, response, requireFreshCode) {
  const sent = await sendVerificationCode(pending);
  if (!sent && requireFreshCode) {
    throw new AuthError('A code was recently sent. Wait a minute before changing your signup details.', 429);
  }
  return response.status(202).json({
    message: 'A verification code has been sent to your email address.',
    email: pending.email,
    requiresEmailVerification: true,
  });
}

export function register(request, response) {
  if (request.body?.mechanicProfile !== undefined) {
    throw new AuthError('Use mechanic signup to register a mechanic.', 400);
  }
  return registerAccount(request, response, null);
}

export function registerMechanic(request, response) {
  return registerAccount(request, response, parseMechanicDetails(request.body));
}

async function registerAccount(request, response, details) {
  const { name, email, password } = parseRegistration(request.body);
  const existingUser = await User.findOne({ email }).select('+passwordHash');

  if (existingUser?.emailVerified) {
    throw new AuthError('An account with that email already exists.', 409);
  }

  await ensureVerificationMailReady();
  let pending = existingUser
    ? await migrateLegacyUnverifiedUser(existingUser)
    : await PendingRegistration.findOne({ email }).select('+passwordHash +codeHash');
  if (pending?.existingUserId) {
    throw new AuthError('Sign in to finish creating your mechanic profile.', 409);
  }

  const revisingSignup = Boolean(pending && (details || pending.mechanicProfile));
  if (!pending) {
    const passwordHash = await bcrypt.hash(password, PASSWORD_HASH_ROUNDS);
    pending = await createPendingRegistration({ name, email, passwordHash, ...details });
  } else if (revisingSignup) {
    // Changes to a pending signup must be saved together with a fresh code.
    pending.set({
      name,
      passwordHash: await bcrypt.hash(password, PASSWORD_HASH_ROUNDS),
      mobileNumber: details?.mobileNumber ?? '',
      mechanicProfile: details?.mechanicProfile,
    });
  }

  return requestSignupCode(pending, response, revisingSignup);
}

export function login(request, response) {
  return loginAccount(request, response, false);
}

export function loginMechanic(request, response) {
  return loginAccount(request, response, true);
}

async function loginAccount(request, response, mechanicOnly) {
  const { email, password } = parseEmailAndPassword(request.body);
  const rememberMe = request.body?.rememberMe === true;
  const user = await User.findOne({ email }).select('+passwordHash');

  if (!user && mechanicOnly) {
    const pending = await PendingRegistration.findOne({ email }).select('+passwordHash');
    if (pending?.mechanicProfile && pending.passwordHash && await bcrypt.compare(password, pending.passwordHash)) {
      throw new AuthError('Verify your email address before logging in.', 403);
    }
  }

  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    throw new AuthError('Email or password is incorrect.');
  }

  if (!user.emailVerified) {
    throw new AuthError('Verify your email address before logging in.', 403);
  }

  if (mechanicOnly && !user.mechanicProfile) {
    throw new AuthError('This account has no mechanic profile. Use customer login to join as a mechanic.', 400);
  }

  const tokens = await createTokenPair(user.id, { rememberMe });
  return sendTokenResponse(response, user, tokens, { rememberMe });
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

  return sendTokenResponse(response, user, tokens, { rememberMe: tokens.rememberMe });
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

async function checkForOpenRepair(userId) {
  const openRepair = await Repair.findOne({
    customer: userId, $or: [searchable(), { status: { $in: activeStatuses } }],
  }).select('_id');
  if (openRepair) {
    throw new AuthError('Finish your current repair request before switching to a mechanic account.', 409);
  }
}

export async function createMechanicProfile(request, response) {
  const details = parseMechanicDetails(request.body);
  const user = await User.findById(request.auth.userId);
  if (!user?.emailVerified || user.mechanicProfile) {
    throw new AuthError('This account already has a mechanic profile or needs email verification.', 409);
  }
  await checkForOpenRepair(user.id);
  await ensureVerificationMailReady();
  let pending = await PendingRegistration.findOne({ email: user.email }).select('+codeHash');
  const revising = Boolean(pending);
  if (pending) {
    if (!pending.existingUserId?.equals(user._id)) {
      throw new AuthError('Another registration is pending for this email.', 409);
    }
    pending.set(details);
  } else {
    pending = await createPendingRegistration({
      name: user.name, email: user.email, existingUserId: user._id, ...details,
    });
  }
  return requestSignupCode(pending, response, revising);
}

export async function verifyMechanicProfile(request, response) {
  const pending = await PendingRegistration.findOne({ existingUserId: request.auth.userId }).select('+codeHash');
  if (!pending?.mechanicProfile) {
    throw new AuthError('Request a new verification code for this account.', 400);
  }
  await checkForOpenRepair(request.auth.userId);
  await consumeVerificationCode(pending, request.body?.code);
  const user = await User.findOneAndUpdate(
    { _id: request.auth.userId, email: pending.email, emailVerified: true, mechanicProfile: { $exists: false } },
    { $set: { mobileNumber: pending.mobileNumber, mechanicProfile: pending.mechanicProfile } },
    { returnDocument: 'after', runValidators: true },
  );

  if (!user) {
    throw new AuthError('This account already has a mechanic profile or needs email verification.', 409);
  }

  await PendingRegistration.deleteOne({ _id: pending._id });
  return response.status(201).json({ user: publicUser(user) });
}

export async function updateMechanicProfile(request, response) {
  // Older clients omit expertise. Updating individual fields preserves it.
  const { mobileNumber, mechanicProfile } = parseMechanicDetails(request.body);
  const updates = { mobileNumber };
  for (const [field, value] of Object.entries(mechanicProfile)) updates['mechanicProfile.' + field] = value;
  const user = await User.findOneAndUpdate(
    { _id: request.auth.userId, mechanicProfile: { $exists: true } },
    { $set: updates },
    { returnDocument: 'after', runValidators: true },
  );
  if (!user) throw new AuthError('A mechanic profile is required.', 403);
  return response.json({ user: publicUser(user) });
}

export async function updateProfile(request, response) {
  const mobileNumber = parseMobileNumber(request.body?.mobileNumber);
  const user = await User.findByIdAndUpdate(
    request.auth.userId,
    { $set: { mobileNumber } },
    { returnDocument: 'after', runValidators: true },
  );

  if (!user) {
    throw new AuthError('Account no longer exists.', 404);
  }

  return response.json({ user: publicUser(user) });
}

export async function changePassword(request, response) {
  const currentPassword = parsePassword(request.body?.currentPassword, 'Current password');
  const newPassword = parsePassword(request.body?.newPassword, 'New password');
  const user = await User.findById(request.auth.userId).select('+passwordHash');

  if (!user) {
    throw new AuthError('Account no longer exists.', 404);
  }

  if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
    throw new AuthError('Current password is incorrect.', 400);
  }

  if (currentPassword === newPassword) {
    throw new AuthError('Choose a password different from your current password.', 400);
  }

  user.passwordHash = await bcrypt.hash(newPassword, PASSWORD_HASH_ROUNDS);
  await user.save();

  const now = new Date();
  await RefreshSession.updateMany(
    { userId: user._id, revokedAt: null },
    { $set: { revokedAt: now } },
  );
  clearRefreshCookie(response);

  return response.json({ message: 'Password changed. Please log in again.' });
}

export async function deleteAccount(request, response) {
  const password = parsePassword(request.body?.password, 'Password');
  if (request.body?.confirmDelete !== true) {
    throw new AuthError('Confirm that you want to permanently delete your account.', 400);
  }

  const user = await User.findById(request.auth.userId).select('+passwordHash');
  if (!user) {
    throw new AuthError('Account no longer exists.', 404);
  }

  if (!(await bcrypt.compare(password, user.passwordHash))) {
    throw new AuthError('Password is incorrect.', 400);
  }

  await Promise.all([
    RefreshSession.deleteMany({ userId: user._id }),
    Notification.deleteMany({ userId: user._id }),
    PasswordReset.deleteMany({ userId: user._id }),
    EmailVerification.deleteMany({ userId: user._id }),
    PendingRegistration.deleteOne({ email: user.email }),
  ]);

  await User.deleteOne({ _id: user._id });
  clearRefreshCookie(response);
  return response.status(204).end();
}
