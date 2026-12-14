import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/useAuth";
import { AccountFields, AuthCard, AuthField, AuthSubmit } from "../components/AuthForm";

function MechanicSignup() {
  const { user, register, authenticatedRequest } = useAuth();
  const navigate = useNavigate();
  const [showDetails, setShowDetails] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const detailsStep = Boolean(user) || showDetails;
  const stepHeading = useRef(null);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
    stepHeading.current?.focus({ preventScroll: true });
  }, [detailsStep]);

  async function handleSubmit(event) {
    event.preventDefault();
    if (isSubmitting) return;
    setError("");

    const form = event.currentTarget;
    const data = new FormData(form);
    if (!detailsStep) {
      if (new TextEncoder().encode(data.get("password")).length > 72) {
        setError("Your password is too long. Please use a shorter password.");
        return;
      }
      setShowDetails(true);
      return;
    }

    const mobileNumber = data.get("mobileNumber").trim();
    const digits = mobileNumber.replace(/\D/g, "");
    if (!/^\+?[0-9 ()-]+$/.test(mobileNumber) || digits.length < 7 || digits.length > 15) {
      setError("Enter a mobile number with 7 to 15 digits.");
      form.elements.mobileNumber.focus();
      return;
    }

    const vehicleTypes = data.getAll("vehicleTypes");
    if (!vehicleTypes.length) {
      setError("Select at least one vehicle type.");
      form.elements.vehicleTypes[0].focus();
      return;
    }

    const details = {
      mobileNumber,
      mechanicProfile: {
        serviceArea: data.get("serviceArea").trim(),
        workshopName: data.get("workshopName").trim(),
        vehicleTypes,
      },
    };

    setIsSubmitting(true);
    try {
      const result = user
        ? await authenticatedRequest("/api/auth/mechanic-profile", {
          method: "POST",
          body: JSON.stringify(details),
        })
        : await register({
          name: data.get("name").trim(),
          email: data.get("email").trim(),
          password: data.get("password"),
          ...details,
        }, "mechanic");
      navigate("/verify-email", {
        replace: true,
        state: { email: result.email, codeSentAt: Date.now(), mechanicSignup: true, existingAccount: Boolean(user) },
      });
      window.scrollTo({ top: 0, behavior: "instant" });
    } catch (err) {
      setError(err instanceof TypeError ? "Could not reach MechMitra. Please try again." : err.message);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthCard>
      <div ref={stepHeading} tabIndex={-1} className="mt-6 text-center outline-none">
        <h1 className="text-2xl font-extrabold">Join as a Mechanic</h1>
        <p className="mt-1 break-words text-sm text-slate-500">
          {user ? "Signed in as " + user.email : detailsStep ? "Step 2 of 2 · Service details" : "Step 1 of 2 · Account details"}
        </p>
      </div>

      <form className="mt-7 space-y-5" onSubmit={handleSubmit} onChange={() => setError("")}>
        {!user && (
          <div hidden={detailsStep} className="space-y-5">
            <AccountFields isSignup />
          </div>
        )}
        <fieldset hidden={!detailsStep} disabled={!detailsStep} className="min-w-0 space-y-5">
          <AuthField label="Mobile number" type="tel" name="mobileNumber" autoComplete="tel"
            required maxLength={30} defaultValue={user?.mobileNumber} placeholder="Enter your mobile number" />
          <AuthField label="Service area" name="serviceArea" required maxLength={120}
            pattern=".*\S.*" placeholder="Enter your locality or city" />
          <AuthField label="Workshop name (optional)" name="workshopName" autoComplete="organization"
            maxLength={100} placeholder="Enter your workshop name" />
          <fieldset>
            <legend className="text-sm font-bold text-slate-700">
              Vehicles you repair <span className="font-normal text-slate-500">(select one or both)</span>
            </legend>
            <div className="mt-2 grid grid-cols-2 gap-3">
              {["Bike", "Car"].map((type) => (
                <label key={type} className="flex h-12 cursor-pointer items-center gap-3 rounded-lg border border-slate-200 px-4 text-sm font-semibold text-slate-700 transition hover:border-cyan-600 has-checked:border-cyan-600 has-checked:bg-cyan-50 has-checked:text-cyan-800">
                  <input type="checkbox" name="vehicleTypes" value={type} className="size-4 accent-cyan-700" />
                  {type}
                </label>
              ))}
            </div>
          </fieldset>
        </fieldset>
        {error && (
          <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800">
            {error}
          </p>
        )}
        <AuthSubmit disabled={isSubmitting}>
          {isSubmitting ? "Sending code..." : detailsStep ? "Send verification code" : "Continue"}
        </AuthSubmit>
      </form>

      {!user && (
        <div className="mt-6 space-y-3 text-center text-sm text-slate-500">
          {detailsStep && (
            <button type="button" disabled={isSubmitting} className="font-bold text-cyan-700 hover:text-cyan-900"
              onClick={() => { setShowDetails(false); setError(""); }}>
              &larr; Edit account details
            </button>
          )}
          <p>
            Already a mechanic?{" "}
            <Link to="/mechanic/login" className="font-extrabold text-cyan-700 hover:text-cyan-900">
              Login
            </Link>
          </p>
          <p>
            Have a customer account?{" "}
            <Link to="/login" state={{ from: "/mechanic/signup" }} className="font-extrabold text-cyan-700 hover:text-cyan-900">
              Sign in to join
            </Link>
          </p>
        </div>
      )}
    </AuthCard>
  );
}

export default MechanicSignup;
