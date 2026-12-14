import { useState } from "react";
import { useAuth } from "../../auth/useAuth";
import { InfoIcon } from "../../components/InfoPage";
import { dateLabel, input, money, panel, primary, secondary, timeLabel } from "../../repairs/repairUtils";
import { Incoming } from "./Jobs";

function sum(rows) {
  return rows.reduce((total, job) => total + job.amountPaise, 0);
}

function Metrics({ cards }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
      {cards.map(([title, value, icon, color]) => (
        <div key={title} className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-semibold text-slate-600">
            {title}
            <span className={`grid size-8 place-items-center rounded-lg ${color}`}><InfoIcon name={icon} className="size-[18px]" /></span>
          </div>
          <p className="mt-2 break-words text-2xl font-extrabold tracking-tight tabular-nums sm:text-[28px]">{value}</p>
        </div>
      ))}
    </div>
  );
}

function WeeklyEarnings({ history }) {
  const days = Array.from({ length: 7 }, (_, index) => {
    const day = new Date();
    day.setDate(day.getDate() - 6 + index);
    const amount = sum(history.filter((job) => job.paidAt && dateLabel(job.paidAt) === dateLabel(day)));
    return { day, amount };
  });
  const peak = Math.max(...days.map((entry) => entry.amount), 1);
  return (
    <section className={panel}>
      <h3 className="text-lg font-bold">Last 7 days</h3>
      <p className="mt-4 text-2xl font-extrabold">{money(days.reduce((total, day) => total + day.amount, 0))}</p>
      <p className="text-sm text-slate-500">Payments received</p>
      <div className="mt-6 flex justify-between gap-2">
        {days.map(({ day, amount }) => (
          <div key={day.getTime()} className="group relative flex min-w-0 flex-1 flex-col items-center gap-2" tabIndex={0}
            aria-label={dateLabel(day) + " " + money(amount)}>
            <div className="flex h-28 w-full max-w-8 items-end rounded-md bg-slate-100">
              <div style={{ height: amount / peak * 100 + "%" }} className="w-full rounded-md bg-cyan-700" />
            </div>
            <span className="text-xs font-medium text-slate-500">{day.toLocaleDateString("en-IN", { weekday: "short" })}</span>
            <span className="absolute -top-6 hidden rounded-md bg-slate-800 px-2 py-1 text-xs text-white group-hover:block group-focus:block">{money(amount)}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

export function Overview({ repairs, go, availability }) {
  const { user } = useAuth();
  const { incoming, history } = repairs.data;
  const today = dateLabel(new Date());
  const ratings = history.filter((job) => job.review?.stars);
  const average = ratings.reduce((total, job) => total + job.review.stars, 0) / ratings.length;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600">
        <p className="flex min-w-0 items-center gap-2">
          <InfoIcon name="pin" className="size-4 shrink-0 text-cyan-700" />
          <span className="break-words">{user.mechanicProfile.workshopName || user.name} · {user.mechanicProfile.serviceArea}</span>
        </p>
        <span>{today}</span>
      </div>
      <Metrics cards={[
        ["Incoming", incoming.length, "inbox", "bg-sky-50 text-sky-700"],
        ["Repairs today", history.filter((job) => dateLabel(job.completedAt) === today).length, "wrench", "bg-cyan-50 text-cyan-700"],
        ["Collected today", money(sum(history.filter((job) => job.paidAt && dateLabel(job.paidAt) === today))), "wallet", "bg-emerald-50 text-emerald-700"],
        ["Average rating", ratings.length ? average.toFixed(1) + " / 5" : "—", "star", "bg-amber-50 text-amber-600"],
      ]} />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(290px,1fr)]">
        <Incoming repairs={repairs} go={go} availability={availability} compact />
        <WeeklyEarnings history={history} />
      </div>
      <History history={history.slice(0, 4)} compact go={go} />
    </>
  );
}

function PaymentForm({ job, repairs }) {
  const [method, setMethod] = useState("");
  if (!method) return (
    <select value="" aria-label="Record payment" className={input + " max-w-48"} onChange={(e) => setMethod(e.target.value)}>
      <option value="">Record payment</option><option>Cash</option><option>UPI</option>
    </select>
  );
  return (
    <div className="flex flex-wrap gap-2">
      <button disabled={repairs.busy} className={primary} onClick={() => repairs.run("/" + job._id + "/payment", { payment: method })}>
        Confirm {method} received
      </button>
      <button className={secondary} onClick={() => setMethod("")}>Cancel</button>
    </div>
  );
}

export function History({ history, compact, go, repairs }) {
  const [query, setQuery] = useState("");
  const rows = history.filter((job) => [job.customer?.name, job.problem, job.vehicleType, job.payment, dateLabel(job.completedAt)]
    .join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <section className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-bold">{compact ? "Recent repairs" : repairs ? "Payment records" : "Completed repairs"}</h3>
        {compact ? <button className="text-sm font-bold text-cyan-800" onClick={() => go("history")}>View history →</button>
          : <input aria-label="Search records" className={input + " sm:max-w-64"} placeholder="Search records…" value={query} onChange={(e) => setQuery(e.target.value)} />}
      </div>
      {!rows.length && <p className="mt-5 text-sm text-slate-500">{history.length ? "No matching records." : "Completed repairs will appear here."}</p>}
      <ul className="mt-2 divide-y divide-slate-100">
        {rows.map((job) => (
          <li key={job._id} className="flex flex-wrap items-center gap-4 py-4 text-sm">
            <InfoIcon name={job.vehicleType.toLowerCase()} className="size-6 text-cyan-700" />
            <div className="min-w-0 flex-[1_1_160px] break-words">
              <p className="font-bold">{job.problem}</p>
              <p className="mt-1 text-slate-500">{job.customer?.name || "Customer"} · {dateLabel(job.completedAt)}</p>
            </div>
            <div className="text-right">
              <p className="font-bold">{money(job.amountPaise)}</p>
              <p className={job.payment === "Pending" ? "text-orange-700" : "text-emerald-700"}>{job.payment}</p>
            </div>
            {repairs && job.payment === "Pending" && <PaymentForm repairs={repairs} job={job} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Earnings({ repairs }) {
  const { history } = repairs.data;
  const total = (method) => money(sum(history.filter((job) => job.payment === method)));
  return (
    <>
      <Metrics cards={[
        ["Total billed", money(sum(history)), "wallet", "bg-sky-50 text-sky-700"],
        ["Cash received", total("Cash"), "wallet", "bg-emerald-50 text-emerald-700"],
        ["UPI received", total("UPI"), "wallet", "bg-cyan-50 text-cyan-800"],
        ["Outstanding", total("Pending"), "clock", "bg-amber-50 text-amber-700"],
      ]} />
      <p className="text-sm text-slate-600">Confirm cash or UPI only after receiving it directly from the customer. MechMitra records the payment here.</p>
      <History history={history} repairs={repairs} />
    </>
  );
}

export function Reviews({ history }) {
  const items = history.filter((job) => job.review?.stars);
  return (
    <section className={panel}>
      <h3 className="text-lg font-bold">Customer feedback ({items.length})</h3>
      {!items.length && <p className="mt-3 text-sm text-slate-500">Customers can rate your work after each repair.</p>}
      <ul className="divide-y divide-slate-100">
        {items.map((job) => (
          <li key={job._id} className="break-words py-5">
            <p className="font-bold">{job.customer?.name || "Customer"} <span className="ml-2 text-amber-700">{job.review.stars} ★</span></p>
            <p className="mt-1 text-sm text-slate-500">{job.problem} · {dateLabel(job.completedAt)}</p>
            <p className="mt-3 text-sm">{job.review.comment}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Notifications({ repairs, go }) {
  const { notices, incoming } = repairs.data;
  return (
    <section className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-bold">Latest updates</h3>
        <button className={secondary} disabled={repairs.busy || !notices.some((item) => !item.readAt)}
          onClick={() => repairs.run("/notifications", {}, "PATCH")}>Mark all as read</button>
      </div>
      {incoming.length > 0 && <button className="my-4 font-bold text-cyan-800" onClick={() => go("inbox")}>{incoming.length} nearby requests →</button>}
      {!notices.length && !incoming.length && <p className="mt-4 text-sm text-slate-500">No notifications yet.</p>}
      <ul className="mt-3 divide-y divide-slate-100">
        {notices.map((notice) => (
          <li key={notice._id} className="flex items-start gap-3 py-4 text-sm">
            <span className={`mt-1.5 size-2 shrink-0 rounded-full ${notice.readAt ? "bg-slate-200" : "bg-cyan-600"}`} />
            <div className="min-w-0 break-words">
              <h4 className="font-bold">{notice.title}</h4>
              <p className="mt-1 text-slate-600">{notice.message}</p>
              <p className="mt-2 text-xs text-slate-500">{dateLabel(notice.createdAt)} · {timeLabel(notice.createdAt)}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
