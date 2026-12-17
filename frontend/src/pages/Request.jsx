import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../auth/useAuth";
import { useRepairs } from "../repairs/useRepairs";
import { prepareSubmission } from "../repairs/repairSubmission";
import CustomerRepair from "../repairs/CustomerRepair";
import Footer from "../components/Footer";
import Navbar from "../components/Navbar";

const problems = [
  "Tyre Puncture", "Engine Problem", "Battery Issue", "Starting Problem",
  "Brake Problem", "Electrical Issue", "Fuel Issue", "Vehicle Breakdown", "Other",
];

const vehicles = [
  { label: "Bike", icon: "bike" },
  { label: "Car", icon: "car" },
];

const preferences = [
  { label: "Normal", icon: "clock", detail: "Standard mechanic assistance." },
  { label: "Urgent", icon: "bolt", detail: "Immediate assistance needed." },
];

const icons = {
  bike: (
    <>
      <circle cx="5" cy="16.5" r="3.5" />
      <circle cx="19" cy="16.5" r="3.5" />
      <path d="M19 16.5 15 5h-3m4 3h2l1 2h-2M3 9l6 1 2-2h5M5 16.5h6l4.5-7M9 10l2 6.5" />
    </>
  ),
  car: (
    <>
      <path d="m4 11 1.8-5A1.5 1.5 0 0 1 7.2 5h9.6a1.5 1.5 0 0 1 1.4 1l1.8 5M2 10l2 1h16l2-1M4 11l-1 2v6a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1v-1h10v1a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1v-6l-1-2M6 14.5h2m8 0h2" />
    </>
  ),
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  bolt: <path d="M13.5 2 4 14h7l-.5 8L20 10h-7l.5-8Z" />,
  down: <path d="m6 9 6 6 6-6" />,
  upload: <path d="M6 17a5 5 0 0 1-.7-9.9A7 7 0 0 1 18.5 9a4.5 4.5 0 0 1 .5 8.9M12 21V10m-4 4 4-4 4 4" />,
  remove: <path d="m6 6 12 12M6 18 18 6" />,
  pin: <><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" /><circle cx="12" cy="10" r="2.8" /></>,
  refresh: <path d="M20 4v6h-6M4 20v-6h6m10-4a8.3 8.3 0 0 0-15-3m-1 7a8.3 8.3 0 0 0 15 3" />,
  check: <><circle cx="12" cy="12" r="9" /><path d="m8 12 2.5 2.5L16 9" /></>,
  search: <><circle cx="10.5" cy="10.5" r="7.5" /><path d="m16 16 5 5" /></>,
};

function Icon({ name, className = "size-5" }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className}>
      {icons[name]}
    </svg>
  );
}

const labelClass = "mb-2.5 block text-[15px] font-bold text-[#142139]";
const inputClass = "block w-full rounded-xl border border-slate-300 bg-white px-4 text-base outline-none transition placeholder:text-slate-500 focus:border-cyan-600 focus:ring-4 focus:ring-cyan-100 aria-invalid:border-rose-500 sm:text-sm";
const requiredMark = <span aria-hidden="true" className="text-rose-600">*</span>;
const optionalMark = <span className="ml-1 text-sm font-normal text-slate-500">(optional)</span>;

function FieldError({ id, message }) {
  return <p id={id} role="alert" className="mt-2 text-sm text-rose-700 empty:hidden">{message}</p>;
}

function ChoiceGroup({ title, name, options, defaultValue, error }) {
  return (
    <fieldset>
      <legend className={labelClass}>{title} {requiredMark}</legend>
      <div className={`grid gap-3 ${name === "vehicleType" ? "grid-cols-2" : "sm:grid-cols-2"}`}>
        {options.map(({ label, icon, detail }) => {
          const urgent = label === "Urgent";
          return (
            <label
              key={label}
              className={`flex cursor-pointer items-center gap-2 rounded-xl border px-2.5 py-4 transition-colors has-focus-visible:ring-4 has-focus-visible:ring-cyan-100 min-[375px]:gap-3 min-[375px]:px-3 sm:gap-3.5 sm:px-5
                ${error ? "border-rose-400" : "border-slate-200"}
                ${urgent
                  ? "hover:border-orange-300 has-checked:border-orange-500 has-checked:bg-orange-50"
                  : "hover:border-cyan-400 has-checked:border-cyan-600 has-checked:bg-cyan-50/70"}`}
            >
              <Icon name={icon} className={`shrink-0 ${detail ? "size-6" : "size-7 sm:size-9"} ${urgent ? "text-orange-600" : "text-cyan-700"}`} />
              <span className="flex-1">
                <span className="block font-bold text-[#103a5a]">{label}</span>
                {detail && <span className="mt-0.5 block text-xs leading-5 text-slate-600 sm:text-[13px]">{detail}</span>}
              </span>
              <input
                type="radio" name={name} value={label} defaultChecked={label === defaultValue} required
                aria-invalid={Boolean(error)} aria-describedby={error ? `${name}-error` : undefined}
                className={`size-[18px] shrink-0 cursor-pointer ${urgent ? "accent-orange-600" : "accent-cyan-700"}`}
              />
            </label>
          );
        })}
      </div>
      <FieldError id={`${name}-error`} message={error} />
    </fieldset>
  );
}

