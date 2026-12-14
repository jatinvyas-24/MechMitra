import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import logo from '../assets/mechmitra-logo.jpeg';
import { apiRequest } from '../auth/authApi';
import { useAuth } from '../auth/useAuth';

const RESEND_COOLDOWN_SECONDS = 60;

function VerifyEmail() {
  const location = useLocation();
  const navigate = useNavigate();
  const { authenticatedRequest, updateUser } = useAuth();
  const mechanicSignup = location.state?.mechanicSignup;
  const existingAccount = mechanicSignup && location.state?.existingAccount;
  const loginPath = mechanicSignup ? '/mechanic/login' : '/login';
  const base = existingAccount ? '/api/auth/mechanic-profile' : mechanicSignup ? '/api/auth/mechanic' : '/api/auth';
  const request = existingAccount ? authenticatedRequest : apiRequest;
  const [email, setEmail] = useState(location.state?.email || '');
  const [code, setCode] = useState('');
  const [feedback, setFeedback] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const [resendSeconds, setResendSeconds] = useState(() => {
    const sentAt = Number(location.state?.codeSentAt);
    if (!sentAt) return 0;
    return Math.max(0, Math.ceil((sentAt + RESEND_COOLDOWN_SECONDS * 1000 - Date.now()) / 1000));
  });

  useEffect(() => {
    if (resendSeconds <= 0) return undefined;
    const timer = window.setTimeout(() => setResendSeconds((seconds) => Math.max(0, seconds - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [resendSeconds]);

  useEffect(() => {
    if (!showSuccess) return undefined;
    const redirectTimer = window.setTimeout(() => navigate(loginPath, { replace: true }), 1500);
    return () => window.clearTimeout(redirectTimer);
  }, [showSuccess, navigate, loginPath]);

  async function handleVerify(event) {
    event.preventDefault();
    setFeedback(null);
    setIsSubmitting(true);

    try {
      const result = await request(base + '/verify-email', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), code }),
      });
      if (existingAccount) {
        updateUser(result.user);
      } else {
        setShowSuccess(true);
      }
    } catch (error) {
      setFeedback({ type: 'error', message: error.message });
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleResend() {
    setFeedback(null);
    setIsResending(true);

    try {
      const result = await request(base + '/resend-verification', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim() }),
      });
      setFeedback({ type: 'success', message: result.message });
      setResendSeconds(RESEND_COOLDOWN_SECONDS);
    } catch (error) {
      setFeedback({ type: 'error', message: error.message });
    } finally {
      setIsResending(false);
    }
  }

  return (
    <main className="min-h-screen overflow-x-hidden bg-slate-50 text-slate-900">
      <section className="relative flex min-h-dvh items-start justify-center bg-[#eef4f8] px-4 pb-8 pt-20 sm:items-center sm:px-10 sm:py-12">
        <Link
          to={mechanicSignup ? '/mechanic/signup' : '/register'}
          aria-label="Back to account creation"
          className="absolute left-4 top-4 flex size-10 items-center justify-center rounded-lg bg-white text-2xl font-extrabold text-[#103a5a] shadow-sm ring-1 ring-slate-200 transition hover:bg-slate-50 sm:left-8 sm:top-8 sm:size-11"
        >
          &larr;
        </Link>

        <div className="mx-auto flex w-full max-w-[1440px] items-center justify-center">
          <div className="flex min-h-[500px] w-full max-w-[560px] flex-col justify-start rounded-lg bg-white p-5 shadow-xl ring-1 ring-slate-200 sm:min-h-[540px] sm:p-7">
            <Link to="/" className="mx-auto flex w-fit flex-col items-center gap-3 text-center text-lg font-extrabold text-[#142139]">
              <span className="block size-16 overflow-hidden rounded-lg bg-white shadow-sm ring-1 ring-slate-100">
                <img src={logo} alt="" className="h-full w-full object-cover" />
              </span>
              <span>MechMitra</span>
            </Link>

            <div className="mt-8 text-center">
              <h1 className="text-2xl font-extrabold text-slate-900">Verify your email</h1>
              <p className="mt-2 text-sm text-slate-600">
                Enter the six-digit code we sent to finish creating your {mechanicSignup ? 'mechanic profile' : 'account'}.
              </p>
            </div>

            <form className="mt-7 space-y-5" onSubmit={handleVerify}>
              <label className="block">
                <span className="text-sm font-bold text-slate-700">Email address</span>
                <input
                  type="email"
                  name="email"
                  autoComplete="email"
                  value={email}
                  readOnly={Boolean(existingAccount)}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                  className="mt-2 h-12 w-full rounded-lg border border-slate-200 px-4 text-sm text-slate-900 outline-none transition focus:border-cyan-600 focus:ring-4 focus:ring-cyan-100"
                  placeholder="you@example.com"
                />
              </label>

              <label className="block">
                <span className="text-sm font-bold text-slate-700">6-digit verification code</span>
                <input
                  type="text"
                  name="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                  required
                  className="mt-2 h-12 w-full rounded-lg border border-slate-200 px-4 text-center text-lg font-bold tracking-[0.5em] text-slate-900 outline-none transition focus:border-cyan-600 focus:ring-4 focus:ring-cyan-100"
                  placeholder="000000"
                />
              </label>

              <button
                type="submit"
                disabled={isSubmitting || isResending || code.length !== 6}
                className="flex min-h-12 w-full items-center justify-center rounded-lg bg-amber-400 px-5 text-sm font-extrabold text-slate-950 transition hover:bg-amber-500 disabled:cursor-wait disabled:opacity-70"
              >
                {isSubmitting ? 'Verifying email...' : 'Verify email'}
              </button>

              <button
                type="button"
                onClick={handleResend}
                disabled={isResending || isSubmitting || resendSeconds > 0 || !email.trim()}
                className="w-full text-sm font-bold text-cyan-700 hover:text-cyan-900 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isResending
                  ? 'Sending code...'
                  : resendSeconds > 0
                    ? `Resend code in ${resendSeconds}s`
                    : 'Resend verification code'}
              </button>
            </form>

            {feedback && (
              <p
                role={feedback.type === 'error' ? 'alert' : 'status'}
                className={`mt-4 rounded-lg border px-4 py-3 text-sm font-semibold ${feedback.type === 'error' ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-cyan-200 bg-cyan-50 text-cyan-800'}`}
              >
                {feedback.message}
              </p>
            )}

            <p className="mt-auto pt-6 text-center text-sm text-slate-500">
              Already verified? <Link to={loginPath} className="font-extrabold text-cyan-700 hover:text-cyan-900">Login</Link>
            </p>
          </div>
        </div>
      </section>

      {showSuccess && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-5 bg-white px-4"
          role="status"
          aria-live="polite"
        >
          <span className="login-success-mark flex size-20 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="size-12">
              <path
                className="login-success-check"
                d="m5 12.5 4.5 4.5L19 7"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <h2 className="text-2xl font-extrabold text-slate-900">Account created successfully</h2>
        </div>
      )}
    </main>
  );
}

export default VerifyEmail;
