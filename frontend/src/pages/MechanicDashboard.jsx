import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import logo from "../assets/mechmitra-logo.jpeg";
import { useAuth } from "../auth/useAuth";
import { InfoIcon } from "../components/InfoPage";
import { getInitials } from "./profile/ProfileShared";
import { SecuritySettings } from "./profile/SecuritySettings";
import { useRepairs } from "../repairs/useRepairs";
import { useAvailability } from "../repairs/useAvailability";
import { panel } from "../repairs/repairUtils";
import { Overview, History, Earnings, Reviews, Notifications } from "./mechanic/Overview";
import { Incoming, ActiveRepair } from "./mechanic/Jobs";
import { MechanicProfile, Support } from "./mechanic/Account";

const sections = [
  ["Work", [["overview", "Overview"], ["inbox", "Incoming requests"], ["wrench", "Active repair"], ["history", "Service history"]]],
  ["Business", [["wallet", "Earnings & payments"], ["star", "Ratings & reviews"], ["bell", "Notifications"]]],
  ["Account", [["user", "Mechanic profile"], ["settings", "Account settings"], ["help", "Help & support"]]],
];
const pages = Object.fromEntries(sections.flatMap(([, items]) => items));

function Sidebar({ current, go, counts, onLogout, loggingOut, onClose }) {
  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[#103a5a] px-4 pb-4 text-white">
      <div className="flex min-h-[76px] items-center gap-2.5 px-2 text-xl font-extrabold tracking-tight">
        <img src={logo} className="size-10 rounded-xl bg-white object-cover" alt="" />
        MechMitra
        {onClose && <button aria-label="Close sidebar" onClick={onClose} className="ml-auto p-2"><InfoIcon name="close" /></button>}
      </div>
      <nav aria-label="Mechanic dashboard" className="flex-1 space-y-5 border-t border-white/15 py-5">
        {sections.map(([name, items]) => (
          <section key={name}>
            <h2 className="mb-2 px-3 text-[10px] font-bold uppercase tracking-[0.17em] text-sky-200/75">{name}</h2>
            <div className="space-y-1">
              {items.map(([icon, label]) => (
                <button key={icon} type="button" onClick={() => go(icon)}
                  aria-current={current === icon ? "page" : undefined}
                  className={`flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm font-semibold transition ${current === icon ? "bg-white text-[#103a5a]" : "text-slate-100 hover:bg-white/10"}`}>
                  <InfoIcon name={icon} className="size-[18px] shrink-0" />
                  {label}
                  {counts[icon] > 0 && <span className="ml-auto min-w-5 rounded-full bg-amber-400 px-1.5 text-center text-xs font-bold leading-5 text-slate-950">{counts[icon]}</span>}
                </button>
              ))}
            </div>
          </section>
        ))}
      </nav>
      <button type="button" disabled={loggingOut} onClick={onLogout}
        className="flex min-h-12 items-center gap-3 border-t border-white/15 px-3 text-sm font-semibold hover:text-amber-300">
        <InfoIcon name="logout" /> {loggingOut ? "Logging out…" : "Log out"}
      </button>
    </div>
  );
}

