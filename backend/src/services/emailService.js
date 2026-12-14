import nodemailer from 'nodemailer';
import otpEmail, { emailVerificationOtpEmail } from '../templates/otpEmail.js';

let cachedTransporter;
let cachedTransporterConfig;

function getTransporter() {
  const port = Number(process.env.SMTP_PORT) || 587;
  const secure = process.env.SMTP_SECURE === 'true';
  const config = [
    process.env.SMTP_HOST,
    port,
    secure,
    process.env.SMTP_USER,
    process.env.SMTP_PASS,
  ].join('\u0000');

  if (!cachedTransporter || config !== cachedTransporterConfig) {
    cachedTransporterConfig = config;
    cachedTransporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });
  }

  return cachedTransporter;
}

export function isMailConfigured() {
  return Boolean(
    process.env.SMTP_HOST
      && process.env.SMTP_USER
      && process.env.SMTP_PASS
      && process.env.MAIL_FROM,
  );
}

export async function verifyMailConnection() {
  if (!isMailConfigured()) {
    throw new Error('SMTP email settings are missing.');
  }

  await getTransporter().verify();
}

export async function sendPasswordResetCode(email, name, code) {
  if (!isMailConfigured()) {
    throw new Error('SMTP email settings are missing.');
  }

  await getTransporter().sendMail({
    from: process.env.MAIL_FROM,
    to: email,
    ...otpEmail(name, code),
  });
}

export async function sendEmailVerificationCode(email, name, code) {
  if (!isMailConfigured()) {
    throw new Error('SMTP email settings are missing.');
  }

  await getTransporter().sendMail({
    from: process.env.MAIL_FROM,
    to: email,
    ...emailVerificationOtpEmail(name, code),
  });
}
