import { useState } from "react";
import LiveMap from "./LiveMap";
import RepairConversation from "./RepairConversation";
import { input, money, panel, primary, secondary, statuses } from "./repairUtils";

function Review({ job, repairs }) {
  const [stars, setStars] = useState(0);
  if (job.review?.stars) {
    return <p className="mt-4 font-bold text-cyan-800">Thank you for rating this repair {job.review.stars} / 5.</p>;
  }
  return (
    <form className="mt-6 space-y-3 border-t border-slate-200 pt-5" onSubmit={(event) => {
      event.preventDefault();
      repairs.run("/" + job._id + "/review", { stars, comment: new FormData(event.currentTarget).get("comment") });
    }}>
      <h2 className="text-lg font-bold">How was your repair?</h2>
      <div className="flex">
        {[1, 2, 3, 4, 5].map((n) => (
          <button type="button" key={n} aria-label={n + " stars"} aria-pressed={n === stars}
            onClick={() => setStars(n)} className={`size-11 cursor-pointer text-3xl ${n <= stars ? "text-amber-500" : "text-slate-300"}`}>★</button>
        ))}
      </div>
      <textarea name="comment" maxLength={1000} className={input} aria-label="Review" placeholder="Write a review (optional)" />
      <button disabled={!stars || repairs.busy} className={primary}>Submit review</button>
    </form>
  );
}

export default function CustomerRepair({ repairs, newRequest }) {
  const { job, mechanicPosition } = repairs.data;
  const waiting = job.status === "requested";
  const complete = job.status === "completed";
  return (
    <div className="space-y-5">
      <section className={panel}>
        <p className="font-bold text-cyan-800" aria-live="polite">
          {job.status === "accepted" ? "Mechanic assigned" : statuses[job.status]}
        </p>
        <h1 className="mt-2 break-words text-2xl font-extrabold">{job.problem}</h1>
        <p className="mt-1 text-sm text-slate-600">{job.vehicleType} · {job.preference} priority</p>
        {waiting && (
          <>
            <p className="my-4 text-sm leading-6 text-slate-600">Your request is open to nearby mechanics. This page updates automatically. You can return to Get Mechanic Help to check it later.</p>
            <button className={secondary} disabled={repairs.busy} onClick={() => repairs.run("/" + job._id + "/cancel")}>Cancel request</button>
          </>
        )}
        {complete && (
          <>
            <p className="mt-4 text-sm">{job.mechanic?.name} · {money(job.amountPaise)} · {job.payment === "Pending" ? "Payment pending" : "Paid by " + job.payment}</p>
            <Review repairs={repairs} job={job} />
            <button className={secondary + " mt-5"} onClick={newRequest}>Start another request</button>
          </>
        )}
        {job.status === "on_the_way" && (
          <p className="mt-3 text-sm text-slate-600">{mechanicPosition ? "Your mechanic’s location updates automatically." : "Your mechanic’s live location is unavailable."}</p>
        )}
      </section>
      {!waiting && !complete && <RepairConversation job={job} repairs={repairs} />}
      {!complete && job.position && <LiveMap destination={job.position} mechanic={mechanicPosition} />}
    </div>
  );
}
