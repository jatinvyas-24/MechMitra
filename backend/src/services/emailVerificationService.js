import EmailVerification from '../models/EmailVerification.js';
import PendingRegistration from '../models/PendingRegistration.js';
import User from '../models/User.js';
import { AuthError } from './authService.js';
import { isMailConfigured, sendEmailVerificationCode, verifyMailConnection } from './emailService.js';
import { generateOtp, hashOtp, hashesMatch } from './passwordResetService.js';

const OTP_LIFETIME_MS = 5 * 60 * 1000;
const OTP_REQUEST_COOLDOWN_MS = 60 * 1000;
const PENDING_REGISTRATION_LIFETIME_MS = 24 * 60 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const INVALID_CODE_MESSAGE = 'The verification code is incorrect or expired. Request a new code and try again.';

export async function ensureVerificationMailReady() {
  if (!isMailConfigured()) {
    throw new AuthError('Email verification is not configured on the server.', 503);
  }

  try {
    await verifyMailConnection();
  } catch (error) {
    console.error('Email verification SMTP connection failed:', error.message);
    throw new AuthError('Email verification is temporarily unavailable. Please try again later.', 503);
  }
}

export async function createPendingRegistration({ name, email, passwordHash, mobileNumber, mechanicProfile, existingUserId }) {
  const now = new Date();
  return PendingRegistration.create({
    name,
    email,
    passwordHash,
    mobileNumber,
    mechanicProfile,
    existingUserId,
    codeHash: 'pending',
    attempts: 0,
    codeSentAt: new Date(0),
    codeExpiresAt: new Date(0),
    deleteAt: new Date(now.getTime() + PENDING_REGISTRATION_LIFETIME_MS),
  });
}

export async function migrateLegacyUnverifiedUser(user) {
  let pending = await PendingRegistration.findOne({ email: user.email })
    .select('+passwordHash +codeHash');

  if (!pending) {
    pending = await createPendingRegistration(user);
  }

  await User.deleteOne({ _id: user._id, emailVerified: false });
  await EmailVerification.deleteMany({ userId: user._id });
  return pending;
}

export async function sendVerificationCode(pending) {
  const now = new Date();
  if (pending.codeSentAt.getTime() > now.getTime() - OTP_REQUEST_COOLDOWN_MS) {
    return false;
  }

  const code = generateOtp();
  pending.codeHash = hashOtp(pending.id, code);
  pending.attempts = 0;
  pending.codeSentAt = now;
  pending.codeExpiresAt = new Date(now.getTime() + OTP_LIFETIME_MS);
  pending.deleteAt = new Date(now.getTime() + PENDING_REGISTRATION_LIFETIME_MS);
  try {
    await pending.save();
  } catch (error) {
    if (error.name === 'VersionError') {
      throw new AuthError('A newer code was requested. Please check your email.', 409);
    }
    throw error;
  }

  try {
    await sendEmailVerificationCode(pending.email, pending.name, code);
  } catch (error) {
    await PendingRegistration.updateOne(
      { _id: pending._id, codeHash: pending.codeHash },
      { $set: { codeExpiresAt: new Date(0), codeSentAt: new Date(0) } },
    );
    console.error('Email verification message delivery failed:', error.message);
    throw new AuthError('Could not send the verification code. Please try again later.', 503);
  }

  return true;
}

export async function consumeVerificationCode(pending, value) {
  const code = typeof value === 'string' ? value.trim() : '';
  const now = new Date();
  if (!pending || !/^\d{6}$/.test(code) || pending.codeExpiresAt <= now
    || pending.deleteAt <= now || pending.attempts >= MAX_OTP_ATTEMPTS) {
    throw new AuthError(INVALID_CODE_MESSAGE, 400);
  }

  // Match the exact challenge so an old code cannot consume a resend or be used twice.
  const challenge = {
    _id: pending._id,
    codeHash: pending.codeHash,
    codeExpiresAt: { $gt: now },
    attempts: { $lt: MAX_OTP_ATTEMPTS },
  };
  const valid = hashesMatch(pending.codeHash, hashOtp(pending.id, code));
  const result = await PendingRegistration.updateOne(challenge, valid
    ? { $set: { codeExpiresAt: new Date(0) }, $inc: { __v: 1 } }
    : { $inc: { attempts: 1 } });
  if (!valid || result.matchedCount !== 1) throw new AuthError(INVALID_CODE_MESSAGE, 400);
}