export default function MechanicDashboard() {
  const { user, authenticatedRequest, logout } = useAuth();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const current = Object.hasOwn(pages, params.get("tab")) ? params.get("tab") : "overview";
  const drawer = useRef(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const repairs = useRepairs("dashboard");
  const { data, error, refresh, clearError } = repairs;
  const availability = useAvailability(repairs);
  const { tracking, point, stopping, start, stop } = availability;
  const counts = {
    inbox: data?.incoming.length, wrench: data?.active ? 1 : 0,
    bell: data?.notices.filter((item) => !item.readAt).length,
  };

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [current]);

  function go(tab) {
    drawer.current?.close();
    clearError();
    setParams(tab === "overview" ? {} : { tab });
  }

  async function handleLogout() {
    setLoggingOut(true);
    if (tracking || data?.online) await stop();
    await logout().catch(() => {});
  }

  const sidebar = { current, go, counts, onLogout: handleLogout, loggingOut };
  const shared = { repairs, availability, go };
  function content() {
    if (current === "user") return <MechanicProfile refresh={refresh} />;
    if (current === "settings") return (
      <div className={panel + " [&>section]:mt-0"}>
        <SecuritySettings authenticatedRequest={authenticatedRequest} logout={handleLogout}
          navigate={(_, options) => navigate("/mechanic/login", options)} />
      </div>
    );
    if (current === "help") return <Support repairs={repairs} />;
    if (!data) return <p role="status" className={panel}>{error ? "Dashboard unavailable" : "Loading your dashboard…"}</p>;
    switch (current) {
      case "inbox": return <Incoming {...shared} />;
      case "wrench": return <ActiveRepair key={data.active?._id} {...shared} />;
      case "history": return <History history={data.history} />;
      case "wallet": return <Earnings repairs={repairs} />;
      case "star": return <Reviews history={data.history} />;
      case "bell": return <Notifications repairs={repairs} go={go} />;
      default: return <Overview {...shared} />;
    }
  }

  return (
    <div className="min-h-dvh bg-[#f3f7fb] text-[#142139] [&_button:enabled]:cursor-pointer [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-offset-2 [&_button:focus-visible]:outline-cyan-500">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[248px] lg:block"><Sidebar {...sidebar} /></aside>
      <dialog ref={drawer} aria-label="Dashboard menu" className="fixed inset-y-0 left-0 m-0 h-dvh max-h-dvh w-72 max-w-[92vw] bg-[#103a5a] backdrop:bg-slate-950/45"
        onClick={(event) => { if (event.target === drawer.current) drawer.current.close(); }}>
        <Sidebar {...sidebar} onClose={() => drawer.current.close()} />
      </dialog>
      <div className="lg:pl-[248px]">
        <header className="sticky top-0 z-20 border-b border-slate-200 bg-white">
          <div className="mx-auto flex min-h-16 max-w-[1440px] items-center gap-2 px-3 sm:min-h-[76px] sm:gap-5 sm:px-7 xl:px-10">
            <button aria-label="Open sidebar" onClick={() => drawer.current.showModal()} className="grid size-10 shrink-0 place-items-center rounded-lg hover:bg-slate-100 lg:hidden">
              <InfoIcon name="menu" />
            </button>
            <h1 className="min-w-0 flex-1 truncate text-base font-extrabold tracking-tight sm:text-xl">
              <span className="hidden sm:inline">Mechanic Dashboard</span>
              <span className="sm:hidden">MechMitra</span>
            </h1>
            <button role="switch" aria-label="Online availability" aria-checked={tracking} disabled={stopping}
              onClick={() => tracking ? stop() : start()} aria-describedby="availability-description"
              className="flex min-h-11 items-center gap-2 text-xs font-bold sm:text-sm">
              <span aria-live="polite">
                {!tracking ? "Offline" : availability.reconnecting ? "Reconnecting…" : !point ? "Locating…"
                  : data?.active || availability.busy ? "Busy" : "Online"}
              </span>
              <span className={`flex h-6 w-11 items-center rounded-full p-1 transition ${tracking ? point ? "bg-emerald-600" : "bg-amber-500" : "bg-slate-400"}`}>
                <span className={`size-4 rounded-full bg-white transition-transform ${tracking ? "translate-x-5" : ""}`} />
              </span>
            </button>
            <span id="availability-description" className="sr-only">Use your location to find work. Only your assigned customer can track you while you are on the way.</span>
            <button onClick={() => go("bell")} aria-label={`Notifications, ${counts.bell || 0} unread`}
              className="relative grid size-10 shrink-0 place-items-center rounded-full hover:bg-sky-50">
              <InfoIcon name="bell" className="size-[22px]" />
              {(counts.bell > 0 || counts.inbox > 0) && <span className="absolute right-2 top-2 size-2 rounded-full bg-amber-500 ring-2 ring-white" />}
            </button>
            <button onClick={() => go("user")} aria-label="Edit mechanic profile" className="hidden min-w-0 items-center gap-3 border-l border-slate-200 pl-5 sm:flex">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-cyan-50 text-sm font-bold text-cyan-900">{getInitials(user.name)}</span>
              <span className="hidden max-w-40 truncate text-sm font-bold xl:block">{user.name}</span>
            </button>
          </div>
        </header>
        <main className="mx-auto max-w-[1440px] space-y-5 px-4 py-6 sm:px-7 sm:py-8 xl:px-10">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-2xl font-extrabold tracking-tight sm:text-[28px]">{pages[current]}</h2>
            <button onClick={refresh} aria-label="Refresh dashboard" className="flex min-h-10 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-slate-600 hover:bg-slate-200">
              <InfoIcon name="refresh" className="size-4" /><span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
          {repairs.notice && (
            <p role="status" className="rounded-xl border border-cyan-200 bg-cyan-50 px-4 py-3 text-sm font-medium text-cyan-900">
              {repairs.notice}
            </p>
          )}
          {(error || availability.error) && (
            <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
              {error || availability.error}
              {error && <button onClick={() => { clearError(); refresh(); }} className="shrink-0 font-bold underline">Refresh</button>}
            </div>
          )}
          {data?.active && current !== "wrench" && (
            <button onClick={() => go("wrench")} className="flex w-full items-center justify-between gap-3 rounded-xl border border-cyan-200 bg-cyan-50 px-4 py-3 text-left text-sm font-bold text-cyan-900">
              <span className="min-w-0 truncate">Active repair · {data.active.problem}</span> <InfoIcon name="arrow" className="size-5 shrink-0" />
            </button>
          )}
          {counts.inbox > 0 && !["overview", "inbox", "bell"].includes(current) && (
            <button onClick={() => go("inbox")} className="flex w-full items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-left text-sm font-bold text-amber-950">
              <span role="status">{counts.inbox} nearby {counts.inbox === 1 ? "request" : "requests"} available</span>
              <InfoIcon name="arrow" />
            </button>
          )}
          {content()}
        </main>
      </div>
    </div>
  );
}
