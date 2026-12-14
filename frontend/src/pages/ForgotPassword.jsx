import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import logo from '../assets/mechmitra-logo.jpeg';
import { apiRequest } from '../auth/authApi';

function ForgotPassword() {
  const [step, setStep] = useState('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [feedback, setFeedback] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    if (!showSuccess) return undefined;

    const redirectTimer = window.setTimeout(() => {
      navigate('/login', { replace: true });
    }, 1200);

    return () => window.clearTimeout(redirectTimer);
  }, [showSuccess, navigate]);

  async function handleRequestCode(event) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const submittedEmail = String(formData.get('email') || '').trim();

    setFeedback(null);
    setIsSubmitting(true);
    try {
      const result = await apiRequest('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: submittedEmail }),
      });
      setEmail(submittedEmail);
      setFeedback({ type: 'success', message: result.message });
      setStep('code');
    } catch (error) {
      setFeedback({ type: 'error', message: error.message });
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleVerifyCode(event) {
    event.preventDefault();
    setFeedback(null);
    setIsSubmitting(true);
    try {
      const result = await apiRequest('/api/auth/verify-reset-code', {
        method: 'POST',
        body: JSON.stringify({ email, code }),
      });
      setResetToken(result.resetToken);
      setStep('password');
    } catch (error) {
      setFeedback({ type: 'error', message: error.message });
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleUpdatePassword(event) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const newPassword = String(formData.get('newPassword') || '');
    const confirmPassword = String(formData.get('confirmPassword') || '');

    if (newPassword !== confirmPassword) {
      setFeedback({ type: 'error', message: 'The passwords do not match.' });
      return;
    }

    setFeedback(null);
    setIsSubmitting(true);
    try {
      await apiRequest('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ resetToken, newPassword }),
      });
      setShowSuccess(true);
    } catch (error) {
      setFeedback({ type: 'error', message: error.message });
    } finally {
      setIsSubmitting(false);
    }
  }

  const title = step === 'email'
    ? 'Forgot password?'
    : step === 'code'
      ? 'Verify your email'
      : 'Create a new password';
  const description = step === 'email'
    ? 'Enter your account email and we will send you a reset code.'
    : step === 'code'
      ? `Enter the six-digit code sent to ${email}.`
      : 'Choose a new password for your account.';

  return (
    <main className="min-h-screen overflow-x-hidden bg-slate-50 text-slate-900">
      <section className="relative flex min-h-dvh items-start justify-center bg-[#eef4f8] px-4 pb-8 pt-20 sm:items-center sm:px-10 sm:py-12">
        <Link
          to="/login"
          aria-label="Back to login"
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
              <h1 className="text-2xl font-extrabold text-slate-900">{title}</h1>
              <p className="mt-2 text-sm text-slate-600">{description}</p>
            </div>

            {step === 'email' && (
              <form className="mt-7 space-y-5" onSubmit={handleRequestCode}>
                <label className="block">
                  <span className="text-sm font-bold text-slate-700">Email address</span>
                  <input
                    type="email"
                    name="email"
                    autoComplete="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    required
                    className="mt-2 h-12 w-full rounded-lg border border-slate-200 px-4 text-sm text-slate-900 outline-none transition focus:border-cyan-600 focus:ring-4 focus:ring-cyan-100"
                    placeholder="you@example.com"
                  />
                </label>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex min-h-12 w-full items-center justify-center rounded-lg bg-amber-400 px-5 text-sm font-extrabold text-slate-950 transition hover:bg-amber-500 disabled:cursor-wait disabled:opacity-70"
                >
                  {isSubmitting ? 'Sending code...' : 'Send reset code'}
                </button>
              </form>
            )}

            {step === 'code' && (
              <form className="mt-7 space-y-5" onSubmit={handleVerifyCode}>
                <label className="block">
                  <span className="text-sm font-bold text-slate-700">6-digit code</span>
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
                  disabled={isSubmitting || code.length !== 6}
                  className="flex min-h-12 w-full items-center justify-center rounded-lg bg-amber-400 px-5 text-sm font-extrabold text-slate-950 transition hover:bg-amber-500 disabled:cursor-wait disabled:opacity-70"
                >
                  {isSubmitting ? 'Verifying code...' : 'Verify code'}
                </button>
                <button
                  type="button"
                  onClick={() => { setStep('email'); setCode(''); setFeedback(null); }}
                  className="w-full text-sm font-bold text-cyan-700 hover:text-cyan-900"
                >
                  Use a different email
                </button>
              </form>
            )}

            {step === 'password' && (
              <form className="mt-7 space-y-5" onSubmit={handleUpdatePassword}>
                <label className="block">
                  <span className="text-sm font-bold text-slate-700">New password</span>
                  <input
                    type="password"
                    name="newPassword"
                    autoComplete="new-password"
                    minLength={8}
                    maxLength={72}
                    required
                    className="mt-2 h-12 w-full rounded-lg border border-slate-200 px-4 text-sm text-slate-900 outline-none transition focus:border-cyan-600 focus:ring-4 focus:ring-cyan-100"
                    placeholder="At least 8 characters"
                  />
                </label>
                <label className="block">
                  <span className="text-sm font-bold text-slate-700">Confirm password</span>
                  <input
                    type="password"
                    name="confirmPassword"
                    autoComplete="new-password"
                    minLength={8}
                    maxLength={72}
                    required
                    className="mt-2 h-12 w-full rounded-lg border border-slate-200 px-4 text-sm text-slate-900 outline-none transition focus:border-cyan-600 focus:ring-4 focus:ring-cyan-100"
                    placeholder="Re-enter your password"
                  />
                </label>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex min-h-12 w-full items-center justify-center rounded-lg bg-amber-400 px-5 text-sm font-extrabold text-slate-950 transition hover:bg-amber-500 disabled:cursor-wait disabled:opacity-70"
                >
                  {isSubmitting ? 'Updating password...' : 'Update password'}
                </button>
              </form>
            )}

            {feedback && (
              <p
                role={feedback.type === 'error' ? 'alert' : 'status'}
                className={`mt-4 rounded-lg border px-4 py-3 text-sm font-semibold ${feedback.type === 'error' ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-cyan-200 bg-cyan-50 text-cyan-800'}`}
              >
                {feedback.message}
              </p>
            )}

            <p className="mt-auto pt-6 text-center text-sm text-slate-500">
              Remembered your password? <Link to="/login" className="font-extrabold text-cyan-700 hover:text-cyan-900">Login</Link>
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
          <h2 className="text-2xl font-extrabold text-slate-900">
            Password updated successfully.
          </h2>
        </div>
      )}
    </main>
  );
}

export default ForgotPassword;
