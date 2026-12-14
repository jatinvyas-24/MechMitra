import bcrypt from 'bcryptjs';
import Notification from '../models/Notification.js';
import PasswordReset from '../models/PasswordReset.js';
import RefreshSession from '../models/RefreshSession.js';
import User from '../models/User.js';
import { AuthError } from '../services/authService.js';
import {
  isMailConfigured,
  sendPasswordResetCode,
  verifyMailConnection,
} from '../services/emailService.js';
import {
  createPasswordResetToken,
  generateOtp,
  hashOtp,
  hashesMatch,
  passwordResetTokenTtlSeconds,
  verifyPasswordResetToken,
} from '../services/passwordResetService.js';

const OTP_LIFETIME_MS = 5 * 60 * 1000;
const OTP_REQUEST_COOLDOWN_MS = 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const PASSWORD_HASH_ROUNDS = 12;
const GENERIC_REQUEST_MESSAGE = 'If an account exists for this email, a reset code will be sent.';
const INVALID_CODE_MESSAGE = 'The code is incorrect or expired. Request a new code and try again.';

function normalizeEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new AuthError('Enter a valid email address.', 400);
  }
  return email;
}

function validateNewPassword(password) {
  if (typeof password !== 'string' || Buffer.byteLength(password, 'utf8') < 8 || Buffer.byteLength(password, 'utf8') > 72) {
    throw new AuthError('Password must be between 8 and 72 UTF-8 bytes.', 400);
  }
}

export async function requestPasswordReset(request, response) {
  if (!isMailConfigured()) {
    throw new AuthError('Password reset email is not configured on the server.', 503);
  }

  try {
    await verifyMailConnection();
  } catch (error) {
    console.error('Password reset SMTP connection failed:', error.message);
    throw new AuthError('Password reset email is temporarily unavailable. Please check the mail settings and try again.', 503);
  }

  const email = normalizeEmail(request.body?.email);
  const user = await User.findOne({ email });

  if (!user) {
    return response.status(202).json({ message: GENERIC_REQUEST_MESSAGE });
  }

  const now = new Date();
  const recentChallenge = await PasswordReset.findOne({
    userId: user._id,
    createdAt: { $gt: new Date(now.getTime() - OTP_REQUEST_COOLDOWN_MS) },
  });

  if (recentChallenge) {
    return response.status(202).json({ message: GENERIC_REQUEST_MESSAGE });
  }

  await PasswordReset.updateMany(
    { userId: user._id, usedAt: null },
    { $set: { usedAt: now } },
  );

  const code = generateOtp();
  const challenge = new PasswordReset({
    userId: user._id,
    codeHash: '',
    expiresAt: new Date(now.getTime() + OTP_LIFETIME_MS),
  });
  challenge.codeHash = hashOtp(challenge.id, code);
  await challenge.save();

  try {
    await sendPasswordResetCode(user.email, user.name, code);
  } catch (error) {
    challenge.usedAt = new Date();
    await challenge.save();
    console.error('Password reset email delivery failed:', error.message);
  }

  return response.status(202).json({ message: GENERIC_REQUEST_MESSAGE });
}

export async function verifyPasswordResetCode(request, response) {
  const email = normalizeEmail(request.body?.email);
  const code = typeof request.body?.code === 'string' ? request.body.code.trim() : '';

  if (!/^\d{6}$/.test(code)) {
    throw new AuthError(INVALID_CODE_MESSAGE, 400);
  }

  const user = await User.findOne({ email });
  if (!user) {
    throw new AuthError(INVALID_CODE_MESSAGE, 400);
  }

  const now = new Date();
  const challenge = await PasswordReset.findOne({
    userId: user._id,
    verifiedAt: null,
    usedAt: null,
    expiresAt: { $gt: now },
    attempts: { $lt: MAX_OTP_ATTEMPTS },
  })
    .sort({ createdAt: -1 })
    .select('+codeHash');

  if (!challenge || !hashesMatch(challenge.codeHash, hashOtp(challenge.id, code))) {
    if (challenge) {
      challenge.attempts += 1;
      await challenge.save();
    }
    throw new AuthError(INVALID_CODE_MESSAGE, 400);
  }

  challenge.verifiedAt = now;
  challenge.expiresAt = new Date(now.getTime() + passwordResetTokenTtlSeconds * 1000 + 1000);
  await challenge.save();

  return response.json({
    resetToken: createPasswordResetToken(user.id, challenge.id),
    expiresIn: passwordResetTokenTtlSeconds,
  });
}

export async function resetPassword(request, response) {
  const resetToken = typeof request.body?.resetToken === 'string' ? request.body.resetToken : '';
  const newPassword = request.body?.newPassword;
  validateNewPassword(newPassword);

  const payload = verifyPasswordResetToken(resetToken);
  if (!payload) {
    throw new AuthError('Password reset session is invalid or expired. Request a new code.', 400);
  }

  const now = new Date();
  const challenge = await PasswordReset.findOneAndUpdate(
    {
      _id: payload.jti,
      userId: payload.sub,
      verifiedAt: { $ne: null },
      usedAt: null,
      expiresAt: { $gt: now },
    },
    { $set: { usedAt: now } },
    { returnDocument: 'after' },
  );

  if (!challenge) {
    throw new AuthError('Password reset session is invalid or expired. Request a new code.', 400);
  }

  const passwordHash = await bcrypt.hash(newPassword, PASSWORD_HASH_ROUNDS);
  const updateResult = await User.updateOne(
    { _id: payload.sub },
    { $set: { passwordHash } },
  );

  if (updateResult.matchedCount !== 1) {
    throw new AuthError('Account not found.', 404);
  }

  await Promise.all([
    RefreshSession.updateMany(
      { userId: payload.sub, revokedAt: null },
      { $set: { revokedAt: now } },
    ),
    Notification.create({
      userId: payload.sub,
      title: 'Password updated',
      message: 'Your account password was updated successfully.',
    }).catch((error) => {
      console.error('Could not create the password update notification:', error.message);
    }),
  ]);

  return response.json({ message: 'Password updated. Please log in with your new password.' });
}
