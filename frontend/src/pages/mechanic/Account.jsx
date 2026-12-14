import { useState } from "react";
import { useAuth } from "../../auth/useAuth";
import { InfoIcon } from "../../components/InfoPage";
import { Feedback, formatDate, getInitials } from "../profile/ProfileShared";
import { input, primary, panel } from "../../repairs/repairUtils";

export function MechanicProfile({ refresh }) {
  const { user, updateUser, authenticatedRequest } = useAuth();
  const { workshopName, serviceArea, vehicleTypes } = user.mechanicProfile;
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  async function save(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const profile = {
      workshopName: form.get("workshopName").trim(),
      serviceArea: form.get("serviceArea").trim(),
      vehicleTypes: form.getAll("vehicleTypes"),
    };
    if (!profile.vehicleTypes.length) {
      setFeedback({ type: "error", message: "Choose at least one vehicle type." });
      return;
    }
    setBusy(true);
    try {
      const result = await authenticatedRequest("/api/auth/mechanic-profile", {
        method: "PATCH",
        body: JSON.stringify({ mobileNumber: form.get("mobileNumber"), mechanicProfile: profile }),
      });
      updateUser(result.user);
      setFeedback({ type: "success", message: "Profile updated." });
      refresh();
    } catch (error) {
      setFeedback({ type: "error", message: error.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid items-start gap-5 xl:grid-cols-[1fr_2fr]">
      <div className={panel + " break-words"}>
        <span className="grid size-16 place-items-center rounded-full bg-[#103a5a] text-xl font-extrabold text-white">{getInitials(user.name)}</span>
        <h3 className="mt-4 text-xl font-bold">{user.name}</h3>
        <p className="mt-1 text-sm text-slate-600">{user.email}</p>
        {user.emailVerified && <p className="mt-2 text-sm font-semibold text-emerald-700">✓ Email verified</p>}
        <p className="mt-5 border-t border-slate-100 pt-4 text-sm text-slate-600">Member since {formatDate(user.createdAt)}</p>
      </div>
      <form onSubmit={save} onChange={() => setFeedback(null)} className={panel + " space-y-5 text-sm font-bold"}>
        <h3 className="text-lg">Workshop details</h3>
        <label className="block">Workshop name (optional)
          <input name="workshopName" autoComplete="organization" defaultValue={workshopName} maxLength={100} className={input + " mt-2"} />
        </label>
        <label className="block">Mobile number
          <input required name="mobileNumber" type="tel" autoComplete="tel" defaultValue={user.mobileNumber} maxLength={30} className={input + " mt-2"} />
        </label>
        <label className="block">Service area
          <input required name="serviceArea" defaultValue={serviceArea} maxLength={120} className={input + " mt-2"} />
        </label>
        <fieldset>
          <legend>Vehicles you repair</legend>
          <div className="mt-2 grid grid-cols-2 gap-3">
            {["Bike", "Car"].map((type) => (
              <label key={type} className="flex cursor-pointer items-center gap-3 rounded-xl border border-slate-200 p-3 has-checked:border-cyan-700 has-checked:bg-cyan-50">
                <InfoIcon name={type.toLowerCase()} className="size-6 text-cyan-800" />
                {type}
                <input name="vehicleTypes" type="checkbox" value={type} defaultChecked={vehicleTypes.includes(type)} className="ml-auto size-4 accent-cyan-700" />
              </label>
            ))}
          </div>
        </fieldset>
        <Feedback feedback={feedback} />
        <button className={primary} disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
      </form>
    </div>
  );
}

const questions = [
  ["How do I receive repair requests?", "Go online and allow location access. Keep this tab open. Requests are matched by vehicle type and distance from your current position."],
  ["Who can see my location?", "Only your assigned customer can follow your trip. Mark arrival or switch offline to stop sharing."],
  ["How do I collect payment?", "Collect cash or UPI directly. Enter the bill when completing the repair. If you’re still waiting, record the payment later in Earnings & payments."],
  ["Why is calling unavailable?", "A call link appears when the customer has a phone number on their account. You can always use chat during an active repair."],
];

export function Support({ repairs }) {
  const [ticket, setTicket] = useState("");
  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const result = await repairs.run("/support", { message: new FormData(form).get("message") });
    if (result) {
      setTicket(result.id);
      form.reset();
    }
  }
  return (
    <div className="grid items-start gap-5 xl:grid-cols-2">
      <section className={panel}>
        <h3 className="mb-3 text-lg font-bold">Frequently asked questions</h3>
        {questions.map(([question, answer]) => (
          <details key={question} className="border-t border-slate-100 py-4 text-sm">
            <summary className="cursor-pointer font-bold">{question}</summary>
            <p className="mt-2 leading-6 text-slate-600">{answer}</p>
          </details>
        ))}
      </section>
      <form onSubmit={submit} className={panel + " space-y-4"}>
        <h3 className="text-lg font-bold">Raise a support ticket</h3>
        <label className="block text-sm font-semibold">What do you need help with?
          <textarea required name="message" rows={5} maxLength={1500} className={input + " mt-2"} placeholder="Describe the issue. Leave out passwords and payment codes." />
        </label>
        <button disabled={repairs.busy} className={primary}>Submit ticket</button>
        {ticket && <p role="status" className="break-all text-sm font-semibold text-emerald-700">Ticket saved · {ticket}</p>}
      </form>
    </div>
  );
}
