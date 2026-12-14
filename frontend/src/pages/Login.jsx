import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AccountFields, AuthCard, AuthSubmit } from "../components/AuthForm";
import { useAuth } from "../auth/useAuth";

const REMEMBERED_EMAIL_KEY = "mechmitraRememberedEmail";

function getRememberedEmail() {
  try {
    return window.localStorage.getItem(REMEMBERED_EMAIL_KEY) || "";
  } catch {
    return "";
  }
}

function saveRememberedEmail(email) {
  try {
    if (email) {
      window.localStorage.setItem(REMEMBERED_EMAIL_KEY, email);
    } else {
      window.localStorage.removeItem(REMEMBERED_EMAIL_KEY);
    }
  } catch {
    // The login session still works if browser storage is unavailable.
  }
}

function Login({ mode }) {
  const isSignup = mode === "signup";
  const isMechanicLogin = mode === "mechanic-login";
  const [feedback, setFeedback] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successScreen, setSuccessScreen] = useState(null);
  const [email, setEmail] = useState(() => (isSignup ? "" : getRememberedEmail()));
  const [rememberMe, setRememberMe] = useState(() => !isSignup && Boolean(getRememberedEmail()));
  const { login, register } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const visibleFeedback = feedback || (
    location.state?.notice
      ? { type: "success", message: location.state.notice }
      : null
  );

  useEffect(() => {
    if (!successScreen) return undefined;

    const redirectTimer = window.setTimeout(() => {
      navigate(successScreen.redirectTo, {
        replace: true,
        ...(successScreen.locationState ? { state: successScreen.locationState } : {}),
      });
    }, 1500);

    return () => window.clearTimeout(redirectTimer);
  }, [successScreen, navigate]);

  async function handleSubmit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const email = formData.get("email");
    const password = formData.get("password");

    setFeedback(null);
    setIsSubmitting(true);

    try {
      if (isSignup) {
        const result = await register({
            name: formData.get("name"),
            email,
            password,
          });

        form.reset();
        navigate("/verify-email", {
          replace: true,
          state: { email: result.email, codeSentAt: Date.now() },
        });
        return;
      }

      const user = await login({
        email,
        password,
        rememberMe: formData.get("rememberMe") === "on",
      }, isMechanicLogin ? "mechanic" : "customer");
      saveRememberedEmail(formData.get("rememberMe") === "on" ? String(email) : "");
      form.reset();
      // App routes mechanic sessions directly to their dashboard.
      if (user.mechanicProfile) return;

      setFeedback(null);
      const from = location.state?.from;
      setSuccessScreen({
        message: `Welcome, ${user.name}`,
        redirectTo: from === "/request" || from === "/mechanic/signup" ? from : "/",
        locationState: from === "/request" ? { service: location.state.service } : undefined,
      });
    } catch (error) {
      setFeedback({
        type: "error",
        message: error instanceof TypeError
          ? "Could not reach the backend. Make sure the API is running and try again."
          : error.message,
        needsVerification: error.status === 403,
        email,
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <>
      <AuthCard>
        {isMechanicLogin && <h1 className="mt-6 text-center text-2xl font-extrabold">Mechanic Login</h1>}
        <form className="mt-7 space-y-5" onSubmit={handleSubmit}>
          <AccountFields
            isSignup={isSignup}
            email={email}
            onEmailChange={(event) => setEmail(event.target.value)}
          />

          {!isSignup && (
            <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
              <label className="inline-flex items-center gap-2 font-semibold text-slate-600">
                <input
                  type="checkbox"
                  name="rememberMe"
                  checked={rememberMe}
                  onChange={(event) => setRememberMe(event.target.checked)}
                  className="size-4 rounded border-slate-300 accent-cyan-700"
                />
                Remember me
              </label>
              <Link to="/forgot-password" className="font-bold text-cyan-700 hover:text-cyan-900">
                Forgot password?
              </Link>
            </div>
          )}

          <AuthSubmit disabled={isSubmitting || Boolean(successScreen)}>
            {isSubmitting
              ? (isSignup ? "Creating account..." : "Signing in...")
              : (isSignup ? "Create Account" : "Login")}
          </AuthSubmit>
        </form>

        {visibleFeedback && (
          <p
            role={visibleFeedback.type === "error" ? "alert" : "status"}
            className={`mt-4 rounded-lg border px-4 py-3 text-sm font-semibold ${
              visibleFeedback.type === "error"
                ? "border-rose-200 bg-rose-50 text-rose-800"
                : "border-cyan-200 bg-cyan-50 text-cyan-800"
            }`}
          >
            {visibleFeedback.message}
            {feedback?.needsVerification && (
              <>
                {" "}
                <Link
                  to="/verify-email"
                  state={{ email: feedback.email, mechanicSignup: isMechanicLogin }}
                  className="font-extrabold underline"
                >
                  Verify your email
                </Link>
              </>
            )}
          </p>
        )}

        <p className="mt-6 text-center text-sm text-slate-500">
          {isSignup ? "Already have an account?" : "New to MechMitra?"}{" "}
          <button
            type="button"
            onClick={() => {
              setFeedback(null);
              navigate(isSignup ? "/login" : isMechanicLogin ? "/mechanic/signup" : "/register");
            }}
            className="font-extrabold text-cyan-700 hover:text-cyan-900"
          >
            {isSignup ? "Login" : isMechanicLogin ? "Join as a Mechanic" : "Create one"}
          </button>
        </p>
      </AuthCard>

      {successScreen && (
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
            {successScreen.message}
          </h2>
        </div>
      )}
    </>
  );
}

export default Login;
