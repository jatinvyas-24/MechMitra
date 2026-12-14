import Notification from '../models/Notification.js';
import PendingRegistration from '../models/PendingRegistration.js';
import User from '../models/User.js';
import { AuthError } from '../services/authService.js';
import {
  consumeVerificationCode,
  ensureVerificationMailReady,
  migrateLegacyUnverifiedUser,
  sendVerificationCode,
} from '../services/emailVerificationService.js';

const GENERIC_RESEND_MESSAGE = 'If this account needs email verification, a code will be sent.';

function normalizeEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new AuthError('Enter a valid email address.', 400);
  }
  return email;
}

export function verifyEmail(request, response) {
  return verifySignup(request, response, false);
}

export function verifyMechanicEmail(request, response) {
  return verifySignup(request, response, true);
}

function signupFilter(email, mechanic) {
  return {
    email,
    existingUserId: { $exists: false },
    mechanicProfile: { $exists: mechanic },
  };
}

async function verifySignup(request, response, mechanic) {
  const email = normalizeEmail(request.body?.email);
  const pending = await PendingRegistration.findOne(signupFilter(email, mechanic))
    .select('+passwordHash +codeHash');
  await consumeVerificationCode(pending, request.body?.code);

  let user;
  try {
    user = await User.create({
      name: pending.name,
      email: pending.email,
      passwordHash: pending.passwordHash,
      mobileNumber: pending.mobileNumber,
      mechanicProfile: pending.mechanicProfile,
      emailVerified: true,
    });
  } catch (error) {
    if (error.code !== 11000) throw error;
    user = await User.findOne({ email });
    if (!user?.emailVerified) throw error;
  }

  await PendingRegistration.deleteOne({ _id: pending._id });

  await Notification.create({
    userId: user._id,
    title: 'Welcome to MechMitra',
    message: 'Your email is verified and your account is ready to use.',
  }).catch((error) => {
    console.error('Could not create the welcome notification:', error.message);
  });

  return response.json({ message: 'Email verified successfully.' });
}

export function resendEmailVerification(request, response) {
  return resendSignup(request, response, false);
}

export function resendMechanicVerification(request, response) {
  return resendSignup(request, response, true);
}

async function resendSignup(request, response, mechanic) {
  const email = normalizeEmail(request.body?.email);
  await ensureVerificationMailReady();

  let pending = await PendingRegistration.findOne(signupFilter(email, mechanic))
    .select('+passwordHash +codeHash');

  if (!pending) {
    const legacyUser = await User.findOne({ email }).select('+passwordHash');
    if (legacyUser && !legacyUser.emailVerified && Boolean(legacyUser.mechanicProfile) === mechanic) {
      pending = await migrateLegacyUnverifiedUser(legacyUser);
    }
  }

  if (pending) {
    await sendVerificationCode(pending);
  }

  return response.status(202).json({ message: GENERIC_RESEND_MESSAGE });
}

export async function resendMechanicProfileVerification(request, response) {
  const pending = await PendingRegistration.findOne({ existingUserId: request.auth.userId }).select('+codeHash');
  if (pending?.mechanicProfile) {
    await ensureVerificationMailReady();
    await sendVerificationCode(pending);
  }
  return response.status(202).json({ message: GENERIC_RESEND_MESSAGE });
}
