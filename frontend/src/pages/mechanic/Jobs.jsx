import { useState } from "react";
import { InfoIcon } from "../../components/InfoPage";
import LiveMap from "../../repairs/LiveMap";
import RepairConversation from "../../repairs/RepairConversation";
import { input, panel, primary, secondary, statuses, timeLabel } from "../../repairs/repairUtils";

function Empty({ title, children, action, onClick }) {
  return (
    <div className="flex flex-col items-center px-2 py-7 text-center">
      <span className="mb-4 grid size-14 place-items-center rounded-full bg-cyan-50 text-cyan-800"><InfoIcon name="inbox" className="size-7" /></span>
      <h3 className="font-bold">{title}</h3>
      <p className="mt-1.5 max-w-sm text-sm leading-6 text-slate-600">{children}</p>
      {action && <button className={primary + " mt-5"} onClick={onClick}>{action}</button>}
    </div>
  );
}

export function Incoming({ repairs, availability, go, compact }) {
  const { data: { incoming, active, radiusKm }, run, busy } = repairs;
  async function respond(job, action) {
    const body = job.offerId ? { offerId: job.offerId } : {};
    const result = job.offerId && action === "accept"
      ? await repairs.acceptOffer(job)
      : await run("/" + job._id + "/" + action, body);
    if (result && action === "accept") go("wrench");
  }
  return (
    <section className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-bold">{compact ? "Incoming requests" : "Nearby repairs"}</h3>
        {compact && incoming.length > 0 && <button className="text-sm font-bold text-cyan-800" onClick={() => go("inbox")}>View all →</button>}
      </div>
      {active ? (
        <Empty title="You have an active repair" action="Open repair" onClick={() => go("wrench")}>Finish it before accepting another request.</Empty>
      ) : !availability.tracking ? (
        <Empty title="You’re offline" action="Go online" onClick={availability.start}>
          Allow location access to see requests within {radiusKm} km. Only your assigned customer can track your trip.
        </Empty>
      ) : !availability.point || !incoming.length ? (
        <Empty title={availability.reconnecting ? "Reconnecting…" : availability.point ? "Waiting for nearby requests" : "Finding your location…"}>
          New requests for your vehicle types appear here automatically.
        </Empty>
      ) : (
        <ul className="mt-2 divide-y divide-slate-100" aria-live="polite">
          {incoming.slice(0, compact ? 3 : undefined).map((job) => (
            <li key={job.offerId ?? job._id} className="flex flex-wrap items-center gap-3 py-4">
              <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-sky-50 text-[#103a5a]">
                <InfoIcon name={job.vehicleType.toLowerCase()} className="size-6" />
              </span>
              <div className="min-w-0 flex-[1_1_190px]">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="break-all font-bold">{job.problem}</h4>
                  {job.preference === "Urgent" && <span className="rounded-md bg-orange-50 px-2 py-1 text-xs font-bold text-orange-700">Urgent</span>}
                </div>
                {job.description && <p className="mt-1 break-words text-sm text-slate-700">{job.description}</p>}
                <p className="mt-1 text-sm text-slate-600">
                  {job.vehicleType} · {job.distanceKm < 0.1 ? "Under 100 m" : "About " + job.distanceKm + " km"} away ·{" "}
                  {job.expiresAt ? <time dateTime={job.expiresAt}>Expires {timeLabel(job.expiresAt)}</time> : timeLabel(job.createdAt)}
                </p>
              </div>
              <div className="flex gap-2">
                <button disabled={busy} className={secondary} onClick={() => respond(job, "decline")}>Decline</button>
                <button disabled={busy} className={primary} onClick={() => respond(job, "accept")}>Accept</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const steps = [
  ["accepted", "Start trip"], ["on_the_way", "Mark arrived"],
  ["arrived", "Start repair"], ["repairing", "Complete repair"], ["completed"],
];

function ServiceProgress({ job, repairs, availability, go }) {
  const [billing, setBilling] = useState(false);
  const index = steps.findIndex(([stage]) => stage === job.status);
  const advance = (body) => repairs.run("/" + job._id + "/status", { status: steps[index + 1][0], ...body });
  async function complete(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payment = form.get("payment");
    if (await advance({ amountPaise: Math.round(Number(form.get("amount")) * 100), payment })) {
      go(payment === "Pending" ? "wallet" : "history");
    }
  }
  return (
    <section className={panel}>
      <p className="text-sm font-semibold text-cyan-800">{job.vehicleType} · {job.preference} priority</p>
      <h3 className="mt-1 break-words text-xl font-extrabold">{job.problem}</h3>
      {job.description && <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-slate-600">{job.description}</p>}
      <ol className="my-5 flex flex-wrap gap-2" aria-label="Service progress">
        {steps.map(([stage], i) => (
          <li key={stage} aria-current={i === index ? "step" : undefined}
            className={`rounded-lg px-2.5 py-1.5 text-xs font-bold ${i === index ? "bg-[#103a5a] text-white" : i < index ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-500"}`}>
            {i < index && "✓ "}{statuses[stage]}
          </li>
        ))}
      </ol>
      {index <= 1 && (
        <p className="mb-4 text-sm leading-6 text-slate-600">
          {availability.tracking ? "Your customer can see your location from the start of the trip until you mark arrival. Go offline to stop sharing." : "You’re offline. Go online to share your location during the trip."}
        </p>
      )}
      {billing ? (
        <form onSubmit={complete} className="space-y-4">
          <label className="block text-sm font-bold">Final bill (₹)
            <input className={input + " mt-2"} type="number" name="amount" required min="0" max="1000000" step="0.01" placeholder="0.00" />
          </label>
          <label className="block text-sm font-bold">Payment received
            <select name="payment" className={input + " mt-2"}>
              <option value="Pending">Not yet received</option>
              <option value="Cash">Received in cash</option>
              <option value="UPI">Received via UPI</option>
            </select>
          </label>
          <p className="text-xs text-slate-600">Record only payments you’ve received. This closes the repair and chat.</p>
          <div className="flex flex-wrap gap-2">
            <button disabled={repairs.busy} className={primary}>Confirm completion</button>
            <button type="button" className={secondary} onClick={() => setBilling(false)}>Cancel</button>
          </div>
        </form>
      ) : (
        <button className={primary} disabled={repairs.busy} onClick={() => index === 3 ? setBilling(true) : advance()}>
          {steps[index][1]} <InfoIcon name="arrow" className="size-4" />
        </button>
      )}
    </section>
  );
}

export function ActiveRepair({ repairs, availability, go }) {
  const job = repairs.data.active;
  if (!job) return (
    <section className={panel}>
      <Empty title="No active repair" action="View requests" onClick={() => go("inbox")}>
        Accept a request to see customer details, navigation and chat.
      </Empty>
    </section>
  );
  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.45fr)_minmax(320px,1fr)]">
      <div className="min-w-0 space-y-5">
        <ServiceProgress job={job} repairs={repairs} availability={availability} go={go} />
        <LiveMap destination={job.position} mechanic={availability.point} canNavigate />
      </div>
      <RepairConversation job={job} repairs={repairs} asMechanic />
    </div>
  );
}
