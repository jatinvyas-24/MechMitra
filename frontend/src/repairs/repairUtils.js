export const statuses = {
  requested: "Finding a mechanic", accepted: "Accepted", on_the_way: "On the way",
  arrived: "Arrived", repairing: "Repair in progress", completed: "Completed", cancelled: "Cancelled",
};
export const money = (paise) => new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", minimumFractionDigits: 0, maximumFractionDigits: 2,
}).format(paise / 100);
export const dateLabel = (value) => new Date(value).toLocaleDateString("en-IN", {
  day: "numeric", month: "short", year: "numeric",
});
export const timeLabel = (value) => new Date(value).toLocaleTimeString("en-IN", {
  hour: "numeric", minute: "2-digit",
});
export const panel = "min-w-0 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6";
export const primary = "inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 text-sm font-bold text-slate-950 transition hover:bg-amber-500 disabled:cursor-wait disabled:opacity-60";
export const secondary = "inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-[#103a5a] hover:bg-slate-50 disabled:opacity-60";
export const input = "block w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-3 text-base font-normal text-slate-900 outline-none focus:border-cyan-700 focus:ring-2 focus:ring-cyan-100 sm:text-sm";