function ImagePreview({ file, onRemove }) {
  const image = useRef(null);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  return (
    <div className="relative aspect-square w-full max-w-24">
      <img ref={image} alt={file.name} onError={() => onRemove("This image could not be opened. Choose another file.")}
        className="size-full rounded-xl border border-slate-200 object-cover" />
      <button type="button" aria-label={`Remove ${file.name}`} onClick={() => onRemove()}
        className="absolute right-1 top-1 grid size-7 cursor-pointer place-items-center rounded-full bg-slate-900/80 text-white hover:bg-slate-950">
        <Icon name="remove" className="size-4" />
      </button>
    </div>
  );
}

const maxImages = 3;
const maxImageBytes = 5 * 1024 * 1024;

async function preparePhoto(file) {
  const photo = await createImageBitmap(file);
  const scale = Math.min(1, 1100 / Math.max(photo.width, photo.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(photo.width * scale));
  canvas.height = Math.max(1, Math.round(photo.height * scale));
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(photo, 0, 0, canvas.width, canvas.height);
  photo.close();
  return canvas.toDataURL("image/jpeg", 0.78);
}

function ImageUpload({ files, setFiles }) {
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");

  function addFiles(selection) {
    const next = [...files];
    let message = "";
    for (const file of selection) {
      if (next.length >= maxImages) {
        message = "You can add up to 3 images. Remove one to add another.";
        break;
      }
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
        message = "Choose JPG, JPEG, PNG or WebP images only.";
      } else if (file.size > maxImageBytes) {
        message = "Each image must be 5 MB or smaller.";
      } else if (next.some((item) => item.name === file.name && item.size === file.size && item.lastModified === file.lastModified)) {
        message = "This image is already selected.";
      } else {
        next.push(file);
      }
    }
    setFiles(next);
    setError(message);
  }

  return (
    <div>
      <label className={labelClass} htmlFor="images">Upload Images {optionalMark}</label>
      <label
        className={`flex cursor-pointer flex-col items-center rounded-xl border-2 border-dashed px-3 py-5 text-center transition-colors hover:border-cyan-500 has-focus-visible:ring-4 has-focus-visible:ring-cyan-100
          ${dragging ? "border-cyan-600 bg-cyan-50" : "border-slate-300 bg-slate-50/70"}`}
        onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          addFiles(event.dataTransfer.files);
        }}
      >
        <input
          id="images" type="file" multiple accept="image/jpeg,image/png,image/webp" className="sr-only"
          aria-describedby="image-hint image-error"
          onChange={(event) => {
            addFiles(event.target.files);
            event.target.value = "";
          }}
        />
        <Icon name="upload" className="pointer-events-none mb-2 size-7 text-cyan-700" />
        <span className="pointer-events-none text-balance text-sm font-medium text-slate-700">
          Drag and drop images <span className="whitespace-nowrap">or <span className="font-bold text-cyan-700 underline underline-offset-2">browse files</span></span>
        </span>
        <span id="image-hint" className="pointer-events-none mt-1.5 text-xs leading-5 text-slate-500">
          JPG, JPEG, PNG or WebP
          <span className="hidden sm:inline"> · </span>
          <span className="block sm:inline">Up to {maxImages} images, 5 MB each</span>
        </span>
      </label>
      <FieldError id="image-error" message={error} />
      {files.length > 0 && (
        <div className="mt-3 flex gap-3">
          {files.map((file) => (
            <ImagePreview
              key={`${file.name}-${file.size}-${file.lastModified}`} file={file}
              onRemove={(message = "") => {
                setFiles((current) => current.filter((item) => item !== file));
                setError(message);
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

const locationErrors = {
  1: "Location access was denied. Allow location access in your browser settings and try again.",
  2: "Your location is unavailable. Check your device’s location settings and try again.",
  3: "Finding your location took too long. Please try again.",
};

export default function Request() {
  const { user } = useAuth();
  const { state } = useLocation();
  const service = state?.service;
  const repairs = useRepairs("mine");
  const [dismissed, setDismissed] = useState(null);
  const job = repairs.data?.job;
  const expired = job?.dispatchStatus === "EXPIRED" || job?.status === "expired";
  const showJob = job && !expired && job.status !== "cancelled" && job._id !== dismissed;
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, []);
  return (
    <div className="min-h-screen bg-[#f3f7fb] text-slate-900">
      <Navbar />
      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
        {repairs.error && (!repairs.data || showJob) && (
          <p role="alert" className="mb-5 rounded-xl bg-rose-50 p-4 text-sm text-rose-800">{repairs.error}</p>
        )}
        {user && !repairs.data ? (
          <p role="status">{repairs.error ? "Retrying…" : "Checking your repairs…"}</p>
        ) : showJob ? (
          <CustomerRepair key={job._id} repairs={repairs} newRequest={() => setDismissed(job._id)} />
        ) : (
          <>
            {expired && <p role="status" className="mb-5 text-sm text-slate-600">Your last request expired. You can send another request below.</p>}
            <RequestForm repairs={repairs} user={user} service={service} />
          </>
        )}
      </main>
      <Footer />
    </div>
  );
}

function RequestForm({ repairs, user, service }) {
  const [problemType, setProblemType] = useState(() => problems.includes(service?.problemType) ? service.problemType : "");
  const loginState = { from: "/request", service };
  const [location, setLocation] = useState({ status: "idle" });
  const [errors, setErrors] = useState({});
  const [files, setFiles] = useState([]);
  const [preparing, setPreparing] = useState(false);
  const submitting = useRef(false);
  const attempt = useRef(null);
  const locating = location.status === "loading";
  const located = location.status === "success";

  async function getLocation() {
    setErrors((current) => ({ ...current, location: "" }));
    if (!navigator.geolocation) {
      setLocation({ status: "error", message: "Location access is unavailable. Use a supported browser on a secure connection." });
      return;
    }

    setLocation({ status: "loading" });
    try {
      const { coords: { latitude, longitude } } = await new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
      });
      const fix = { status: "success", latitude, longitude };
      setLocation(fix);
      return fix;
    } catch (error) {
      setLocation({ status: "error", message: locationErrors[error.code] || "Could not find your location. Try again." });
      return null;
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (!user || locating || submitting.current || repairs.busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const issues = {};
    if (!data.get("vehicleType")) issues.vehicleType = "Choose Bike or Car.";
    if (!problemType) issues.problemType = "Select a problem type.";
    if (problemType === "Other" && !data.get("otherProblem")?.trim()) {
      issues.otherProblem = "Please specify your problem.";
    }
    if (!data.get("preference")) issues.preference = "Choose a service preference.";

    const firstError = Object.keys(issues)[0];
    setErrors(issues);
    if (firstError) {
      form.querySelector(`[name="${firstError}"]`)?.focus();
      return;
    }
    submitting.current = true;
    setPreparing(true);
    try {
      const submission = await prepareSubmission(attempt.current, {
        fields: {
          vehicleType: data.get("vehicleType"),
          ...(repairs.data?.transactionalRepairs !== false && { serviceType: problemType }),
          problem: problemType === "Other" ? data.get("otherProblem").trim() : problemType,
          description: data.get("description"), preference: data.get("preference"),
        },
        files, location, preparePhoto, locate: getLocation,
      });
      if (!submission) return;
      attempt.current = submission;
      const result = await repairs.run("", submission.body, "POST", { "Idempotency-Key": submission.key });
      if (result) window.scrollTo({ top: 0, behavior: "instant" });
    } catch {
      setErrors({ photos: "Could not prepare your photos. Please remove them and try again." });
    } finally {
      submitting.current = false;
      setPreparing(false);
    }
  }

  return (
    <>
        <header className="mb-6 text-center sm:mb-8">
          <h1 className="text-balance text-[28px] font-extrabold leading-tight tracking-tight text-[#142139] sm:text-4xl">
            Request Mechanic <span className="text-cyan-700">Assistance</span>
          </h1>
          <p className="mt-2.5 text-pretty text-sm leading-relaxed text-slate-600 sm:text-base">
            Tell us about your vehicle problem and find a nearby mechanic.
          </p>
          {!user && (
            <p className="mt-3 text-sm text-slate-600">
              <Link to="/login" state={loginState} className="font-bold text-cyan-800 underline">Log in first</Link> to send and track a repair. Guest entries aren’t saved.
            </p>
          )}
        </header>

        <form
          noValidate onSubmit={handleSubmit}
          onChange={(event) => {
            const { name } = event.target;
            if (errors[name]) setErrors((current) => ({ ...current, [name]: "" }));
          }}
          className="space-y-6 rounded-2xl border border-slate-200 bg-white px-4 py-6 shadow-sm shadow-slate-900/5 sm:rounded-3xl sm:p-8"
        >
          <ChoiceGroup title="Vehicle Type" name="vehicleType" options={vehicles} defaultValue={service?.vehicleType} error={errors.vehicleType} />

          <div>
            <label htmlFor="problemType" className={labelClass}>Problem Type {requiredMark}</label>
            <div className="relative">
              <select
                id="problemType" name="problemType" required value={problemType}
                onChange={(event) => {
                  setProblemType(event.target.value);
                  setErrors((current) => ({ ...current, otherProblem: "" }));
                }}
                aria-invalid={Boolean(errors.problemType)} aria-describedby="problemType-error"
                className={`${inputClass} h-12 cursor-pointer appearance-none pr-11 ${!problemType ? "text-slate-500" : ""}`}
              >
                <option value="" disabled>Select a problem type</option>
                {problems.map((problem) => <option className="text-slate-900" key={problem}>{problem}</option>)}
              </select>
              <Icon name="down" className="pointer-events-none absolute right-4 top-1/2 size-5 -translate-y-1/2 text-slate-500" />
            </div>
            <FieldError id="problemType-error" message={errors.problemType} />
            {problemType === "Other" && (
              <div className="mt-3">
                <input
                  name="otherProblem" required maxLength={120} aria-label="Specify your problem" placeholder="Please specify your problem"
                  className={`${inputClass} h-12`} aria-invalid={Boolean(errors.otherProblem)} aria-describedby="otherProblem-error"
                />
                <FieldError id="otherProblem-error" message={errors.otherProblem} />
              </div>
            )}
          </div>

          <div>
            <label htmlFor="description" className={labelClass}>Problem Description {optionalMark}</label>
            <textarea id="description" name="description" maxLength={2000} placeholder="Describe your vehicle problem..."
              rows={3} className={`${inputClass} min-h-24 resize-y py-3`} />
          </div>

          <ImageUpload files={files} setFiles={setFiles} />
          <FieldError id="photo-error" message={errors.photos} />

          <fieldset>
            <legend className={labelClass}>Current Location {requiredMark}</legend>
            <div className="flex flex-wrap items-center gap-3">
              {located && (
                <span role="status" className="inline-flex items-center gap-2 text-sm font-semibold text-emerald-700">
                  <Icon name="check" /> Location detected
                </span>
              )}
              <button
                type="button" name="location" onClick={getLocation} disabled={locating || preparing} aria-describedby="location-error"
                className={`inline-flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-cyan-200 bg-cyan-50/60 px-4 text-sm font-bold text-cyan-800 transition hover:border-cyan-500 hover:bg-cyan-50 focus-visible:ring-4 focus-visible:ring-cyan-100 disabled:cursor-wait ${located ? "sm:ml-auto sm:w-auto" : ""}`}
              >
                {locating ? <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
                  : <Icon name={located ? "refresh" : "pin"} />}
                <span aria-live="polite">{locating ? "Getting location..." : located ? "Refresh Location" : "Get Current Location"}</span>
              </button>
            </div>
            <FieldError id="location-error" message={location.message || errors.location} />
          </fieldset>

          <ChoiceGroup title="Service Preference" name="preference" defaultValue="Normal" options={preferences} error={errors.preference} />

          {user ? (
            <>
              <p className="text-sm leading-6 text-slate-600">
                Your assigned mechanic will see your location, photos and contact details.
                {!user.mobileNumber && <> <Link className="font-bold text-cyan-800 underline" to="/profile">Add a mobile number</Link> to enable calls, or use chat.</>}
              </p>
              {repairs.error && <p role="alert" className="text-sm text-rose-700">{repairs.error}</p>}
              <button type="submit" disabled={locating || preparing || repairs.busy}
                className="flex min-h-13 w-full cursor-pointer items-center justify-center gap-2.5 rounded-xl bg-amber-400 px-3 text-sm font-extrabold text-slate-950 transition hover:bg-amber-500 focus-visible:ring-4 focus-visible:ring-amber-200 disabled:cursor-wait disabled:opacity-60 sm:text-base">
                <Icon name="search" /> {preparing || repairs.busy ? "Sending request…" : "Find Nearby Mechanics"}
              </button>
            </>
          ) : (
            <Link to="/login" state={loginState} className="flex min-h-13 items-center justify-center rounded-xl bg-amber-400 px-3 font-extrabold text-slate-950 hover:bg-amber-500">
              Login to Find Nearby Mechanics
            </Link>
          )}
        </form>
    </>
  );
}
